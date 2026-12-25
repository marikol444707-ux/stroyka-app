"""CRM schema regression on an explicitly isolated PostgreSQL catalog."""
import os
import unittest
from importlib import import_module
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.features.supplier_access.test_postgres_chain_support import build_fixture


@unittest.skipUnless(os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1", "requires disposable PostgreSQL")
class FreshCrmSchemaPostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.main, cls.fixture, cleanup = build_fixture()
        cls.addClassCleanup(cleanup)
        cls.client = TestClient(cls.main.app)
        cls.addClassCleanup(cls.client.close)

    def test_fresh_crm_summaries(self):
        token = self.main.create_auth_token(self.fixture["users"]["director"], two_factor_passed=True)
        headers = {
            "Authorization": "Bearer " + token,
            "X-Company-Id": str(self.fixture["companyId"]),
            "X-Company-Mode": "company",
        }
        response = self.client.get("/crm/lead-summaries", headers=headers)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json(), [])
        conn = self.main.get_db()
        try:
            with conn.cursor() as cur:
                cur.execute("""SELECT table_name, column_name FROM information_schema.columns
                    WHERE table_schema='public' AND table_name IN
                    ('crm_leads', 'crm_lead_documents', 'crm_lead_tasks')
                    AND column_name IN ('company_id', 'project_id')""")
                self.assertEqual(set(cur.fetchall()), {
                    (table, col) for table in ("crm_leads", "crm_lead_documents", "crm_lead_tasks")
                    for col in ("company_id", "project_id")
                })
        finally:
            conn.close()

    def test_existing_schema_migration_preserves_rows_and_is_idempotent(self):
        migration = import_module("migrations.versions.0182_crm_owner_schema")
        conn = self.main.get_db()
        conn.autocommit = False
        try:
            with conn.cursor() as cur:
                # Recreate legacy shape ONLY in the disposable fixture, within
                # a transaction. Roll back all schema/data changes afterwards.
                for table in ("crm_leads", "crm_lead_documents", "crm_lead_tasks"):
                    cur.execute(f"SELECT count(*) FROM {table}")
                    self.assertEqual(cur.fetchone()[0], 0)
                    cur.execute(f"ALTER TABLE {table} DROP COLUMN company_id")
                    if table != "crm_leads":
                        cur.execute(f"ALTER TABLE {table} DROP COLUMN project_id")
                cur.execute("INSERT INTO crm_leads(name) VALUES ('Synthetic legacy') RETURNING id")
                legacy_id = cur.fetchone()[0]
                cur.execute("INSERT INTO crm_lead_documents(lead_id, title) VALUES (%s, 'Legacy document')", (legacy_id,))
                cur.execute("INSERT INTO crm_lead_tasks(lead_id, title) VALUES (%s, 'Legacy task')", (legacy_id,))
                with patch.object(migration.op, "execute", side_effect=cur.execute):
                    migration.upgrade()
                for table in ("crm_leads", "crm_lead_documents", "crm_lead_tasks"):
                    cur.execute(f"SELECT company_id, project_id FROM {table}")
                    self.assertEqual(cur.fetchall(), [(None, None)])
                cur.execute("INSERT INTO crm_leads(name, company_id, project_id) VALUES ('Synthetic assigned', %s, %s) RETURNING id, company_id, project_id", (self.fixture["companyId"], self.fixture["projectId"]))
                leads = cur.fetchall()
                for lead_id, owner, project in leads:
                    cur.execute("INSERT INTO crm_lead_documents(lead_id, title, company_id, project_id) VALUES (%s, 'Synthetic document', %s, %s)", (lead_id, owner, project))
                    cur.execute("INSERT INTO crm_lead_tasks(lead_id, title, company_id, project_id) VALUES (%s, 'Synthetic task', %s, %s)", (lead_id, owner, project))
                def snapshot():
                    result = []
                    for table in ("crm_leads", "crm_lead_documents", "crm_lead_tasks"):
                        cur.execute(f"SELECT id, company_id, project_id FROM {table} ORDER BY id")
                        result.append(cur.fetchall())
                    return result
                before = snapshot()
                with patch.object(migration.op, "execute", side_effect=cur.execute):
                    migration.upgrade()
                    migration.upgrade()
                    migration.downgrade()
                self.assertEqual(snapshot(), before)
        finally:
            conn.rollback()
            conn.close()
