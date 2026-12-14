import ast
import unittest
from datetime import datetime, timedelta
from pathlib import Path

from fastapi import HTTPException


RESET_PATH = Path(__file__).resolve().parent / "features" / "password_reset" / "routes.py"


class _App:
    def post(self, _path):
        return lambda function: function


class _Cursor:
    def __init__(self, row):
        self.row = row
        self.calls = []
        self.closed = False

    def execute(self, sql, params=()):
        self.calls.append((" ".join(sql.split()), tuple(params or ())))

    def fetchone(self):
        return self.row

    def close(self):
        self.closed = True


class _Connection:
    def __init__(self, cursor, events):
        self.cursor_value = cursor
        self.events = events
        self.closed = False

    def cursor(self):
        return self.cursor_value

    def commit(self):
        self.events.append("commit")

    def close(self):
        self.closed = True


def _password_reset_function(namespace):
    tree = ast.parse(
        RESET_PATH.read_text(encoding="utf-8"),
        filename=str(RESET_PATH),
    )
    function = next(
        node
        for node in ast.walk(tree)
        if isinstance(node, ast.FunctionDef) and node.name == "password_reset"
    )
    function.decorator_list = []
    module = ast.Module(body=[function], type_ignores=[])
    ast.fix_missing_locations(module)
    exec(compile(module, str(RESET_PATH), "exec"), namespace)
    return namespace["password_reset"]


class PasswordResetSessionRevocationTests(unittest.TestCase):
    def test_successful_reset_revokes_existing_sessions_before_commit(self):
        events = []
        cursor = _Cursor((17, "stored-token", datetime.now() + timedelta(minutes=5)))
        connection = _Connection(cursor, events)

        reset = _password_reset_function({
            "app": _App(),
            "HTTPException": HTTPException,
            "get_db": lambda: connection,
            "_verify_password_reset_token": lambda *_args: True,
            "hash_password": lambda value: "hash:" + value,
            "_close_password_reset_task": lambda _cur, user_id: events.append(
                ("close_reset_task", user_id)
            ),
            "_revoke_user_sessions": lambda _cur, user_id: events.append(
                ("revoke_sessions", user_id)
            ),
            "log_audit": lambda **kwargs: events.append(("audit", kwargs["entity_id"])),
            "notify_changed": lambda email, *_args: events.append(("notice", email)),
            "_send_email": None,
            "_should_skip_password_reset_email": None,
        })

        result = reset({
            "email": " USER@Example.Test ",
            "code": "123456",
            "newPassword": "new-secret",
        })

        self.assertTrue(result["ok"])
        self.assertEqual(events[-2:], [("audit", 17), ("notice", "user@example.test")])
        self.assertIn(("revoke_sessions", 17), events)
        self.assertLess(events.index(("revoke_sessions", 17)), events.index("commit"))
        self.assertEqual(
            cursor.calls[0][1],
            ("user@example.test",),
        )
        self.assertIn("reset_token=NULL", cursor.calls[1][0])
        self.assertTrue(any("DELETE FROM login_attempt_buckets" in sql and params == ("user:user@example.test",) for sql,params in cursor.calls))
        self.assertEqual(cursor.calls[1][1], ("hash:new-secret", 17))
        self.assertTrue(cursor.closed)
        self.assertTrue(connection.closed)

    def test_short_replacement_password_is_rejected_before_the_database(self):
        def get_db():
            raise AssertionError("database should stay closed")

        reset = _password_reset_function({
            "app": _App(),
            "HTTPException": HTTPException,
            "get_db": get_db,
            "_verify_password_reset_token": lambda *_args: True,
            "hash_password": lambda value: "hash:" + value,
            "_close_password_reset_task": lambda *_args: None,
            "_revoke_user_sessions": lambda *_args: None,
            "log_audit": lambda **_kwargs: None,
        })
        with self.assertRaises(HTTPException) as raised:
            reset({
                "email": "user@example.test",
                "code": "123456",
                "newPassword": "short",
            })
        self.assertEqual(raised.exception.status_code, 400)
        self.assertIn("8", raised.exception.detail)


if __name__ == "__main__":
    unittest.main()
