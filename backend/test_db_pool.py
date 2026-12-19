"""Connection pool reuses sockets and returns them after close."""
import os
from concurrent.futures import ThreadPoolExecutor
import unittest
from unittest.mock import patch

import psycopg2

from backend import db


class FakeConnection:
    def __init__(self):
        self.closed = 0
        self.autocommit = False
        self.broken = False
        self.isolation_level = None
        self.readonly = None
        self.deferrable = None
        self.session_isolation = "read committed"
        self.info = type("Info", (), {"transaction_status": 0})()
        self._last_sql = ""

    def cursor(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def execute(self, sql):
        if self.broken or self.closed:
            raise psycopg2.OperationalError("broken connection")
        self._last_sql = str(sql)
        text = self._last_sql.upper()
        if "SET SESSION CHARACTERISTICS" in text and "REPEATABLE READ" in text:
            self.session_isolation = "repeatable read"
        elif "SET SESSION CHARACTERISTICS" in text and "READ COMMITTED" in text:
            self.session_isolation = "read committed"
        elif text.strip() == "RESET ALL":
            self.session_isolation = "read committed"

    def fetchone(self):
        if "TRANSACTION_ISOLATION" in self._last_sql.upper():
            return (self.session_isolation,)
        return (1,)

    def set_session(self, isolation_level=None, readonly=None, deferrable=None, autocommit=None):
        if isolation_level is not None:
            if isolation_level == "REPEATABLE READ":
                self.isolation_level = psycopg2.extensions.ISOLATION_LEVEL_REPEATABLE_READ
                self.session_isolation = "repeatable read"
            elif isolation_level == "READ COMMITTED":
                self.isolation_level = psycopg2.extensions.ISOLATION_LEVEL_READ_COMMITTED
                self.session_isolation = "read committed"
            else:
                self.isolation_level = isolation_level
        if readonly is not None:
            self.readonly = readonly
        if deferrable is not None:
            self.deferrable = deferrable
        if autocommit is not None:
            self.autocommit = autocommit

    def reset(self):
        if self.broken or self.closed:
            raise psycopg2.OperationalError("broken connection")
        self.autocommit = False
        self.isolation_level = None
        self.readonly = None
        self.deferrable = None
        self.session_isolation = "read committed"

    def rollback(self):
        if self.broken:
            raise psycopg2.OperationalError("broken connection")

    def commit(self):
        return None

    def close(self):
        self.closed = 1


class ConnectionPoolTests(unittest.TestCase):
    def setUp(self):
        self._env = {key: os.environ.get(key) for key in ("DB_POOL_MIN", "DB_POOL_MAX", "DB_POOL_TIMEOUT")}
        os.environ["DB_POOL_MIN"] = "1"
        os.environ["DB_POOL_MAX"] = "2"
        os.environ["DB_POOL_TIMEOUT"] = "2"
        db.close_pool()
        self.created = []

        def connect(*_args, **_kwargs):
            conn = FakeConnection()
            self.created.append(conn)
            return conn

        self.patch = patch("psycopg2.connect", side_effect=connect)
        self.patch.start()

    def tearDown(self):
        db.close_pool()
        self.patch.stop()
        for key, value in self._env.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value

    def test_parallel_calls_reuse_connections_and_return_them(self):
        seen = []

        def use_one():
            wrapper = db.get_db()
            raw = wrapper._raw()
            seen.append(raw)
            self.assertTrue(wrapper.autocommit)
            wrapper.cursor().execute("SELECT 1")
            wrapper.close()
            wrapper.close()

        with ThreadPoolExecutor(max_workers=6) as pool:
            list(pool.map(lambda _i: use_one(), range(6)))

        self.assertGreaterEqual(len(seen), 6)
        self.assertTrue(set(seen).issubset(set(self.created)))
        self.assertGreater(len(seen), len(set(seen)))
        held = [db.get_db(), db.get_db()]
        for item in held:
            item.close()

    def test_context_exit_keeps_the_connection_until_close(self):
        wrapper = db.get_db()
        first = wrapper._raw()
        with wrapper:
            self.assertIs(wrapper._raw(), first)
            self.assertFalse(wrapper.closed)
        self.assertFalse(wrapper.closed)
        wrapper.close()
        self.assertTrue(wrapper.closed)
        second = db.get_db()
        self.assertIs(second._raw(), first)
        second.close()

    def test_closed_connection_is_discarded_on_checkout(self):
        first = db.get_db()
        raw = first._raw()
        raw.broken = True
        raw.closed = 1
        first.close()
        replacement = db.get_db()
        self.assertIsNot(replacement._raw(), raw)
        self.assertFalse(replacement._raw().closed)
        replacement.close()

    def test_closed_flag_stays_readable_after_return_to_pool(self):
        wrapper = db.get_db()
        self.assertFalse(wrapper.closed)
        wrapper.close()
        self.assertTrue(wrapper.closed)
        if not wrapper.closed:
            self.fail("handlers skip cleanup only when conn.closed is true")
        wrapper.close()
        reused = db.get_db()
        self.assertFalse(reused.closed)
        reused.close()

    def test_returned_connection_restores_read_committed_isolation(self):
        wrapper = db.get_db()
        raw = wrapper._raw()
        wrapper.set_session(
            isolation_level="REPEATABLE READ",
            readonly=True,
            autocommit=False,
        )
        wrapper.cursor().execute(
            "SET SESSION CHARACTERISTICS AS TRANSACTION ISOLATION LEVEL REPEATABLE READ"
        )
        self.assertEqual(raw.isolation_level, psycopg2.extensions.ISOLATION_LEVEL_REPEATABLE_READ)
        wrapper.close()

        reused = db.get_db()
        self.assertIs(reused._raw(), raw)
        self.assertEqual(raw.session_isolation, "read committed")
        self.assertIn(
            reused.isolation_level,
            (None, psycopg2.extensions.ISOLATION_LEVEL_READ_COMMITTED),
        )
        self.assertFalse(reused.readonly)
        reused.autocommit = False
        cur = reused.cursor()
        cur.execute("SHOW transaction_isolation")
        self.assertEqual(cur.fetchone()[0], "read committed")
        reused.close()

    def test_failed_session_reset_discards_the_connection(self):
        wrapper = db.get_db()
        raw = wrapper._raw()
        raw.broken = True
        wrapper.close()
        replacement = db.get_db()
        self.assertIsNot(replacement._raw(), raw)
        replacement.close()

    def test_startup_stub_without_reset_or_show_row_still_checks_out(self):
        class StubCursor:
            def execute(self, *_args, **_kwargs):
                return None

            def fetchone(self):
                return None

            def close(self):
                return None

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

        class StubConnection:
            def __init__(self):
                self.autocommit = True
                self.closed = 0

            def cursor(self, *_args, **_kwargs):
                return StubCursor()

            def rollback(self):
                return None

            def close(self):
                self.closed = 1

            def set_session(self, *_args, **_kwargs):
                return None

        self.patch.stop()
        db.close_pool()

        def connect(*_args, **_kwargs):
            conn = StubConnection()
            self.created.append(conn)
            return conn

        self.patch = patch("psycopg2.connect", side_effect=connect)
        self.patch.start()
        wrapper = db.get_db()
        self.assertTrue(wrapper.autocommit)
        wrapper.close()
        self.assertTrue(wrapper.closed)


if __name__ == "__main__":
    unittest.main()
