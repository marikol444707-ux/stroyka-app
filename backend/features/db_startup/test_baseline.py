import unittest
from pathlib import Path
from unittest.mock import MagicMock, call, patch

from psycopg2.errors import DeadlockDetected, LockNotAvailable, UndefinedColumn

from backend.features.db_startup.schema import _apply_baseline

SCHEMA_PATH = Path(__file__).with_name("schema.py")
MIGRATION_PATH = (
    Path(__file__).resolve().parents[3]
    / "migrations"
    / "versions"
    / "0175_fresh_runtime_schema.py"
)


class BaselineLockTest(unittest.TestCase):
    @patch("backend.features.db_startup.schema.time.sleep")
    def test_retry_leaves_the_failed_transaction_before_waiting(self, wait):
        for conflict in (LockNotAvailable, DeadlockDetected):
            with self.subTest(conflict=conflict):
                conn, cur = MagicMock(), MagicMock()
                cur.execute.side_effect = [None, conflict(), None, None]
                wait.side_effect = lambda _: self.assertEqual(conn.__exit__.call_count, 1)
                _apply_baseline(conn, cur, "baseline")
                self.assertEqual(conn.__enter__.call_count, 2)
                self.assertEqual(conn.__exit__.call_count, 2)
                self.assertIs(conn.__exit__.call_args_list[0].args[0], conflict)
                self.assertIsNone(conn.__exit__.call_args_list[1].args[0])
                self.assertEqual(cur.execute.call_args_list, [
                    call("SET LOCAL lock_timeout = '200ms'"), call("baseline"),
                ] * 2)

    @patch("backend.features.db_startup.schema.time.sleep")
    def test_unrelated_sql_errors_propagate_immediately(self, wait):
        conn, cur = MagicMock(), MagicMock()
        cur.execute.side_effect = [None, UndefinedColumn()]
        with self.assertRaises(UndefinedColumn):
            _apply_baseline(conn, cur, "baseline")
        wait.assert_not_called()
        self.assertEqual(conn.__enter__.call_count, 1)

    @patch("backend.features.db_startup.schema.time.sleep")
    def test_persistent_conflict_does_not_let_startup_continue(self, wait):
        conn, cur = MagicMock(), MagicMock()
        cur.execute.side_effect = LockNotAvailable()
        with self.assertRaises(LockNotAvailable):
            _apply_baseline(conn, cur, "baseline")
        self.assertEqual(conn.__enter__.call_count, 30)
        self.assertEqual(wait.call_count, 29)


class FreshRuntimeSchemaSourceTests(unittest.TestCase):
    def test_init_db_does_not_auto_close_open_assignment_duplicates(self):
        source = SCHEMA_PATH.read_text(encoding="utf-8")
        self.assertNotIn("PARTITION BY project_name, dedupe_key", source)
        self.assertNotIn("closed_by=COALESCE(NULLIF(t.closed_by,''),'system')", source)
        self.assertIn("Open assignments stay open for reconciliation", source)

    def test_init_db_creates_verified_expense_owner_columns(self):
        source = SCHEMA_PATH.read_text(encoding="utf-8")
        self.assertIn("company_scope_verified BOOLEAN NOT NULL DEFAULT FALSE", source)
        self.assertIn("ALTER TABLE expenses ADD COLUMN IF NOT EXISTS company_id INT", source)
        self.assertIn("ALTER TABLE expenses ADD COLUMN IF NOT EXISTS project_id INT", source)
        self.assertIn("ensure_accounting_ownership_schema", source)
        self.assertIn("ensure_runtime_schema", source)
        self.assertIn("ensure_tool_custody_schema", source)
        self.assertIn("allow_budget_conversion=False", source)
        self.assertIn("budget NUMERIC(14,2) DEFAULT 0", source)

    def test_alembic_revision_repairs_existing_catalogs_without_startup_conversion(self):
        source = MIGRATION_PATH.read_text(encoding="utf-8")
        self.assertIn('revision = "0175_fresh_runtime_schema"', source)
        self.assertIn('down_revision = "0174_company_records"', source)
        self.assertIn("ensure_accounting_ownership_schema", source)
        self.assertIn("allow_budget_conversion=True", source)
