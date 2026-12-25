"""Actual two-stage supplier return through HTTP and PostgreSQL with synthetic documents."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from zoneinfo import ZoneInfo
import base64
import importlib
import os
import unittest
from unittest.mock import patch
from uuid import uuid4

from backend.features.supplier_deal_parties.test_contract_pdf import synthetic_pdf
from . import test_invoice_line_creation_postgres as line
from . import test_settlements_postgres as base
from .test_cancellations_postgres import migration


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL opt-in')
class TestGoodsReturns(unittest.TestCase):
    sql = base.SettlementTests.sql
    create_offer = base.SettlementTests.create_offer
    check_contract = base.SettlementTests.check_contract
    raw_sources = base.SettlementTests.raw_sources
    create = base.SettlementTests.create
    pay = base.SettlementTests.pay
    snapshot = base.SettlementTests.snapshot
    operation = base.SettlementTests.operation

    @classmethod
    def setUpClass(cls):
        base.SettlementTests.setUpClass.__func__(cls)
        conn = cls.main.get_db()
        try:
            with conn, conn.cursor() as cur:
                migration(cur, '0155_supplier_goods_returns.py')
                migration(cur, '0025_warehouse_distribution.py')
                migration(cur, '0156_main_goods_returns.py')
                migration(cur, '0022_supplier_company_catalog.py')
                migration(cur, '0164_supplier_return_batches.py')
                cur.execute(importlib.import_module('migrations.versions.0117_invoice_template_owners').SCHEMA_SQL)
                from backend.features.supplier_payments.goods_return_schema import (
                    ensure_goods_return_settlement_schema)
                ensure_goods_return_settlement_schema(cur)
        finally:
            conn.close()

    def api(self,actor,method,path,data=None,**kw):
        if not getattr(self,'ten_mode',False):
            return base.SettlementTests.api(self,actor,method,path,data,**kw)
        if method=='POST' and path=='/supply-requests':
            data={**data,'items':[{**data['items'][0],'quantity':10}]}
        if method=='PUT' and data and data.get('action')=='respond':
            data=dict(data,paymentTerms='Постоплата 100%',totalPrice=1000,itemsKp=[{**data['itemsKp'][0],'quantity':10,'totalPrice':1000}])
        if method=='POST' and path.endswith('/contracts') and data:
            data=dict(data,paymentTerms='Постоплата 100%',paymentSchedule={'schemaVersion':1,'stages':[dict(title='После приёмки',percentBasisPoints=10000,event='after_acceptance',daysAfter=0)]})
            return line.InvoiceLineCreationPostgresTests.api(self,actor,method,path,data,**kw)
        return base.SettlementTests.api(self,actor,method,path,data,**kw)

    def setUp(self):
        self.ten_mode=True
        flag=patch.dict(os.environ,SUPPLIER_SETTLEMENTS_ENABLED="1",SUPPLIER_PAYMENT_SCHEDULES_ENABLED='1',SUPPLIER_PAYMENTS_ENABLED='1', SUPPLIER_PARTIAL_RECEIPTS_ENABLED='1',SUPPLIER_UNPAID_RECEIPTS_ENABLED='1', OWNED_DELIVERY_SOURCES_ENABLED='1', OWNED_DELIVERY_QUALITY_ENABLED='1',SUPPLY_CLAIMS_ENABLED='1',SUPPLY_CLAIM_FULFILMENT_ENABLED='1',SUPPLIER_INVOICE_LINE_SPECS_ENABLED='1')
        flag.start();self.addCleanup(flag.stop)
        self.request_id,self.offer_id=self.create_offer('director',2,self.fixture['project'])
        self.path=f'/supplier-offers/{self.offer_id}'
        self.api('director','PUT',self.path+'/parties',dict(buyerCompanyId=2,payerCompanyId=2,expectedVersion=0,reason='Synthetic ten-unit purchase'))
        self.check_contract('director','stranger',2,self.offer_id,self.api('director','GET',self.path+'/contract-review-context'))
        self.contract_id=self.api('supplier','GET',self.path+'/contracts')['items'][0]['id']
        self.payload=dict(invoiceNumber='TEN-'+uuid4().hex,invoiceDate='2026-12-15',amount='1000.00',vatAmount='0.00',contractVersionId=self.contract_id)
        self.invoice=self.create()['id']
        self.api('director','PUT',f'/supplier-invoices/{self.invoice}',{'status':'Утверждён'})

    def receive_ten(self):
        f=self.fixture
        def stock():
            return self.sql('SELECT COALESCE(sum(quantity),0) FROM materials WHERE company_id=2 AND project=%s AND name=%s',(f['project'],f['materialName']))[0][0]
        def balance():
            return self.sql('SELECT amount,paid_amount,amount-paid_amount FROM supplier_invoices WHERE id=%s',(self.invoice,))[0]
        initial=stock()
        originals=[]
        for quantity in (6,4):
            no='TEN-'+str(quantity)+'-'+str(self.invoice)
            did=self.api('supplier','POST',self.path+'/ship',dict(requestId=str(uuid4()),shippedQuantity=quantity,waybillNumber=no,waybillDate='2026-12-16'))['id']
            d=next(row for row in self.api('foreman','GET','/supply-deliveries') if row['id']==did)
            s,b=[d['documentParties'][party]['inn'] for party in ('supplier','buyer')]
            self.assertEqual(d['shippedQuantity'],quantity)
            text=f"""Универсальный передаточный документ Статус: 1
