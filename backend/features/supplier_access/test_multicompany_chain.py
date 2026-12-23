"""Authenticated two-customer supplier flow in an explicitly isolated database."""
import datetime as dt
import os
import unittest
from unittest.mock import patch

from . import test_postgres_chain as baseline
from ..warehouse_receipts.test_http_support import physical_receipt_payload


@unittest.skipUnless(os.environ.get('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL opt-in')
class MultiCompanyChainTest(unittest.TestCase):
    api = baseline.PostgresSupplyChainTests.api
    sql = baseline.PostgresSupplyChainTests.sql

    @classmethod
    def setUpClass(cls):
        from .test_postgres_chain_support import build_fixture
        from fastapi.testclient import TestClient
        cls.main, cls.fixture, cleanup = build_fixture(contract_review=True)
        cls.addClassCleanup(cleanup)
        baseline.install_receipt_ownership(cls.main)
        cls.client = TestClient(cls.main.app)
        cls.addClassCleanup(cls.client.close)

    def seed_second_customer(self):
        f = self.fixture
        project = f['project'] + ' B'
        if self.sql('SELECT id FROM platform_accounts WHERE id=2'):
            return project
        self.sql("INSERT INTO platform_accounts(id,name,plan,status) VALUES(2,'CHAIN second account','pro','active')")
        self.sql('UPDATE companies SET platform_account_id=2 WHERE id=3')
        self.sql('UPDATE company_supplier_links SET platform_account_id=2 WHERE company_id=3')
        self.sql('UPDATE users SET platform_account_id=2 WHERE id=%s', (f['users']['stranger']['id'],))
        self.sql('UPDATE user_company_roles SET platform_account_id=2 WHERE company_id=3')
        f['users']['stranger']['platform_account_id'] = 2
        project_id = self.sql("INSERT INTO projects(name,company_id,status,budget,archived) VALUES(%s,3,'В работе',100000,FALSE) RETURNING id", (project,))[0][0]
        self.sql('''INSERT INTO estimates(company_id,project_id,project_name,name,version,sections_json,
                    status,is_template,smeta_type,work_package)
                    SELECT 3,%s,%s,'CHAIN second estimate',version,sections_json,status,is_template,smeta_type,work_package
                    FROM estimates WHERE id=%s''', (project_id, project, f['estimateId']))
        for company, inn in ((2, '7702222222'), (3, '7703333333')):
            self.sql('INSERT INTO company_requisites(company_id,full_name,inn) VALUES(%s,%s,%s)',
                     (company, 'CHAIN customer ' + str(company), inn))
        return project

    def create_offer(self, actor, company, project):
        f = self.fixture
        item = {key: f[key] for key in ('materialName', 'quantity', 'unit', 'workPackage')}
        request_id = self.api(actor, 'POST', '/supply-requests', {
            'project': project, 'companyId': company, 'workPackage': f['workPackage'], 'items': [item]})['id']
        path = f'/supply-requests/{request_id}'
        self.api(actor, 'PUT', path, {'action': 'confirm_prorab', 'reviewerAbsenceReason': 'Тест замещения отсутствующего прораба'})
        self.api(actor, 'POST', path + '/request-kp', {'supplierIds': [f['supplierId']]})
        offer = next(row for row in self.api('supplier', 'GET', '/supplier-offers') if row['requestId'] == request_id)
        path = f"/supplier-offers/{offer['id']}"
        self.api('supplier', 'PUT', path, {'action': 'respond', 'pricePerUnit': 100, 'totalPrice': 200,
            'deliveryDays': 1, 'paymentTerms': 'Предоплата 100%' if company == 2 else 'Постоплата 100%', 'vatIncluded': False,
            'itemsKp': [{**item, 'pricePerUnit': 100, 'totalPrice': 200}]})
        self.api(actor, 'PUT', path, {'action': 'select'})
        return request_id, offer['id']

    def test_external_supplier_manages_only_own_catalog(self):
        path = '/supplier-catalog'
        data = dict(supplierId=self.fixture['supplierId'], materialName='Test radiator', unit='шт', price=6050)
        self.api('stranger_supplier', 'POST', path, data, expected=403)
        key = self.api('supplier', 'POST', path, data)['id']
        item = f'{path}/{key}'
        self.api('stranger_supplier', 'PUT', item, data, expected=403)
        self.api('stranger_supplier', 'DELETE', item, expected=403)
        self.api('supplier', 'PUT', item, dict(data, price=6100))
        rows = self.api('supplier', 'GET', path)
        self.assertEqual(next(row['price'] for row in rows if row['id'] == key), 6100)
        self.api('supplier', 'DELETE', item)
        self.assertNotIn(key, [row['id'] for row in self.api('supplier', 'GET', path)])

    def test_supply_history_reads_and_creation_require_company_membership(self):
        project = self.seed_second_customer()
        body = {'companyId': 3, 'project': project, 'supplierId': self.fixture['supplierId'],
                'materialName': 'Private company B history', 'quantity': 1,
                'pricePerUnit': 100, 'totalPrice': 100}
        before = self.sql('SELECT count(*) FROM supply_history WHERE company_id=3')
        for headers in ({}, {'X-Company-Id': '3'}):
            self.api('director', 'POST', '/supply-history', body, expected=403, **headers)
            self.assertEqual(self.sql('SELECT count(*) FROM supply_history WHERE company_id=3'), before)
        saved = self.api('stranger', 'POST', '/supply-history', body)
        self.assertEqual(saved['company_id'], 3)
        self.assertIn(saved['id'], [row['id'] for row in self.api('stranger', 'GET', '/supply-history')])
        self.assertNotIn(saved['id'], [row['id'] for row in self.api('director', 'GET', '/supply-history')])
        self.assertNotIn(saved['id'], [row['id'] for row in self.api('director', 'GET', '/supply-history',
                           **{'X-Company-Mode': 'all_companies'})])
        self.api('director', 'GET', '/supply-history', expected=403, **{'X-Company-Id': '3'})

    def test_supply_history_updates_require_exact_company_membership(self):
        project = self.seed_second_customer()
        row_id = self.sql("""INSERT INTO supply_history(company_id,supplier_id,material_name,project,status,work_package)
            VALUES(3,%s,'Test history',%s,'Ожидает поставки','Основная') RETURNING id""",
            (self.fixture['supplierId'], project))[0][0]
        path = f'/supply-history/{row_id}'
        for headers in ({}, {'X-Company-Id': '3'}):
            self.api('director', 'PUT', path, {'status': 'Принято'}, expected=403, **headers)
            self.assertEqual(self.sql('SELECT status FROM supply_history WHERE id=%s', (row_id,)),
                             [('Ожидает поставки',)])
        self.api('stranger', 'PUT', path, {'status': 'Принято', 'companyId': 2}, expected=409)
        self.api('stranger', 'PUT', path, {'status': 'Принято'})
        self.assertEqual(self.sql('SELECT status,company_id FROM supply_history WHERE id=%s', (row_id,)),
                         [('Принято', 3)])

    def test_one_supplier_sees_both_accounts_without_customer_cross_access(self):
        f = self.fixture
        project_b = self.seed_second_customer()
        deals = [self.create_offer('director', 2, f['project']), self.create_offer('stranger', 3, project_b)]
        requests = self.api('supplier', 'GET', '/supply-requests')
        self.assertEqual({row['companyId'] for row in requests if row['id'] in [d[0] for d in deals]}, {2, 3})
        offers = self.api('supplier', 'GET', '/supplier-offers')
        self.assertEqual({row['id'] for row in offers}, {deal[1] for deal in deals})
        self.assertEqual(self.api('stranger_supplier', 'GET', '/supplier-offers'), [])
        for actor, company, other, project, deal in (
            ('director', 2, 'stranger', f['project'], deals[0]), ('stranger', 3, 'director', project_b, deals[1])):
            with self.subTest(company=company):
                request_id, offer_id = deal
                self.assertNotIn(offer_id, [row['id'] for row in self.api(other, 'GET', '/supplier-offers')])
                path = f'/supplier-offers/{offer_id}'
                self.api(other, 'GET', path + '/contracts', expected=403)
                self.api(actor, 'PUT', path + '/parties', {'buyerCompanyId': company, 'payerCompanyId': company,
                    'expectedVersion': 0, 'reason': 'Договор отдельного заказчика'})
                context = self.api(actor, 'GET', path + '/contract-review-context')
                self.assertEqual(context['companyId'], company)
                self.api('supplier', 'GET', path + '/contract-review-context', expected=403)
                with self.subTest(manual_history=company):
                    self.api(other, 'POST', '/supply-history', {
                        'companyId': company, 'supplierId': f['supplierId'], 'materialName': f['materialName'],
                        'project': project, 'quantity': 2, 'pricePerUnit': 100, 'totalPrice': 200,
                    }, expected=403)
                with self.subTest(contract=offer_id):
                    self.check_contract(actor, other, company, offer_id, context)
                self.check_invoice_and_receipt(actor, other, company, project, offer_id, request_id)

    def test_ten_buyers_five_suppliers_only_addressed_quotes_are_visible(self):
        """Overlapping catalogs must not broaden the audience of a private RFQ."""
        f = self.fixture
        item = {key: f[key] for key in ('materialName', 'unit', 'workPackage')}
        item['quantity'] = 1

        def user(name, role, company=None):
            email = name + '@example.invalid'
            uid = self.sql("""INSERT INTO users(name,email,role,active,company_id,platform_account_id)
                VALUES(%s,%s,%s,true,%s,%s) RETURNING id""",
                (name, email, role, company, company))[0][0]
            f['users'][name] = dict(id=uid, name=name, email=email, role=role, company_id=company)
            return uid, email

        suppliers = {}
        expected = {}
        for index in range(5):
            supplier = f'qa-seller-{index}'
            uid, email = user(supplier, 'поставщик')
            suppliers[supplier] = self.sql("""INSERT INTO suppliers(name,email,inn,status,user_id,registered_at)
                VALUES(%s,%s,%s,'Активный',%s,NOW()) RETURNING id""",
                (supplier, email, f'26000000{index:02d}', uid))[0][0]
            expected[supplier] = set()

        buyer_requests = {}
        for index in range(10):
            company = 101 + index
            buyer = f'qa-buyer-{index}'
            project = f'Объект {index}'
            self.sql("INSERT INTO platform_accounts(id,name,plan,status) VALUES(%s,%s,'pro','active')",
                     (company, buyer))
            self.sql("""INSERT INTO companies(id,name,short_name,plan,active,payment_status,platform_account_id)
                VALUES(%s,%s,%s,'pro',true,'active',%s)""", (company,buyer,buyer,company))
            uid, _ = user(buyer, 'директор', company)
            self.sql("""INSERT INTO user_company_roles(user_id,company_id,platform_account_id,role,active,is_default)
                VALUES(%s,%s,%s,'директор',true,true)""", (uid,company,company))
            self.sql("""INSERT INTO company_supplier_links(company_id,supplier_id,platform_account_id)
                SELECT %s, id, %s FROM suppliers WHERE id=ANY(%s)""",
                (company,company,list(suppliers.values())))
            pid = self.sql("""INSERT INTO projects(name,company_id,status,budget,archived)
                VALUES(%s,%s,'В работе',50000,false) RETURNING id""", (project,company))[0][0]
            self.sql("""INSERT INTO estimates(company_id,project_id,project_name,name,version,sections_json,
                status,is_template,smeta_type,work_package)
                SELECT %s,%s,%s,name,version,sections_json,status,is_template,smeta_type,work_package
                FROM estimates WHERE id=%s""", (company,pid,project,f['estimateId']))
            buyer_requests[buyer] = set()
            for recipients in (list(suppliers), [list(suppliers)[index % len(suppliers)]]):
                rid = self.api(buyer, 'POST', '/supply-requests', {
                    'companyId':company, 'project':project, 'workPackage':item['workPackage'], 'items':[item]})['id']
                path = f'/supply-requests/{rid}'
                self.api(buyer, 'PUT', path, {
                    'action':'confirm_prorab', 'reviewerAbsenceReason':'Учебное замещение'})
                self.api(buyer, 'POST', path + '/request-kp', {
                    'supplierIds':[suppliers[name] for name in recipients]})
                buyer_requests[buyer].add(rid)
                for name in recipients:
                    expected[name].add(rid)

        for name, request_ids in expected.items():
            offers = self.api(name, 'GET', '/supplier-offers')
            self.assertEqual(len(offers), 12)
            self.assertEqual({r['supplierId'] for r in offers}, {suppliers[name]})
            self.assertEqual({r['requestId'] for r in offers}, request_ids)
            self.assertEqual({r['id'] for r in self.api(name, 'GET', '/supply-requests')}, request_ids)
        for buyer, request_ids in buyer_requests.items():
            offers = self.api(buyer, 'GET', '/supplier-offers')
            self.assertEqual(len(offers), 6)
            self.assertEqual({r['requestId'] for r in offers}, request_ids)
            self.assertEqual({r['companyId'] for r in offers}, {f['users'][buyer]['company_id']})

    def check_contract(self, actor, other, company, offer_id, context):
        content = '\n'.join(
            f"{label}:\nНаименование: {context[side]['fullName']}\nИНН: {context[side]['inn']}"
            for side, label in (('buyer', 'Покупатель'), ('payer', 'Плательщик'), ('supplier', 'Поставщик'))
        ).encode('utf-8')
        token = self.main.create_auth_token(self.fixture['users'][actor], two_factor_passed=True)
        upload = self.client.post('/upload-photo', files={'file': ('contract.txt', content, 'text/plain')},
            data={'context': 'supplier-contract'}, headers={'Authorization': 'Bearer ' + token})
        self.assertEqual(upload.status_code, 200, upload.text)
        file_id = upload.json()['fileId']
        self.api('supplier', 'GET', f'/tenant-files/{file_id}/content', expected=403)
        path = f'/supplier-offers/{offer_id}'
        recognition = {'sourceFileId': file_id, 'partyVersion': 1, 'expectedVersion': 0}
        self.api(other, 'POST', path + '/contract-recognition', recognition, expected=403)
        preview = self.api(actor, 'POST', path + '/contract-recognition', recognition)
        self.assertEqual(self.sql('SELECT COUNT(*) FROM supplier_contract_versions WHERE offer_id=%s', (offer_id,)), [(0,)])
        self.assertTrue(all(preview['parties'][side]['status'] == 'matched' for side in ('buyer', 'payer', 'supplier')))
        payload = {**recognition, 'number': 'SAME-CONTRACT', 'date': dt.date.today().isoformat(),
            'reviewConfirmed': True, 'paymentTerms': 'Предоплата 100%' if company == 2 else 'Постоплата 100%',
            'reason': 'Проверено по исходному файлу',
            **{side: {key: context[side][key] for key in ('fullName', 'inn')} for side in ('buyer', 'payer', 'supplier')},
            'recognitionReview': {'sourceContentHash': preview['sourceContentHash'],
                'acceptedFields': [{'side': side, 'field': 'fullName'} for side in ('buyer', 'payer', 'supplier')]}}
        saved = self.api(actor, 'POST', path + '/contracts', payload)
        self.assertEqual(saved['reviewedBy'], self.fixture['users'][actor]['name'])
        self.assertTrue(saved['reviewedAt'])
        audit = saved['snapshot']['recognitionReview']
        self.assertEqual(audit['sourceFileId'], file_id)
        self.assertEqual(len(audit['acceptedFields']), 3)
        self.assertTrue(all(field['value'] in field['quote'] for field in audit['acceptedFields']))
        self.api(actor, 'POST', path + '/contracts', payload, expected=409)
        self.api(other, 'POST', path + '/contracts', payload, expected=403)
        self.api('supplier', 'POST', path + '/contracts', payload, expected=403)
        self.assertEqual(self.api('supplier', 'GET', path + '/contracts')['items'], [saved])
        self.api(other, 'GET', path + '/contracts', expected=403)
        self.api('stranger_supplier', 'GET', path + '/contracts', expected=403)
        self.api(actor, 'DELETE', f'/tenant-files/{file_id}', expected=409)
        self.api('supplier', 'DELETE', f'/tenant-files/{file_id}', expected=403)
        document = self.api(actor, 'POST', '/supplier-documents', {
            'companyId': company, 'supplierId': self.fixture['supplierId'], 'docType': 'Договор',
            'title': 'SAME-CONTRACT', 'fileUrl': f'/tenant-files/{file_id}/content'})['id']
        # The buyer's archive remains private; only the saved contract source is shared.
        self.assertNotIn(document, [row['id'] for row in self.api('supplier', 'GET', '/supplier-documents')])
        self.assertNotIn(document, [row['id'] for row in self.api(other, 'GET', '/supplier-documents')])
        self.assertEqual(self.api('stranger_supplier', 'GET', '/supplier-documents'), [])
        self.api(other, 'DELETE', f'/supplier-documents/{document}', expected=403)
        self.api('supplier', 'DELETE', f'/supplier-documents/{document}', expected=403)
        for reader, expected in ((actor, 200), (other, 403), ('stranger_supplier', 403), ('supplier', 200)):
            with self.subTest(file=file_id, reader=reader):
                token = self.main.create_auth_token(self.fixture['users'][reader], two_factor_passed=True)
                response = self.client.get(f'/tenant-files/{file_id}/content', headers={'Authorization': 'Bearer ' + token})
                self.assertEqual(response.status_code, expected, response.text)
                if expected == 200:
                    self.assertEqual(response.content, content)
        self.sql('UPDATE supply_request_recipients SET visible_to_supplier=FALSE WHERE request_id=(SELECT request_id FROM supplier_offers WHERE id=%s)', (offer_id,))
        try:
            self.api('supplier', 'GET', f'/tenant-files/{file_id}/content', expected=403)
        finally:
            self.sql('UPDATE supply_request_recipients SET visible_to_supplier=TRUE WHERE request_id=(SELECT request_id FROM supplier_offers WHERE id=%s)', (offer_id,))

    def check_invoice_and_receipt(self, actor, other, company, project, offer_id, request_id):
        path = f'/supplier-offers/{offer_id}'
        today = dt.date.today().isoformat()
        invoice = self.api('supplier', 'POST', path + '/create-invoice', {
            'invoiceNumber': 'SAME-NUMBER', 'invoiceDate': today, 'amount': 200, 'vatAmount': 0})['id']
        self.api(other, 'PUT', f'/supplier-invoices/{invoice}', {'status': 'Утверждён'}, expected=403)
        self.api(actor, 'PUT', f'/supplier-invoices/{invoice}', {'status': 'Утверждён'})
        if company == 2:
            self.api(actor, 'PUT', f'/supplier-invoices/{invoice}', {'status': 'Оплачен', 'paidAmount': 200, 'paidAt': today})
        delivery = self.api('supplier', 'POST', path + '/ship', {
            'shippedQuantity': 2, 'waybillNumber': 'SAME-NUMBER', 'waybillDate': today})['id']
        self.api(actor, 'PUT', f'/supply-deliveries/{delivery}/receive', {'receivedQuantity': 2}, expected=409)
        receive = '/warehouse-receipts/confirm'
        received_qty = 2 if company == 2 else 1
        body = physical_receipt_payload(self, actor, delivery, received_qty)
        self.api(other, 'POST', receive, body, expected=403)
        self.api(actor, 'POST', receive, {**body, 'actualLines': [{**body['actualLines'][0], 'receivedQuantity': 3}]}, expected=400)
        # A global director role must not override a lower local membership.
        user_id = self.fixture['users'][actor]['id']
        self.sql("UPDATE user_company_roles SET role='бухгалтер' WHERE user_id=%s AND company_id=%s", (user_id, company))
        try:
            self.api(actor, 'POST', receive, body, expected=403)
        finally:
            self.sql("UPDATE user_company_roles SET role='директор' WHERE user_id=%s AND company_id=%s", (user_id, company))
        # Corrupt parent linkage must not write to another company's request.
        other_request = self.sql('SELECT id FROM supply_requests WHERE company_id<>%s LIMIT 1', (company,))[0][0]
        self.sql('UPDATE supply_deliveries SET request_id=%s WHERE id=%s', (other_request, delivery))
        try:
            with self.subTest(corrupt_delivery=delivery):
                self.api(actor, 'POST', receive, body, expected=409)
        finally:
            self.sql('UPDATE supply_deliveries SET request_id=%s WHERE id=%s', (request_id, delivery))
        with patch.object(self.main, '_create_supply_delivery_history', side_effect=RuntimeError('synthetic receipt failure')):
            with self.assertRaisesRegex(RuntimeError, 'synthetic receipt failure'):
                self.api(actor, 'POST', receive, body)
        self.assertEqual(self.sql('SELECT received_at FROM supply_deliveries WHERE id=%s', (delivery,)), [(None,)])
        self.assertEqual(self.sql('SELECT COUNT(*) FROM warehouse_invoices WHERE supply_delivery_id=%s', (delivery,)), [(0,)])
        accepted = self.api(actor, 'POST', receive, body)
        replay = self.api(actor, 'POST', receive, body)
        self.assertTrue(replay['alreadyReceived'])
        self.assertEqual(replay['warehouseInvoiceIds'], accepted['warehouseInvoiceIds'])
        self.assertEqual(self.sql('''SELECT j.company_id,p.name FROM material_inspection_journal j
            JOIN projects p ON p.id=j.project_id AND p.company_id=j.company_id WHERE j.delivery_id=%s''',
            (delivery,)), [(company,project)])
        self.assertEqual(self.sql('SELECT receipt_original_urls FROM supply_deliveries WHERE id=%s', (delivery,)), [(body['originalUrls'],)])
        self.api(other, 'POST', receive, body, expected=403)
        self.api(other, 'POST', receive, body, expected=403, **{'X-Company-Id': str(company)})
        self.assertEqual(self.sql('SELECT company_id,quantity FROM materials WHERE project=%s AND name=%s',
                                 (project, self.fixture['materialName'])), [(company, received_qty)])
        self.assertEqual(self.sql('SELECT company_id,status FROM supply_requests WHERE id=%s', (request_id,)),
                         [(company, 'Поставлено' if company == 2 else 'Проблема поставки')])
        self.assertEqual(self.sql('SELECT company_id FROM warehouse_invoices WHERE supply_delivery_id=%s', (delivery,)), [(company,)])
        if company == 3:
            self.assertEqual(self.sql('SELECT status FROM supplier_invoices WHERE id=%s', (invoice,)), [('Утверждён',)])
            self.api(actor, 'PUT', f'/supplier-invoices/{invoice}', {'status': 'Оплачен', 'paidAmount': 200, 'paidAt': today}, expected=400)
            self.api(actor, 'PUT', f'/supplier-invoices/{invoice}', {'status': 'Оплачен', 'paidAmount': 100, 'paidAt': today})
            self.assertEqual(self.sql('SELECT paid_amount FROM supplier_invoices WHERE id=%s', (invoice,)), [(100,)])
            self.assertEqual(self.sql('SELECT status FROM supplier_invoices WHERE id=%s', (invoice,)), [('Частично оплачен',)])
        if company == 3:
            claim = self.sql('SELECT id FROM supply_claims WHERE delivery_id=%s', (delivery,))[0][0]
            self.assertEqual(self.sql('SELECT shortage_quantity FROM supply_claims WHERE id=%s', (claim,)), [(1,)])
        else:
            claim = self.sql('''INSERT INTO supply_claims(delivery_id,request_id,offer_id,supplier_id,project,work_package)
                            VALUES(%s,%s,%s,%s,%s,%s) RETURNING id''',
                         (delivery, request_id, offer_id, self.fixture['supplierId'], project, self.fixture['workPackage']))[0][0]
        history = self.sql('SELECT id FROM supply_history WHERE company_id=%s', (company,))[0][0]
        for endpoint, identifier in (('/supply-deliveries', delivery), ('/supply-claims', claim), ('/supply-history', history)):
            with self.subTest(endpoint=endpoint, company=company):
                self.assertIn(identifier, [row['id'] for row in self.api(actor, 'GET', endpoint)])
                self.assertIn(identifier, [row['id'] for row in self.api('supplier', 'GET', endpoint)])
                self.assertNotIn(identifier, [row['id'] for row in self.api(other, 'GET', endpoint)])
                self.assertEqual(self.api('stranger_supplier', 'GET', endpoint), [])
        # The retired update route refuses every actor and cannot alter a claim.
        before_claim = self.sql('SELECT status,resolution FROM supply_claims WHERE id=%s', (claim,))
        for legacy_actor in (other, actor):
            self.api(legacy_actor, 'PUT', f'/supply-claims/{claim}',
                     {'resolution': 'Attempt through retired route'}, expected=409)
        self.assertEqual(self.sql('SELECT status,resolution FROM supply_claims WHERE id=%s', (claim,)),
                         before_claim)
        for method, endpoint, payload in (
            ('POST', f'/supply-deliveries/{delivery}/ai-check', {'parsedItems': [{'name': self.fixture['materialName'], 'quantity': 2}]}),
            ('PUT', f'/supply-history/{history}', {'status': 'Принято'}),
        ):
            with self.subTest(mutation=endpoint, company=company):
                self.api(other, method, endpoint, payload, expected=403)
                self.api(actor, method, endpoint, payload)
