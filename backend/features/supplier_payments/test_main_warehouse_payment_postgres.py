"""Approve and pay supplier invoices that have no construction object."""
import json
import os
import unittest
from uuid import uuid4

from . import test_routes_postgres as payment_http


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL opt-in')
class MainWarehousePaymentTests(unittest.TestCase):
    sql = payment_http.PaymentHTTPTests.sql
    api = payment_http.PaymentHTTPTests.api
    create_offer = payment_http.PaymentHTTPTests.create_offer
    check_contract = payment_http.PaymentHTTPTests.check_contract
    change_snapshot = payment_http.PaymentHTTPTests.change_snapshot
    snapshot = payment_http.PaymentHTTPTests.snapshot
    body = payment_http.PaymentHTTPTests.body
    @classmethod
    def setUpClass(cls):
        payment_http.PaymentHTTPTests.setUpClass.__func__(cls)
        from ..supplier_deal_parties.test_contract_postgres import statements
        seed = cls('runTest')
        for filename in ('0067_supplier_contract_originals.py', '0062_supplier_legacy_contract_binding.py',
                         '0070_supplier_approved_legacy_binding.py', '0188_manual_invoice_contracts.py'):
            for statement in statements('upgrade', filename):
                seed.sql(statement)
        seed.sql("""UPDATE company_requisites
                       SET full_name='Synthetic buyer', inn='7702222222', basis='Устава',
                           ks='30101810000000000001' WHERE company_id=2""")

    def setUp(self):
        payment_http.PaymentHTTPTests.setUp(self)

    def pay_headers(self, company=2):
        return {'X-Company-Id': str(company), 'X-Company-Mode': 'company'}

    def seed_pair(self, *, linked=True, amount=200, status='На утверждении'):
        supplier = self.fixture['supplierId']
        warehouse = None
        if linked:
            warehouse = self.sql('''INSERT INTO warehouse_invoices
                (company_id,supplier_id,supplier_name,number,date,project,location,warehouse_target,
                 items,total_with_vat,total_base,paid_amount,status,accounting_status)
                VALUES(2,%s,'Main warehouse supplier',%s,'2026-12-30','','Основной склад','main',
                       %s,%s,%s,0,'Принята','На проверке') RETURNING id''',
                (supplier, 'MW-' + uuid4().hex[:8],
                 json.dumps([{'name': 'Цемент', 'quantity': 1, 'price': amount, 'workPackage': ''}]),
                 amount, amount))[0][0]
        invoice = self.sql('''INSERT INTO supplier_invoices
            (company_id,supplier_id,supplier_name,project_name,work_package,invoice_number,
             amount,paid_amount,status,warehouse_invoice_id)
            VALUES(2,%s,'Main warehouse supplier','','',%s,%s,0,%s,%s) RETURNING id''',
            (supplier, 'INV-' + uuid4().hex[:8], amount, status, warehouse))[0][0]
        if warehouse:
            self.sql('UPDATE warehouse_invoices SET supplier_invoice_id=%s WHERE id=%s', (invoice, warehouse))
        return invoice, warehouse

    def approve(self, invoice, actor='accountant', expected=200, **extra):
        body = {'status': 'Утверждён', 'approvedBy': 'Бухгалтер', 'approvedAt': '2026-12-30', **extra}
        return self.api(actor, 'PUT', f'/supplier-invoices/{invoice}', body, expected=expected)

    def doc(self, invoice, actor='accountant', expected=200, company=2):
        return self.api(actor, 'GET', f'/companies/{company}/supplier-payment-documents/invoice/{invoice}',
                        expected=expected, **self.pay_headers(company))

    def pay(self, invoice, amount, actor='accountant', expected=200):
        body = dict(requestId=str(uuid4()), kind='payment', documentKind='invoice',
                    documentId=invoice, amount=amount, paidAt='2026-12-30',
                    reason='Банковское поручение основного склада')
        return self.api(actor, 'POST', '/companies/2/supplier-payments', body, expected=expected,
                        **self.pay_headers()), body

    def test_accountant_approves_and_pays_linked_main_warehouse_invoice(self):
        invoice, warehouse = self.seed_pair()
        self.approve(invoice)
        self.assertEqual(self.sql('SELECT status FROM supplier_invoices WHERE id=%s', (invoice,)),
                         [('Утверждён',)])
        snapshot = self.doc(invoice)
        self.assertEqual(snapshot['scope']['projectName'], '')
        self.assertEqual(snapshot['remainingAmount'], '200.00')
        first, _ = self.pay(invoice, '60.00')
        self.assertEqual(self.doc(invoice)['remainingAmount'], '140.00')
        self.assertEqual(self.sql('SELECT paid_amount,status FROM supplier_invoices WHERE id=%s', (invoice,)),
                         [(60, 'Частично оплачен')])
        self.assertEqual(self.sql('SELECT paid_amount,accounting_status FROM warehouse_invoices WHERE id=%s',
                                 (warehouse,)), [(60, 'Частично оплачена')])
        self.pay(invoice, '140.00')
        self.assertEqual(self.sql('SELECT paid_amount,status FROM supplier_invoices WHERE id=%s', (invoice,)),
                         [(200, 'Оплачен')])
        self.assertEqual(self.sql('SELECT project_name FROM project_payments WHERE id=%s',
                                 (first['projectPaymentId'],)), [('',)])
        self.assertEqual(self.sql('''SELECT project_name FROM supplier_payment_documents
            WHERE document_kind='invoice' AND document_id=%s''', (invoice,)), [('',)])
        self.assertEqual(self.sql('''SELECT count(*) FROM supplier_payment_documents
            WHERE document_kind='warehouse' AND document_id=%s''', (warehouse,)), [(0,)])
        history = self.api('accountant', 'GET',
                           f'/companies/2/supplier-payments?documentKind=invoice&documentId={invoice}',
                           **self.pay_headers())
        self.assertEqual(len(history['items']), 2)
        reversal = dict(requestId=str(uuid4()), kind='reversal', documentKind='invoice',
                        documentId=invoice, reversesId=first['operationId'],
                        paidAt='2026-12-30', reason='Сторно тестовой оплаты')
        self.api('accountant', 'POST', '/companies/2/supplier-payments', reversal, **self.pay_headers())
        self.assertEqual(self.sql('SELECT paid_amount,status FROM supplier_invoices WHERE id=%s', (invoice,)),
                         [(140, 'Частично оплачен')])
        self.assertFalse(self.sql('''SELECT 1 FROM project_payments
            WHERE company_id=2 AND project_name=%s''', (self.fixture['project'],)))

    def test_director_can_pay_and_manual_invoice_without_warehouse_works(self):
        invoice, warehouse = self.seed_pair(linked=False)
        self.assertIsNone(warehouse)
        created = self.api('accountant', 'POST', '/supplier-invoices', {
            'supplierId': self.fixture['supplierId'],
            'supplierName': 'Main warehouse supplier',
            'invoiceNumber': 'MANUAL-' + uuid4().hex[:8],
            'amount': 80,
            'projectName': '',
            'status': 'На утверждении',
        })
        self.approve(created['id'], actor='director')
        self.approve(invoice, actor='director')
        self.doc(created['id'], actor='director')
        self.pay(created['id'], '80.00', actor='director')
        self.assertEqual(self.sql('SELECT status,paid_amount FROM supplier_invoices WHERE id=%s',
                                 (created['id'],)), [('Оплачен', 80)])
        self.doc(invoice, actor='director')
        self.pay(invoice, '50.00', actor='director')
        self.assertEqual(self.doc(invoice)['remainingAmount'], '150.00')

    def test_object_invoice_still_requires_project_and_foreign_roles_are_denied(self):
        project_invoice = self.sql('''INSERT INTO supplier_invoices
            (company_id,supplier_id,project_name,amount,paid_amount,status)
            VALUES(2,%s,%s,200,0,'Утверждён') RETURNING id''',
            (self.fixture['supplierId'], self.fixture['project']))[0][0]
        self.assertEqual(self.doc(project_invoice)['scope']['projectName'], self.fixture['project'])
        invoice, _ = self.seed_pair(status='Утверждён')
        self.doc(invoice, actor='foreman', expected=403)
        self.pay(invoice, '10.00', actor='foreman', expected=403)
        self.api('stranger', 'GET', f'/companies/2/supplier-payment-documents/invoice/{invoice}',
                 expected=403, **self.pay_headers())
        self.approve(invoice, actor='accountant', expected=403, amount=1)
        pending, _ = self.seed_pair()
        self.approve(pending, actor='foreman', expected=403)

    def save_manual_contract(self, supplier_id, number):
        supplier_name, supplier_inn = self.sql(
            'SELECT name, inn FROM suppliers WHERE id=%s', (supplier_id,))[0]
        token = self.main.create_auth_token(self.fixture['users']['director'], two_factor_passed=True)
        upload = self.client.post(
            '/upload-photo', files={'file': ('contract.txt', b'contract', 'text/plain')},
            data={'context': 'supplier-contract'},
            headers={'Authorization': 'Bearer ' + token, **self.pay_headers()})
        self.assertEqual(upload.status_code, 200, upload.text)
        return self.api('director', 'POST', f'/companies/2/suppliers/{supplier_id}/contracts', {
            'requestId': str(uuid4()), 'sourceFileId': upload.json()['fileId'], 'number': number,
            'date': '2026-09-15',
            'buyer': {'fullName': 'Synthetic buyer', 'inn': '7702222222', 'basis': 'Устава',
                      'ks': '30101810000000000001'},
            'supplier': {'fullName': supplier_name, 'inn': supplier_inn, 'basis': '',
                         'ks': '30101810000000000001'},
            'paymentTerms': 'По счёту',
            'applicability': {'scope': 'company', 'projectId': None, 'term': 'open_ended',
                              'startsOn': '2020-01-01', 'endsOn': None},
            'reviewConfirmed': True,
        }, **self.pay_headers())

    def test_manual_invoice_with_contract_can_be_approved_and_paid(self):
        supplier = self.sql("""INSERT INTO suppliers(name,inn,status,kor_account)
            VALUES('Ручной с договором','7701234567','Активный','30101810000000000001')
            RETURNING id""")[0][0]
        self.sql('''INSERT INTO company_supplier_links(company_id,supplier_id,platform_account_id)
                    SELECT 2,%s,platform_account_id FROM companies WHERE id=2''', (supplier,))
        contract = self.save_manual_contract(supplier, 'РУЧ-ОПЛАТА')
        created = self.api('accountant', 'POST', '/supplier-invoices', {
            'companyId': 2, 'supplierId': supplier, 'supplierName': 'Ручной с договором',
            'invoiceNumber': 'MANUAL-CONTRACT-' + uuid4().hex[:8],
            'invoiceDate': '2026-12-30', 'amount': 90, 'vatAmount': 0,
            'projectName': '', 'status': 'На утверждении',
        }, **self.pay_headers())
        self.assertEqual(created['contractVersionId'], contract['id'])
        self.assertEqual(self.sql('''SELECT offer_id, request_id, project_name, contract_version_id
            FROM supplier_invoices WHERE id=%s''', (created['id'],)),
                         [(None, None, '', contract['id'])])
        self.api('accountant', 'PUT', f"/supplier-invoices/{created['id']}",
                 {'status': 'Утверждён', 'approvedBy': 'Бухгалтер', 'approvedAt': '2026-12-30'},
                 **self.pay_headers())
        self.doc(created['id'], actor='director')
        snapshot = self.doc(created['id'])
        self.assertEqual(snapshot['scope']['projectName'], '')
        self.assertEqual(snapshot['remainingAmount'], '90.00')
        self.assertEqual(snapshot['paymentRequisites']['contractVersionId'], contract['id'])
        self.assertEqual(snapshot['paymentRequisites']['contractNumber'], 'РУЧ-ОПЛАТА')
        self.pay(created['id'], '40.00')
        self.assertEqual(self.doc(created['id'])['remainingAmount'], '50.00')
        self.pay(created['id'], '50.00', actor='director')
        self.assertEqual(self.sql('SELECT status, paid_amount, project_name FROM supplier_invoices WHERE id=%s',
                                 (created['id'],)), [('Оплачен', 90, '')])
        self.assertEqual(self.sql('''SELECT project_name FROM supplier_payment_documents
            WHERE document_kind='invoice' AND document_id=%s''', (created['id'],)), [('',)])
        self.doc(created['id'], actor='foreman', expected=403)
        self.api('stranger', 'GET',
                 f"/companies/2/supplier-payment-documents/invoice/{created['id']}",
                 expected=403, **self.pay_headers())

    def test_amount_change_on_no_object_invoice_stays_blocked(self):
        invoice, _ = self.seed_pair()
        before = self.sql('SELECT amount,status FROM supplier_invoices WHERE id=%s', (invoice,))
        self.api('accountant', 'PUT', f'/supplier-invoices/{invoice}',
                 {'amount': 1, 'status': 'Утверждён', 'approvedBy': 'Бухгалтер',
                  'approvedAt': '2026-12-30'}, expected=403)
        self.assertEqual(self.sql('SELECT amount,status FROM supplier_invoices WHERE id=%s', (invoice,)),
                         before)


    def test_accountant_can_attach_main_warehouse_photo_without_project_scope(self):
        _, warehouse = self.seed_pair()
        # The production regression is the legacy row with both project/location
        # set to "Основной склад"; it must still be treated as the explicit main
        # warehouse, not as an object with that name.
        self.sql("UPDATE warehouse_invoices SET project='Основной склад' WHERE id=%s", (warehouse,))
        token = self.main.create_auth_token(self.fixture['users']['accountant'], two_factor_passed=True)
        upload = self.client.post(
            '/upload-photo', files={'file': ('upd.jpg', b'photo', 'image/jpeg')},
            data={'context': 'warehouse-invoices'},
            headers={'Authorization': 'Bearer ' + token, **self.pay_headers()})
        self.assertEqual(upload.status_code, 200, upload.text)
        result = self.api('accountant', 'PUT', f'/warehouse-invoices/{warehouse}/accounting', {
            'accountingStatus': 'На проверке',
            'photos': [upload.json()['url']],
        }, **self.pay_headers())
        self.assertEqual(result.get('ok'), True)
        stored_photos = self.sql('SELECT photo_urls FROM warehouse_invoices WHERE id=%s', (warehouse,))[0][0]
        if isinstance(stored_photos, str):
            stored_photos = json.loads(stored_photos)
        self.assertEqual(stored_photos, [upload.json()['url']])
        self.api('accountant', 'PUT', f'/warehouse-invoices/{warehouse}/accounting', {
            'accountingStatus': 'На проверке',
        }, expected=403, **self.pay_headers(company=5))
