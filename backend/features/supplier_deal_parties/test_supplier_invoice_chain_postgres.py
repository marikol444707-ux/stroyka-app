"""Checked supplier-card contract, then the supplier invoice the customer can see."""
import datetime as dt
import os
import unittest
from uuid import uuid4

from fastapi.testclient import TestClient

from ..supplier_access import test_multicompany_chain as chain


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL opt-in')
class SupplierInvoiceChainTests(unittest.TestCase):
    api = chain.MultiCompanyChainTest.api
    sql = chain.MultiCompanyChainTest.sql
    create_offer = chain.MultiCompanyChainTest.create_offer

    @classmethod
    def setUpClass(cls):
        from ..supplier_access.test_postgres_chain_support import build_fixture
        cls.main, cls.fixture, cleanup = build_fixture(contract_review=True, document_bindings=True)
        cls.addClassCleanup(cleanup)
        cls.client = TestClient(cls.main.app)
        cls.addClassCleanup(cls.client.close)

    def headers(self):
        return {'X-Company-Id': '2', 'X-Company-Mode': 'company'}

    def contract_body(self, file_id, **party):
        buyer = {'fullName': 'CHAIN buyer', 'inn': '7702222222', 'basis': 'Устава',
                 'ks': '30101810000000000001', **party}
        supplier_name = self.sql('SELECT name FROM suppliers WHERE id=%s', (self.fixture['supplierId'],))[0][0]
        supplier = {'fullName': supplier_name, 'inn': '7701234567', 'basis': '',
                    'ks': '30101810000000000001', **party}
        return {
            'requestId': str(uuid4()), 'sourceFileId': file_id, 'number': 'КП-78',
            'date': '2026-09-15', 'buyer': buyer, 'supplier': supplier, 'paymentTerms': 'По счёту',
            'applicability': {'scope': 'company', 'projectId': None, 'term': 'open_ended',
                              'startsOn': '2020-01-01', 'endsOn': None},
            'reviewConfirmed': True,
        }

    def test_checked_card_contract_lets_the_supplier_invoice_and_the_customer_see_it(self):
        from .test_contract_postgres import statements
        for statement in statements('upgrade', '0067_supplier_contract_originals.py'):
            self.sql(statement)
        if not self.sql('SELECT 1 FROM company_requisites WHERE company_id=2'):
            self.sql("""INSERT INTO company_requisites(company_id,full_name,inn,basis,ks)
                        VALUES(2,'CHAIN buyer','7702222222','Устава','30101810000000000001')""")
        else:
            self.sql("""UPDATE company_requisites
                           SET full_name='CHAIN buyer', inn='7702222222', basis='Устава',
                               ks='30101810000000000001' WHERE company_id=2""")
        self.sql("UPDATE suppliers SET kor_account='30101810000000000001' WHERE id=%s",
                 (self.fixture['supplierId'],))
        _request_id, offer_id = self.create_offer('director', 2, self.fixture['project'])
        token = self.main.create_auth_token(self.fixture['users']['director'], two_factor_passed=True)
        upload = self.client.post('/upload-photo', files={'file': ('contract.txt', b'contract', 'text/plain')},
                                   data={'context': 'supplier-contract'},
                                   headers={'Authorization': 'Bearer ' + token, **self.headers()})
        self.assertEqual(upload.status_code, 200, upload.text)
        file_id = upload.json()['fileId']
        path = f"/companies/2/suppliers/{self.fixture['supplierId']}/contracts"
        missing = self.contract_body(file_id, basis='', ks='')
        rejected = self.api('director', 'POST', path, missing, expected=422, **self.headers())
        self.assertIn('Основание полномочий', rejected['detail'])
        self.assertIn('Корреспондентский счёт', rejected['detail'])
        self.assertEqual(self.sql('SELECT COUNT(*) FROM supplier_contract_versions'), [(0,)])
        self.api('foreman', 'POST', path, self.contract_body(file_id), expected=403, **self.headers())
        saved = self.api('director', 'POST', path, self.contract_body(file_id), **self.headers())
        self.assertEqual(saved['status'], 'reviewed')
        listed = self.api('director', 'GET', path, **self.headers())
        self.assertEqual(listed['items'][0]['id'], saved['id'])
        self.assertEqual(listed['items'][0]['status'], 'reviewed')
        offer_path = f'/supplier-offers/{offer_id}'
        fields = {'invoiceNumber': 'INV-78', 'invoiceDate': dt.date.today().isoformat(),
                  'amount': 200, 'vatAmount': 0}
        draft = self.api('supplier', 'POST', offer_path + '/create-invoice', dict(fields, status='Черновик'))
        choices = self.api('supplier', 'GET', offer_path + '/saved-contracts')
        self.assertEqual([item['id'] for item in choices['items']], [saved['id']])
        bound = self.api('supplier', 'POST', offer_path + '/saved-contracts', {'contractId': saved['id']})
        payload = dict(fields, contractVersionId=bound['id'])
        invoice = self.api('supplier', 'POST', offer_path + '/create-invoice', payload)
        self.assertEqual(self.api('supplier', 'POST', offer_path + '/create-invoice', payload)['id'], invoice['id'])
        self.assertEqual(self.sql('SELECT id,status,contract_version_id FROM supplier_invoices WHERE offer_id=%s ORDER BY id',
                                  (offer_id,)), [(draft['id'], 'Черновик', None), (invoice['id'], 'На утверждении', bound['id'])])
        self.assertTrue(invoice.get('id'))
        self.assertNotIn('error', invoice)
        visible = self.api('director', 'GET', '/supplier-invoices')
        row = next(item for item in visible if item['id'] == invoice['id'])
        self.assertEqual(row['status'], 'На утверждении')
        self.assertEqual(row.get('offerId') or row.get('offer_id'), offer_id)
        hidden = self.api('stranger', 'GET', '/supplier-invoices')
        self.assertNotIn(invoice['id'], [item['id'] for item in hidden])
