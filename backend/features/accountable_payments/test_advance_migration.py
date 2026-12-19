"""0114 must add company ownership before the unique key, and tolerate a second run."""
import importlib.util
from pathlib import Path
import unittest


def load_migration():
    path = Path(__file__).resolve().parents[3] / "migrations/versions/0114_performer_advances.py"
    spec = importlib.util.spec_from_file_location("advance_migration_0114", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.SCHEMA_SQL


class PerformerAdvanceMigrationTests(unittest.TestCase):
    def test_owner_columns_are_added_before_the_unique_key(self):
        sql = load_migration()
        folded = " ".join(sql.split())
        payment_column = folded.find("ALTER TABLE accountable_payments ADD COLUMN IF NOT EXISTS company_id")
        act_column = folded.find("ALTER TABLE interim_acts ADD COLUMN IF NOT EXISTS company_id")
        payment_key = folded.find("ADD CONSTRAINT performer_advance_payment_owner UNIQUE(id,company_id)")
        act_key = folded.find("ADD CONSTRAINT performer_advance_act_owner UNIQUE(id,company_id)")
        self.assertGreaterEqual(payment_column, 0)
        self.assertGreaterEqual(act_column, 0)
        self.assertLess(payment_column, payment_key)
        self.assertLess(act_column, act_key)
        self.assertIn("IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='performer_advance_payment_owner')", folded)
        self.assertIn("CREATE TABLE IF NOT EXISTS performer_advance_allocations", folded)
        self.assertIn("CREATE OR REPLACE FUNCTION guard_performer_advance_act()", folded)
        self.assertIn("DROP TRIGGER IF EXISTS performer_advance_payment_guard", folded)


if __name__ == "__main__":
    unittest.main()
