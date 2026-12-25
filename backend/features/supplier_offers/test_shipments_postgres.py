"""Authenticated shipment/receipt races in an empty disposable PostgreSQL DB."""
from decimal import Decimal
import os
import unittest
from uuid import uuid4
from concurrent.futures import ThreadPoolExecutor
from backend.features.supplier_offers import test_response_postgres as support
from .test_retry_support import api_after_busy
from backend.features.warehouse_receipts.test_http_support import confirm_test_receipt, physical_receipt_payload


@unittest.skipUnless(os.environ.get('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'Requires isolated PostgreSQL')
class ShipmentPostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        support.SupplierResponsePostgresTests.setUpClass.__func__(cls)
        support.chain_support.install_receipt_ownership(cls.main)
    api = support.SupplierResponsePostgresTests.api
    sql = support.SupplierResponsePostgresTests.sql
    quote = support.SupplierResponsePostgresTests.quote

    def approved(self, multi=False, *, invoiced=True):
        self.sql("INSERT INTO company_requisites(company_id,full_name,inn) SELECT 2,'Synthetic buyer','7702222222' WHERE NOT EXISTS (SELECT 1 FROM company_requisites WHERE company_id=2)")
        offer, path, body = self.quote(multi)
        self.api('supplier', 'PUT', path, body)
        self.api('director', 'PUT', path, {'action': 'select'})
        if invoiced:
            self.api('supplier', 'POST', path + '/create-invoice',
                     dict(invoiceNumber='SHIP-' + str(uuid4()), amount=body['totalPrice'], vatAmount=0))
        return offer, path + '/ship', body['itemsKp']

    def receipt(self, delivery, quantity):
        return confirm_test_receipt(self, 'foreman', delivery['id'],
                        {'receivedQuantity': quantity, 'qualityStatus': 'Принято', 'receivedBy': 'Local test'})

    def test_partial_receipt_remainder_and_replays_preserve_every_row(self):
        offer, path, _ = self.approved()
        body = dict(requestId=str(uuid4()), shippedQuantity=0.6, waybillNumber='BATCH-1', waybillDate='2026-09-16')
        first = self.api('supplier', 'POST', path, body)
        self.assertFalse(first['documentParties']['reviewRequired'])
        self.assertEqual(first['documentParties']['requestId'], offer['requestId'])
        self.assertEqual(first['documentParties']['consignee']['projectName'], self.fixture['project'])
        frozen_supplier = first['documentParties']['supplier']['fullName']
        received = self.receipt(first, 0.6)
        self.assertEqual(received['delivery']['documentParties']['supplier']['fullName'], frozen_supplier)
        self.assertEqual(self.sql('SELECT status FROM supply_requests WHERE id=%s', (offer['requestId'],)), [('Частично поставлено',)])
        self.assertEqual(self.api('supplier', 'POST', path, body)['id'], first['id'])
        self.api('supplier', 'POST', path, dict(body, shippedQuantity=0.5), expected=409)
        second = self.api('supplier', 'POST', path, dict(requestId=str(uuid4()), shippedQuantity=0.4, waybillNumber='BATCH-2', waybillDate='2026-09-16'))
        self.assertNotEqual(first['id'], second['id'])
        self.receipt(second, 0.4)
        self.assertEqual(self.receipt(first, 0.6)['invoiceId'], received['invoiceId'])
        self.assertEqual(self.sql('SELECT status FROM supply_requests WHERE id=%s', (offer['requestId'],)), [('Поставлено',)])
        self.assertEqual(self.sql('SELECT COUNT(*), SUM(shipped_quantity) FROM supply_deliveries WHERE offer_id=%s', (offer['id'],)), [(2, 1)])
        self.assertEqual(self.sql('SELECT COUNT(*) FROM warehouse_invoices WHERE supply_delivery_id=ANY(%s)', ([first['id'], second['id']],)), [(2,)])
        warehouse = next(row for row in self.api('director', 'GET', '/warehouse-invoices') if row['supplyDeliveryId'] == first['id'])
        self.assertEqual(warehouse['documentParties']['supplier']['fullName'], frozen_supplier)
        self.api('supplier', 'POST', path, dict(requestId=str(uuid4()), shippedQuantity=0.1), expected=409)
        self.api('stranger_supplier', 'POST', path, body, expected=403)
        self.api('stranger', 'POST', path, body, expected=403)
        self.sql('UPDATE supply_request_recipients SET visible_to_supplier=FALSE WHERE request_id=%s', (offer['requestId'],))
        self.api('supplier', 'POST', path, body, expected=403)

    def test_concurrent_dispatch_only_one_can_consume_remainder(self):
        offer, path, _ = self.approved()
        token = self.main.create_auth_token(self.fixture['users']['supplier'], two_factor_passed=True)
        def send(_):
            return self.client.post(path, json=dict(requestId=str(uuid4()), shippedQuantity=0.7), headers={'Authorization': 'Bearer '+token})
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(send, range(2)))
        self.assertEqual(sorted(r.status_code for r in results), [200, 409], [r.text for r in results])
        self.assertEqual(self.sql('SELECT COUNT(*), SUM(shipped_quantity) FROM supply_deliveries WHERE offer_id=%s', (offer['id'],)), [(1, Decimal('0.7'))])

    def test_multiline_zero_skip_retry_race_and_receive_ship_race(self):
        offer, path, items = self.approved(multi=True)
        body = dict(requestId=str(uuid4()), waybillNumber=str(uuid4()), waybillDate='2026-09-16', shippedItems=[dict(items[0], shippedQuantity=1), dict(items[1], shippedQuantity=0)])
        with ThreadPoolExecutor(max_workers=2) as pool:
            first, replay = list(pool.map(lambda _: api_after_busy(self, 'supplier', 'POST', path, body), range(2)))
        self.assertEqual(first['id'], replay['id'])
        self._receipt_payloads = {first['id']: physical_receipt_payload(self, 'foreman', first['id'], 1)}
        with ThreadPoolExecutor(max_workers=2) as pool:
            receiving = pool.submit(api_after_busy, self, 'foreman', 'POST',
                                    '/warehouse-receipts/confirm', self._receipt_payloads[first['id']])
            shipping = pool.submit(api_after_busy, self, 'supplier', 'POST', path, dict(requestId=str(uuid4()), waybillNumber=str(uuid4()), waybillDate='2026-09-16', shippedItems=[dict(items[1], shippedQuantity=1)]))
            self.assertEqual(len(receiving.result(timeout=20)['receipts']), 1)
            second = shipping.result(timeout=20)
        self.receipt(second, 1)
        self.assertEqual(self.sql('SELECT status FROM supply_requests WHERE id=%s', (offer['requestId'],)), [('Поставлено',)])

    def test_issue_same_number_and_date_as_draft_is_visible_to_buyer_and_retry_safe(self):
        offer, ship_path, _ = self.approved(invoiced=False)
        path = ship_path.removesuffix('/ship') + '/create-invoice'
        invoice = dict(invoiceNumber='DRAFT-' + str(uuid4()), invoiceDate='2026-09-16', amount=100, vatAmount=0)
        draft = self.api('supplier', 'POST', path, dict(invoice, status='Черновик'))
        self.api('supplier', 'POST', ship_path, dict(requestId=str(uuid4()), shippedQuantity=1), expected=409)
        issued = self.api('supplier', 'POST', path, invoice)
        self.assertNotEqual(draft['id'], issued['id'])
        self.assertEqual(self.api('supplier', 'POST', path, invoice)['id'], issued['id'])
        rows = self.sql('SELECT id,status FROM supplier_invoices WHERE offer_id=%s ORDER BY id', (offer['id'],))
        self.assertEqual(rows, [(draft['id'], 'Черновик'), (issued['id'], 'На утверждении')])
        buyer = self.api('accountant', 'GET', '/supplier-invoices')
        self.assertIn(issued['id'], [row['id'] for row in buyer if row['status'] == 'На утверждении'])
        self.assertNotIn(issued['id'], [row['id'] for row in self.api('stranger', 'GET', '/supplier-invoices')])
        delivery = self.api('supplier', 'POST', ship_path, dict(requestId=str(uuid4()), shippedQuantity=1,
                 waybillNumber=str(uuid4()), waybillDate='2026-09-16'))
        self.receipt(delivery, 1)
        bills = {row['id']: row for row in self.api('supplier', 'GET', '/supplier-invoices')}
        self.assertEqual(bills[issued['id']].get('deliveryIds'), [delivery['id']])
        self.assertFalse(bills[draft['id']].get('deliveryIds'))

    def test_postpayment_after_receipt_and_partial_payment_status(self):
        offer, ship_path, _ = self.approved(invoiced=False)
        rejected = self.api('supplier', 'POST', ship_path,
                            dict(requestId=str(uuid4()), shippedQuantity=1), expected=409)
        self.assertEqual(rejected['detail'], 'Сначала выставьте счёт')
        self.assertEqual(self.sql('SELECT count(*) FROM supply_deliveries WHERE offer_id=%s', (offer['id'],)), [(0,)])
        invoice = self.api('supplier', 'POST', ship_path.removesuffix('/ship') + '/create-invoice',
                           dict(invoiceNumber='POSTPAY-TEST', amount=100, vatAmount=0))
        invoice_path = '/supplier-invoices/%s' % invoice['id']
        delivery = self.api('supplier', 'POST', ship_path,
                            dict(requestId=str(uuid4()), shippedQuantity=1, waybillNumber=str(uuid4()), waybillDate='2026-09-16'))
        self.receipt(delivery, 1)
        self.assertEqual(self.sql('SELECT paid_amount FROM supplier_invoices WHERE id=%s',
                                  (invoice['id'],)), [(0,)])
        self.api('stranger', 'PUT', invoice_path,
                 dict(status='Оплачен', paidAmount=100), expected=403)
        self.api('accountant', 'PUT', invoice_path, dict(status='Утверждён'))
        self.api('accountant', 'PUT', invoice_path, dict(status='Оплачен', paidAmount=40))
        self.assertEqual(self.sql('SELECT status,paid_amount FROM supplier_invoices WHERE id=%s',
                                  (invoice['id'],)), [('Частично оплачен', 40)])
        self.api('accountant', 'PUT', invoice_path, dict(status='Оплачен', paidAmount=101), expected=400)
        self.api('accountant', 'PUT', invoice_path, dict(status='Оплачен', paidAmount=100))
        self.assertEqual(self.sql('SELECT company_id,status,paid_amount FROM supplier_invoices WHERE id=%s',
                                  (invoice['id'],)), [(self.fixture['companyId'], 'Оплачен', 100)])

    def test_taxable_quote_requires_amount_and_full_receipt_preserves_tax(self):
        offer, ship_path, _ = self.approved(invoiced=False)
        issued = ship_path.removesuffix('/ship') + '/create-invoice'
        data = dict(invoiceNumber=str(uuid4()), amount=100)
        self.assertEqual(self.sql("SELECT vat_included FROM supplier_offers WHERE id=%s",
                                  (offer['id'],)), [(True,)])
        self.assertEqual(self.sql(
            "SELECT abs(extract(epoch FROM responded_at - (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'))) < 60 "
            "FROM supplier_offers WHERE id=%s", (offer['id'],)), [(True,)])
        self.api('supplier', 'POST', issued, dict(data, vatAmount=''), expected=400)
        self.api('supplier', 'POST', issued, dict(data, vatAmount=False), expected=400)
        self.api('supplier', 'POST', issued, dict(data, vatAmount='1.234'), expected=400)
        invoice = self.api('supplier', 'POST', issued, dict(data, vatAmount='12.34'))
        shipment = self.api('supplier', 'POST', ship_path, dict(requestId=str(uuid4()),
            shippedQuantity=1, waybillNumber=str(uuid4()), waybillDate='2026-09-16'))
        self.receipt(shipment, 1)
        self.assertEqual(self.sql("SELECT total_base,total_vat,total_with_vat FROM warehouse_invoices "
                                  "WHERE supplier_invoice_id=%s AND company_id=2", (invoice['id'],)),
                         [(Decimal('87.66'), Decimal('12.34'), Decimal('100.00'))])
