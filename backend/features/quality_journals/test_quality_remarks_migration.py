import importlib.util
from pathlib import Path
from types import ModuleType, SimpleNamespace
import sys
import unittest
from unittest.mock import patch


def load_migration(revision="0180_quality_remarks_warranty"):
    path = Path(__file__).resolve().parents[3] / "migrations" / "versions" / (revision + ".py")
    spec = importlib.util.spec_from_file_location(revision, path)
    module = importlib.util.module_from_spec(spec)
    alembic = ModuleType("alembic")
    alembic.op = None
    with patch.dict(sys.modules, {"alembic": alembic}):
        spec.loader.exec_module(module)
    return module


class QualityRemarksMigrationTests(unittest.TestCase):
    def test_upgrade_skips_missing_runtime_tables_and_stays_additive(self):
        migration = load_migration()
        statements = []
        with patch.object(migration, "op", SimpleNamespace(execute=statements.append)):
            migration.upgrade()
        self.assertEqual(migration.down_revision, "0179_project_document_lifecycle")
        sql = "\n".join(statements)
        for table in ("warranty_defects", "supervisor_acts", "inspection_orders", "prescriptions",
                      "material_inspection_journal"):
            self.assertIn(f"ALTER TABLE IF EXISTS {table}", sql)
            self.assertNotIn(f"ALTER TABLE {table} ", sql)
        self.assertIn("ADD COLUMN IF NOT EXISTS close_reason", sql)
        self.assertIn("ADD COLUMN IF NOT EXISTS work_journal_id", sql)
        self.assertIn("ADD COLUMN IF NOT EXISTS remaining_quantity", sql)
        self.assertFalse(any(item.strip().upper().startswith(("UPDATE ", "INSERT ", "DELETE ", "DROP ")) for item in statements))

    def test_downgrade_keeps_close_evidence_and_review_links(self):
        migration = load_migration()
        statements = []
        with patch.object(migration, "op", SimpleNamespace(execute=statements.append)):
            migration.downgrade()
        self.assertEqual(statements, [])
