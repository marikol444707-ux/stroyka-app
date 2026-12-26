import unittest

from fastapi import HTTPException

from backend.features.own_expenses.cost_link import requested_links
from backend.features.own_expenses.routes import register_own_expenses_module
from backend.features.own_expenses.test_routes import FakeCursor, build


class CostLinkRequestTests(unittest.TestCase):
    def test_explicit_ids_are_required_and_cannot_be_combined(self):
        self.assertEqual(requested_links({}), (None, None))
        self.assertEqual(requested_links({"linkedExpenseId": 15}), (15, None))
        self.assertEqual(requested_links({"linkedWarehouseInvoiceId": 8}), (None, 8))
        with self.assertRaises(HTTPException) as both:
            requested_links({"linkedExpenseId": 15, "linkedWarehouseInvoiceId": 8})
        self.assertEqual(both.exception.status_code, 400)
        with self.assertRaises(HTTPException) as bad:
            requested_links({"linkedExpenseId": "15"})
        self.assertEqual(bad.exception.status_code, 400)


class LinkedReimbursementRouteTests(unittest.TestCase):
    def test_linked_reimbursement_skips_the_second_mirror_expense(self):
        cursor = FakeCursor(result_sets=[
            [{
                "id": 9,
                "company_id": 7,
                "project_id": 41,
                "project_name": "Объект",
                "employee_id": 23,
                "employee_name": "Мастер",
                "description": "Доставка",
                "amount": 2000,
                "date": "2026-12-07",
                "photo_url": "",
                "status": "Ожидает",
            }],
            [{
                "id": 15,
                "project_id": 41,
                "amount": 2000,
                "source": "manual",
                "own_expense_id": None,
            }],
            [],
            [],
            [],
            [{"id": 41, "name": "Объект"}],
            [],
            [{"id": 77}],
        ])
        app, connection = build(cursor, role="директор")
        result = app.routes[("PUT", "/own-expenses/{id}")](
            id=9,
            data={"status": "Возмещено", "linkedExpenseId": 15},
            x_company_id="7",
            x_company_mode="company",
            current_user={"id": 42},
        )
        self.assertEqual(result, {"ok": True})
        self.assertTrue(connection.committed)
        self.assertFalse(any(sql.startswith("INSERT INTO public.expenses") for sql, _ in cursor.calls))
        payment = next(call for call in cursor.calls if "INSERT INTO project_payments" in call[0])
        self.assertEqual(payment[1][2], -2000)
        self.assertEqual(payment[1][-1], 15)

    def test_material_receipt_settles_the_debt_without_a_second_cost(self):
        receipt = {
            "id": 9, "company_id": 7, "project_id": 41, "project_name": "Цех",
            "employee_id": 23, "employee_name": "Мастер", "description": "Брус",
            "amount": 3000, "date": "2026-12-07", "photo_url": "", "status": "Ожидает",
        }
        project = {"id": 41, "name": "Цех"}
        invoice = {"id": 8, "project_id": 41, "total_with_vat": 3000, "status": "Принята"}
        for linked, previous in ((True, None), (True, 7), (False, None)):
            with self.subTest(linked=linked, previous=previous):
                data = {"status": "Возмещено"}
                results = [[{**receipt, "linked_warehouse_invoice_id": previous}]]
                if linked:
                    data["linkedWarehouseInvoiceId"] = 8
                    results.extend([[{"ready": True}], [invoice], [], [], []])
                results.extend([[project], []])
                if not linked:
                    results.extend([[{"id": 12}], [], []])
                results.append([{"id": 77}])
                cursor = FakeCursor(result_sets=results)
                app, connection = build(cursor, role="директор")
                result = app.routes[("PUT", "/own-expenses/{id}")](
                    id=9, data=data, x_company_id="7", x_company_mode="company",
                    current_user={"id": 42},
                )
                self.assertEqual(result, {"ok": True})
                self.assertTrue(connection.committed)
                payments = [args for sql, args in cursor.calls if "INSERT INTO project_payments" in sql]
                self.assertEqual(len(payments), 1)
                self.assertEqual(payments[0][2], -3000)
                self.assertEqual(payments[0][-2:], (9, None if linked else 12))
                removed = [args for sql, args in cursor.calls if sql.startswith("DELETE FROM public.expenses")]
                self.assertEqual(removed, [(9, 7)] if linked else [])
                if linked:
                    self.assertIn((None, 8, None, 9, 7), [args for _, args in cursor.calls])
                    self.assertFalse(any(sql.startswith("INSERT INTO public.expenses") for sql, _ in cursor.calls))

    def test_worker_cannot_attach_a_cost_link(self):
        cursor = FakeCursor(result_sets=[
            [{"id": 41, "name": "Объект"}],
            [{"id": 23, "name": "Мастер"}],
            [{"id": 9}],
        ])
        app, connection = build(cursor, role="мастер")
        with self.assertRaises(HTTPException) as caught:
            app.routes[("POST", "/own-expenses")](
                {
                    "projectId": 41,
                    "description": "Доставка",
                    "amount": 2000,
                    "linkedExpenseId": 15,
                },
                x_company_id="7",
                x_company_mode="company",
                current_user={"id": 42, "email": "master@example.test"},
            )
        self.assertEqual(caught.exception.status_code, 403)
        self.assertTrue(connection.rolled_back)
        self.assertFalse(any("INSERT INTO public.expenses" in sql for sql, _ in cursor.calls))


if __name__ == "__main__":
    unittest.main()
