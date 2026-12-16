import unittest
from unittest.mock import MagicMock, call, patch

from psycopg2.errors import DeadlockDetected, LockNotAvailable, UndefinedColumn
from backend.features.db_startup.schema import _apply_baseline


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