Счет-фактура № {no} от 16 декабря 2026 г.
Продавец Тест (2) ИНН/КПП продавца {s}
Покупатель Учебный объект (6) ИНН/КПП покупателя {b}
10а 11
К-1 1 {d['materialName']} - 796 шт {quantity} 100,00 {quantity*100},00 без акциза
без НДС без НДС {quantity*100},00 - - -
Всего к оплате {quantity*100},00 Х без НДС {quantity*100},00
Учебный экземпляр"""
            pdf=synthetic_pdf([text])
            originals.append((pdf,did,quantity))
        def check(receipt,again=False):
            pdf,did,qty=receipt
            headers={'Authorization':'Bearer '+self.main.create_auth_token(f['users']['foreman'],two_factor_passed=True),'X-Company-Id':'2'}
            up=self.client.post('/upload-photo',headers=headers,data=dict(projectId=f['projectId'],projectName=f['project'],context='warehouse-invoices'),files={'file':('upd.pdf',pdf,'application/pdf')})
            self.assertEqual(up.status_code,200,up.text)
            url=up.json()['contentUrl']
            self.assertEqual(self.client.get(url,headers=headers).content,pdf)
            with patch.object(self.main,'generate_yandex_parts',side_effect=AssertionError('not offline')) as model:
                scanned=self.api('foreman','POST','/scan-invoice',dict(companyId=2,images=[dict(mimeType='application/pdf',name='upd.pdf',data=base64.b64encode(pdf).decode())]))
                model.assert_not_called()
            parsed=scanned['data']
            self.assertEqual(parsed['totalWithVat'],100*qty)
            doc=dict(documentType='upd',waybillNumber=parsed['number'],waybillDate=parsed['date'],supplierInn=parsed['supplierInn'],buyerInn=parsed['buyerInn'],lines=[dict(materialName=r['name'],unit=r['unit'],quantity=r['quantity']) for r in parsed['items']])
            payload=dict(companyId=2,projectId=f['projectId'],project=f['project'],document=doc,originalUrls=[url])
            res=self.api('foreman','POST','/warehouse-receipts/resolve',payload)
            self.assertIn(res['status'],['match','existing_receipt'] if again else ['match'])
            if not again:
                self.assertEqual(res['lineIds'],[did])
                ok=self.api('foreman','POST','/warehouse-receipts/confirm',dict(payload,physicalReceiptConfirmed=True,actualLines=[dict(deliveryId=did,receivedQuantity=qty,qualityStatus='Принято')]))
                self.assertEqual(len(ok['receipts']),1)
            else:
                self.assertTrue(res['status']=='existing_receipt' or res.get('warehouseInvoiceIds'))
        check(originals[0]);self.assertEqual(stock()-initial,6)
        check(originals[1]);self.assertEqual(stock()-initial,10)
        state=self.sql('SELECT count(*) FROM warehouse_invoices')
        check(originals[0],True)
        self.assertEqual(stock()-initial,10)
        self.assertEqual(self.sql('SELECT count(*) FROM warehouse_invoices'),state)
        self.assertEqual(self.sql('SELECT count(*) FROM supply_claims WHERE delivery_id IN (%s,%s)',tuple(r[1] for r in originals)),[(0,)])
        self.assertEqual(balance(),(1000,0,1000))
        self.pay('500.00')
        self.assertEqual(balance(),(1000,500,500))
        self.stock = lambda: stock() - initial
        self.delivery = originals[0][1]
        self.other = originals[1][1]
        self.url = '/companies/2/supplier-returns/delivery/' + str(self.delivery)
        self.day = datetime.now(ZoneInfo('Europe/Moscow')).date().isoformat()
        self.assertEqual(self.snapshot()['remainingAmount'], '500.00')

    def form(self, number):
        return dict(requestId=str(uuid4()), documentDate=self.day, documentNumber=number, confirmed=True)

    def test_supplier_invoice_with_two_receipts(self):
        self.receive_ten()
        bill = next(r for r in self.api('supplier', 'GET', '/supplier-invoices') if r['id'] == self.invoice)
        self.assertEqual(bill['deliveryIds'], [self.delivery, self.other])
        self.assertIsNone(bill['deliveryId'])
        self.assertIsNone(bill['warehouseInvoiceId'])
        self.assertFalse(bill['warehouseInvoicePhotoUrls'])
        self.assertFalse(bill['deliveryDocumentUrl'])

    def test_two_receipts_one_return_credit_and_reversal(self):
        self.receive_ten()
        cash = self.sql('SELECT id,amount FROM project_payments ORDER BY id')
        card = self.api('foreman','GET',self.url)
        self.assertTrue(card['canReturn'])
        self.assertFalse(card['canAdjust'])
        self.assertEqual(float(card['available']), 6)
        handover = dict(self.form('В-1'), quantity='2', expectedReturned=card['returned'],
                        warehouseInvoiceId=card['warehouseInvoiceId'])
        self.api('foreman','POST',self.url,dict(handover,confirmed=False),expected=400)
        self.api('foreman','POST',self.url,dict(handover,quantity='7'),expected=409)
        self.api('accountant','POST',self.url,handover,expected=403)
        self.assertEqual(self.stock(),10)
        receipt = self.api('foreman','POST',self.url,handover)
        self.assertEqual(self.api('foreman','POST',self.url,handover),receipt)
        self.assertEqual(self.stock(),8)
        self.assertEqual(self.snapshot()['remainingAmount'],'500.00')
        self.api('foreman','POST',self.url,dict(handover,requestId=str(uuid4()),documentNumber='В-2'),expected=409)
        pending = self.api('foreman','GET',self.url)
        self.assertNotIn('amount',pending['items'][0])
        self.assertFalse(pending['items'][0]['adjusted'])
        self.assertEqual(float(pending['available']),4)
        def delivery_for(actor):
            return next(d for d in self.api(actor,'GET','/supply-deliveries') if d['id']==self.delivery)
        self.assertEqual(delivery_for('accountant')['pendingReturns'],1)
        self.assertNotIn('pendingReturns',delivery_for('supplier'))
        self.assertEqual(delivery_for('supplier')['returnedToSupplierQuantity'],2)
        credit = f"/companies/2/supplier-returns/{receipt['id']}/credit"
        note = self.form('К-1')
        self.api('foreman','POST',credit,note,expected=403)
        self.api('accountant','POST',credit,dict(note,amount='900'),expected=400)
        self.api('accountant','POST',credit,dict(note,confirmed=False),expected=400)
        self.assertEqual(self.snapshot()['remainingAmount'],'500.00')
        card = self.api('accountant','GET',self.url)
        self.assertTrue(card['canAdjust'])
        self.assertFalse(card['canReturn'])
        self.assertEqual(card['items'][0]['amount'],'200.00')
        result = self.api('accountant','POST',credit,note)
        self.assertTrue(result['nonCash'])
        self.assertEqual(self.api('accountant','POST',credit,note),result)
        self.api('director','POST',credit,self.form('К-2'),expected=409)
        self.assertEqual(self.stock(),8)
        detail = self.snapshot()
        self.assertEqual([detail[k] for k in ('paidAmount','creditAmount','effectiveAmount','remainingAmount')],
                         ['500.00','200.00','800.00','300.00'])
        self.assertTrue(self.api('director','GET',self.url)['items'][0]['adjusted'])
        self.assertEqual(delivery_for('accountant')['pendingReturns'],0)
        self.assertEqual(delivery_for('supplier')['returnedToSupplierQuantity'],2)
        self.operation('reversal', original=result['operationId'])
        self.assertEqual(delivery_for('accountant')['pendingReturns'],1)
        self.assertEqual(self.snapshot()['remainingAmount'],'500.00')
        self.assertFalse(self.api('director','GET',self.url)['items'][0]['adjusted'])
        self.api('accountant','POST',credit,note,expected=409)
        self.api('director','POST',credit,self.form('К-2'))
        self.assertEqual(self.snapshot()['remainingAmount'],'300.00')
        self.assertEqual(self.stock(),8)
        self.assertEqual(cash,self.sql('SELECT id,amount FROM project_payments ORDER BY id'))
        self.assertEqual(self.sql("SELECT quantity, source_invoice_id FROM warehouse_history WHERE source_type='supplier_return' AND source_id=%s",(receipt['id'],)),[(2,card['warehouseInvoiceId'])])

        # The other four units are physically present but belong to a different waybill.
        f = self.fixture
        issue = dict(companyId=2,projectName=f['project'],fromLocation=f['project'],projectId=f['projectId'],
                     materialName=f['materialName'],unit='шт',workPackage=f['workPackage'],quantity=5,
                     toPersonRole='мастер',toPerson='Тестовый мастер',invoiceId=card['warehouseInvoiceId'],
                     invoiceLineIndex=0)
        failure = self.api('foreman','POST','/material-transfers',issue,expected=409)
        self.assertIn('после возврата',failure['detail'])
        self.assertEqual(self.stock(),8)

    def test_retries_parallel_handover_and_overpayment(self):
        self.receive_ten()
        self.api('stranger','GET',self.url,expected=403)
        self.api('supplier','GET',self.url,expected=403)
        card = self.api('director','GET',self.url)
        data = dict(self.form('В-2'), quantity='1,25', expectedReturned=card['returned'],
                    warehouseInvoiceId=card['warehouseInvoiceId'])
        self.api('foreman','POST',self.url,dict(data,quantity='0'),expected=400)
        self.api('foreman','POST',self.url,dict(data,warehouseInvoiceId=999999),expected=409)
        self.api('foreman','POST',self.url,dict(data,documentDate='2099-01-01'),expected=400)
        with ThreadPoolExecutor(2) as pool:
            first, again = list(pool.map(lambda _: self.api('director','POST',self.url,data), range(2)))
        self.assertEqual(first,again)
        self.assertEqual(self.stock(),8.75)
        credit = f"/companies/2/supplier-returns/{first['id']}/credit"
        note = self.form('К-3')
        with patch.dict(os.environ,SUPPLIER_SETTLEMENTS_ENABLED='0'):
            self.api('accountant','POST',credit,note,expected=409)
            self.assertFalse(self.api('accountant','GET',self.url)['canAdjust'])
        self.assertEqual(self.snapshot()['remainingAmount'],'500.00')
        self.pay('500.00')
        with ThreadPoolExecutor(2) as pool:
            a, b = list(pool.map(lambda _: self.api('accountant','POST',credit,note),range(2)))
        self.assertEqual(a,b)
        self.assertEqual(self.snapshot()['overpaidAmount'],'125.00')
        self.assertEqual(self.snapshot()['paidAmount'],'1000.00')
        self.assertEqual(self.snapshot()['remainingAmount'],'0.00')
        self.assertEqual(self.stock(),8.75)
        next_return = dict(data,requestId=str(uuid4()),documentNumber='В-3',quantity='4.75',expectedReturned='1.25')
        other = self.api('director','POST',self.url,next_return)
        self.api('accountant','POST',f"/companies/2/supplier-returns/{other['id']}/credit",self.form('К-3'),expected=409)
        self.assertEqual(self.snapshot()['overpaidAmount'],'125.00')
        self.assertEqual(self.stock(),4)

    def test_return_requires_exact_receipt_and_cash_refund_does_not_move_stock(self):
        self.receive_ten()
        self.pay('500.00')
        card = self.api('foreman', 'GET', self.url)
        other = self.api('foreman', 'GET', self.url.rsplit('/', 1)[0] + '/' + str(self.other))
        wrong = dict(self.form('В-87'), quantity='1.25', expectedReturned=card['returned'],
                     warehouseInvoiceId=other['warehouseInvoiceId'])
        self.api('foreman', 'POST', self.url, wrong, expected=409)
        self.assertEqual(self.stock(), 10)
        handover = dict(wrong, warehouseInvoiceId=card['warehouseInvoiceId'])
        receipt = self.api('foreman', 'POST', self.url, handover)
        self.assertEqual(self.stock(), 8.75)
        self.assertEqual(self.snapshot()['overpaidAmount'], '0.00')
        self.api('accountant', 'POST', f"/companies/2/supplier-returns/{receipt['id']}/credit",
                 self.form('К-87'))

        def reconcile(paid, overpaid):
            state = self.snapshot()
            self.assertEqual((state['effectiveAmount'], state['paidAmount'],
                              state['remainingAmount'], state['overpaidAmount']),
                             ('875.00', paid, '0.00', overpaid))
            self.assertEqual(self.stock(), 8.75)

        def refund(amount):
            body = dict(requestId=str(uuid4()), documentKind='invoice', documentId=self.invoice,
                        kind='refund', paidAt=self.day, reason='Учебная выписка', amount=amount)
            saved = self.operation('refund', body=body)[0]
            self.assertEqual(self.operation('refund', body=body)[0], saved)
            return saved['operationId']

        reconcile('1000.00', '125.00')
        partial = refund('60.00')
        reconcile('940.00', '65.00')
        self.operation('reversal', original=partial)
        reconcile('1000.00', '125.00')
        refund('125.00')
        reconcile('875.00', '0.00')

    def test_signed_issue_and_worker_return_restore_only_the_original_source(self):
        from psycopg2.extras import Json, RealDictCursor
        from ..material_traceability.test_transfer_workflow_postgres import TransferWorkflowPostgresTests
        self.receive_ten()
        self.fixture = dict(self.fixture, users=dict(self.fixture['users']))
        self.f = f = self.fixture
        uid = self.sql("""INSERT INTO users(name,email,password,role,active,company_id,
            assigned_projects,assigned_packages) VALUES(%s,%s,%s,'мастер',TRUE,2,%s,%s) RETURNING id""",
            ('QA мастер',uuid4().hex+'@supply-chain.invalid',
             f['users']['foreman']['password'], Json([f['project']]), Json(['Основная'])))[0][0]
        self.sql("""INSERT INTO user_company_roles(user_id,company_id,platform_account_id,
            role,assigned_projects,assigned_packages,active,is_default)
            VALUES(%s,2,1,'мастер',%s,%s,TRUE,TRUE)""",
            (uid, Json([f['project']]), Json(['Основная'])))
        conn = self.main.get_db()
        try:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute('SELECT * FROM users WHERE id=%s', (uid,))
                f['users']['worker'] = dict(cur.fetchone())
        finally:
            conn.close()
        def check(label,stock,expected):
            card=self.api('foreman','GET',self.url)
            other=self.api('foreman','GET','/companies/2/supplier-returns/delivery/'+str(self.other))
            self.assertEqual(self.snapshot()['remainingAmount'], '300.00' if label == 'after credit' else '500.00')
            self.assertEqual(self.stock(),stock)
            self.assertEqual(float(card['available']), expected)
            self.assertEqual(float(other['available']),4)
            return card
        card=check('received',10,6)
        def issue(qty,expected=200):
            return self.api('foreman','POST','/material-transfers',TransferWorkflowPostgresTests.payload(self,qty, invoiceId=card['warehouseInvoiceId'],invoiceLineIndex=0), expected=expected)
        ident=issue(3)['id']
        self.api('worker','PUT',f'/material-transfers/{ident}/sign',{})
        check('issued',7,3)
        data=dict(self.form('В-42'),quantity=4,expectedReturned=0,warehouseInvoiceId=card['warehouseInvoiceId'])
        self.api('foreman','POST',self.url,data,expected=409)
        ground=self.api('foreman','POST',self.url,dict(data,quantity=2))
        check('returned to supplier',5,1)
        issue(2,409)
        self.api('worker','POST','/material-transfers/return',TransferWorkflowPostgresTests.payload(self,1))
        check('restored by worker',6,2)
        self.api('accountant','POST',f"/companies/2/supplier-returns/{ground['id']}/credit",self.form('К-42'))
        check('after credit',6,2)
        issue(3,409)
        self.api('foreman','POST',self.url,dict(data,requestId=str(uuid4()),documentNumber='В-43',
                                               quantity=2,expectedReturned=2))
        check('after credit',4,0)

    def test_customer_sees_own_advance_but_not_supplier_payment_or_adjustment(self):
        from ..customer_cabinet.test_authenticated_records_postgres import AuthenticatedCustomerRecordTest
        from psycopg2.extras import Json, RealDictCursor

        # The fixture pays the supplier 500 with a free-form note, then the same
        # project receives 50 from the customer. Only the second is an inflow.
        self.receive_ten()
        f=self.fixture
        uid = self.sql("""INSERT INTO users(name,email,password,role,active,company_id,project_id,project_name,
            assigned_projects,assigned_packages) VALUES(%s,%s,%s,'заказчик',TRUE,2,%s,%s,%s,%s) RETURNING id""",
            ('QA Заказчик',uuid4().hex+'@supply-chain.invalid',f['users']['foreman']['password'],f['projectId'],f['project'],Json([f['project']]),Json(['Основная'])))[0][0]
        self.sql("""INSERT INTO user_company_roles(user_id,company_id,platform_account_id,role,assigned_projects,assigned_packages,active,is_default)
            VALUES(%s,2,1,'заказчик',%s,%s,TRUE,TRUE)""",(uid, Json([f['project']]), Json(['Основная'])))
        conn = self.main.get_db()
        try:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute('SELECT * FROM users WHERE id=%s', (uid,))
                customer = dict(cur.fetchone())
        finally:
            conn.close()
        def public():
            rows = AuthenticatedCustomerRecordTest.api(self,customer,'GET','/project-payments/customer-visible')
            return [(v['id'],v['amount']) for v in rows if v['projectId']==f['projectId']]

        before = public()
        self.assertFalse(before)
        advance = self.api('accountant','POST','/project-payments',dict(
            companyId=2,projectId=f['projectId'],projectName=f['project'],date='2026-12-16',
            amount=50,note='Аванс QA'))['id']
        self.assertEqual(public(),[(advance,50)])
        card = self.api('director','GET',self.url)
        handover = dict(self.form('В-44'),quantity=2,expectedReturned=0,warehouseInvoiceId=card['warehouseInvoiceId'])
        receipt = self.api('foreman','POST',self.url,handover)
        credit = f"/companies/2/supplier-returns/{receipt['id']}/credit"
        self.api('accountant','POST',credit,self.form('К-44'))
        self.assertEqual(self.snapshot()['remainingAmount'],'300.00')
        self.assertEqual(public(),[(advance,50)])
        self.api('director','DELETE',f'/project-payments/{advance}')
        self.assertEqual(public(),[])

    def main_receipt(self, quantities, material=None):
        from .test_accounting_sync_guards_postgres import AccountingSyncGuardTests
        AccountingSyncGuardTests.setUp(self)
        self.day = datetime.now(ZoneInfo('Europe/Moscow')).date().isoformat()
        self.material = material or self.material
        payload = AccountingSyncGuardTests.payload(self)
        payload['items'] = [dict(payload['items'][0], quantity=q, name=self.material if n==0 else self.material+str(n))
                            for n,q in enumerate(quantities)]
        receipt = self.api('director','POST','/warehouse-invoices',payload)
        self.receipt = receipt['id']
        self.main_invoice = receipt['supplierInvoiceId']
        self.main_path = f'/companies/2/supplier-returns/main/{self.receipt}/'
        self.lots = self.sql("""SELECT id FROM warehouse_receipt_lots WHERE company_id=2
            AND warehouse_invoice_id=%s ORDER BY invoice_line_index""", (self.receipt,))

    def main_stock(self):
        stock = self.sql("SELECT quantity FROM warehouse_main WHERE company_id=2 AND name=%s",(self.material,))
        project = self.sql("SELECT COALESCE(sum(quantity),0) FROM materials WHERE company_id=2 AND name=%s",
                           (self.material,))[0][0]
        lots = self.sql("""SELECT available_quantity FROM warehouse_receipt_lots WHERE company_id=2
            AND warehouse_invoice_id=%s ORDER BY invoice_line_index""", (self.receipt,))
        return (stock[0][0],project,*(r[0] for r in lots))

    def test_main_receipt_distribution_handover_and_confirmed_credit(self):
        self.main_receipt([10])
        # A previously paid 500 rubles in both snapshots of the same main-warehouse document.
        self.sql("UPDATE supplier_invoices SET paid_amount=500,status='Частично оплачен' WHERE id=%s",(self.main_invoice,))
        self.sql("UPDATE warehouse_invoices SET paid_amount=500,accounting_status='Частично оплачена' WHERE id=%s",(self.receipt,))
        def debt():
            inv = next(i for i in self.api('accountant','GET','/supplier-invoices') if i['id']==self.main_invoice)
            self.assertEqual((inv['amount'],inv['paidAmount']),(1000,500))
            return inv.get('remainingAmount',inv['amount']-inv['paidAmount'])
        def distribute(qty, expected=200):
            payload = dict(companyId=2, requestId=str(uuid4()),reason='Учебная выдача',
                           rows=[dict(lotId=self.lots[0][0],projectId=self.fixture['projectId'],quantity=qty)])
            with patch.dict(os.environ,WAREHOUSE_DISTRIBUTION_ENABLED='1'):
                return self.api('director','POST','/warehouse-distributions',payload,expected=expected)
        cash = self.sql('SELECT id,amount FROM project_payments ORDER BY id')
        self.assertEqual(debt(),500)
        self.assertEqual(self.main_stock(),(10,0,10))
        distribute(4)
        path = self.main_path+'0'
        self.api('foreman','GET',path,expected=403)
        self.api('supplier','GET',path,expected=403)
        self.api('director','GET',self.main_path+'1',expected=404)
        card = self.api('director','GET',path)
        self.assertEqual(float(card['available']),6)
        command = dict(self.form('В-05'),lotId=card['lotId'],quantity='2',expectedReturned=card['returned'],warehouseInvoiceId=self.receipt)
        self.api('accountant','POST',path,command,expected=403)
        self.api('director','POST',path,dict(command,quantity='6.0001'),expected=409)
        self.api('director','POST',path,dict(command,lotId=card['lotId']+1),expected=409)
        self.api('stranger','GET',path,expected=403)
        self.api('director','POST',path,dict(command,confirmed=False),expected=400)
        self.api('director','POST',path,dict(command,warehouseInvoiceId=self.receipt+1),expected=409)
        self.assertEqual(self.main_stock(),(6,4,6))
        posted = self.api('director','POST',path,command)
        self.assertEqual(self.api('director','POST',path,command),posted)
        self.assertEqual(self.main_stock(),(4,4,4))
        self.assertEqual(debt(),500)
        distribute(5,409)
        self.assertEqual(self.sql("""SELECT source_invoice_id,source_invoice_line_index,quantity,project
            FROM warehouse_history WHERE company_id=2 AND source_type='supplier_main_return' AND source_id=%s""",
            (posted['id'],)),[(self.receipt,0,2,'Основной склад')])
        self.assertEqual(self.sql("""SELECT quantity FROM warehouse_lot_movements WHERE company_id=2
            AND lot_id=%s AND operation_type='supplier_return'""", self.lots[0]),[(2,)])
        pending = self.api('accountant','GET',path)
        self.assertEqual(float(pending['available']),4)
        self.assertFalse(pending['canReturn'])
        def lines():
            invoices = self.api('accountant','GET','/warehouse-invoices')
            return next(i['mainReturnLines'] for i in invoices if i['id']==self.receipt)
        self.assertEqual(lines(),[dict(index=0,name=self.material,unit='шт',pending=1)])
        self.assertEqual(pending['items'][0]['amount'],'200.00')
        self.assertFalse(pending['items'][0]['adjusted'])
        url = path+'/'+str(posted['id'])+'/credit'
        note = self.form('К-51')
        self.api('foreman','POST',url,note,expected=403)
        self.api('accountant','POST',url,dict(note,amount='700'),expected=400)
        self.api('accountant','POST',url,dict(note,confirmed=False),expected=400)
        with patch.dict(os.environ,SUPPLIER_SETTLEMENTS_ENABLED='0'):
            self.api('accountant','POST',url,note,expected=409)
        self.assertEqual(debt(),500)
        result = self.api('accountant','POST',url,note)
        self.assertTrue(result['nonCash'])
        self.assertEqual(self.api('accountant','POST',url,note),result)
        self.api('director','POST',url,self.form('К-52'),expected=409)
        self.assertTrue(self.api('director','GET',path)['items'][0]['adjusted'])
        self.assertEqual(debt(),300)
        self.assertEqual(lines()[0]["pending"],0)
        self.assertEqual(self.main_stock(),(4,4,4))
        self.assertEqual(self.sql('SELECT id,amount FROM project_payments ORDER BY id'),cash)

    def test_main_same_name_lines_do_not_share_reissue_or_credit(self):
        self.main_receipt([3])
        first, prior, prior_lot = self.main_path+'0', self.receipt, self.lots[0][0]
        self.main_receipt([7],self.material)
        second = self.main_path+'0'
        self.assertEqual(self.main_stock(),(10,0,7))
        command = dict(self.form('В-17'),lotId=self.lots[0][0],quantity='3.25',expectedReturned='0',warehouseInvoiceId=self.receipt)
        self.api('director','POST',first,dict(command,warehouseInvoiceId=prior,lotId=prior_lot),expected=409)
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _:self.api('director','POST',second,command),range(2)))
        self.assertEqual(results[0],results[1])
        self.assertEqual(self.main_stock(),(6.75,0,3.75))
        self.api('director','POST',second,dict(command,**self.form('В-18')),expected=409)
        self.assertEqual(float(self.api('director','GET',first)['available']),3)
        self.assertEqual(float(self.api('director','GET',second)['available']),3.75)
        suffix = f"/{results[0]['id']}/credit"
        self.api('accountant','POST',first+suffix,self.form('К-17'),expected=404)
        self.assertEqual(self.api('accountant','POST',second+suffix,self.form('К-17'))['amount'],'325.00')
        self.assertEqual(self.main_stock(),(6.75,0,3.75))

    def test_main_multiline_uses_stored_index_and_line_amount(self):
        self.main_receipt([3,7])
        second = self.main_path+'1'
        card = self.api('director','GET',second)
        self.assertEqual(card['material'],self.material+'1')
        command = dict(self.form('В-21'),lotId=card['lotId'],quantity='1.25',expectedReturned=card['returned'],warehouseInvoiceId=self.receipt)
        result = self.api('director','POST',second,command)
        self.assertEqual(self.main_stock(),(3,0,3,5.75))
        self.assertEqual(self.api('accountant','GET',second)['items'][0]['amount'],'125.00')
        self.assertEqual(self.sql('''SELECT source_invoice_id,source_invoice_line_index,quantity FROM warehouse_history
            WHERE company_id=2 AND source_type='supplier_main_return' AND source_id=%s''',(result['id'],)),[(self.receipt,1,1.25)])

    def test_warehouse_roles_see_and_return_multiple_receipts_and_delivery_atomically(self):
        from ..company_context.test_december_boundaries_postgres import CompanyBoundaries
        self.receive_ten()
        self.main_receipt([3, 7])
        first = self.receipt
        self.main_receipt([4], self.material)
        second = self.receipt
        path = '/companies/2/supplier-returns/batch'
        for role in ('кладовщик', 'зам_директора'):
            CompanyBoundaries.add_role(self, role)
            invoices = {i['id']: i for i in self.api(role, 'GET', '/warehouse-invoices')}
            self.assertEqual([r['index'] for r in invoices[first]['mainReturnLines']], [0, 1])
            self.assertEqual(invoices[second]['mainReturnLines'][0]['name'], self.material)
            if role == 'кладовщик':
                self.assertNotIn('totalWithVat', invoices[first])
                self.assertNotIn('price', invoices[first]['items'][0])
            delivery = next(d for d in self.api(role, 'GET', '/supply-deliveries') if d['id'] == self.delivery)
            self.assertTrue(delivery['goodsReturnAvailable'])
            rows = []
            for receipt, index in ((first, 0), (first, 1), (second, 0)):
                card = self.api(role, 'GET', f'/companies/2/supplier-returns/main/{receipt}/{index}')
                self.assertTrue(card['canReturn'])
                self.assertFalse(card['canAdjust'])
                rows.append(dict(warehouseInvoiceId=receipt, lineIndex=index, lotId=card['lotId'],
                                 quantity='1', expectedReturned=card['returned']))
            card = self.api(role, 'GET', self.url)
            rows.append(dict(deliveryId=self.delivery, warehouseInvoiceId=card['warehouseInvoiceId'],
                             quantity='1', expectedReturned=card['returned']))
            body = dict(self.form('Акт-' + role), rows=rows, supplierId=self.supplier)
            before = self.main_stock()
            self.api('foreman', 'POST', path, body, expected=403)
            self.api('stranger', 'POST', path, body, expected=403)
            self.api(role, 'POST', path, dict(body, rows=rows + rows[:1]), expected=400)
            self.api(role, 'POST', path, dict(body, supplierId=self.supplier+1000), expected=409)
            self.api(role, 'POST', path, dict(body, rows=rows[:-1]+[dict(rows[-1], quantity='99')]), expected=409)
            self.assertEqual(self.main_stock(), before)
            result = self.api(role, 'POST', path, body)
            self.assertEqual(len(result['items']), 4)
            self.assertEqual(self.api(role, 'POST', path, body), result)
            self.assertEqual(self.main_stock()[0], before[0] - 2)
            self.assertEqual(self.snapshot()['remainingAmount'], '500.00')

    def test_stock_only_receipt_requires_owned_recipient_and_never_posts_money(self):
        from ..company_context.test_december_boundaries_postgres import CompanyBoundaries
        from ..warehouse_receipts.test_inventory_admission_postgres import InventoryAdmissionPostgresTests
        payload = InventoryAdmissionPostgresTests.act_payload(self)
        receipt = self.api('director', 'POST', '/warehouse-invoices', payload)['id']
        self.sql("UPDATE warehouse_invoices SET number='QA-ПРИХ-1' WHERE id=%s", (receipt,))
        path = '/companies/2/supplier-returns/batch'
        self.day = datetime.now(ZoneInfo('Europe/Moscow')).date().isoformat()
        financial = base.SettlementTests.financial_state(self)
        foreign = self.sql("INSERT INTO suppliers(name) VALUES ('Other company') RETURNING id")[0][0]
        self.sql("""INSERT INTO company_supplier_links(company_id,supplier_id,platform_account_id)
                    SELECT id,%s,platform_account_id FROM companies WHERE id=3""", (foreign,))
        def invoice(role):
            return next(i for i in self.api(role, 'GET', '/warehouse-invoices') if i['id'] == receipt)
        for n, role in enumerate(('кладовщик', 'зам_директора')):
            CompanyBoundaries.add_role(self, role)
            doc = invoice(role)
            self.assertNotIn('mainReturnLines', doc)
            self.assertIsNone(doc['supplierId'])
            self.assertEqual(doc['number'], 'QA-ПРИХ-1')
            line, = doc['stockReturnLines']
            self.assertEqual(float(line['available']), 2 - n)
            self.assertNotIn('price', line)
            supplier = next(s for s in self.api(role, 'GET', '/suppliers') if s['id'] == self.fixture['supplierId'])
            item = dict(warehouseInvoiceId=receipt, lineIndex=0, lotId=line['lotId'], stockOnly=True,
                        quantity='1', expectedReturned=line['returned'])
            body = dict(self.form('СКЛАД-' + role), rows=[item], supplierId=supplier['id'])
            self.api(role,'POST',path,dict(body,supplierId=None),expected=400)
            self.api(role,'POST',path,dict(body,supplierId=foreign),expected=409)
            self.api(role,'POST',path,dict(body,confirmed=False),expected=400)
            self.api(role,'POST',path,dict(body,rows=[dict(item,lotId=line['lotId']+1)]),expected=409)
            self.api('accountant','POST',path,body,expected=403)
            result = self.api(role,'POST',path,body)
            self.assertEqual(result, self.api(role,'POST',path,body))
            self.api(role,'POST',path,dict(body,documentNumber='ДРУГОЙ'),expected=409)
            self.assertEqual(self.sql('SELECT quantity FROM warehouse_main WHERE company_id=2 AND name=%s',
                                      (line['name'],)), [(1-n,)])
        self.assertNotIn('stockReturnLines', invoice('кладовщик'))
        self.assertEqual(base.SettlementTests.financial_state(self), financial)
        self.assertEqual(self.sql("""SELECT count(*) FROM warehouse_history WHERE company_id=2
            AND source_invoice_id=%s AND source_invoice_line_index=0 AND source_type='supplier_stock_return'""",
            (receipt,)), [(2,)])

    def test_handover_reduces_stock_before_cash_and_replacement_does_not_double_debt(self):
        self.receive_ten()
        card = self.api('foreman', 'GET', self.url)
        handover = dict(self.form('В-68'), quantity='2', expectedReturned=card['returned'],
                        warehouseInvoiceId=card['warehouseInvoiceId'])
        receipt = self.api('foreman', 'POST', self.url, handover)
        self.assertEqual(self.stock(), 8)
        pending = self.api('accountant', 'GET', self.url)
        item = pending['items'][0]
        self.assertEqual(item['goodsMovement'], 'handed')
        self.assertTrue(item['stockReduced'])
        self.assertEqual(item['settlementStatus'], 'pending')
        self.assertEqual(self.snapshot()['remainingAmount'], '500.00')
        settle = f"/companies/2/supplier-returns/{receipt['id']}/settlement"
        self.api('foreman', 'POST', settle, dict(self.form('З-1'), kind='replace'), expected=403)
        self.api('accountant', 'POST', settle, dict(self.form('З-1'), kind='refund'), expected=409)
        replace = dict(self.form('З-1'), kind='replace')
        decided = self.api('accountant', 'POST', settle, replace)
        self.assertEqual(decided['status'], 'awaiting_replacement')
        self.assertTrue(decided['stockUnchanged'])
        self.assertEqual(self.api('accountant', 'POST', settle, replace)['status'], 'awaiting_replacement')
        self.assertEqual(self.stock(), 8)
        self.assertEqual(self.snapshot()['remainingAmount'], '500.00')
        self.api('accountant', 'POST', f"/companies/2/supplier-returns/{receipt['id']}/credit",
                 self.form('К-68'), expected=409)
        receive = dict(self.form('ЗП-1'), kind='replace_receive')
        self.api('accountant', 'POST', settle, receive, expected=403)
        received = self.api('foreman', 'POST', settle, receive)
        self.assertEqual(received['status'], 'replaced')
        self.assertEqual(self.api('foreman', 'POST', settle, receive)['status'], 'replaced')
        self.assertEqual(self.stock(), 10)
        self.assertEqual(self.snapshot()['remainingAmount'], '500.00')
        self.assertEqual(self.sql('SELECT count(*) FROM supplier_invoices WHERE id=%s', (self.invoice,)), [(1,)])
        closed = self.api('director', 'GET', self.url)['items'][0]
        self.assertEqual(closed['settlementStatus'], 'replaced')
        self.assertTrue(closed['stockReduced'])

        self.pay('500.00')
        other = self.api('foreman', 'GET', self.url.rsplit('/', 1)[0] + '/' + str(self.other))
        second = self.api('foreman', 'POST', '/companies/2/supplier-returns/delivery/' + str(self.other),
                          dict(self.form('В-69'), quantity='2', expectedReturned=other['returned'],
                               warehouseInvoiceId=other['warehouseInvoiceId']))
        self.assertEqual(self.stock(), 8)
        cash = f"/companies/2/supplier-returns/{second['id']}/settlement"
        asked = self.api('accountant', 'POST', cash, dict(self.form('Д-1'), kind='refund'))
        self.assertEqual(asked['status'], 'awaiting_cash')
        self.assertEqual(self.stock(), 8)
        self.assertEqual(self.snapshot()['overpaidAmount'], '200.00')
        cash_note = dict(self.form('Д-2'), kind='refund_cash')
        paid = self.api('accountant', 'POST', cash, cash_note)
        self.assertEqual(paid['status'], 'refunded')
        self.assertEqual(self.api('accountant', 'POST', cash, cash_note)['status'], 'refunded')
        self.api('director', 'POST', cash, dict(self.form('Д-3'), kind='refund_cash'), expected=409)
        self.assertEqual(self.stock(), 8)
        self.assertEqual(self.snapshot()['overpaidAmount'], '0.00')
        self.assertEqual(self.api('director', 'GET',
                                  '/companies/2/supplier-returns/delivery/' + str(self.other))['items'][0]['settlementStatus'],
                         'refunded')

    def test_replacement_restores_receipt_availability_for_warehouse_users(self):
        from ..material_traceability.test_transfer_workflow_postgres import TransferWorkflowPostgresTests
        self.receive_ten()
        card = self.api('foreman', 'GET', self.url)
        receipt = self.api('foreman', 'POST', self.url, dict(
            self.form('В-70'), quantity='2', expectedReturned=card['returned'],
            warehouseInvoiceId=card['warehouseInvoiceId']))
        warehouse = self.api('foreman', 'GET', self.url)
        self.assertNotIn('amount', warehouse['items'][0])
        settle = f"/companies/2/supplier-returns/{receipt['id']}/settlement"
        self.api('accountant', 'POST', settle, dict(self.form('З-70'), kind='replace'))
        received = self.api('foreman', 'POST', settle, dict(self.form('ЗП-70'), kind='replace_receive'))
        self.assertEqual(received['status'], 'replaced')
        restored = self.api('foreman', 'GET', self.url)
        self.assertEqual(float(restored['available']), 6)
        self.assertEqual(float(restored['returned']), 0)
        self.assertEqual(self.stock(), 10)
        supplier_delivery = next(d for d in self.api('supplier', 'GET', '/supply-deliveries') if d['id'] == self.delivery)
        self.assertEqual(supplier_delivery['returnedToSupplierQuantity'], 2)
        self.assertEqual(supplier_delivery['replacedToSupplierQuantity'], 2)
        f = self.fixture
        issue = dict(companyId=2, projectName=f['project'], fromLocation=f['project'], projectId=f['projectId'],
                     materialName=f['materialName'], unit='шт', workPackage=f['workPackage'], quantity=7,
                     toPersonRole='мастер', toPerson='Тестовый мастер', invoiceId=card['warehouseInvoiceId'],
                     invoiceLineIndex=0)
        failure = self.api('foreman', 'POST', '/material-transfers', issue, expected=409)
        self.assertIn('после возврата', failure['detail'])
        issue['quantity'] = 2
        allowed = self.api('foreman', 'POST', '/material-transfers', issue, expected=400)
        self.assertNotIn('после возврата', allowed['detail'])

    def test_reversed_credit_reopens_settlement_actions(self):
        self.receive_ten()
        card = self.api('foreman', 'GET', self.url)
        receipt = self.api('foreman', 'POST', self.url, dict(
            self.form('В-71'), quantity='2', expectedReturned=card['returned'],
            warehouseInvoiceId=card['warehouseInvoiceId']))
        credit = f"/companies/2/supplier-returns/{receipt['id']}/credit"
        result = self.api('accountant', 'POST', credit, self.form('К-71'))
        credited = self.api('director', 'GET', self.url)['items'][0]
        self.assertTrue(credited['adjusted'])
        self.assertEqual(credited['settlementStatus'], 'credited')
        self.assertTrue(credited['settled'])
        self.operation('reversal', original=result['operationId'])
        reopened = self.api('director', 'GET', self.url)['items'][0]
        self.assertFalse(reopened['adjusted'])
        self.assertEqual(reopened['settlementStatus'], 'pending')
        self.assertFalse(reopened['settled'])
        self.api('accountant', 'POST', credit, self.form('К-72'))
        self.assertEqual(self.snapshot()['remainingAmount'], '300.00')
        self.assertEqual(self.stock(), 8)

    def test_replacement_confirmation_keeps_decision_document_and_chronology(self):
        self.receive_ten()
        card = self.api('foreman', 'GET', self.url)
        receipt = self.api('foreman', 'POST', self.url, dict(
            self.form('В-ХР'), quantity='2', expectedReturned=card['returned'],
            warehouseInvoiceId=card['warehouseInvoiceId']))
        self.sql("UPDATE supplier_goods_returns SET handed_on='2026-04-01' WHERE id=%s AND company_id=2",
                 (receipt['id'],))
        settle = f"/companies/2/supplier-returns/{receipt['id']}/settlement"
        self.api('accountant', 'POST', settle, dict(
            self.form('З-РАНО'), documentDate='2026-03-31', kind='replace'), expected=400)
        decided = self.api('accountant', 'POST', settle, dict(
            self.form('ДОК-А'), documentDate='2026-04-10', kind='replace'))
        self.assertEqual(decided['status'], 'awaiting_replacement')
        early = self.api('foreman', 'POST', settle, dict(
            self.form('ДОК-Б'), documentDate='2026-04-05', kind='replace_receive'), expected=400)
        self.assertIn('раньше решения', early['detail'])
        pending = self.api('director', 'GET', self.url)['items'][0]
        self.assertEqual(pending['settlementStatus'], 'awaiting_replacement')
        self.assertEqual(pending['settlementDocument'], 'ДОК-А')
        self.assertEqual(pending['settlementDocumentDate'], '2026-04-10')
        self.assertNotIn('confirmationDocument', pending)
        rejected = self.sql("""SELECT status, document_number, document_date::text,
                confirmation_document_number, confirmation_document_date
            FROM supplier_goods_return_settlements
            WHERE company_id=2 AND source_kind='delivery' AND return_id=%s""", (receipt['id'],))[0]
        self.assertEqual(rejected, ('awaiting_replacement', 'ДОК-А', '2026-04-10', None, None))
        self.assertEqual(self.stock(), 8)
        receive = dict(self.form('ДОК-Б'), documentDate='2026-04-12', kind='replace_receive')
        received = self.api('foreman', 'POST', settle, receive)
        self.assertEqual(received['status'], 'replaced')
        self.assertEqual(self.api('foreman', 'POST', settle, receive)['status'], 'replaced')
        closed = self.api('director', 'GET', self.url)['items'][0]
        self.assertEqual(closed['settlementStatus'], 'replaced')
        self.assertEqual(closed['settlementDocument'], 'ДОК-А')
        self.assertEqual(closed['settlementDocumentDate'], '2026-04-10')
        self.assertEqual(closed['confirmationDocument'], 'ДОК-Б')
        self.assertEqual(closed['confirmationDocumentDate'], '2026-04-12')
        saved = self.sql("""SELECT document_number, document_date::text, confirmation_document_number,
                confirmation_document_date::text FROM supplier_goods_return_settlements
            WHERE company_id=2 AND source_kind='delivery' AND return_id=%s""", (receipt['id'],))[0]
        self.assertEqual(saved, ('ДОК-А', '2026-04-10', 'ДОК-Б', '2026-04-12'))
        self.assertEqual(self.stock(), 10)

        other = self.api('foreman', 'GET', '/companies/2/supplier-returns/delivery/' + str(self.other))
        second = self.api('foreman', 'POST', '/companies/2/supplier-returns/delivery/' + str(self.other), dict(
            self.form('В-ХР2'), quantity='2', expectedReturned=other['returned'],
            warehouseInvoiceId=other['warehouseInvoiceId']))
        self.sql("UPDATE supplier_goods_returns SET handed_on='2026-04-01' WHERE id=%s AND company_id=2",
                 (second['id'],))
        self.pay('500.00')
        cash = f"/companies/2/supplier-returns/{second['id']}/settlement"
        self.api('accountant', 'POST', cash, dict(
            self.form('ДОК-В'), documentDate='2026-04-10', kind='refund'))
        early_cash = self.api('accountant', 'POST', cash, dict(
            self.form('ДОК-Г'), documentDate='2026-04-05', kind='refund_cash'), expected=400)
        self.assertIn('раньше решения', early_cash['detail'])
        waiting = self.api('director', 'GET',
                           '/companies/2/supplier-returns/delivery/' + str(self.other))['items'][0]
        self.assertEqual(waiting['settlementStatus'], 'awaiting_cash')
        self.assertEqual(waiting['settlementDocument'], 'ДОК-В')
        paid = self.api('accountant', 'POST', cash, dict(
            self.form('ДОК-Г'), documentDate='2026-04-12', kind='refund_cash'))
        self.assertEqual(paid['status'], 'refunded')
        closed_cash = self.api('director', 'GET',
                               '/companies/2/supplier-returns/delivery/' + str(self.other))['items'][0]
        self.assertEqual(closed_cash['settlementDocument'], 'ДОК-В')
        self.assertEqual(closed_cash['confirmationDocument'], 'ДОК-Г')

    def test_main_warehouse_refund_uses_standalone_receipt_accounting(self):
        self.main_receipt([10])
        self.sql("UPDATE supplier_invoices SET paid_amount=1000,status='Оплачен' WHERE id=%s", (self.main_invoice,))
        self.sql("UPDATE warehouse_invoices SET paid_amount=1000,accounting_status='Оплачена' WHERE id=%s", (self.receipt,))
        path = self.main_path + '0'
        card = self.api('director', 'GET', path)
        posted = self.api('director', 'POST', path, dict(
            self.form('В-М1'), lotId=card['lotId'], quantity='2', expectedReturned=card['returned'],
            warehouseInvoiceId=self.receipt))
        self.assertEqual(self.main_stock()[0], 8)
        settle = path + '/' + str(posted['id']) + '/settlement'
        asked = self.api('accountant', 'POST', settle, dict(self.form('Д-М1'), kind='refund'))
        self.assertEqual(asked['status'], 'awaiting_cash')
        self.assertEqual(self.main_stock()[0], 8)
        cash_note = dict(self.form('Д-М2'), kind='refund_cash')
        paid = self.api('accountant', 'POST', settle, cash_note)
        self.assertEqual(paid['status'], 'refunded')
        self.assertEqual(self.api('accountant', 'POST', settle, cash_note)['status'], 'refunded')
        self.assertEqual(self.main_stock()[0], 8)
        invoice = next(i for i in self.api('accountant', 'GET', '/supplier-invoices') if i['id'] == self.main_invoice)
        self.assertEqual(invoice['paidAmount'], 800)
        self.assertEqual(self.api('director', 'GET', path)['items'][0]['settlementStatus'], 'refunded')

    def test_previous_settlement_schema_upgrades_old_row_and_confirmation_index(self):
        from backend.features.supplier_payments.goods_return_schema import (
            ensure_goods_return_settlement_schema)
        actor = self.sql('SELECT id FROM users WHERE company_id=2 ORDER BY id LIMIT 1')[0][0]
        request_id = str(uuid4())
        conn = self.main.get_db()
        try:
            with conn, conn.cursor() as cur:
                cur.execute('DROP TABLE IF EXISTS supplier_goods_return_settlements')
                cur.execute("""
                    CREATE TABLE supplier_goods_return_settlements (
                        id BIGSERIAL PRIMARY KEY,
                        company_id INTEGER NOT NULL REFERENCES companies(id),
                        source_kind TEXT NOT NULL CHECK (source_kind IN ('delivery', 'main')),
                        return_id BIGINT NOT NULL,
                        kind TEXT NOT NULL CHECK (kind IN ('credit', 'refund', 'replace')),
                        status TEXT NOT NULL CHECK (status IN (
                            'credited', 'awaiting_cash', 'refunded', 'awaiting_replacement', 'replaced')),
                        document_number TEXT NOT NULL CHECK (btrim(document_number) <> ''),
                        document_date DATE NOT NULL,
                        actor_id INTEGER NOT NULL REFERENCES users(id),
                        request_id UUID NOT NULL,
                        credit_operation_id BIGINT,
                        refund_operation_id BIGINT,
                        recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
                        UNIQUE (company_id, source_kind, return_id),
                        UNIQUE (company_id, request_id)
                    )""")
                cur.execute("""INSERT INTO supplier_goods_return_settlements
                    (company_id,source_kind,return_id,kind,status,document_number,document_date,actor_id,request_id)
                    VALUES (2,'delivery',9001,'replace','awaiting_replacement','ДОК-СТАРЫЙ','2026-04-10',%s,%s)""",
                            (actor, request_id))
                ensure_goods_return_settlement_schema(cur)
                ensure_goods_return_settlement_schema(cur)
                cur.execute("""SELECT column_name FROM information_schema.columns
                    WHERE table_name='supplier_goods_return_settlements'
                      AND column_name LIKE 'confirmation_%' ORDER BY column_name""")
                self.assertEqual([row[0] for row in cur.fetchall()], [
                    'confirmation_actor_id', 'confirmation_document_date',
                    'confirmation_document_number', 'confirmation_request_id'])
                cur.execute("""SELECT indexname FROM pg_indexes
                    WHERE tablename='supplier_goods_return_settlements'
                      AND indexname='supplier_goods_return_settlements_confirmation_request'""")
                self.assertEqual(cur.fetchone()[0], 'supplier_goods_return_settlements_confirmation_request')
                cur.execute("""SELECT document_number, document_date::text, status, confirmation_request_id
                    FROM supplier_goods_return_settlements WHERE return_id=9001""")
                self.assertEqual(cur.fetchone(), ('ДОК-СТАРЫЙ', '2026-04-10', 'awaiting_replacement', None))
        finally:
            conn.close()
