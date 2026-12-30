import importlib.util
import sys
import types
import unittest
from pathlib import Path
from unittest import mock

from alembic.config import Config
from alembic.script import ScriptDirectory

from backend.features.estimates.active_version import UNIQUE_INDEX_NAME


ROOT = Path(__file__).resolve().parents[3]
MIGRATION_PATH = ROOT / "migrations" / "versions" / "0177_one_active_estimate.py"


def _load_migration(fake_op):
    spec = importlib.util.spec_from_file_location(
        "migration_0177_one_active_estimate",
        MIGRATION_PATH,
    )
    module = importlib.util.module_from_spec(spec)
    fake_alembic = types.ModuleType("alembic")
    fake_alembic.op = fake_op
    with mock.patch.dict(sys.modules, {"alembic": fake_alembic}):
        spec.loader.exec_module(module)
    return module


class OneActiveEstimateMigrationTests(unittest.TestCase):
    def test_revision_follows_current_dev_head(self):
        config = Config(str(ROOT / "alembic.ini"))
        config.set_main_option("script_location", str(ROOT / "migrations"))
        graph = ScriptDirectory.from_config(config)
        self.assertEqual(graph.get_heads(), ["0189_supply_delivery_destination"])
        revision = graph.get_revision("0177_one_active_estimate")
        self.assertEqual(revision.down_revision, "0176_staff_assignment_history")
        self.assertEqual(graph.get_revision("0178_customer_ks2_volumes").down_revision, "0177_one_active_estimate")
        self.assertEqual(graph.get_revision("0179_project_document_lifecycle").down_revision, "0178_customer_ks2_volumes")
        self.assertEqual(graph.get_revision("0180_crm_site_handoff").down_revision, "0179_project_document_lifecycle")
        self.assertEqual(graph.get_revision("0181_quality_remarks_warranty").down_revision, "0180_crm_site_handoff")
        self.assertLessEqual(len(revision.revision), 32)

    def test_upgrade_is_idempotent_and_does_not_drop_history(self):
        executed = []

        class FakeOp:
            def execute(self, sql):
                executed.append(str(sql))

        module = _load_migration(FakeOp())
        self.assertEqual(module.revision, "0177_one_active_estimate")
        module.upgrade()
        module.upgrade()
        module.downgrade()
        joined = "\n".join(executed)
        self.assertGreaterEqual(joined.count("CREATE UNIQUE INDEX IF NOT EXISTS"), 2)
        self.assertIn(UNIQUE_INDEX_NAME, joined)
        self.assertIn("BTRIM", joined)
        self.assertIn("SET status = 'Архив'", joined)
        self.assertIn("company_id", joined)
        self.assertIn("project_id", joined)
        self.assertIn("smeta_type", joined)
        self.assertIn("work_package", joined)
        self.assertIn("is_template", joined)
        self.assertNotIn("DROP TABLE", joined)
        self.assertNotIn("DELETE FROM estimates", joined)
        self.assertNotIn("estimate_versions", joined)

    def test_startup_schema_installs_the_same_unique_index(self):
        source = (ROOT / "backend/features/db_startup/schema.py").read_text(encoding="utf-8")
        self.assertIn("apply_one_active_estimate_schema", source)
        self.assertIn("uq_estimates_one_active_group", (ROOT / "backend/features/estimates/active_version.py").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
