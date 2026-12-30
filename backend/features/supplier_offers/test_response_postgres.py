"""Quote submission retries against authenticated HTTP and disposable PostgreSQL."""
import json
import os
import unittest
from uuid import uuid4
from concurrent.futures import ThreadPoolExecutor
from backend.features.supplier_access import test_postgres_chain as chain_support
from .test_retry_support import api_after_busy


@unittest.skipUnless(os.environ.get('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'Requires isolated PostgreSQL')
class SupplierResponsePostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        chain_support.PostgresSupplyChainTests.setUpClass.__func__(cls)
        conn = cls.main.get_db()
        try:
            with conn.cursor() as cur:
                cur.execute('SELECT sections_json FROM estimates WHERE id=%s', (cls.fixture['estimateId'],))
                sections = json.loads(cur.fetchone()[0])
                item = sections[0]['items'][0]
                item['quantity'] = 100
                sections[0]['items'].append(dict(item, id='chain-material-2', name=item['name'] + ' second'))
                cur.execute('UPDATE estimates SET sections_json=%s WHERE id=%s', (json.dumps(sections), cls.fixture['estimateId']))
            conn.commit()
        finally:
            conn.close()
    api = chain_support.PostgresSupplyChainTests.api
    sql = chain_support.PostgresSupplyChainTests.sql

    def quote(self, multi=False):
        f = self.fixture
        item = {key: f[key] for key in ('materialName', 'quantity', 'unit', 'workPackage')}
        item['quantity'] = 1
        items = [item, dict(item, materialName=item['materialName'] + ' second')] if multi else [item]
        request = self.api('director', 'POST', '/supply-requests', {
            'project': f['project'], 'companyId': f['companyId'], 'workPackage': f['workPackage'], 'items': items})
        path = '/supply-requests/' + str(request['id'])
        self.api('foreman', 'PUT', path, {'action': 'confirm_prorab'})
        self.api('director', 'POST', path + '/request-kp', {'supplierIds': [f['supplierId']]})
        offer = next(o for o in self.api('supplier', 'GET', '/supplier-offers') if o['requestId'] == request['id'])
        body = dict(action='respond', requestId=str(uuid4()), expectedRespondedAt=None,
                    pricePerUnit=100, totalPrice=250 if multi else 100, deliveryDays=1, paymentTerms='Постоплата',
                    itemsKp=[dict(line, pricePerUnit=100 + 50 * index) for index, line in enumerate(items)])
        return offer, '/supplier-offers/' + str(offer['id']), body

    def test_concurrent_retry_one_event_buyer_visibility_and_selected_offer_immutable(self):
        offer, path, body = self.quote()
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: api_after_busy(self, 'supplier', 'PUT', path, body), range(2)))
        self.assertEqual([r['id'] for r in results], [offer['id']] * 2)
        self.assertEqual(self.sql("SELECT COUNT(*) FROM supplier_offer_events WHERE offer_id=%s AND event_type='responded'", (offer['id'],)), [(1,)])
        buyer = next(o for o in self.api('director', 'GET', '/supplier-offers') if o['id'] == offer['id'])
        self.assertEqual(buyer['status'], 'Получено')
        self.assertEqual(buyer['totalPrice'], 100)
        self.assertEqual(json.loads(buyer['itemsKpJson'])[0]['pricePerUnit'], 100)
        self.api('supplier', 'PUT', path, dict(body, supplierMessage='changed same token'), expected=409)
        self.api('director', 'PUT', path, {'action': 'select'})
        replay = self.api('supplier', 'PUT', path, body)
        self.assertEqual(replay['status'], 'Утверждено')
        self.assertTrue(replay['submissionAccepted'])
        self.api('supplier', 'PUT', path, dict(body, requestId=str(uuid4())), expected=409)
        self.assertEqual(self.sql('SELECT status,total_price FROM supplier_offers WHERE id=%s', (offer['id'],)), [('Утверждено', 100)])

    def test_retry_requires_live_access_and_stale_edit_is_rejected(self):
        offer, path, body = self.quote()
        saved = self.api('supplier', 'PUT', path, body)
        snapshot = saved['partySnapshot']
        self.assertEqual(snapshot['offerId'], offer['id'])
        self.assertEqual(snapshot['requestId'], offer['requestId'])
        self.assertEqual(snapshot['companyId'], self.fixture['companyId'])
        self.assertEqual(snapshot['supplierId'], self.fixture['supplierId'])
        self.assertTrue(snapshot['buyer']['fullName'])
        self.assertTrue(snapshot['supplier']['fullName'])
        original_supplier_name = self.sql("SELECT name FROM suppliers WHERE id=%s", (self.fixture['supplierId'],))[0][0]
        self.sql("UPDATE suppliers SET name='Изменённый поставщик' WHERE id=%s", (self.fixture['supplierId'],))
        self.api('supplier', 'PUT', path, dict(body, requestId=str(uuid4()), supplierMessage='stale'), expected=409)
        revised = dict(body, requestId=str(uuid4()), expectedRespondedAt=saved['respondedAt'], supplierMessage='revision')
        updated = self.api('supplier', 'PUT', path, revised)
        self.assertEqual(updated['partySnapshot'], snapshot)
        self.sql("UPDATE suppliers SET name=%s WHERE id=%s", (original_supplier_name, self.fixture['supplierId']))
        self.api('stranger_supplier', 'PUT', path, body, expected=403)
        self.sql('UPDATE supply_request_recipients SET visible_to_supplier=FALSE WHERE request_id=%s', (offer['requestId'],))
        self.api('supplier', 'PUT', path, body, expected=403)

    def test_multiple_lines_reach_buyer_and_can_be_selected(self):
        offer, path, body = self.quote(multi=True)
        self.api('supplier', 'PUT', path, body)
        buyer = next(o for o in self.api('director', 'GET', '/supplier-offers') if o['id'] == offer['id'])
        lines = json.loads(buyer['itemsKpJson'])
        self.assertEqual([line['pricePerUnit'] for line in lines], [100, 150])
        self.assertEqual(buyer['totalPrice'], 250)
        self.api('director', 'PUT', path, {'action': 'select'})
        self.assertEqual(self.sql('SELECT status FROM supplier_offers WHERE id=%s', (offer['id'],)), [('Утверждено',)])

    def test_supply_specialist_sees_and_approves_only_assigned_company_objects(self):
        offer, path, body = self.quote()
        self.api('supplier', 'PUT', path, body)
        project = self.fixture['project']
        request_id = offer['requestId']
        other = 'SUPPLY CHAIN other object'
        foreign_project = 'SUPPLY CHAIN foreign object'
        self.sql("INSERT INTO projects(name,company_id,status,budget,archived) VALUES(%s,2,'В работе',1,FALSE)", (other,))
        self.sql("INSERT INTO projects(name,company_id,status,budget,archived) VALUES(%s,3,'В работе',1,FALSE)", (foreign_project,))

        def add_supply(email, company_id, projects):
            user_id = self.sql(
                """INSERT INTO users(name,email,password,role,active,company_id,assigned_projects,assigned_packages)
                   VALUES(%s,%s,%s,'снабженец',TRUE,%s,%s::jsonb,'[]'::jsonb) RETURNING id""",
                ('Снабженец ' + email, email, self.main.hash_password('Synthetic-local-only!2026'),
                 company_id, json.dumps(projects)),
            )[0][0]
            self.sql(
                """INSERT INTO user_company_roles
                       (user_id,company_id,platform_account_id,role,assigned_projects,assigned_packages,active,is_default)
                   VALUES(%s,%s,1,'снабженец',%s::jsonb,'[]'::jsonb,TRUE,TRUE)""",
                (user_id, company_id, json.dumps(projects)),
            )
            self.fixture['users'][email] = {
                'id': user_id, 'name': 'Снабженец ' + email, 'email': email, 'role': 'снабженец',
            }
            return user_id

        supply_id = add_supply('assigned-supply@supply-chain.invalid', 2, [])
        before = self.sql('SELECT password, role, company_id FROM users WHERE id=%s', (supply_id,))[0]
        # An empty assignment list is a company-wide scope for supply roles.
        self.assertIn(request_id, [row['id'] for row in self.api('assigned-supply@supply-chain.invalid', 'GET', '/supply-requests')])
        self.assertNotIn(offer['id'], [row['id'] for row in self.api('assigned-supply@supply-chain.invalid', 'GET', '/supplier-offers')])
        self.api('director', 'PUT', f'/users/{supply_id}/assigned-projects', {'assignedProjects': [project]})
        self.assertEqual(self.sql('SELECT password, role, company_id FROM users WHERE id=%s', (supply_id,))[0], before)
        self.assertEqual(
            self.sql('SELECT assigned_projects FROM user_company_roles WHERE user_id=%s AND company_id=2', (supply_id,))[0][0],
            [project],
        )
        self.assertIn(request_id, [row['id'] for row in self.api('assigned-supply@supply-chain.invalid', 'GET', '/supply-requests')])
        self.assertIn(offer['id'], [row['id'] for row in self.api('assigned-supply@supply-chain.invalid', 'GET', '/supplier-offers')])

        add_supply('other-object-supply@supply-chain.invalid', 2, [other])
        self.assertNotIn(request_id, [row['id'] for row in self.api('other-object-supply@supply-chain.invalid', 'GET', '/supply-requests')])
        self.assertNotIn(offer['id'], [row['id'] for row in self.api('other-object-supply@supply-chain.invalid', 'GET', '/supplier-offers')])
        self.api('other-object-supply@supply-chain.invalid', 'PUT', path, {'action': 'select'}, expected=403)

        add_supply('foreign-supply@supply-chain.invalid', 3, [foreign_project])
        self.assertNotIn(request_id, [row['id'] for row in self.api('foreign-supply@supply-chain.invalid', 'GET', '/supply-requests')])
        self.assertNotIn(offer['id'], [row['id'] for row in self.api('foreign-supply@supply-chain.invalid', 'GET', '/supplier-offers')])
        self.api('foreign-supply@supply-chain.invalid', 'PUT', path, {'action': 'select'}, expected=403)
        self.api('foreman', 'PUT', path, {'action': 'select'}, expected=403)

        chosen = self.api('assigned-supply@supply-chain.invalid', 'PUT', path, {'action': 'select'})
        self.assertEqual(chosen['status'], 'Утверждено')
        history = self.api('assigned-supply@supply-chain.invalid', 'GET', path + '/history')
        selected = [row for row in history if row.get('eventType') == 'selected']
        self.assertEqual(len(selected), 1)
        self.assertEqual(selected[0]['actorRole'], 'снабженец')
        self.assertIn('assigned-supply', selected[0]['actorName'])
        duplicate = self.client.request('PUT', path, json={'action': 'select'}, headers={
            'Authorization': 'Bearer ' + self.main.create_auth_token(self.fixture['users']['director'], two_factor_passed=True),
        })
        self.assertEqual(duplicate.status_code, 200, duplicate.text)
        self.assertEqual(duplicate.json()['id'], offer['id'])
        self.assertEqual(duplicate.json()['status'], 'Утверждено')
        self.assertTrue(duplicate.json().get('idempotent'))
        self.assertEqual(self.sql("SELECT status FROM supplier_offers WHERE id=%s", (offer['id'],)), [('Утверждено',)])
        self.assertEqual(self.sql(
            "SELECT COUNT(*) FROM supplier_offer_events WHERE offer_id=%s AND event_type='selected'",
            (offer['id'],),
        ), [(1,)])

        _second_offer, second_path, second_body = self.quote()
        self.api('supplier', 'PUT', second_path, second_body)
        director_choice = self.api('director', 'PUT', second_path, {'action': 'select'})
        self.assertEqual(director_choice['status'], 'Утверждено')
        director_history = self.api('director', 'GET', second_path + '/history')
        self.assertEqual(
            [row['actorRole'] for row in director_history if row.get('eventType') == 'selected'],
            ['директор'],
        )

    def test_supplier_sees_delivery_facts_only_when_the_buyer_reveals_them(self):
        offer, path, body = self.quote()
        self.api('supplier', 'PUT', path, body)
        request_id = offer['requestId']
        hidden = next(row for row in self.api('supplier', 'GET', '/supply-requests') if row['id'] == request_id)
        self.assertNotIn('supplierDelivery', hidden)
        self.assertNotIn('deliveryAddress', hidden)
        self.sql("UPDATE projects SET address=%s WHERE company_id=2 AND name=%s", ('ул. Школьная, 4', self.fixture['project']))
        self.sql(
            "UPDATE supply_requests SET delivery_window=%s, date=%s WHERE id=%s",
            ('9:00-17:00', '2026-12-20', request_id),
        )
        self.api('foreman', 'PUT', f'/supply-requests/{request_id}/supplier-delivery-visibility', {'enabled': True}, expected=403)
        self.api('stranger', 'PUT', f'/supply-requests/{request_id}/supplier-delivery-visibility', {'enabled': True}, expected=403)
        toggled = self.api('director', 'PUT', f'/supply-requests/{request_id}/supplier-delivery-visibility', {'enabled': True})
        self.assertTrue(toggled['enabled'])
        self.assertEqual(toggled['actorRole'], 'директор')
        revealed = next(row for row in self.api('supplier', 'GET', '/supply-requests') if row['id'] == request_id)
        self.assertEqual(revealed['supplierDelivery']['deliveryAddress'], 'ул. Школьная, 4')
        self.assertEqual(revealed['supplierDelivery']['acceptanceWindow'], '9:00-17:00')
        self.assertEqual(revealed['supplierDelivery']['desiredDeliveryDate'][:10], '2026-12-20')
        self.assertNotIn('deliveryAddress', revealed)
        self.assertNotIn('contactEmail', revealed)
        self.assertNotIn(request_id, [row['id'] for row in self.api('stranger_supplier', 'GET', '/supply-requests')])
        self.assertEqual(self.sql(
            """SELECT user_role, action FROM audit_log
                WHERE entity_type='supply_request' AND entity_id=%s AND action='show_supplier_delivery'""",
            (request_id,),
        ), [('директор', 'show_supplier_delivery')])
