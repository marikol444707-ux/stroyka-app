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
                cur.execute(importlib.import_module('migrations.versions.0117_invoice_template_owners').SCHEMA_SQL)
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
