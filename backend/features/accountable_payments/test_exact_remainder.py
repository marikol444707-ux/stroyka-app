from decimal import Decimal
import unittest

from fastapi import HTTPException

from backend.features.accountable_payments.advances import money
from backend.features.accountable_payments.routes import (
    _as_money,
    _positive_amount,
    register_accountable_payments_module,
)
from backend.features.accountable_payments.test_routes import build, call


class ExactRemainderTests(unittest.TestCase):
    def test_issue_800_05_closes_with_two_checked_receipts(self):
        issued = money("800.05")
        first = money("300.03")
        second = money("500.02")
        self.assertEqual(issued - first - second, Decimal("0.00"))
        self.assertEqual(_positive_amount(Decimal("300.03")), Decimal("300.03"))
        self.assertEqual(_as_money("500.02") + _as_money("300.03"), issued)

    def test_partial_confirmation_leaves_exact_kopecks(self):
        remaining = money("500.05") - money("300.03")
        self.assertEqual(remaining, Decimal("200.02"))

    def test_second_receipt_cannot_exceed_locked_remainder(self):
        app, connection, cursor = build([
            {"row": {
                "id": 4, "company_id": 4, "project_id": 19,
                "project_name": "Точный объект", "payment_kind": "expense",
                "amount": Decimal("500.05"), "spent_amount": Decimal("300.03"),
            }},
            {"rows": [{"id": 19, "name": "Точный объект"}]},
        ])
        with self.assertRaises(HTTPException) as caught:
            call(app.routes[("POST", "/accountable-expenses")], {
                "paymentId": 4, "amount": 200.03, "description": "сверх остатка",
            })
        self.assertEqual(caught.exception.status_code, 409)
        self.assertEqual(connection.rollbacks, 1)
        self.assertFalse(any("INSERT INTO public.accountable_expenses" in sql for sql, _ in cursor.calls))

    def test_cancel_restores_the_locked_issue_remainder(self):
        app, connection, cursor = build([
            {"row": {"id": 9, "payment_id": 4, "project_id": 19}},
            {"row": {
                "id": 4, "company_id": 4, "project_id": 19,
                "project_name": "Точный объект", "payment_kind": "expense",
                "amount": Decimal("800.05"), "spent_amount": Decimal("300.03"),
            }},
            {"rowcount": 1},
            {"rowcount": 1},
            {"row": {"spent": Decimal("0.00")}},
            {"rowcount": 1},
        ])
        result = call(app.routes[("DELETE", "/accountable-expenses/{expense_id}")], expense_id=9)
        self.assertEqual(result, {"ok": True})
        self.assertEqual(connection.commits, 1)
        self.assertTrue(any("FOR UPDATE" in sql for sql, _ in cursor.calls))
        self.assertTrue(any(sql.startswith("DELETE FROM public.accountable_expenses") for sql, _ in cursor.calls))


if __name__ == "__main__":
    unittest.main()
