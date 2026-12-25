import unittest
from decimal import Decimal

from fastapi import HTTPException

from backend.features.customer_contract_parties.settlement import money, text_money


class SettlementMoneyTests(unittest.TestCase):
    def test_kopecks_are_kept_and_half_up(self):
        self.assertEqual(money("100.05"), Decimal("100.05"))
        self.assertEqual(text_money(Decimal("199.95") + Decimal("100.05")), "300.00")

    def test_invalid_amount_requires_reconciliation(self):
        with self.assertRaises(HTTPException) as raised:
            money("nan")
        self.assertEqual(raised.exception.status_code, 409)
