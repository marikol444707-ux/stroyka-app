"""Unit contract: additive CRM schema, no ownership assignment."""
from importlib import import_module
import unittest
from unittest.mock import Mock, patch

from backend.features.crm_ownership.schema import CRM_OWNER_SCHEMA_SQL, ensure_crm_owner_schema
from backend.features.crm.routes import _ensure_crm_schema


class CrmOwnerSchemaTests(unittest.TestCase):
    def test_shared_additive_schema_and_migration(self):
        cursor = Mock()
        ensure_crm_owner_schema(cursor)
        cursor.execute.assert_called_once_with(CRM_OWNER_SCHEMA_SQL)
        self.assertNotRegex(CRM_OWNER_SCHEMA_SQL.upper(), r"\b(UPDATE|DELETE|DROP|TRUNCATE|INSERT)\b")
        for table in ("crm_leads", "crm_lead_documents", "crm_lead_tasks"):
            self.assertIn(f"to_regclass('public.{table}')", CRM_OWNER_SCHEMA_SQL)
            self.assertIn(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS company_id INT", CRM_OWNER_SCHEMA_SQL)
            self.assertIn(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS project_id INT", CRM_OWNER_SCHEMA_SQL)
        migration = import_module("migrations.versions.0182_crm_owner_schema")
        with patch.object(migration.op, "execute") as execute:
            migration.upgrade()
            self.assertEqual(execute.call_args_list[-1].args, (CRM_OWNER_SCHEMA_SQL,))
            execute.reset_mock()
            migration.downgrade()
            execute.assert_not_called()

    def test_registration_ensures_columns_after_creating_children(self):
        conn = Mock()
        cur = conn.cursor.return_value
        _ensure_crm_schema(lambda: conn)
        self.assertIn("CREATE TABLE IF NOT EXISTS crm_lead_documents", cur.execute.call_args_list[0].args[0])
        self.assertEqual(cur.execute.call_args_list[-1].args, (CRM_OWNER_SCHEMA_SQL,))
        conn.commit.assert_called_once_with()
