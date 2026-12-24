"""Fresh-database init_db + Alembic coverage for expenses and budget adjustments."""
import os
import unittest
from importlib import import_module

from fastapi.testclient import TestClient

from backend.features.supplier_access.test_postgres_chain_support import build_fixture


@unittest.skipUnless(
    os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1",
    "requires disposable PostgreSQL",
)
class FreshRuntimeSchemaPostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.main, cls.fixture, cls.cleanup = build_fixture()
        cls.addClassCleanup(cls.cleanup)
        cls.client = TestClient(cls.main.app)
        cls.addClassCleanup(cls.client.close)

    def api(self, actor, method, path, payload=None, expected=200, **extra_headers):
        token = self.main.create_auth_token(
            self.fixture["users"][actor], two_factor_passed=True
        )
        headers = {
            "Authorization": "Bearer " + token,
            "X-Company-Id": str(
                3 if actor == "stranger" else self.fixture["companyId"]
            ),
            "X-Company-Mode": "company",
            **extra_headers,
        }
        response = self.client.request(method, path, json=payload, headers=headers)
        self.assertEqual(
            response.status_code,
            expected,
            (actor, method, path, response.status_code, response.text),
        )
        return response.json()

    def sql(self, sql, params=()):
        conn = self.main.get_db()
        try:
            with conn.cursor() as cur:
                cur.execute(sql, params)
                return cur.fetchall() if cur.description else []
        finally:
            conn.close()

    def test_fresh_init_exposes_expense_owner_columns_and_receipt_table(self):
        columns = {
            row[0]
            for row in self.sql(
                """SELECT column_name
                     FROM information_schema.columns
                    WHERE table_schema='public' AND table_name='expenses'"""
            )
        }
        self.assertTrue(
            {"company_id", "project_id", "company_scope_verified"} <= columns
        )
        self.assertEqual(
            self.sql("SELECT to_regclass('public.project_budget_adjustments')"),
            [("project_budget_adjustments",)],
        )
        self.assertEqual(
            self.sql(
                """SELECT data_type, numeric_precision, numeric_scale
                     FROM information_schema.columns
                    WHERE table_schema='public' AND table_name='projects'
                      AND column_name='budget'"""
            ),
            [("numeric", 14, 2)],
        )

    def test_director_and_accountant_can_list_and_create_company_expenses(self):
        self.assertEqual(self.api("director", "GET", "/expenses"), [])
        self.assertEqual(self.api("accountant", "GET", "/expenses"), [])
        created = self.api(
            "director",
            "POST",
            "/expenses",
            {
                "projectId": self.fixture["projectId"],
                "amount": 150.5,
                "category": "materials",
                "note": "fresh-db",
            },
        )
        self.assertTrue(created["ok"])
        listed = self.api("director", "GET", "/expenses")
        self.assertEqual(len(listed), 1)
        self.assertEqual(listed[0]["id"], created["id"])
        self.assertEqual(listed[0]["companyId"], self.fixture["companyId"])
        self.assertEqual(listed[0]["projectId"], self.fixture["projectId"])
        self.assertEqual(listed[0]["amount"], 150.5)
        self.assertEqual(self.api("accountant", "GET", "/expenses")[0]["id"], created["id"])
        self.assertEqual(self.api("stranger", "GET", "/expenses"), [])
        self.assertEqual(
            self.sql(
                """SELECT company_id, project_id, company_scope_verified
                     FROM expenses WHERE id=%s""",
                (created["id"],),
            ),
            [(self.fixture["companyId"], self.fixture["projectId"], True)],
        )

    def test_budget_adjustment_history_is_ready_on_a_fresh_catalog(self):
        history = self.api(
            "director",
            "GET",
            f"/projects/{self.fixture['projectId']}/budget-adjustments",
        )
        self.assertEqual(history["projectId"], self.fixture["projectId"])
        self.assertEqual(history["items"], [])
        self.assertIsNone(history["nextBeforeId"])
        self.api(
            "accountant",
            "GET",
            f"/projects/{self.fixture['projectId']}/budget-adjustments",
            expected=403,
        )
        self.api(
            "stranger",
            "GET",
            f"/projects/{self.fixture['projectId']}/budget-adjustments",
            expected=404,
        )

    def test_alembic_repair_is_idempotent_on_legacy_expense_columns(self):
        self.sql("ALTER TABLE expenses DROP COLUMN IF EXISTS company_id")
        self.sql("ALTER TABLE expenses DROP COLUMN IF EXISTS project_id")
        self.sql("ALTER TABLE expenses DROP COLUMN IF EXISTS company_scope_verified")
        migration = import_module("migrations.versions.0175_fresh_runtime_schema")
        conn = self.main.get_db()
        try:
            with conn.cursor() as cur:
                class Bind:
                    connection = conn

                class FakeOp:
                    @staticmethod
                    def execute(sql):
                        cur.execute(sql)

                    @staticmethod
                    def get_bind():
                        return Bind()

                original = migration.op
                migration.op = FakeOp()
                try:
                    migration.upgrade()
                    migration.upgrade()
                finally:
                    migration.op = original
        finally:
            conn.close()
        columns = {
            row[0]
            for row in self.sql(
                """SELECT column_name
                     FROM information_schema.columns
                    WHERE table_schema='public' AND table_name='expenses'"""
            )
        }
        self.assertTrue(
            {"company_id", "project_id", "company_scope_verified"} <= columns
        )
        self.assertEqual(self.api("director", "GET", "/expenses"), [])
        history = self.api(
            "director",
            "GET",
            f"/projects/{self.fixture['projectId']}/budget-adjustments",
        )
        self.assertEqual(history["items"], [])
