"""One supplier, independent buyers, overlapping document numbers. Empty test DB only."""
import os
import unittest
from datetime import date
from unittest.mock import patch
from uuid import uuid4

from . import test_return_postgres as goods
from ..supplier_access import test_multicompany_chain as chain
from ..warehouse_receipts.test_http_support import physical_receipt_payload


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL opt-in')
class FiftyBuyerTests(unittest.TestCase):
    sql = chain.MultiCompanyChainTest.sql
    check_contract = chain.MultiCompanyChainTest.check_contract
    create_offer = chain.MultiCompanyChainTest.create_offer

    @classmethod
    def setUpClass(cls):
        goods.TestGoodsReturns.setUpClass.__func__(cls)

    def api(self, actor, method, path, data=None, expected=200):
        if method == 'POST' and path.endswith('/contracts') and getattr(self, 'postpaid', False):
            data = dict(data, paymentTerms='Постоплата 100%', paymentSchedule={
                'schemaVersion': 1, 'stages': [dict(title='После приёмки', percentBasisPoints=10000,
                                                  event='after_acceptance', daysAfter=0)]})
        headers = {}
        if path.startswith('/companies/'):
            headers = {'X-Company-Id': str(self.company), 'X-Company-Mode': 'company'}
        return chain.MultiCompanyChainTest.api(self, actor, method, path, data, expected, **headers)

    def buyer(self, cid):
        f = self.fixture
        account = cid - 1
        name = 'Buyer' if cid in (4, 5) else f'Buyer {cid}'
        project = f['project']
        if cid == 2:
            return f
        self.sql("INSERT INTO platform_accounts(id,name,plan,status) VALUES(%s,%s,'pro','active')",
                 (account, f'Buyer account {account}'))
        self.sql("""INSERT INTO companies(id,platform_account_id,name,short_name,plan,active,payment_status)
                    VALUES(%s,%s,%s,'CHAIN','pro',true,'active')""", (cid, account, name))
        self.sql("""INSERT INTO company_supplier_links(company_id,supplier_id,platform_account_id)
                    VALUES(%s,%s,%s)""", (cid, f['supplierId'], account))
        self.sql("INSERT INTO company_requisites(company_id,full_name,inn) VALUES(%s,%s,%s)",
                 (cid, name, f'770{cid:07d}'))
        pid = self.sql("""INSERT INTO projects(company_id,name,budget,status,archived)
                          VALUES(%s,%s,100000,'В работе',false) RETURNING id""", (cid, project))[0][0]
        self.sql("""INSERT INTO estimates(company_id,project_id,project_name,name,version,sections_json,
                    status,is_template,smeta_type,work_package)
                    SELECT %s,%s,project_name,name,version,sections_json,status,is_template,smeta_type,work_package
                    FROM estimates WHERE id=%s""", (cid, pid, f['estimateId']))
        users = dict(f['users'])
        for actor in ('director', 'foreman', 'accountant'):
            users[actor] = self.sql("""INSERT INTO users(company_id,platform_account_id,name,email,password,
                role,active,project_id,project_name,assigned_projects,assigned_packages,
                two_factor_required,two_factor_enabled)
                SELECT %s,%s,name,%s,password,role,true,%s,project_name,assigned_projects,assigned_packages,
                two_factor_required,two_factor_enabled FROM users WHERE id=%s RETURNING to_jsonb(users)""",
                (cid, account, f'{actor}-{cid}@example.invalid', pid, users[actor]['id']))[0][0]
            self.sql("""INSERT INTO user_company_roles(user_id,company_id,platform_account_id,
                        role,assigned_projects,assigned_packages,active,is_default)
                        SELECT id,company_id,platform_account_id,role,assigned_projects,assigned_packages,true,true
                        FROM users WHERE id=%s""", (users[actor]['id'],))
        return dict(f, users=users, companyId=cid, projectId=pid)

    def purchase(self, cid):
        self.company = cid
        f = self.fixture
        item = {key: f[key] for key in ('materialName', 'unit', 'quantity', 'workPackage')}
        rid = self.api('director', 'POST', '/supply-requests', dict(
            project=f['project'], companyId=cid, workPackage=f['workPackage'], items=[item]))['id']
        request = f'/supply-requests/{rid}'
        self.api('foreman', 'PUT', request, dict(action='confirm_prorab'))
        self.api('director', 'POST', request + '/request-kp', dict(supplierIds=[f['supplierId']]))
        quote, = [o for o in self.api('supplier', 'GET', '/supplier-offers') if o['requestId'] == rid]
        self.assertEqual(quote['companyId'], cid)
        path = f"/supplier-offers/{quote['id']}"
        prices = dict(pricePerUnit=100.01, totalPrice=200.02)
        self.api('supplier', 'PUT', path, dict(action='respond', deliveryDays=1, vatIncluded=False,
                 paymentTerms='Постоплата 100%', itemsKp=[dict(item, **prices)], **prices))
        self.api('director', 'PUT', path, dict(action='select'))
        self.api('director', 'PUT', path + '/parties', dict(buyerCompanyId=cid, payerCompanyId=cid,
                 expectedVersion=0, reason='Отдельная закупка'))
        context = self.api('director', 'GET', path + '/contract-review-context')
        self.assertEqual(context['companyId'], cid)
        self.check_contract('director', 'stranger', cid, quote['id'], context)
        contract, = self.api('supplier', 'GET', path + '/contracts')['items']
        invoice = dict(invoiceNumber='СЧ-50', invoiceDate=self.today, amount='200.02',
                       vatAmount='0.00', contractVersionId=contract['id'])
        iid = self.api('supplier', 'POST', path + '/create-invoice', invoice)['id']
        self.assertEqual(self.api('supplier', 'POST', path + '/create-invoice', invoice)['id'], iid)
        self.api('accountant', 'PUT', f'/supplier-invoices/{iid}', {'status': 'Утверждён'})
        shipment = dict(requestId=str(uuid4()), shippedQuantity=2, waybillNumber='НК-50', waybillDate=self.today)
        did = self.api('supplier', 'POST', path + '/ship', shipment)['id']
        self.assertEqual(self.api('supplier', 'POST', path + '/ship', shipment)['id'], did)
        receipt = physical_receipt_payload(self, 'foreman', did, 2)
        self.api('foreman', 'POST', '/warehouse-receipts/confirm', receipt)
        self.assertTrue(self.api('foreman', 'POST', '/warehouse-receipts/confirm', receipt)['alreadyReceived'])
        return rid, quote['id'], iid, did

    def settle(self, cid, iid, did):
        prefix = f'/companies/{cid}'
        def replay(actor, path, data):
            first = self.api(actor, 'POST', path, data)
            self.assertEqual(self.api(actor, 'POST', path, data), first)
            return first

        def money(kind, amount):
            replay('accountant', prefix + '/supplier-payments', dict(kind=kind, amount=amount,
                   requestId=str(uuid4()), documentKind='invoice', documentId=iid,
                   paidAt=self.today, reason='Тестовая выписка'))

        def check(paid, credit, excess):
            state = self.api('accountant', 'GET', prefix + f'/supplier-payment-documents/invoice/{iid}')
            self.assertEqual([state[k] for k in ('paidAmount', 'creditAmount', 'overpaidAmount', 'remainingAmount')],
                             [paid, credit, excess, '0.00'])

        def form(number):
            return dict(requestId=str(uuid4()), documentDate=self.today, documentNumber=number, confirmed=True)

        self.api('stranger', 'GET', prefix + f'/supplier-payment-documents/invoice/{iid}', expected=403)
        money('payment', '200.02')
        check('200.02', '0.00', '0.00')
        url = prefix + f'/supplier-returns/delivery/{did}'
        card = self.api('foreman', 'GET', url)
        handover = dict(form('В-50'), quantity='1', expectedReturned=card['returned'],
                        warehouseInvoiceId=card['warehouseInvoiceId'])
        self.api('accountant', 'POST', url, handover, expected=403)
        ret = replay('foreman', url, handover)
        if cid == 2:
            # Handover is real before the accountant enters the credit note.
            shipment, = [d for d in self.api('supplier', 'GET', '/supply-deliveries') if d['id'] == did]
            self.assertEqual(shipment.get('returnedToSupplierQuantity'), 1)
        check('200.02', '0.00', '0.00')
        replay('accountant', prefix + f"/supplier-returns/{ret['id']}/credit", form('К-50'))
        check('200.02', '100.01', '100.01')
        money('refund', '100.01')
        check('100.01', '100.01', '0.00')
        self.assertEqual(self.sql("SELECT quantity FROM materials WHERE company_id=%s AND name=%s",
                                 (cid, self.fixture['materialName'])), [(1,)])
        self.assertEqual(self.sql("SELECT count(*),sum(amount)::numeric(14,2)::text FROM project_payments WHERE company_id=%s",
                                  (cid,)), [(2, '100.01')])

    def test_one_supplier_fifty_independent_buyers(self):
        self.today = date.today().isoformat()
        self.postpaid = True
        flags = ('PAYMENT_SCHEDULES', 'SETTLEMENTS', 'PAYMENTS', 'PARTIAL_RECEIPTS', 'UNPAID_RECEIPTS', 'INVOICE_LINE_SPECS')
        self.enterContext(patch.dict(os.environ, {'SUPPLIER_' + key + '_ENABLED': '1' for key in flags},
                         OWNED_DELIVERY_SOURCES_ENABLED='1', OWNED_DELIVERY_QUALITY_ENABLED='1',
                         SUPPLY_CLAIMS_ENABLED='1', SUPPLY_CLAIM_FULFILMENT_ENABLED='1'))
        # Buyer 3 is linked to the supplier, but receives no order in this scenario.
        companies = [2, *range(4, 53)]
        buyers = {cid: self.buyer(cid) for cid in companies}
        deals = {}
        for cid in companies:
            self.fixture = buyers[cid]
            deals[cid] = self.purchase(cid)
            self.settle(cid, *deals[cid][2:])
        # The shared schema fixture also has a pre-existing, unpaid order for buyer 2.
        # It must neither participate in the fifty settlements nor disappear from the inbox.
        for i, url in enumerate(('/supply-requests', '/supplier-offers', '/supplier-invoices', '/supply-deliveries')):
            expected = {deal[i]: cid for cid, deal in deals.items()}
            self.assertEqual(len(expected), len(companies))
            rows = self.api('supplier', 'GET', url)
            if url == '/supply-requests':
                self.assertEqual([r['companyName'] for r in rows if r['companyId'] in (4, 5)], ['Buyer', 'Buyer'])
            self.assertEqual({r['id']: r['companyId'] for r in rows if r['id'] in expected}, expected)
            self.assertEqual(len([r for r in rows if r['id'] in expected]), len(companies))
            if url == '/supply-deliveries':
                for delivery in rows:
                    self.assertEqual(delivery['receivedQuantity'], 2)
                    self.assertEqual(delivery.get('returnedToSupplierQuantity'), 1)
                    self.assertNotIn('pendingReturns', delivery)
                    self.assertNotIn('goodsReturnAvailable', delivery)
            if url == '/supplier-invoices':
                self.assertEqual(next(r['paidAmount'] for r in rows if r['id'] == type(self).invoice_id), 0)
                for bill in rows:
                    if bill['id'] in expected:
                        self.assertEqual(bill['deliveryIds'], [deals[bill['companyId']][3]])
                        self.assertEqual(bill['deliveryId'], bill['deliveryIds'][0])
                        self.assertEqual((bill['paidAmount'], bill['effectiveAmount'], bill['creditAmount']),
                                         (100.01, 100.01, 100.01))
            self.assertEqual(self.api('stranger_supplier', 'GET', url), [])
            self.assertEqual(self.api('stranger', 'GET', url), [])
            for cid in companies:
                self.fixture = buyers[cid]
                customer = self.api('director', 'GET', url)
                self.assertEqual({r['id'] for r in customer if r['id'] in expected}, {deals[cid][i]})

