import unittest
from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory


ROOT = Path(__file__).resolve().parents[3]


class CrmSiteHandoffMigrationTests(unittest.TestCase):
    def test_migration_is_the_single_head_and_idempotent(self):
        config = Config(str(ROOT / "alembic.ini"))
        config.set_main_option("script_location", str(ROOT / "migrations"))
        graph = ScriptDirectory.from_config(config)
        self.assertEqual(graph.get_heads(), ["0188_supply_delivery_destination"])
        revision = graph.get_revision("0180_crm_site_handoff")
        self.assertEqual(revision.down_revision, "0179_project_document_lifecycle")
        sql = (ROOT / "migrations" / "versions" / "0180_crm_site_handoff.py").read_text(encoding="utf-8")
        self.assertIn("CREATE TABLE IF NOT EXISTS crm_lead_stage_history", sql)
        self.assertIn("ADD COLUMN IF NOT EXISTS lead_id INT", sql)
        self.assertIn("to_regclass('public.crm_job_candidates')", sql)
        self.assertIn("to_regclass('public.crm_leads')", sql)
        self.assertIn("IF to_regclass('public.crm_leads') IS NOT NULL THEN", sql)
        self.assertIn("column_name='public_status'", sql)
        self.assertIn("op.execute(SCHEMA_SQL)\n    op.execute(SCHEMA_SQL)", sql)
        self.assertLessEqual(len(revision.revision), 32)
