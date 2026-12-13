"""Blocking a client user revokes the session and keeps secrets out of the reply."""
import json
import unittest
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from backend.auth import hash_password
from backend.features.auth_login.routes import BLOCKED_LOGIN_DETAIL, register_auth_login_module
from backend.features.password_reset.tokens import verify_password_reset_token
from backend.features.platform_admin.client_user_access import (
    apply_client_user_access,
    register_client_user_access,
)


PASSWORD = "Correct-password-2026"
SECRET_HASH = "pbkdf2_secret_should_not_show"
RESET_TOKEN = "reset-link-secret"


def person(**overrides):
    row = {
        "id": 8,
        "name": "Иван",
        "email": "ivan@client.test",
        "role": "мастер",
        "active": True,
        "company_id": 2,
        "company_name": "Клиент",
        "company_active": True,
        "platform_account_id": 4,
        "user_platform_account_id": 4,
        "platform_account_name": "Группа",
        "project_name": "",
        "two_factor_required": False,
        "two_factor_enabled": False,
        "created_at": "2026-01-02 10:00:00",
        "last_login_at": "2026-12-01 08:30:00",
        "company_ids": [2],
        "company_memberships": [],
        "password": SECRET_HASH,
        "reset_token": RESET_TOKEN,
        "reset_token_expires": "2099-01-01",
        "two_factor_secret": "otp-secret",
    }
    row.update(overrides)
    return row


class AccessCursor:
    def __init__(self, users, sessions=None):
        self.users = {int(user["id"]): dict(user) for user in users}
        self.sessions = [dict(session) for session in (sessions or [])]
        self.audits = []
        self.calls = []
        self.rowcount = 0
        self._one = None

    def execute(self, sql, params=()):
        text = " ".join(str(sql).split())
        lowered = text.lower()
        params = tuple(params or ())
        self.calls.append((text, params))
        self.rowcount = 0
        self._one = None
        if lowered.startswith("select") and "from users" in lowered:
            user = self.users.get(int(params[0]))
            self._one = dict(user) if user else None
            return
        if lowered.startswith("update users") and "reset_token = null" in lowered:
            user = self.users[int(params[0])]
            user["active"] = False
            user["reset_token"] = None
            user["reset_token_expires"] = None
            return
        if lowered.startswith("update users") and "active = true" in lowered:
            self.users[int(params[0])]["active"] = True
            return
        if lowered.startswith("update user_sessions"):
            for session in self.sessions:
                if int(session["user_id"]) == int(params[0]) and session.get("revoked_at") is None:
                    session["revoked_at"] = "now"
                    self.rowcount += 1
            return
        if lowered.startswith("insert into platform_audit_log"):
            self.audits.append(params)
            return
        raise AssertionError("unexpected access sql: " + lowered)

    def fetchone(self):
        return self._one

    def close(self):
        return None


class AccessConnection:
    def __init__(self, cursor):
        self.cursor_value = cursor

    def cursor(self, **_kwargs):
        return self.cursor_value

    def close(self):
        return None


