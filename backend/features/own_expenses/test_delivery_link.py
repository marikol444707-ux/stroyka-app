"""FIN-02: reimbursement and the original delivery are different records."""

import unittest

from fastapi import HTTPException

from backend.features.own_expenses.test_routes import FakeCursor, build


class DeliveryLinkTests(unittest.TestCase):
    receipt = dict(id=9, company_id=7, project_id=41, project_name="Цех",
                   employee_id=23, employee_name="Мастер", description="Доставка",
                   amount=3000, date="2026-12-07", photo_url="", status="Ожидает")
    original = dict(id=15, project_id=41, amount=3000, source="manual", own_expense_id=None)

    def submit(self, responses, linked=True):
        self.cursor = FakeCursor(result_sets=[[self.receipt.copy()], *responses])
        app, self.connection = build(self.cursor, role="директор")
        data = {"status": "Возмещено"}
        if linked:
            data["linkedExpenseId"] = self.original["id"]
        return app.routes[("PUT", "/own-expenses/{id}")](
            id=9, data=data, x_company_id="7", x_company_mode="company", current_user={"id": 42})

    def test_same_amount_is_not_a_link(self):
        project = [{"id": 41, "name": "Цех"}]
        for linked in (True, False):
            with self.subTest(linked=linked):
                responses = [[self.original], [], [], [], project, []] if linked else [project, [], [], [{"id": 16}]]
                self.assertEqual(self.submit([*responses, [{"id": 77}]], linked), {"ok": True})
                self.assertTrue(self.connection.committed)
                payments = [args for sql, args in self.cursor.calls if "INSERT INTO project_payments" in sql]
                self.assertEqual(len(payments), 1)
                self.assertEqual(payments[0][2], -3000)
                self.assertEqual(payments[0][-2:], (9, 15 if linked else 16))
                mirrors = [sql for sql, _ in self.cursor.calls if sql.startswith("INSERT INTO public.expenses")]
                self.assertEqual(len(mirrors), 0 if linked else 1)

    def test_wrong_project_amount_mirror_or_reused_original_blocks_payment(self):
        for changes, existing in (({"project_id": 42}, []), ({"amount": 3000.01}, []),
                                  ({"own_expense_id": 10}, []), ({}, [{"id": 10}])):
            with self.subTest(changes=changes, existing=existing):
                with self.assertRaises(HTTPException) as caught:
                    self.submit([[dict(self.original, **changes)], existing])
                self.assertEqual(caught.exception.status_code, 409)
                self.assertTrue(self.connection.rolled_back)
                self.assertFalse(self.connection.committed)
                self.assertFalse(any(sql.startswith(("UPDATE", "DELETE", "INSERT")) for sql, _ in self.cursor.calls))
