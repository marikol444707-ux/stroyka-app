"""PostgreSQL checks that one confirmed personal or accountable spend is counted once."""
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
import os
import threading
import unittest

from fastapi.testclient import TestClient

from backend.features.supplier_access.test_postgres_chain_support import build_fixture


@unittest.skipUnless(
    os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1",
    "requires disposable PostgreSQL",
)
class SingleCountPostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.main, cls.fixture, cls.cleanup = build_fixture()
        cls.addClassCleanup(cls.cleanup)
        cls.client = TestClient(cls.main.app)
        cls.addClassCleanup(cls.client.close)
        cls.company_id = cls.fixture["companyId"]
        cls.project_id = cls.fixture["projectId"]
        cls.project_name = cls.fixture["project"]
        conn = cls.main.get_db()
        try:
            with conn, conn.cursor() as cur:
                cur.execute(
                    "ALTER TABLE staff ADD COLUMN IF NOT EXISTS company_scope_verified BOOLEAN NOT NULL DEFAULT FALSE"
                )
                cur.execute("ALTER TABLE staff ADD COLUMN IF NOT EXISTS email_work VARCHAR(255)")
                cur.execute("ALTER TABLE staff ADD COLUMN IF NOT EXISTS status VARCHAR(50)")
                cur.execute("ALTER TABLE user_company_roles ADD COLUMN IF NOT EXISTS staff_id INTEGER")
                from importlib import import_module
                cur.execute(import_module("migrations.versions.0114_performer_advances").SCHEMA_SQL)
                from types import SimpleNamespace
                from unittest.mock import patch
                cash = import_module("migrations.versions.0159_company_cash")
                with patch.object(cash, "op", SimpleNamespace(execute=cur.execute)):
                    cash.upgrade()
                cur.execute(
                    """INSERT INTO staff(name,email_work,role,company_id,company_scope_verified,status)
                       VALUES
                         ('Цеховой мастер','foreman@supply-chain.invalid','прораб',%s,TRUE,'Активен'),
                         ('Чужой директор','stranger@supply-chain.invalid','директор',3,TRUE,'Активен')
                       RETURNING id, email_work""",
                    (cls.company_id,),
                )
                rows = {email: staff_id for staff_id, email in cur.fetchall()}
                cls.foreman_staff_id = rows["foreman@supply-chain.invalid"]
                cur.execute(
                    """UPDATE user_company_roles
                          SET staff_id=%s
                        WHERE user_id=%s AND company_id=%s""",
                    (cls.foreman_staff_id, cls.fixture["users"]["foreman"]["id"], cls.company_id),
                )
        finally:
            conn.close()

    def api(self, actor, method, path, payload=None, expected=200):
        token = self.main.create_auth_token(
            self.fixture["users"][actor], two_factor_passed=True
        )
        headers = {
            "Authorization": "Bearer " + token,
            "X-Company-Id": str(3 if actor == "stranger" else self.company_id),
            "X-Company-Mode": "company",
        }
        response = self.client.request(method, path, json=payload, headers=headers)
        self.assertEqual(
            response.status_code,
            expected,
            (actor, method, path, response.status_code, response.text),
        )
        return response.json() if response.content else {}

    def sql(self, query, params=()):
        conn = self.main.get_db()
        try:
            with conn.cursor() as cur:
                cur.execute(query, params)
                return cur.fetchall() if cur.description else []
        finally:
            conn.close()

    def test_reimbursement_of_2000_does_not_create_a_second_expense(self):
        created = self.api("foreman", "POST", "/own-expenses", {
            "projectId": self.project_id,
            "description": "Личный чек 2000",
            "amount": 2000,
            "date": "2026-12-07",
        })
        own_id = created["id"]
        self.api("accountant", "PUT", f"/own-expenses/{own_id}", {"status": "Возмещено"})
        expenses = self.sql(
            "SELECT amount FROM expenses WHERE own_expense_id=%s AND company_id=%s",
            (own_id, self.company_id),
        )
        payments = self.sql(
            "SELECT amount FROM project_payments WHERE own_expense_id=%s AND company_id=%s",
            (own_id, self.company_id),
        )
        self.assertEqual(len(expenses), 1)
        self.assertEqual(Decimal(str(expenses[0][0])), Decimal("2000.00"))
        self.assertEqual(len(payments), 1)
        self.assertEqual(Decimal(str(payments[0][0])), Decimal("-2000.00"))
        self.api("accountant", "PUT", f"/own-expenses/{own_id}", {"status": "Возмещено"})
        self.assertEqual(
            self.sql(
                "SELECT count(*) FROM project_payments WHERE own_expense_id=%s",
                (own_id,),
            )[0][0],
            1,
        )

    def test_concurrent_reimbursement_creates_one_payment(self):
        created = self.api("foreman", "POST", "/own-expenses", {
            "projectId": self.project_id,
            "description": "Параллельное возмещение",
            "amount": 2000,
        })
        own_id = created["id"]
        barrier = threading.Barrier(2)

        def submit():
            barrier.wait(timeout=10)
            token = self.main.create_auth_token(
                self.fixture["users"]["accountant"], two_factor_passed=True
            )
            return self.client.put(
                f"/own-expenses/{own_id}",
                json={"status": "Возмещено"},
                headers={
                    "Authorization": "Bearer " + token,
                    "X-Company-Id": str(self.company_id),
                    "X-Company-Mode": "company",
                },
            ).status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses = list(pool.map(lambda _: submit(), range(2)))
        self.assertIn(200, statuses)
        self.assertTrue(all(status in (200, 409) for status in statuses), statuses)
        self.assertEqual(
            self.sql(
                "SELECT count(*) FROM project_payments WHERE own_expense_id=%s",
                (own_id,),
            )[0][0],
            1,
        )
        self.assertEqual(
            self.sql(
                "SELECT count(*) FROM expenses WHERE own_expense_id=%s",
                (own_id,),
            )[0][0],
            1,
        )

    def test_linked_warehouse_receipt_does_not_book_a_second_cost(self):
        invoice_id = self.sql(
            """INSERT INTO warehouse_invoices
                   (company_id,project_id,project,number,total_with_vat,status)
                 VALUES (%s,%s,%s,'FIN-01',3000,'Принято')
                 RETURNING id""",
            (self.company_id, self.project_id, self.project_name),
        )[0][0]
        created = self.api("foreman", "POST", "/own-expenses", {
            "projectId": self.project_id,
            "description": "Тот же материал",
            "amount": 3000,
        })
        self.api("accountant", "PUT", f"/own-expenses/{created['id']}", {
            "status": "Возмещено",
            "linkedWarehouseInvoiceId": invoice_id,
        })
        self.assertEqual(
            self.sql(
                "SELECT count(*) FROM expenses WHERE own_expense_id=%s",
                (created["id"],),
            )[0][0],
            0,
        )
        payment = self.sql(
            """SELECT payment.amount, payment.expense_id, linked.linked_warehouse_invoice_id
                 FROM project_payments payment
                 JOIN own_expenses linked ON linked.id=payment.own_expense_id
                WHERE payment.own_expense_id=%s""",
            (created["id"],),
        )
        self.assertEqual(len(payment), 1)
        self.assertEqual(Decimal(str(payment[0][0])), Decimal("-3000.00"))
        self.assertIsNone(payment[0][1])
        self.assertEqual(payment[0][2], invoice_id)

    def test_accountable_issue_800_05_closes_exactly_and_cancel_frees_remainder(self):
        issued = self.api("accountant", "POST", "/accountable-payments", {
            "projectId": self.project_id,
            "givenToId": self.foreman_staff_id,
            "amount": 800.05,
            "paymentKind": "expense",
            "paymentMethod": "Перевод на карту",
            "purpose": "Подотчёт 800,05",
        })
        payment_id = issued["id"]
        first = self.api("accountant", "POST", "/accountable-expenses", {
            "paymentId": payment_id,
            "amount": 300.03,
            "description": "Чек 300,03",
        })
        self.assertTrue(first["ok"])
        second = self.api("accountant", "POST", "/accountable-expenses", {
            "paymentId": payment_id,
            "amount": 500.02,
            "description": "Чек 500,02",
        })
        self.assertTrue(second["ok"])
        spent, amount = self.sql(
            "SELECT spent_amount, amount FROM accountable_payments WHERE id=%s",
            (payment_id,),
        )[0]
        self.assertEqual(Decimal(str(amount)), Decimal("800.05"))
        self.assertEqual(Decimal(str(spent)), Decimal("800.05"))
        expense_ids = [
            row[0]
            for row in self.sql(
                "SELECT id FROM accountable_expenses WHERE payment_id=%s ORDER BY id",
                (payment_id,),
            )
        ]
        self.assertEqual(len(expense_ids), 2)
        self.api("accountant", "DELETE", f"/accountable-expenses/{expense_ids[1]}")
        spent_after = self.sql(
            "SELECT spent_amount FROM accountable_payments WHERE id=%s",
            (payment_id,),
        )[0][0]
        self.assertEqual(Decimal(str(spent_after)), Decimal("300.03"))

    def test_foreign_company_and_worker_cannot_reimburse_or_cancel(self):
        created = self.api("foreman", "POST", "/own-expenses", {
            "projectId": self.project_id,
            "description": "Изоляция",
            "amount": 150.25,
        })
        self.api(
            "stranger",
            "PUT",
            f"/own-expenses/{created['id']}",
            {"status": "Возмещено"},
            expected=404,
        )
        self.api(
            "foreman",
            "PUT",
            f"/own-expenses/{created['id']}",
            {"status": "Возмещено"},
            expected=403,
        )
        issued = self.api("accountant", "POST", "/accountable-payments", {
            "projectId": self.project_id,
            "givenToId": self.foreman_staff_id,
            "amount": 10,
            "paymentKind": "expense",
            "paymentMethod": "Перевод на карту",
        })
        posted = self.api("accountant", "POST", "/accountable-expenses", {
            "paymentId": issued["id"],
            "amount": 10,
            "description": "закрытие",
        })
        expense_id = self.sql(
            "SELECT id FROM accountable_expenses WHERE payment_id=%s",
            (issued["id"],),
        )[0][0]
        self.api("stranger", "DELETE", f"/accountable-expenses/{expense_id}", expected=404)
        self.api("foreman", "DELETE", f"/accountable-expenses/{expense_id}", expected=403)
        self.assertTrue(posted["ok"])
