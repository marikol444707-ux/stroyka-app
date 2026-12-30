"""Manual invoices without a quote bind the supplier's checked contract."""
import datetime as dt
import os
import unittest
from uuid import uuid4

from fastapi.testclient import TestClient

from ..supplier_access import test_multicompany_chain as chain


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL opt-in')
class ManualInvoiceContractTests(unittest.TestCase):
    api = chain.MultiCompanyChainTest.api
    sql = chain.MultiCompanyChainTest.sql

    @classmethod
    def setUpClass(cls):
        from ..supplier_access.test_postgres_chain_support import build_fixture
        from ..supplier_deal_parties.test_contract_postgres import statements
        cls.main, cls.fixture, cleanup = build_fixture(contract_review=True, document_bindings=True)
        cls.addClassCleanup(cleanup)
        cls.client = TestClient(cls.main.app)
        cls.addClassCleanup(cls.client.close)
        seed = cls('runTest')
        for filename in ('0067_supplier_contract_originals.py', '0062_supplier_legacy_contract_binding.py',
                         '0070_supplier_approved_legacy_binding.py', '0188_manual_invoice_contracts.py'):
            for statement in statements('upgrade', filename):
                seed.sql(statement)
        if not seed.sql('SELECT 1 FROM company_requisites WHERE company_id=2'):
            seed.sql("""INSERT INTO company_requisites(company_id,full_name,inn,basis,ks)
                        VALUES(2,'CHAIN buyer','7702222222','Устава','30101810000000000001')""")
        else:
            seed.sql("""UPDATE company_requisites
                           SET full_name='CHAIN buyer', inn='7702222222', basis='Устава',
                               ks='30101810000000000001' WHERE company_id=2""")
        seed.sql("UPDATE suppliers SET kor_account='30101810000000000001' WHERE id=%s",
                 (cls.fixture['supplierId'],))

    def headers(self, company=2):
        return {'X-Company-Id': str(company), 'X-Company-Mode': 'company'}

    def contract_body(self, file_id, number):
        supplier_name = self.sql('SELECT name FROM suppliers WHERE id=%s', (self.fixture['supplierId'],))[0][0]
        return {
            'requestId': str(uuid4()), 'sourceFileId': file_id, 'number': number,
            'date': '2026-09-15',
            'buyer': {'fullName': 'CHAIN buyer', 'inn': '7702222222', 'basis': 'Устава',
                      'ks': '30101810000000000001'},
            'supplier': {'fullName': supplier_name, 'inn': '7701234567', 'basis': '',
                         'ks': '30101810000000000001'},
            'paymentTerms': 'По счёту',
            'applicability': {'scope': 'company', 'projectId': None, 'term': 'open_ended',
                              'startsOn': '2020-01-01', 'endsOn': None},
            'reviewConfirmed': True,
        }

    def save_contract(self, number):
        token = self.main.create_auth_token(self.fixture['users']['director'], two_factor_passed=True)
        upload = self.client.post('/upload-photo', files={'file': ('contract.txt', b'contract', 'text/plain')},
                                   data={'context': 'supplier-contract'},
                                   headers={'Authorization': 'Bearer ' + token, **self.headers()})
        self.assertEqual(upload.status_code, 200, upload.text)
        path = f"/companies/2/suppliers/{self.fixture['supplierId']}/contracts"
        return self.api('director', 'POST', path, self.contract_body(upload.json()['fileId'], number),
                        **self.headers())

    def invoice_payload(self, number, **extra):
        return dict(companyId=2, supplierId=self.fixture['supplierId'],
                    supplierName=self.sql('SELECT name FROM suppliers WHERE id=%s',
                                          (self.fixture['supplierId'],))[0][0],
                    invoiceNumber=number, invoiceDate=dt.date.today().isoformat(),
                    amount=200, vatAmount=0, status='На утверждении', **extra)

    def test_manual_invoice_uses_the_single_checked_contract_and_keeps_it_after_reload(self):
        saved = self.save_contract('РУЧ-1')
        choices = self.api('accountant', 'GET',
                           f"/supplier-invoices/contract-choices?supplierId={self.fixture['supplierId']}",
                           **self.headers())
        self.assertEqual([item['id'] for item in choices['items']], [saved['id']])
        created = self.api('accountant', 'POST', '/supplier-invoices',
                           self.invoice_payload('СЧ-РУЧ-1'), **self.headers())
        self.assertEqual(created['contractVersionId'], saved['id'])
        row = self.sql('SELECT offer_id, contract_version_id, payment_terms FROM supplier_invoices WHERE id=%s',
                       (created['id'],))[0]
        self.assertEqual(row, (None, saved['id'], 'По счёту'))
        listed = next(item for item in self.api('accountant', 'GET', '/supplier-invoices', **self.headers())
                      if item['id'] == created['id'])
        self.assertEqual(listed['contractVersionId'], saved['id'])
        self.assertEqual(listed['paymentTerms'], 'По счёту')
        self.assertEqual(listed['paymentRequisites']['contractNumber'], 'РУЧ-1')
        context = self.api('accountant', 'GET',
                           f"/supplier-invoices/{created['id']}/contract-context", **self.headers())
        self.assertEqual(context['bindingStatus'], 'bound')
        self.assertEqual(context['contract']['id'], saved['id'])
        registry_id = self.sql('''SELECT registry_id FROM supplier_contract_registry_versions
                                  WHERE contract_version_id=%s AND company_id=2''', (saved['id'],))[0][0]
        self.sql('UPDATE supplier_contract_registry SET archived=TRUE WHERE id=%s AND company_id=2', (registry_id,))
        self.sql("UPDATE supplier_invoices SET status='Утверждён', paid_amount=50 WHERE id=%s", (created['id'],))
        self.assertEqual(self.sql('SELECT status, paid_amount FROM supplier_invoices WHERE id=%s',
                                  (created['id'],)), [('Утверждён', 50)])
        self.api('accountant', 'GET',
                 f"/supplier-invoices/contract-choices?supplierId={self.fixture['supplierId']}",
                 expected=403, **self.headers(3))
        self.api('foreman', 'POST', '/supplier-invoices',
                 self.invoice_payload('СЧ-РУЧ-FOREMAN', contractVersionId=saved['id']),
                 expected=403, **self.headers())

    def test_manual_invoice_without_contracts_stays_unbound(self):
        other = self.sql("""INSERT INTO suppliers(name,inn,status) VALUES('Ручной без договора','7700000001','Активный')
                            RETURNING id""")[0][0]
        self.sql('''INSERT INTO company_supplier_links(company_id,supplier_id,platform_account_id)
                    SELECT 2,%s,platform_account_id FROM companies WHERE id=2''', (other,))
        created = self.api('director', 'POST', '/supplier-invoices', dict(
            companyId=2, supplierId=other, supplierName='Ручной без договора',
            invoiceNumber='СЧ-БЕЗ-Д', invoiceDate=dt.date.today().isoformat(),
            amount=150, vatAmount=0, status='На утверждении'), **self.headers())
        self.assertNotIn('contractVersionId', created)
        self.assertEqual(self.sql('SELECT contract_version_id FROM supplier_invoices WHERE id=%s',
                                  (created['id'],)), [(None,)])

    def test_two_contracts_require_a_choice_and_reject_another_supplier(self):
        first = self.save_contract('РУЧ-А')
        second = self.save_contract('РУЧ-Б')
        choices = self.api('director', 'GET',
                           f"/supplier-invoices/contract-choices?supplierId={self.fixture['supplierId']}",
                           **self.headers())
        self.assertTrue({first['id'], second['id']}.issubset({item['id'] for item in choices['items']}))
        self.assertGreaterEqual(len(choices['items']), 2)
        self.api('director', 'POST', '/supplier-invoices', self.invoice_payload('СЧ-ВЫБОР'),
                 expected=409, **self.headers())
        created = self.api('director', 'POST', '/supplier-invoices',
                           self.invoice_payload('СЧ-ВЫБОР', contractVersionId=second['id']),
                           **self.headers())
        self.assertEqual(self.sql('SELECT contract_version_id FROM supplier_invoices WHERE id=%s',
                                  (created['id'],)), [(second['id'],)])
        foreign = self.sql("""INSERT INTO suppliers(name,inn,status) VALUES('Чужой поставщик','7700000002','Активный')
                              RETURNING id""")[0][0]
        self.sql('''INSERT INTO company_supplier_links(company_id,supplier_id,platform_account_id)
                    SELECT 2,%s,platform_account_id FROM companies WHERE id=2''', (foreign,))
        self.api('director', 'POST', '/supplier-invoices', dict(
            companyId=2, supplierId=foreign, supplierName='Чужой поставщик',
            invoiceNumber='СЧ-ЧУЖОЙ', invoiceDate=dt.date.today().isoformat(),
            amount=150, vatAmount=0, status='На утверждении', contractVersionId=second['id']),
            expected=403, **self.headers())
