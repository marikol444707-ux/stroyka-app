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
        self.info = type("Info", (), {"transaction_status": 0})()

    def cursor(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def execute(self, _sql):
        if self.broken or self.closed:
            raise psycopg2.OperationalError("broken connection")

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


if __name__ == "__main__":
    unittest.main()
