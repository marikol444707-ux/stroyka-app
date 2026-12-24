import unittest
from decimal import Decimal

from fastapi import HTTPException

from .advances import money
from .routes import _positive_amount


class AccountableRemainderTests(unittest.TestCase):
    def test_issue_800_05_closes_exactly_with_two_checked_receipts(self):
        issued = money("800.05")
        first = money("300.03")
        second = money("500.02")
        remainder = issued - first
        self.assertEqual(remainder, Decimal("500.02"))
        self.assertEqual(remainder - second, Decimal("0.00"))

    def test_over_remainder_is_rejected_by_exact_kopecks(self):
        remainder = money("800.05") - money("300.03")
        self.assertGreater(money("500.03"), remainder)

    def test_float_payload_keeps_kopecks(self):
        self.assertEqual(_positive_amount(800.05), Decimal("800.05"))
        self.assertEqual(_positive_amount(300.03), Decimal("300.03"))
        self.assertIsNone(_positive_amount(300.031))

    def test_zero_and_negative_are_rejected(self):
        self.assertIsNone(_positive_amount(0))
        with self.assertRaises(HTTPException):
            money("-0.01")


if __name__ == "__main__":
    unittest.main()
