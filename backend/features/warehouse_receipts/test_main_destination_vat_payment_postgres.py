"""VAT receipt to the main warehouse, then accountant payment on the request project."""
import json
import os
from decimal import Decimal
from uuid import uuid4
import unittest


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL opt-in')
class MainDestinationVatPaymentPostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from backend.features.supplier_payments.test_receipt_vat_postgres import ReceiptVatTests
        ReceiptVatTests.setUpClass()
        cls.vat_cls = ReceiptVatTests
        cls.main = ReceiptVatTests.main
        cls.fixture = ReceiptVatTests.fixture
        conn = cls.main.get_db()
        try:
            with conn.cursor() as cur:
                from ..supplier_payments.test_cancellations_postgres import migration
                migration(cur, '0189_supply_delivery_destination.py')
            conn.commit()
        finally:
            conn.close()

    def setUp(self):
        self.vat = self.vat_cls('test_partial_receipts_preserve_declared_vat_without_second_debt')
        self.vat.setUp()
        self.addCleanup(self.vat.doCleanups)
        self.vat.sql('UPDATE supply_requests SET delivery_warehouse_target=%s WHERE id=%s',
                     ('main', self.vat.request_id))

    def ship(self):
        delivery_id = self.vat.ship()
        self.vat.sql('UPDATE supply_deliveries SET delivery_warehouse_target=%s WHERE id=%s',
                     ('main', delivery_id))
        return delivery_id

    def test_three_shipments_two_lines_one_main_warehouse_debt(self):
        from ..supplier_payments.test_invoice_line_creation_postgres import InvoiceLineCreationPostgresTests
        vat = self.vat
        InvoiceLineCreationPostgresTests.setUp(vat)
        sql = vat.sql
        sql("UPDATE supply_requests SET delivery_warehouse_target='main' WHERE id=%s", (vat.request_id,))
        first = vat.request_items[0]
        second = dict(first, materialName='Synthetic second VAT line', quantity='1')
        sections = json.loads(sql('SELECT sections_json FROM estimates WHERE id=%s', (self.fixture['estimateId'],))[0][0])
        sections[0]['items'].append(dict(sections[0]['items'][0], id='line-two', name=second['materialName']))
        sql('UPDATE estimates SET sections_json=%s WHERE id=%s', (json.dumps(sections), self.fixture['estimateId']))
        vat.raw_sources([first, second], [dict(second, pricePerUnit='100', totalPrice='100'),
                                         dict(first, pricePerUnit='50', totalPrice='100')])
        vat.invoice = vat.create(dict(vat.payload, vatAmount='16.67', lineTaxes=[
            dict(sourceOfferPosition=1, vatAmount='16.67'), dict(sourceOfferPosition=0, vatAmount='0.00')]))['id']
        vat.api('director', 'PUT', f'/supplier-invoices/{vat.invoice}', {'status':'Утверждён'})
        before = sql('SELECT count(*),sum(amount) FROM project_payments')
        ids = []
        for item in (first, second, first):
            result = vat.api('supplier', 'POST', vat.path+'/ship', dict(requestId=str(uuid4()),
                waybillNumber='SPLIT-'+uuid4().hex, waybillDate='2026-09-28',
                shippedItems=[dict(item, shippedQuantity='1')]))
            delivery = result['id']
            ids.append(vat.receive(delivery)['invoiceId'])
            self.assertTrue(vat.receive(delivery)['alreadyReceived'])
        self.assertEqual(sql("""SELECT warehouse_target,total_with_vat,total_vat FROM warehouse_invoices
            WHERE id=ANY(%s) ORDER BY id""", (ids,)),
            [('main',50,Decimal('8.34')), ('main',100,0), ('main',50,Decimal('8.33'))])
        self.assertEqual(sql('SELECT count(*),sum(amount) FROM project_payments'), before)
        balance = vat.api('accountant', 'GET', f'/companies/2/supplier-payment-documents/invoice/{vat.invoice}')
        self.assertEqual(balance['remainingAmount'], '200.00')
        self.assertEqual(balance['scope']['projectName'], self.fixture['project'])

    def test_vat_partial_receipt_to_main_can_be_approved_paid_and_replayed(self):
        sql = self.vat.sql
        before_cash = sql('SELECT count(*),sum(amount) FROM project_payments')
        before_object = sql('''SELECT COALESCE(sum(quantity),0) FROM materials
            WHERE company_id=2 AND project=%s AND name=%s''',
            (self.fixture['project'], self.fixture['materialName']))[0][0]
        before_main = sql('''SELECT COALESCE(sum(quantity),0) FROM warehouse_main
            WHERE company_id=2 AND name=%s''', (self.fixture['materialName'],))[0][0]
        warehouses = []
        for _ in range(2):
            delivery_id = self.ship()
            result = self.vat.receive(delivery_id)
            warehouses.append(result['invoiceId'])
            self.assertTrue(self.vat.receive(delivery_id)['alreadyReceived'])
        self.assertEqual(sql('''SELECT warehouse_target, location, project FROM warehouse_invoices
            WHERE id=ANY(%s) ORDER BY id''', (warehouses,)),
            [('main', 'Основной склад', self.fixture['project'])] * 2)
        self.assertEqual(sql('''SELECT COALESCE(sum(quantity),0) FROM materials
            WHERE company_id=2 AND project=%s AND name=%s''',
            (self.fixture['project'], self.fixture['materialName']))[0][0], before_object)
        self.assertEqual(sql('''SELECT COALESCE(sum(quantity),0) FROM warehouse_main
            WHERE company_id=2 AND name=%s''', (self.fixture['materialName'],))[0][0], before_main + 2)
        self.assertEqual(sql('SELECT count(*),sum(amount) FROM project_payments'), before_cash)
        snapshot = self.vat.api('accountant', 'GET',
            f'/companies/2/supplier-payment-documents/invoice/{self.vat.invoice}')
        self.assertEqual(snapshot['scope']['projectName'], self.fixture['project'])
        self.assertEqual(snapshot['remainingAmount'], '200.00')
        self.assertEqual(sql('SELECT status, project_name FROM supplier_invoices WHERE id=%s',
                             (self.vat.invoice,)), [('Утверждён', self.fixture['project'])])
        self.vat.pay('200.00')
        self.assertEqual(sql('SELECT amount,vat_amount,paid_amount,project_name FROM supplier_invoices WHERE id=%s',
                             (self.vat.invoice,)), [(200, 34, 200, self.fixture['project'])])
        paid = sql('''SELECT COALESCE(sum(amount),0) FROM project_payments
            WHERE project_name=%s''', (self.fixture['project'],))[0][0]
        self.assertEqual(float(paid), float(before_cash[0][1] or 0) + 200)


if __name__ == '__main__':
    unittest.main()
