"""Fresh-database init_db + Alembic coverage for expenses and budget adjustments."""
import os
import json
from decimal import Decimal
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

    def test_fresh_assignment_keeps_exact_source_and_original_price(self):
        # The real isolated init_db has not applied the separately guarded E3.2
        # migration. A brand new catalog must already support its runtime writers.
        from psycopg2.extras import Json
        company = self.fixture["companyId"]
        project_id = self.fixture["projectId"]
        project = self.fixture["project"]
        package = self.fixture["workPackage"]

        master_id = self.sql(
            """INSERT INTO users(name,email,password,role,active,company_id,
                   project_id,project_name,assigned_projects,assigned_packages,
                   two_factor_required,two_factor_enabled)
               VALUES(%s,%s,%s,'мастер',TRUE,%s,%s,%s,%s,%s,FALSE,FALSE)
               RETURNING id""",
            ("Fresh assignment master", "fresh-assignment@supply-chain.invalid",
             self.main.hash_password("Synthetic-local-only!2026"), company,
             project_id, project, Json([project]), Json([package])),
        )[0][0]
        self.sql(
            """INSERT INTO user_company_roles(user_id,company_id,platform_account_id,
                   role,assigned_projects,assigned_packages,active,is_default)
               VALUES(%s,%s,1,'мастер',%s,%s,TRUE,TRUE)""",
            (master_id, company, Json([project]), Json([package])),
        )
        estimate = self.fixture["estimateId"]
        sections = json.loads(self.sql(
            "SELECT sections_json FROM estimates WHERE id=%s AND company_id=%s",
            (estimate, company),
        )[0][0])
        sections[0]["items"].append({
            "name": "Synthetic assignment work", "type": "work", "itemType": "work",
            "unit": "м2", "quantity": 12, "priceWork": 200,
            "estimateItemKey": "fresh-work", "workPackage": package,
        })
        self.sql("UPDATE estimates SET sections_json=%s WHERE id=%s AND company_id=%s",
                 (json.dumps(sections, ensure_ascii=False), estimate, company))
        payload = {
            "assignee": {"contractorId": master_id, "brigadeName": "Fresh assignment master",
                         "contractorType": "Мастер",
                         "contractorRef": {"type": "user", "id": master_id}},
            "priceMode": "coefficient", "coefficient": 0.6,
            "items": [{"sectionIndex": 0, "itemIndex": 1, "estimateItemKey": "fresh-work"}],
        }
        path = f"/estimates/{estimate}/work-assignment"
        first = self.api("director", "POST", path, payload)
        self.assertEqual(first["inserted"], 1)
        repeated = self.api("director", "POST", path, dict(payload, coefficient=0.8))
        self.assertEqual((repeated["inserted"], repeated["reused"]), (0, 1))
        self.assertEqual(first["contractId"], repeated["contractId"])
        rows = self.sql(
            """SELECT i.source_type,v.estimate_id,i.source_section_index,i.source_item_index,
                      i.source_item_key,i.price_brigade,v.sections_sha256,c.company_id,c.project_id
                 FROM brigade_contract_items i
                 JOIN estimate_versions v ON v.id=i.source_estimate_version_id
                 JOIN brigade_contracts c ON c.id=i.contract_id
                WHERE i.contract_id=%s""",
            (first["contractId"],),
        )
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual(row[:6], ("estimate", estimate, 0, 1, "fresh-work", Decimal("120.00")))
        self.assertRegex(row[6], r"^[0-9a-f]{64}$")
        self.assertEqual(row[7:], (company, project_id))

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

    def run_0175(self):
        migration = import_module("migrations.versions.0175_fresh_runtime_schema")
        conn = self.main.get_db()
        conn.autocommit = False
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
                    conn.commit()
                except Exception:
                    conn.rollback()
                    raise
                finally:
                    migration.op = original
        finally:
            conn.close()

    def test_alembic_repair_is_idempotent_on_legacy_expense_columns(self):
        self.sql("ALTER TABLE expenses DROP COLUMN IF EXISTS company_id")
        self.sql("ALTER TABLE expenses DROP COLUMN IF EXISTS project_id")
        self.sql("ALTER TABLE expenses DROP COLUMN IF EXISTS company_scope_verified")
        self.run_0175()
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

    def test_upgrade_from_0174_preserves_budget_money_and_expense_rows(self):
        project_id = self.fixture["projectId"]
        company_id = self.fixture["companyId"]
        self.sql("DROP TABLE IF EXISTS project_budget_adjustments CASCADE")
        self.sql("DROP FUNCTION IF EXISTS guard_project_budget_adjustment_insert()")
        self.sql("DROP FUNCTION IF EXISTS reject_project_budget_adjustment_mutation()")
        self.sql("ALTER TABLE projects DROP COLUMN IF EXISTS budget_money")
        self.sql(
            """ALTER TABLE projects
                  ALTER COLUMN budget TYPE double precision
                  USING budget::double precision"""
        )
        money = import_module("migrations.versions.0150_supply_money")
        conn = self.main.get_db()
        try:
            with conn.cursor() as cur:
                from unittest.mock import patch
                with patch.object(money.op, "execute", cur.execute):
                    money.upgrade()
        finally:
            conn.close()
        self.sql(
            "UPDATE projects SET budget=%s WHERE id=%s AND company_id=%s",
            (120.25, project_id, company_id),
        )
        before_expr = self.sql(
            """SELECT pg_get_expr(def.adbin, def.adrelid), generated.attgenerated
                 FROM pg_attribute generated
                 JOIN pg_attrdef def
                   ON def.adrelid=generated.attrelid
                  AND def.adnum=generated.attnum
                WHERE generated.attrelid='public.projects'::regclass
                  AND generated.attname='budget_money'
                  AND NOT generated.attisdropped"""
        )
        self.assertEqual(len(before_expr), 1)
        self.assertEqual(before_expr[0][1], "s")
        self.assertIn("budget", before_expr[0][0])
        unverified_id = self.sql(
            """INSERT INTO expenses(project, category, amount, note, company_scope_verified)
               VALUES (%s, 'other', 12.34, 'unowned-legacy', FALSE)
               RETURNING id""",
            (self.fixture["project"],),
        )[0][0]
        verified_id = self.sql(
            """INSERT INTO expenses(
                   project, category, amount, note, company_id, project_id,
                   company_scope_verified)
               VALUES (%s, 'materials', 50.00, 'verified-legacy', %s, %s, TRUE)
               RETURNING id""",
            (self.fixture["project"], company_id, project_id),
        )[0][0]

        self.run_0175()

        self.assertEqual(
            self.sql(
                """SELECT data_type, numeric_precision, numeric_scale
                     FROM information_schema.columns
                    WHERE table_schema='public' AND table_name='projects'
                      AND column_name='budget'"""
            ),
            [("numeric", 14, 2)],
        )
        self.assertEqual(
            self.sql(
                "SELECT budget::text, budget_money::text FROM projects WHERE id=%s",
                (project_id,),
            ),
            [("120.25", "120.25")],
        )
        after_expr = self.sql(
            """SELECT pg_get_expr(def.adbin, def.adrelid), generated.attgenerated
                 FROM pg_attribute generated
                 JOIN pg_attrdef def
                   ON def.adrelid=generated.attrelid
                  AND def.adnum=generated.attnum
                WHERE generated.attrelid='public.projects'::regclass
                  AND generated.attname='budget_money'
                  AND NOT generated.attisdropped"""
        )
        self.assertEqual(after_expr, before_expr)
        self.assertEqual(
            self.sql(
                """SELECT COUNT(*)
                     FROM pg_depend dep
                     JOIN pg_attrdef def ON def.oid=dep.objid
                     JOIN pg_attribute generated
                       ON generated.attrelid=def.adrelid
                      AND generated.attnum=def.adnum
                     JOIN pg_attribute source
                       ON source.attrelid=generated.attrelid
                      AND source.attnum=dep.refobjsubid
                    WHERE generated.attrelid='public.projects'::regclass
                      AND generated.attname='budget_money'
                      AND source.attname='budget'"""
            ),
            [(1,)],
        )
        self.assertEqual(
            self.sql(
                """SELECT amount::text, company_id, company_scope_verified
                     FROM expenses WHERE id=%s""",
                (unverified_id,),
            ),
            [("12.34", None, False)],
        )
        self.assertEqual(
            self.sql(
                """SELECT amount::text, company_id, project_id, company_scope_verified
                     FROM expenses WHERE id=%s""",
                (verified_id,),
            ),
            [("50.00", company_id, project_id, True)],
        )
        listed = self.api("director", "GET", "/expenses")
        listed_ids = {row["id"] for row in listed}
        self.assertIn(verified_id, listed_ids)
        self.assertNotIn(unverified_id, listed_ids)
        history = self.api(
            "director",
            "GET",
            f"/projects/{project_id}/budget-adjustments",
        )
        self.assertEqual(history["items"], [])
        self.run_0175()
        self.assertEqual(
            self.sql(
                "SELECT budget::text, budget_money::text FROM projects WHERE id=%s",
                (project_id,),
            ),
            [("120.25", "120.25")],
        )
