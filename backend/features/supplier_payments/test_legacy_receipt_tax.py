"""One confirmed position split across legacy deliveries, without a second debt."""
import json
import unittest
from decimal import Decimal
from unittest.mock import patch

from fastapi import HTTPException

from .receipt_vat_runtime import whole_invoice_tax
from .legacy_receipt_tax import PARTIAL_ACTION, PARTIAL_LABEL
from ..warehouse_receipts.policy import warehouse_invoice_accounting_required


class Source:
    def __init__(self):
        self.invoice = dict(amount='260.00', vat_amount='43.33', warehouse_invoice_id=None, vat_included=True)
        self.line = dict(materialName='Труба', quantity=2, unit='шт', workPackage='Основная')
        self.offer = dict(total_price=260, items_json=json.dumps([self.line]),
                          items_kp_json=json.dumps([dict(self.line, pricePerUnit=130, totalPrice=260)]),
                          work_package='Основная', unit='шт')
        self.delivery = dict(id=4, offer_id=5, supplier_id=6, request_id=7, company_id=8,
                             project='Тест', material_name='Труба', planned_quantity=2, received_quantity=1, shipped_quantity=1,
                             price_per_unit=130, unit='шт', work_package='Основная', quality_status='Принято')
        self.history = []
        self.saved = None

    def execute(self, sql, params=()):
        if 'FROM supplier_invoices i JOIN supplier_offers' in sql:
            self.result = self.invoice
        elif 'SELECT 1 FROM warehouse_invoices w JOIN supply_deliveries' in sql:
            self.result = self.history[0] if self.history else None
        elif 'FROM supplier_offers o JOIN supply_requests' in sql:
            self.result = self.offer
        elif 'FROM supply_deliveries d LEFT JOIN' in sql:
            self.result = self.history
        elif 'WHERE supply_delivery_id=%s LIMIT 1' in sql:
            self.result = self.saved
        elif 'INSERT INTO warehouse_invoices' in sql:
            if self.saved:
                raise AssertionError('duplicate warehouse receipt')
            self.saved = self.result = dict(id=42, company_id=8, supplier_invoice_id=None,
                                            selected_action=params[23], items=params[9],
                                            base=params[10], vat=params[11])
        elif 'pg_advisory_xact_lock' not in sql:
            raise AssertionError(sql)

    def fetchone(self):
        return self.result

    def fetchall(self):
        return self.result

    def split(self, gross='130'):
        return whole_invoice_tax(self, 8, 9, self.delivery, Decimal(gross))

    def prior(self):
        return dict(self.delivery, id=3, receipt_supplier=6, supply_request_id=7, receipt_project='Тест', receipt_status='Принята', selected_action=PARTIAL_ACTION,
                    items=json.dumps([dict(receiptSupplierInvoiceId=9, deliveryId=3)]),
                    total_with_vat=130, total_vat='21.67', total_base='108.33')


class LegacyReceiptTaxTests(unittest.TestCase):
    def test_two_equal_shipments_use_declared_total_once(self):
        source = Source()
        self.assertEqual(source.split(), (PARTIAL_LABEL, Decimal('108.33'), Decimal('21.67')))
        source.history.append(source.prior())
        self.assertEqual(source.split(), (PARTIAL_LABEL, Decimal('108.34'), Decimal('21.66')))
        source.history.append(dict(source.prior(), id=2, items='[{"deliveryId":2,"receiptSupplierInvoiceId":9}]',
                                   total_vat='21.66', total_base='108.34'))
        with self.assertRaises(HTTPException):
            source.split()

    def test_ambiguous_or_inconsistent_sources_stay_blocked(self):
        for changes in (dict(items_json='[]', quantity=3), dict(items_kp_json='[]'),
                        dict(items_json='[{},{}]'), dict(total_price=261), dict(items_kp_json='bad')):
            source = Source()
            source.offer.update(changes)
            with self.subTest(changes=changes), self.assertRaises(HTTPException) as error:
                source.split()
            self.assertEqual(error.exception.status_code, 409)
        for changes in (dict(quality_status='Брак'), dict(price_per_unit=131), dict(planned_quantity=3),
                        dict(material_name='Иное'), dict(source_supplier_invoice_id=10), dict(received_quantity=2)):
            source = Source()
            source.delivery.update(changes)
            with self.subTest(changes=changes), self.assertRaises(HTTPException):
                source.split()

    def test_unverified_history_is_not_counted_as_zero(self):
        for changes in (dict(receipt_status='Аннулирована'), dict(selected_action=None),
                        dict(total_vat='21.66'), dict(items='[]'), dict(supplier_id=14)):
            source = Source()
            source.history = [dict(source.prior(), **changes)]
            with self.subTest(changes=changes), self.assertRaises(HTTPException):
                source.split()

    def test_legacy_full_zero_and_conflicting_links(self):
        source = Source()
        source.delivery['received_quantity'] = 2
        self.assertEqual(source.split('260'), ('НДС по счёту', Decimal('216.67'), Decimal('43.33')))
        source.history.append(source.prior())
        with self.assertRaises(HTTPException):
            source.split('260')
        source.history.clear()
        source.invoice.update(warehouse_invoice_id=1)
        with self.assertRaises(HTTPException):
            source.split()
        source.invoice.update(vat_amount=0, vat_included=False)
        self.assertEqual(source.split(), ('Без НДС', Decimal(130), Decimal(0)))

    def test_writer_and_replay_leave_debt_on_supplier_invoice(self):
        from ..quality_journals import records
        source = Source()
        with patch.multiple(records, _float_or_zero=float, _supply_work_package=str,
                            _company_id_for_project_or_user=lambda *args, **kw: 8,
                            _attach_supply_estimate_control=lambda cur, project, items, **kw: items,
                            _enforce_supply_estimate_control=lambda *args, **kw: None,
                            _row_get=lambda row, key, index: row[key], _json_list_or_empty=json.loads):
            for _ in range(2):
                result = records._ensure_supply_delivery_invoice_prepared(
                    source, source.delivery, source_checked=True, source_invoice_id=9)
                self.assertEqual(result, 42)
        self.assertEqual(source.saved['vat'], Decimal('21.67'))
        self.assertEqual(source.saved['base'], Decimal('108.33'))
        self.assertEqual(json.loads(source.saved['items'])[0]['receiptSupplierInvoiceId'], 9)
        self.assertFalse(warehouse_invoice_accounting_required(source.saved))