class ClientUserAccessTests(unittest.TestCase):
    def setUp(self):
        self.audit = patch("backend.core.shared.log_audit", return_value=1)
        self.log_mock = self.audit.start()
        self.addCleanup(self.audit.stop)

    def test_block_revokes_sessions_clears_reset_links_and_hides_secrets(self):
        cursor = AccessCursor(
            [person()],
            sessions=[{"user_id": 8, "revoked_at": None}, {"user_id": 9, "revoked_at": None}],
        )
        result = apply_client_user_access(
            cursor, 8, "block", {"id": 3, "role": "system_owner", "name": "Владелец"}, "клиент просит",
        )
        self.assertFalse(cursor.users[8]["active"])
        self.assertIsNone(cursor.users[8]["reset_token"])
        self.assertFalse(verify_password_reset_token("secret", "ivan@client.test", RESET_TOKEN, cursor.users[8]["reset_token"]))
        self.assertEqual(cursor.sessions[0]["revoked_at"], "now")
        self.assertIsNone(cursor.sessions[1]["revoked_at"])
        self.assertEqual(result["sessionsRevoked"], 1)
        self.assertNotIn("password", result["user"])
        self.assertNotIn(SECRET_HASH, json.dumps(result, ensure_ascii=False))
        self.assertEqual(self.log_mock.call_args.kwargs["action"], "client_user_blocked")
        self.assertEqual(self.log_mock.call_args.kwargs["company_id"], 2)
        self.assertNotIn(SECRET_HASH, json.dumps(self.log_mock.call_args.kwargs, ensure_ascii=False))
        details = json.loads(cursor.audits[0][-1])
        self.assertEqual(details["reason"], "клиент просит")
        self.assertEqual(details["actorName"], "Владелец")
        self.assertEqual(details["targetName"], "Иван")
        self.assertEqual(details["targetEmail"], "ivan@client.test")
        self.assertTrue(details["resetLinksCleared"])
        self.assertNotIn(SECRET_HASH, cursor.audits[0][-1])
        self.assertNotIn("otp-secret", cursor.audits[0][-1])

    def test_unblock_restores_the_active_flag_without_touching_other_sessions(self):
        cursor = AccessCursor(
            [person(active=False, reset_token=None)],
            sessions=[{"user_id": 8, "revoked_at": "now"}],
        )
        result = apply_client_user_access(cursor, 8, "unblock", {"id": 3, "role": "platform_admin", "name": "Админ"}, "")
        self.assertTrue(cursor.users[8]["active"])
        self.assertEqual(result["user"]["active"], True)
        self.assertEqual(result["sessionsRevoked"], 0)
        self.assertEqual(self.log_mock.call_args.kwargs["action"], "client_user_unblocked")
        self.assertFalse(any("user_sessions" in sql.lower() for sql, _params in cursor.calls))

    def test_refuses_self_platform_roles_and_company_one(self):
        cases = [
            person(id=3),
            person(role="platform_admin"),
            person(company_id=1, company_ids=[1]),
            person(company_id=2, company_ids=[2, 1]),
        ]
        for target in cases:
            with self.subTest(target=target["id"] if target["id"] != 8 else target["role"]):
                cursor = AccessCursor([target])
                with self.assertRaises(HTTPException) as caught:
                    apply_client_user_access(
                        cursor, target["id"], "block", {"id": 3, "role": "system_owner", "name": "Владелец"}, "",
                    )
                self.assertEqual(caught.exception.status_code, 400)
                self.assertTrue(cursor.users[target["id"]]["active"])
                self.assertEqual(cursor.audits, [])
                self.assertFalse(self.log_mock.called)
                self.log_mock.reset_mock()

    def test_cannot_unblock_a_deleted_user(self):
        cursor = AccessCursor([person(active=False, deleted_at="2026-12-11 12:00:00")])
        with self.assertRaises(HTTPException) as caught:
            apply_client_user_access(cursor, 8, "unblock", {"id": 3, "role": "system_owner", "name": "Владелец"}, "")
        self.assertEqual(caught.exception.status_code, 400)
        self.assertIn("почта уже освобождена", caught.exception.detail)
        self.assertFalse(cursor.users[8]["active"])
        self.assertFalse(any(sql.lower().startswith("update users") for sql, _params in cursor.calls))

    def test_missing_user_is_404(self):
        cursor = AccessCursor([])
        with self.assertRaises(HTTPException) as caught:
            apply_client_user_access(cursor, 8, "block", {"id": 3, "role": "system_owner"}, "")
        self.assertEqual(caught.exception.status_code, 404)

    def test_http_allows_managers_and_refuses_everyone_else(self):
        def require_roles(*allowed):
            def _dep():
                user = {"id": 3, "role": holder["role"], "name": "Actor"}
                if user["role"] not in allowed:
                    raise HTTPException(status_code=403, detail="Недостаточно прав")
                return user
            return _dep

        holder = {"role": "system_owner"}
        cursor = AccessCursor([person()], sessions=[{"user_id": 8, "revoked_at": None}])
        app = FastAPI()
        register_client_user_access(app, {
            "get_db": lambda: AccessConnection(cursor),
            "require_roles": require_roles,
        })
        client = TestClient(app)
        with patch("backend.core.shared.log_audit", return_value=1):
            allowed = client.post("/system/client-users/8/access", json={"action": "block", "reason": "просит"})
        self.assertEqual(allowed.status_code, 200, allowed.text)
        self.assertNotIn(SECRET_HASH, allowed.text)
        self.assertNotIn("otp-secret", allowed.text)
        self.assertFalse(cursor.users[8]["active"])
        for role in ("директор", "мастер", "бухгалтер", "platform_support", "billing_admin"):
            with self.subTest(role=role):
                holder["role"] = role
                denied = client.post("/system/client-users/8/access", json={"action": "unblock"})
                self.assertEqual(denied.status_code, 403, denied.text)
        holder["role"] = "platform_admin"
        with patch("backend.core.shared.log_audit", return_value=1):
            restored = client.post("/system/client-users/8/access", json={"action": "unblock", "reason": ""})
        self.assertEqual(restored.status_code, 200, restored.text)
        self.assertTrue(cursor.users[8]["active"])
        client.close()

    def test_blocked_user_cannot_sign_in(self):
        user = person(active=False, password=hash_password(PASSWORD))
        app = FastAPI()

        class Cursor:
            def __init__(self):
                self._row = None

            def execute(self, sql, params=()):
                statement = " ".join(sql.split()).lower()
                self._row = None
                if "select action,description from audit_log" in statement:
                    return
                if "select * from users" in statement:
                    self._row = user
                    return
                if (
                    statement.startswith("create")
                    or "pg_advisory" in statement
                    or "login_attempt" in statement
                    or statement.startswith("update")
                    or statement.startswith("insert")
                    or statement.startswith("delete")
                ):
                    return
                raise AssertionError(statement)

            def fetchone(self):
                return self._row

            def fetchall(self):
                return []

            def close(self):
                return None

        class Connection:
            autocommit = True

            def cursor(self, **_kwargs):
                return Cursor()

            def commit(self):
                return None

            def rollback(self):
                return None

            def close(self):
                return None

        register_auth_login_module(app, {
            "get_db": Connection,
            "public_user": lambda current, include_token=False, two_factor_passed=False: {"id": current["id"]},
            "enrich_worker_project_links": lambda _cur, current: current,
            "log_audit": lambda **_kwargs: None,
        })
        client = TestClient(app)
        response = client.post("/login", json={"email": "ivan@client.test", "password": PASSWORD})
        self.assertEqual(response.status_code, 403, response.text)
        self.assertEqual(response.json()["detail"], BLOCKED_LOGIN_DETAIL)
        self.assertNotIn(SECRET_HASH, response.text)
        client.close()
