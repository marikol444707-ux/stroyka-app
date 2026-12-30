"""Main-warehouse receipt of a project request on the production writer."""
import copy
import json
import os
import unittest
from unittest.mock import patch
from uuid import uuid4

from psycopg2.extras import Json, RealDictCursor

from backend.features.supplier_access.offer_party_snapshot import build_offer_party_snapshot
from backend.features.supplier_access.rfq_requester_snapshot import build_rfq_requester_snapshot
from .confirmation import confirm_receipt
from .receipt_originals_schema import SCHEMA_SQL


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL opt-in')
class MainDestinationReceiptPostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from backend.features.supplier_access.test_postgres_chain_support import build_fixture
        cls.main, cls.fixture, cleanup = build_fixture()
        cls.addClassCleanup(cleanup)
        conn = cls.main.get_db()
        try:
            with conn.cursor() as cur:
                cur.execute(SCHEMA_SQL)
                from ..supplier_payments.test_cancellations_postgres import migration
                cls.main._ensure_journal_source_columns(cur)
                migration(cur, '0023_quality_journal_owners.py')
                migration(cur, '0189_supply_delivery_destination.py')
                migration(cur, '0189_supply_delivery_destination.py')
                from ..material_traceability.receipt_lots import ensure_receipt_lot_schema
                from ..warehouse_distribution.test_postgres_support import migration as distribution_migration
                ensure_receipt_lot_schema(cur)
                distribution_migration(cur, 'upgrade')
            conn.commit()
        finally:
            conn.close()
        flag = patch.dict(os.environ, {'WAREHOUSE_DISTRIBUTION_ENABLED': '1'})
        flag.start()
        cls.addClassCleanup(flag.stop)

    def query(self, statement, values=()):
        conn = self.main.get_db()
        try:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(statement, values)
                return [dict(row) for row in cur.fetchall()] if cur.description else []
        finally:
            conn.close()

    def setUp(self):
        self.key = uuid4().hex[:12]
        self.project = 'Main dest ' + self.key
        self.material = 'Цемент основной ' + self.key
        self.user = self.fixture['users']['director']
        self.headers = {'x_company_id': '2', 'x_company_mode': 'company'}
        self.project_id = self.query('''INSERT INTO projects(company_id,name,status,archived)
            VALUES(2,%s,'В работе',FALSE) RETURNING id''', (self.project,))[0]['id']
        items = [dict(materialName=self.material, name=self.material, type='material', itemType='material',
                      quantity=2, unit='шт', workPackage='Основная', price=100,
                      priceMaterial=100, lineTotal=200)]
        self.query('''INSERT INTO estimates(company_id,project_id,project_name,name,version,
            sections_json,status,is_template,smeta_type,work_package)
            VALUES(2,%s,%s,'Receipt estimate','1',%s,'Активная',FALSE,'Заказчик','Основная')''',
            (self.project_id, self.project, json.dumps([dict(name='Основная', items=items)])))
        self.request_id = self.query('''INSERT INTO supply_requests(company_id,project,work_package,
            material_name,quantity,unit,items_json,status,delivery_warehouse_target)
            VALUES(2,%s,'Основная',%s,2,'шт',%s,'Заказано','main') RETURNING id''',
            (self.project, self.material, json.dumps(items)))[0]['id']
        requester = build_rfq_requester_snapshot(request_id=self.request_id, company_id=2,
            project_id=self.project_id, project_name=self.project, delivery_address='Synthetic address',
            company={'name': 'Synthetic buyer'}, actor=self.user, frozen_at='2026-10-17T10:00:00Z')
        self.query('UPDATE supply_requests SET requester_snapshot_json=%s WHERE id=%s',
                   (Json(requester), self.request_id))
        self.offer_id = self.query('''INSERT INTO supplier_offers(company_id,request_id,supplier_id,status,
            price_per_unit,total_price) VALUES(2,%s,%s,'Выбран',100,200) RETURNING id''',
            (self.request_id, self.fixture['supplierId']))[0]['id']
        parties = build_offer_party_snapshot(offer_id=self.offer_id, request_id=self.request_id,
            company_id=2, supplier_id=self.fixture['supplierId'], buyer={'fullName': 'Synthetic buyer',
            'inn': '7702222222'}, supplier={'fullName': 'Synthetic supplier', 'inn': '7701234567'},
            actor=self.fixture['users']['supplier'], frozen_at='2026-10-17T10:00:00Z')
        self.query('UPDATE supplier_offers SET party_snapshot_json=%s WHERE id=%s',
                   (Json(parties), self.offer_id))
        self.supplier_invoice_id = self.query('''INSERT INTO supplier_invoices(
            company_id,supplier_id,supplier_name,project_name,invoice_number,invoice_date,
            amount,status,offer_id,request_id,work_package,material_name)
            VALUES(2,%s,'Synthetic supplier',%s,%s,'2026-10-17',200,'Утверждён',%s,%s,'Основная',%s)
            RETURNING id''',
            (self.fixture['supplierId'], self.project, self.key, self.offer_id, self.request_id, self.material))[0]['id']
        self.delivery_id = self.query('''INSERT INTO supply_deliveries(company_id,request_id,
            offer_id,supplier_id,project,work_package,material_name,unit,planned_quantity,
            shipped_quantity,price_per_unit,total_price,waybill_number,waybill_date,status,
            delivery_warehouse_target)
            VALUES(2,%s,%s,%s,%s,'Основная',%s,'шт',2,2,100,200,%s,'2026-10-17','В пути','main')
            RETURNING id''',
            (self.request_id, self.offer_id, self.fixture['supplierId'], self.project, self.material, self.key))[0]['id']
        self.query('''INSERT INTO supplier_shipment_batches(company_id,offer_id,request_key,payload_hash,delivery_ids)
            VALUES(2,%s,%s,%s,%s)''', (self.offer_id, self.key, 'a' * 64, [self.delivery_id]))
        identity = self.query('''INSERT INTO file_ownership(company_id,project_id,file_url)
            VALUES(2,%s,%s) RETURNING id''', (self.project_id, '/synthetic/' + self.key))[0]['id']
        self.original = f'/tenant-files/{identity}/content'
        self.data = dict(companyId=2, project=self.project, projectId=self.project_id,
            document=dict(documentType='waybill', waybillNumber=self.key, waybillDate='2026-10-17',
                supplierInn='7701234567', buyerInn='7702222222',
                lines=[dict(materialName=self.material, quantity='2', unit='шт')]),
            originalUrls=[self.original], physicalReceiptConfirmed=True,
            actualLines=[dict(deliveryId=self.delivery_id, receivedQuantity='2', qualityStatus='Принято')])
        self.deps = dict(self.main._receipt_workflow_deps)
        callback = patch.object(self.main, '_run_project_ai_control_safely')
        callback.start()
        self.addCleanup(callback.stop)

    def confirm(self, data=None):
        return confirm_receipt(copy.deepcopy(data or self.data), self.user, self.headers, self.deps)

    def issue_to_project(self, warehouse_invoice_id, quantity):
        from fastapi.testclient import TestClient
        token = self.main.create_auth_token(self.fixture['users']['director'], two_factor_passed=True)
        headers = {'Authorization': 'Bearer ' + token, 'X-Company-Id': '2', 'X-Company-Mode': 'company'}
        with TestClient(self.main.app, raise_server_exceptions=False) as client:
            sources = client.get('/warehouse-distributions/sources?companyId=2', headers=headers)
            self.assertEqual(sources.status_code, 200, sources.text)
            lot_id = next(row['lotId'] for row in sources.json()['items']
                          if row['warehouseInvoiceId'] == warehouse_invoice_id)
            issued = client.post('/warehouse-distributions', headers=headers, json=dict(
                companyId=2, requestId=str(uuid4()), reason='M-11 на объект',
                rows=[dict(lotId=lot_id, projectId=self.project_id, quantity=quantity)]))
            self.assertEqual(issued.status_code, 200, issued.text)
            return issued.json()

    def test_main_destination_posts_stock_history_invoice_and_keeps_request_link(self):
        result = self.confirm()
        self.assertTrue(result['ok'])
        self.assertFalse(result['alreadyReceived'])
        self.assertEqual(self.query('SELECT quantity FROM warehouse_main WHERE company_id=2 AND name=%s',
                                   (self.material,)), [{'quantity': 2}])
        self.assertEqual(self.query('SELECT quantity FROM materials WHERE project=%s AND name=%s',
                                   (self.project, self.material)), [])
        invoice = self.query('''SELECT id, location, project, warehouse_target, supply_request_id, supply_delivery_id,
                supplier_invoice_id
            FROM warehouse_invoices WHERE supply_delivery_id=%s''', (self.delivery_id,))[0]
        self.assertEqual(invoice['location'], 'Основной склад')
        self.assertEqual(invoice['project'], self.project)
        self.assertEqual(invoice['warehouse_target'], 'main')
        self.assertEqual(invoice['supply_request_id'], self.request_id)
        self.assertEqual(invoice['supply_delivery_id'], self.delivery_id)
        supplier_invoice = self.query('''SELECT project_name, warehouse_invoice_id
            FROM supplier_invoices WHERE id=%s''', (self.supplier_invoice_id,))[0]
        self.assertEqual(supplier_invoice['project_name'], self.project)
        self.assertEqual(supplier_invoice['warehouse_invoice_id'], invoice['id'])
        self.assertEqual(invoice['supplier_invoice_id'], self.supplier_invoice_id)
        # Payment authorizes GET .../invoice/{id} by supplier_invoices.project_name.
        # An empty object is what currently returns 403 «Нет доступа к объекту».
        self.assertTrue(supplier_invoice['project_name'])
        self.assertEqual(invoice['project'] or invoice['location'], supplier_invoice['project_name'])
        history = self.query('''SELECT project, quantity FROM warehouse_history
            WHERE source_type='supply_delivery' AND source_id=%s''', (self.delivery_id,))
        self.assertEqual(history, [{'project': 'Основной склад', 'quantity': 2}])
        request = self.query('SELECT project, status, delivery_warehouse_target FROM supply_requests WHERE id=%s',
                             (self.request_id,))[0]
        self.assertEqual(request['project'], self.project)
        self.assertEqual(request['delivery_warehouse_target'], 'main')
        self.assertEqual(request['status'], 'Поставлено')
        delivery = self.query('SELECT status, received_quantity FROM supply_deliveries WHERE id=%s',
                              (self.delivery_id,))[0]
        self.assertEqual(delivery['status'], 'Принято')
        self.assertEqual(float(delivery['received_quantity']), 2)
        lot = self.query('''SELECT warehouse_target, warehouse_location, project_name, received_quantity, available_quantity
            FROM warehouse_receipt_lots WHERE warehouse_invoice_id=%s''', (invoice['id'],))[0]
        self.assertEqual(lot['warehouse_target'], 'main')
        self.assertEqual(lot['warehouse_location'], 'Основной склад')
        self.assertEqual(lot['project_name'], self.project)
        self.assertEqual(float(lot['received_quantity']), 2)
        replay = self.confirm()
        self.assertTrue(replay['alreadyReceived'])
        self.assertEqual(self.query('SELECT quantity FROM warehouse_main WHERE company_id=2 AND name=%s',
                                   (self.material,)), [{'quantity': 2}])
        self.assertEqual(self.query('SELECT count(*) AS n FROM warehouse_invoices WHERE supply_delivery_id=%s',
                                   (self.delivery_id,)), [{'n': 1}])
        self.assertEqual(self.query('SELECT count(*) AS n FROM warehouse_receipt_lots WHERE warehouse_invoice_id=%s',
                                   (invoice['id'],)), [{'n': 1}])
        cash_before = self.query('SELECT count(*) AS n FROM project_payments')[0]['n']
        self.issue_to_project(invoice['id'], '2')
        self.assertEqual(self.query('SELECT quantity FROM warehouse_main WHERE company_id=2 AND name=%s',
                                   (self.material,)), [{'quantity': 0}])
        self.assertEqual(self.query('SELECT quantity FROM materials WHERE project=%s AND name=%s',
                                   (self.project, self.material)), [{'quantity': 2}])
        self.assertEqual(self.query('SELECT count(*) AS n FROM project_payments')[0]['n'], cash_before)

    def test_legacy_null_destination_still_posts_to_the_object_warehouse(self):
        self.query('UPDATE supply_requests SET delivery_warehouse_target=NULL WHERE id=%s', (self.request_id,))
        self.query('UPDATE supply_deliveries SET delivery_warehouse_target=NULL WHERE id=%s', (self.delivery_id,))
        result = self.confirm()
        self.assertTrue(result['ok'])
        self.assertEqual(self.query('SELECT quantity FROM materials WHERE project=%s AND name=%s',
                                   (self.project, self.material)), [{'quantity': 2}])
        self.assertEqual(self.query('SELECT quantity FROM warehouse_main WHERE company_id=2 AND name=%s',
                                   (self.material,)), [])
        invoice = self.query('SELECT warehouse_target, project FROM warehouse_invoices WHERE supply_delivery_id=%s',
                             (self.delivery_id,))[0]
        self.assertEqual(invoice['warehouse_target'], 'object')
        self.assertEqual(invoice['project'], self.project)

    def test_partial_quantity_on_main_warehouse_does_not_duplicate_stock_on_replay(self):
        self.data['actualLines'][0]['receivedQuantity'] = '1'
        self.data['actualLines'][0]['qualityStatus'] = 'Недостача'
        first = self.confirm()
        self.assertTrue(first['ok'])
        self.assertEqual(self.query('SELECT quantity FROM warehouse_main WHERE company_id=2 AND name=%s',
                                   (self.material,)), [{'quantity': 1}])
        replay = self.confirm()
        self.assertTrue(replay['alreadyReceived'])
        self.assertEqual(self.query('SELECT quantity FROM warehouse_main WHERE company_id=2 AND name=%s',
                                   (self.material,)), [{'quantity': 1}])
        self.assertEqual(self.query('SELECT quantity FROM materials WHERE project=%s', (self.project,)), [])


if __name__ == '__main__':
    unittest.main()
