"""Main-warehouse supply chain with the test-copy flags left off."""
import datetime as dt
import os
import unittest
from unittest.mock import patch
from uuid import uuid4

from backend.features.warehouse_receipts.test_http_support import confirm_test_receipt, physical_receipt_payload


FLAGS_OFF = dict(
    WAREHOUSE_DISTRIBUTION_ENABLED='0',
    WAREHOUSE_DISTRIBUTION_TRANSFERS_ENABLED='0',
    SUPPLIER_VAT_RECEIPTS_ENABLED='0',
    SUPPLIER_INVOICE_LINE_SPECS_ENABLED='0',
    SUPPLIER_PARTIAL_RECEIPTS_ENABLED='0',
    OWNED_DELIVERY_SOURCES_ENABLED='0',
    OWNED_DELIVERY_QUALITY_ENABLED='0',
    SUPPLIER_PAYMENTS_ENABLED='1',
    SUPPLIER_DEAL_PARTIES_ENABLED='1',
    SUPPLIER_CONTRACT_SNAPSHOTS_ENABLED='1',
    SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED='1',
)


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL opt-in')
class MainDestinationFlagsOffPostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from fastapi.testclient import TestClient
        from backend.features.supplier_access.test_postgres_chain_support import build_fixture
        cls.main, cls.fixture, cleanup = build_fixture(contract_review=True, document_bindings=True)
        cls.addClassCleanup(cleanup)
        cls.client = TestClient(cls.main.app, raise_server_exceptions=False)
        cls.addClassCleanup(cls.client.close)
        from backend.features.supplier_access.test_postgres_chain import install_receipt_ownership
        install_receipt_ownership(cls.main)
        conn = cls.main.get_db()
        try:
            with conn.cursor() as cur:
                from ..supplier_payments.test_cancellations_postgres import migration
                migration(cur, '0189_supply_delivery_destination.py')
                migration(cur, '0045_supplier_payment_ledger.py')
                migration(cur, '0155_supplier_goods_returns.py')
                from ..material_traceability.receipt_lots import ensure_receipt_lot_schema
                ensure_receipt_lot_schema(cur)
                migration(cur, '0156_main_goods_returns.py')
                from backend.features.supplier_payments.goods_return_schema import (
                    ensure_goods_return_settlement_schema)
                ensure_goods_return_settlement_schema(cur)
            conn.commit()
        finally:
            conn.close()

    def setUp(self):
        flags = patch.dict(os.environ, FLAGS_OFF)
        flags.start()
        self.addCleanup(flags.stop)
        self.sql("INSERT INTO company_requisites(company_id,full_name,inn) SELECT 2,'Synthetic buyer','7702222222' WHERE NOT EXISTS (SELECT 1 FROM company_requisites WHERE company_id=2)")

    def api(self, actor, method, path, payload=None, expected=200):
        user = self.fixture['users'][actor]
        token = self.main.create_auth_token(user, two_factor_passed=True)
        response = self.client.request(method, path, json=payload, headers={
            'Authorization': 'Bearer ' + token, 'X-Company-Id': '2', 'X-Company-Mode': 'company',
        })
        self.assertEqual(response.status_code, expected, (actor, method, path, response.status_code, response.text))
        return response.json()

    def sql(self, statement, params=()):
        conn = self.main.get_db()
        try:
            with conn.cursor() as cur:
                cur.execute(statement, params)
                return cur.fetchall() if cur.description else []
        finally:
            conn.close()

    def add_role(self, role):
        if role in self.fixture['users']:
            return self.fixture['users'][role]
        email = f'role-{uuid4().hex}@example.invalid'
        uid = self.sql("""INSERT INTO users(name,email,password,role,company_id,active,assigned_projects,assigned_packages)
            SELECT %s,%s,password,%s,2,true,assigned_projects,assigned_packages FROM users WHERE id=%s RETURNING id""",
            (role, email, role, self.fixture['users']['foreman']['id']))[0][0]
        self.sql("""INSERT INTO user_company_roles(user_id,company_id,role,platform_account_id,active,is_default,assigned_projects,assigned_packages)
            SELECT %s,2,%s,1,true,true,assigned_projects,assigned_packages FROM user_company_roles
            WHERE user_id=%s AND company_id=2""",
            (uid, role, self.fixture['users']['foreman']['id']))
        self.fixture['users'][role] = dict(self.fixture['users']['foreman'], id=uid, role=role, name=role, email=email)
        return self.fixture['users'][role]

    def prepare_order(self, *, quantity=2, vat=False, destination='main', material=None):
        f = self.fixture
        material = material or f['materialName']
        item = dict(materialName=material, quantity=quantity, unit=f['unit'], workPackage=f['workPackage'])
        request = self.api('director', 'POST', '/supply-requests', dict(
            project=f['project'], projectId=f['projectId'], companyId=2, workPackage=f['workPackage'],
            items=[item], deliveryWarehouseTarget=destination))
        request_id = request['id']
        path = f'/supply-requests/{request_id}'
        if request.get('status') != 'Утверждена':
            self.api('foreman', 'PUT', path, dict(action='confirm_prorab'))
        self.api('director', 'POST', path + '/request-kp', dict(supplierIds=[f['supplierId']]))
        offer = next(row for row in self.api('supplier', 'GET', '/supplier-offers') if row['requestId'] == request_id)
        offer_path = f"/supplier-offers/{offer['id']}"
        total = 100 * quantity
        self.api('supplier', 'PUT', offer_path, dict(
            action='respond', pricePerUnit=100, totalPrice=total, deliveryDays=1,
            paymentTerms='Постоплата', vatIncluded=vat,
            itemsKp=[dict(item, pricePerUnit=100, totalPrice=total, deliveryDays=1)]))
        self.api('director', 'PUT', offer_path, dict(action='select'))
        self.api('director', 'PUT', offer_path + '/parties', dict(
            buyerCompanyId=2, payerCompanyId=2, expectedVersion=0, reason='Flags-off destination'))
        invoice = self.api('supplier', 'POST', offer_path + '/create-invoice', dict(
            invoiceNumber='MAIN-' + uuid4().hex[:10], invoiceDate=dt.date.today().isoformat(),
            amount=total, vatAmount=20 if vat else 0))
        self.api('accountant', 'PUT', f"/supplier-invoices/{invoice['id']}", dict(
            status='Утверждён', approvedBy='Local finance'))
        return request_id, offer_path, invoice['id'], total

    def ship(self, offer_path, quantity):
        shipment = self.api('supplier', 'POST', offer_path + '/ship', dict(
            shippedQuantity=quantity, waybillNumber='WB-' + uuid4().hex[:8],
            waybillDate=dt.date.today().isoformat()))
        return shipment['id'] if isinstance(shipment, dict) and shipment.get('id') else shipment[0]['id']

    def receive_echo(self, actor, delivery_id, quantity, target):
        payload = physical_receipt_payload(self, 'foreman', delivery_id, quantity)
        payload['deliveryWarehouseTarget'] = target
        payload['actualLines'][0]['receivedQuantity'] = quantity
        return self.api(actor, 'POST', '/warehouse-receipts/confirm', payload)

    def test_flags_off_chain_receipt_payment_return_and_classic_transfer(self):
        self.add_role('кладовщик')
        self.add_role('главный_инженер')
        material = 'Основной цемент ' + uuid4().hex[:6]
        self.sql('''UPDATE estimates SET sections_json=%s WHERE id=%s''', (
            __import__('json').dumps([dict(name=self.fixture['workPackage'], items=[dict(
                name=material, type='material', itemType='material', unit=self.fixture['unit'],
                quantity=2, price=100, priceMaterial=100, lineTotal=200,
                workPackage=self.fixture['workPackage'])])]),
            self.fixture['estimateId']))
        request_id, offer_path, invoice_id, total = self.prepare_order(
            quantity=2, vat=True, destination='main', material=material)
        first = self.ship(offer_path, 1)
        listed = next(row for row in self.api('foreman', 'GET', '/supply-deliveries') if row['id'] == first)
        self.assertEqual(listed['deliveryWarehouseTarget'], 'main')
        payload = physical_receipt_payload(self, 'foreman', first, 1)
        payload['deliveryWarehouseTarget'] = 'main'
        blocked = self.api('главный_инженер', 'POST', '/warehouse-receipts/confirm', payload, expected=403)
        self.assertEqual(blocked.get('detail'), 'Главный инженер принимает поставки только на объект по накладной')
        received = self.receive_echo('foreman', first, 1, listed['deliveryWarehouseTarget'])
        self.assertTrue(received['warehouseInvoiceIds'])
        invoice = self.sql('''SELECT location, project, warehouse_target, total_vat, selected_action
            FROM warehouse_invoices WHERE supply_delivery_id=%s''', (first,))[0]
        self.assertEqual(invoice[0], 'Основной склад')
        self.assertEqual(invoice[1], self.fixture['project'])
        self.assertEqual(invoice[2], 'main')
        self.assertEqual(invoice[4], 'supply_receipt_partial')
        self.assertEqual(float(self.sql('SELECT quantity FROM warehouse_main WHERE company_id=2 AND name=%s',
                                        (material,))[0][0]), 1)
        self.assertEqual(self.sql('SELECT quantity FROM materials WHERE project=%s AND name=%s',
                                  (self.fixture['project'], material)), [])
        replay = self.receive_echo('кладовщик', first, 1, 'main')
        self.assertTrue(replay['alreadyReceived'])
        second = self.ship(offer_path, 1)
        self.receive_echo('кладовщик', second, 1, 'main')
        history_ids = {row[0] for row in self.sql(
            'SELECT id FROM supply_history WHERE company_id=2 AND delivery_id IN (%s,%s)', (first, second))}
        self.assertEqual(len(history_ids), 2)
        for actor in ('accountant', 'supplier', 'кладовщик'):
            history = [row for row in self.api(actor, 'GET', '/supply-history') if row['id'] in history_ids]
            self.assertEqual(len(history), 2)
            self.assertTrue(all(row['deliveryWarehouseTarget'] == 'main' for row in history))
        self.assertEqual(float(self.sql('SELECT quantity FROM warehouse_main WHERE company_id=2 AND name=%s',
                                        (material,))[0][0]), 2)
        self.assertEqual(self.sql('SELECT status FROM supply_requests WHERE id=%s', (request_id,)), [('Поставлено',)])
        self.api('accountant', 'PUT', f'/supplier-invoices/{invoice_id}', dict(
            status='Оплачен', paidAmount=total, paidAt=dt.date.today().isoformat(), paidBy='Local finance'))
        payment = self.api('accountant', 'POST', '/project-payments', dict(
            projectName=self.fixture['project'], workPackage=self.fixture['workPackage'], amount=total,
            note='Оплата поставки на основной склад', date=dt.date.today().isoformat(), paidBy='Local finance'))
        self.assertEqual(self.sql('SELECT project_name FROM project_payments WHERE id=%s', (payment['id'],)),
                         [(self.fixture['project'],)])
        returns = self.api('кладовщик', 'GET', f'/companies/2/supplier-returns/delivery/{first}')
        self.assertGreater(float(returns['available']), 0)
        self.api('кладовщик', 'POST', f'/companies/2/supplier-returns/delivery/{first}', dict(
            requestId=str(uuid4()), documentNumber='RET-' + uuid4().hex[:6],
            documentDate=dt.date.today().isoformat(), confirmed=True, quantity='1',
            expectedReturned='0', warehouseInvoiceId=returns['warehouseInvoiceId']))
        self.assertEqual(float(self.sql('SELECT quantity FROM warehouse_main WHERE company_id=2 AND name=%s',
                                        (material,))[0][0]), 1)
        warehouse_id = self.sql('SELECT id FROM warehouse_invoices WHERE supply_delivery_id=%s', (second,))[0][0]
        moved = self.api('кладовщик', 'POST', '/warehouse-movements', dict(
            materialName=material, fromLocation='Основной склад',
            toLocation=self.fixture['project'], quantity=1, unit=self.fixture['unit'],
            workPackage=self.fixture['workPackage'], date=dt.date.today().isoformat(),
            invoiceId=warehouse_id, invoiceLineIndex=0,
            notes='Перемещение без распределения'))
        self.assertTrue(moved.get('id'))
        self.assertEqual(float(self.sql('SELECT COALESCE(sum(quantity),0) FROM warehouse_main WHERE company_id=2 AND name=%s',
                                        (material,))[0][0]), 0)
        self.assertEqual(float(self.sql('SELECT quantity FROM materials WHERE project=%s AND name=%s',
                                        (self.fixture['project'], material))[0][0]), 1)
        self.assertEqual(self.sql('SELECT count(*) FROM project_payments WHERE project_name=%s',
                                  (self.fixture['project'],))[0][0], 1)
        vats = self.sql('''SELECT total_vat FROM warehouse_invoices
            WHERE supply_delivery_id IN (%s,%s) ORDER BY id''', (first, second))
        self.assertEqual(sum(float(row[0]) for row in vats), 20)

    def test_object_receipt_echo_from_storekeeper_and_multiline_confirm(self):
        self.add_role('кладовщик')
        material = 'Объектный цемент ' + uuid4().hex[:6]
        self.sql('''UPDATE estimates SET sections_json=%s WHERE id=%s''', (
            __import__('json').dumps([dict(name=self.fixture['workPackage'], items=[dict(
                name=material, type='material', itemType='material', unit=self.fixture['unit'],
                quantity=2, price=100, priceMaterial=100, lineTotal=200,
                workPackage=self.fixture['workPackage'])])]),
            self.fixture['estimateId']))
        request_id, offer_path, _invoice, _total = self.prepare_order(
            quantity=2, vat=False, destination='object', material=material)
        delivery_id = self.ship(offer_path, 2)
        listed = next(row for row in self.api('foreman', 'GET', '/supply-deliveries') if row['id'] == delivery_id)
        self.assertEqual(listed['deliveryWarehouseTarget'], 'object')
        received = self.receive_echo('кладовщик', delivery_id, 2, 'object')
        self.assertTrue(received.get('warehouseInvoiceIds') or received.get('ok'))
        history_id = self.sql('SELECT id FROM supply_history WHERE company_id=2 AND delivery_id=%s', (delivery_id,))[0][0]
        history = next(row for row in self.api('accountant', 'GET', '/supply-history') if row['id'] == history_id)
        self.assertEqual(history['deliveryWarehouseTarget'], 'object')
        self.assertEqual(float(self.sql('SELECT quantity FROM materials WHERE project=%s AND name=%s',
                                        (self.fixture['project'], material))[0][0]), 2)
        self.assertEqual(self.sql('SELECT delivery_warehouse_target FROM supply_requests WHERE id=%s', (request_id,)),
                         [(None,)])

    def test_history_destination_requires_exact_delivery_identity(self):
        f = self.fixture
        request_id = 876543
        material = 'Synthetic history identity ' + uuid4().hex[:6]
        def delivery(company, destination):
            return self.sql("""INSERT INTO supply_deliveries(company_id,request_id,supplier_id,project,
                work_package,material_name,unit,delivery_warehouse_target) VALUES(%s,%s,%s,%s,%s,%s,%s,%s)
                RETURNING id""", (company, request_id, f['supplierId'], f['project'], f['workPackage'],
                material, f['unit'], destination))[0][0]
        own_main = delivery(2, 'main')
        own_default = delivery(2, None)
        foreign = delivery(3, 'main')
        def history(link, *, request=request_id, supplier=f['supplierId'], name=material, company=2):
            return self.sql("""INSERT INTO supply_history(company_id,request_id,delivery_id,supplier_id,project,
                work_package,material_name,unit,status,quantity) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,'Принято',1)
                RETURNING id""", (company, request, link, supplier, f['project'], f['workPackage'],
                name, f['unit']))[0][0]
        expected = {
            history(own_main): 'main', history(own_default): 'object',
            history(None): None, history(foreign): None,
            history(own_main, request=request_id+1): None,
            history(own_main, supplier=f['supplierId']+123): None,
            history(own_main, name=material+' other'): None,
        }
        hidden = history(own_main, company=3)
        rows = {row['id']: row for row in self.api('accountant', 'GET', '/supply-history')}
        self.assertNotIn(hidden, rows)
        self.assertEqual({key: rows[key]['deliveryWarehouseTarget'] for key in expected}, expected)

    def test_multiline_waybill_echo_does_not_freeze_the_second_line(self):
        first = 'Линия один ' + uuid4().hex[:6]
        second = 'Линия два ' + uuid4().hex[:6]
        items = [dict(name=name, type='material', itemType='material', unit=self.fixture['unit'],
                      quantity=1, price=100, priceMaterial=100, lineTotal=100,
                      workPackage=self.fixture['workPackage']) for name in (first, second)]
        self.sql('UPDATE estimates SET sections_json=%s WHERE id=%s', (
            __import__('json').dumps([dict(name=self.fixture['workPackage'], items=items)]),
            self.fixture['estimateId']))
        request = self.api('director', 'POST', '/supply-requests', dict(
            project=self.fixture['project'], projectId=self.fixture['projectId'], companyId=2,
            workPackage=self.fixture['workPackage'], deliveryWarehouseTarget='main',
            items=[dict(materialName=name, quantity=1, unit=self.fixture['unit'],
                        workPackage=self.fixture['workPackage']) for name in (first, second)]))
        path = f"/supply-requests/{request['id']}"
        if request.get('status') != 'Утверждена':
            self.api('foreman', 'PUT', path, dict(action='confirm_prorab'))
        self.api('director', 'POST', path + '/request-kp', dict(supplierIds=[self.fixture['supplierId']]))
        offer = next(row for row in self.api('supplier', 'GET', '/supplier-offers') if row['requestId'] == request['id'])
        offer_path = f"/supplier-offers/{offer['id']}"
        self.api('supplier', 'PUT', offer_path, dict(
            action='respond', pricePerUnit=100, totalPrice=200, deliveryDays=1, paymentTerms='Постоплата',
            vatIncluded=False, itemsKp=[dict(materialName=name, quantity=1, unit=self.fixture['unit'],
                workPackage=self.fixture['workPackage'], pricePerUnit=100, totalPrice=100, deliveryDays=1)
                for name in (first, second)]))
        self.api('director', 'PUT', offer_path, dict(action='select'))
        self.api('director', 'PUT', offer_path + '/parties', dict(
            buyerCompanyId=2, payerCompanyId=2, expectedVersion=0, reason='Multiline destination'))
        invoice = self.api('supplier', 'POST', offer_path + '/create-invoice', dict(
            invoiceNumber='MULTI-' + uuid4().hex[:8], invoiceDate=dt.date.today().isoformat(),
            amount=200, vatAmount=0))
        self.api('accountant', 'PUT', f"/supplier-invoices/{invoice['id']}", dict(
            status='Утверждён', approvedBy='Local finance'))
        shipment = self.api('supplier', 'POST', offer_path + '/ship', dict(
            waybillNumber='WB-' + uuid4().hex[:8], waybillDate=dt.date.today().isoformat()))
        deliveries = shipment if isinstance(shipment, list) else shipment.get('deliveries') or [shipment]
        ids = [row['id'] for row in deliveries]
        self.assertEqual(len(ids), 2)
        from backend.features.warehouse_receipts.test_http_support import upload_receipt_document
        listed = [row for row in self.api('foreman', 'GET', '/supply-deliveries') if row['id'] in ids]
        parties = listed[0]['documentParties']
        document = dict(documentType='waybill', waybillNumber=listed[0]['waybillNumber'],
            waybillDate=listed[0]['waybillDate'], supplierInn=parties['supplier']['inn'],
            buyerInn=parties['buyer']['inn'], lines=[
                dict(materialName=row['materialName'], unit=row['unit'], quantity=row['shippedQuantity'])
                for row in listed])
        original = upload_receipt_document(self, 'foreman', 2, self.fixture['project'], document)
        payload = dict(companyId=2, project=self.fixture['project'], document=document,
            originalUrls=[original], physicalReceiptConfirmed=True, deliveryWarehouseTarget='main',
            actualLines=[dict(deliveryId=row['id'], receivedQuantity=1, qualityStatus='Принято') for row in listed])
        preview = self.api('foreman', 'POST', '/warehouse-receipts/resolve', payload)
        self.assertEqual(preview['status'], 'match', preview)
        confirmed = self.api('foreman', 'POST', '/warehouse-receipts/confirm', payload)
        self.assertTrue(confirmed.get('ok'))
        self.assertEqual(float(self.sql('SELECT COALESCE(sum(quantity),0) FROM warehouse_main WHERE company_id=2 AND name=ANY(%s)',
                                        ([first, second],))[0][0]), 2)
