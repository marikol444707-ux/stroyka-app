"""Exercise each production rollback handler on a disposable database.

This is a handler-level fault injection test. Route fixtures cover authentication
and business SQL separately. Do not execute real mail, MAX, or payment actions.
"""
import ast
import os
import unittest

import psycopg2
from fastapi import HTTPException
from psycopg2.extensions import TRANSACTION_STATUS_IDLE

from ..supplier_access.test_postgres_chain_support import connection_settings, _assert_empty_database
from .test_reviewed_transactions import ROOT, READS, REVIEWED, DELEGATES


def generic_handler(owner, call):
    # SQL errors pass through the enclosing generic catch. Narrow catches
    # for HTTP errors, duplicate keys etc. cannot intercept our injected fault.
    candidates = [
        (scope.lineno, handler)
        for scope in ast.walk(owner)
        if isinstance(scope, ast.Try) and scope.lineno < call.lineno <= scope.body[-1].end_lineno
        for handler in scope.handlers
        if not handler.type or ast.unparse(handler.type) in ('Exception', 'BaseException')
    ]
    return max(candidates, default=(0, None), key=lambda item: item[0])[1]


def invoke_handler(handler, connection):
    # Execute the original handler unchanged, with only diagnostic sinks stubbed.
    wrapper = ast.parse('def probe():\n    try:\n        fail()\n    except Exception:\n        pass')
    wrapper.body[0].body[0].handlers = [handler]

    def fail():
        with connection.cursor() as cur:
            cur.execute('INSERT INTO rollback_probe VALUES (1)')
            cur.execute('SELECT 1 / 0')

    context = dict(conn=connection, update_conn=connection, fail=fail, cleaned=0,
                   project_name='Test', HTTPException=HTTPException,
                   _log_database_failure=lambda *_: None, internal_error=lambda *_: 'test',
                   print=lambda *_: None)
    exec(compile(wrapper, '<rollback-probe>', 'exec'), context)
    try:
        context['probe']()
    except (psycopg2.errors.DivisionByZero, HTTPException):
        pass


@unittest.skipUnless(os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1", "requires disposable PostgreSQL")
class ReviewedFailures(unittest.TestCase):
    def test_write_failures_at_each_commit_boundary(self):
        settings = connection_settings(os.environ)
        conn = psycopg2.connect(**settings)
        self.addCleanup(conn.close)
        _assert_empty_database(conn, settings)
        self.assertFalse(conn.autocommit)
        with conn.cursor() as cur:
            cur.execute('CREATE TEMP TABLE rollback_probe(id integer)')
        conn.commit()
        covered = set()
        for path, names in REVIEWED.items():
            tree = ast.parse((ROOT / path).read_text(encoding='utf-8'))
            for fn in ast.walk(tree):
                if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)) or fn.name not in names or fn.name in READS:
                    continue
                calls = [c for c in ast.walk(fn) if isinstance(c, ast.Call)]
                commits = [c for c in calls if ast.unparse(c.func).endswith('.commit')]
                for audit in (c for c in calls if ast.unparse(c.func) == 'log_audit'):
                    self.assertTrue(any(c.lineno < audit.lineno for c in commits), fn.name)
                # These two routes catch exceptions at the call to the delegated
                # transaction owner, including failures at its internal commit.
                if fn.name in DELEGATES:
                    commits = [c for c in calls if ast.unparse(c.func) == DELEGATES[fn.name]]
                for call in commits:
                    with self.subTest(path=path, function=fn.name, line=call.lineno):
                        try:
                            handler = generic_handler(fn, call)
                            self.assertIsNotNone(handler, fn.name)
                            connection = 'conn' if fn.name in DELEGATES else ast.unparse(call.func.value)
                            self.assertIn(connection + '.rollback()', ast.unparse(handler))
                            invoke_handler(handler, conn)
                            self.assertEqual(conn.get_transaction_status(), TRANSACTION_STATUS_IDLE)
                            with conn.cursor() as cur:
                                cur.execute('SELECT count(*) FROM rollback_probe')
                                self.assertEqual(cur.fetchone()[0], 0)
                            covered.add((path,fn.name))
                        finally:
                            conn.rollback()
        self.assertEqual(len(covered), 77)
