import json
import os
import unittest
from decimal import Decimal
from unittest.mock import Mock, patch

from fastapi import HTTPException
from ..supplier_offers.shipments import quote_line_amount
from .invoice_line_creation import prepare_invoice_line_spec
from .receipt_vat_runtime import receipt_vat


@patch.dict(os.environ, SUPPLIER_PARTIAL_RECEIPTS_ENABLED='1', SUPPLIER_VAT_RECEIPTS_ENABLED='1')
class MultilineVatTests(unittest.TestCase):
    delivery = dict(company_id=5, source_supplier_invoice_id=12, offer_id=7,
                    material_name='А', unit='м', price_per_unit=0.1, work_package='Тест')

    def test_quote_spec_with_reordered_lines_and_exact_decimal_tax(self):
        request = [dict(materialName=name, unit='м', workPackage='Тест', quantity=3) for name in ('А', 'Б')]
        quote = [dict(row, quotePosition=pos, pricePerUnit=price,
                      totalPrice=float(quote_line_amount(price, 3, scoped=False)))
                 for row, price, pos in zip(reversed(request), [0.2, 0.1], [7, 2])]
        offer = dict(items_json=json.dumps(request), items_kp_json=json.dumps(quote),
                     exact_offer_total='0.90', vat_included=True)
        data = dict(vatAmount='0.05', lineTaxes=[dict(sourceOfferPosition=7, vatAmount='0.00'),
                                                dict(sourceOfferPosition=2, vatAmount='0.05')])
        spec, _ = prepare_invoice_line_spec(offer, data, 'Тест')
        self.assertEqual([(r['sourceOfferPosition'], r['amount'], r['vatAmount']) for r in spec['lines']],
                         [(2, '0.30', '0.05'), (7, '0.60', '0.00')])
        for bad in ([], data['lineTaxes'][:1], [data['lineTaxes'][0]]*2):
            with self.assertRaises(HTTPException):
                prepare_invoice_line_spec(offer, dict(data, lineTaxes=bad), 'Тест')

    def test_only_confirmed_legacy_link_may_fall_back_to_whole_invoice_check(self):
        cur = Mock()
        cur.fetchone.return_value = dict(vat_amount=10, declared_tax=False, has_spec=False, ready=True)
        cur.fetchall.return_value = []
        self.assertIsNone(receipt_vat(cur, self.delivery, 1, legacy_invoice_id=12))
        for link in (None, 99):
            with self.assertRaises(HTTPException):
                receipt_vat(cur, self.delivery, 1, legacy_invoice_id=link)

    def test_tax_remainder_is_per_line_and_bad_history_is_blocked(self):
        def receive(previous, vat):
            cur = Mock()
            cur.fetchone.side_effect = [dict(vat_amount=5, has_spec=True), dict(ready=True),
                                         dict(amount=Decimal(previous), vat=Decimal(vat))]
            cur.fetchall.return_value = [dict(id=29, amount=Decimal('0.30'), vat_amount=Decimal('0.05'),
                                              unit_price=Decimal('0.10'))]
            result = receipt_vat(cur, self.delivery, 1)
            self.assertEqual(cur.execute.call_args.args[1], (29, 5))
            return result['vatAmount']
        self.assertEqual([receive('0','0'), receive('.1','.02'), receive('.2','.03')], ['0.02','0.01','0.02'])
        with self.assertRaises(HTTPException):
            receive('.2','.04')
        with self.assertRaises(HTTPException):
            receive('.3','.05')
