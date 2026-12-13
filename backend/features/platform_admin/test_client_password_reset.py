import io
import json
import os
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timedelta
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse

from fastapi import Depends, FastAPI, HTTPException
from fastapi.testclient import TestClient

from backend.features.audit_ownership.runtime import resolve_audit_owner
from backend.features.password_reset.routes import register_password_reset_module
from backend.features.password_reset.tokens import (
    RESET_TTL,
    new_password_reset_code,
    password_reset_token_hash,
    verify_password_reset_token,
)
from backend.features.platform_admin.client_password_reset import AUDIT_ACTION
from backend.features.platform_admin.routes import register_platform_admin_routes

SECRET = "owner-reset-test-secret"
PUBLIC = "https://stroyka26.pro"
OLD_TOKEN = "previous-unused-token"


class State:
    def __init__(self, user):
        self.user = user
        self.calls = []
        self.commits = 0
        self.rollbacks = 0
        self.opens = 0


class Conn:
    def __init__(self, state):
        self.state = state
        self.autocommit = True

    def cursor(self, **_kwargs):
        return Cursor(self.state)

    def commit(self):
        self.state.commits += 1

    def rollback(self):
        self.state.rollbacks += 1

    def close(self):
        return None


class Cursor:
    def __init__(self, state):
        self.state = state
        self.rowcount = 1
        self._row = None

    def execute(self, sql, params=()):
        compact = " ".join(str(sql).split())
        values = tuple(params or ())
        self.state.calls.append((compact, values))
        user = self.state.user
        if compact.startswith("SELECT") and "FROM users" in compact:
            if "reset_token" in compact:
                self._row = (
                    (user["id"], user.get("reset_token"), user.get("reset_token_expires"))
                    if user and user["email"] == values[0]
                    else None
                )
            else:
                self._row = dict(user) if user and user["id"] == values[0] else None
            return
        if compact.startswith("UPDATE users") and "reset_token=%s" in compact:
            token_hash, expires, target_id, actor_id, roles = values
            allowed = (
                user
                and user["id"] == target_id
                and user["id"] != actor_id
                and (user.get("role") or "") not in list(roles)
                and (user.get("company_id") or 0) != 1
                and (user.get("company_id") is not None or user.get("platform_account_id") is not None)
            )
            if allowed:
                user["reset_token"] = token_hash
                user["reset_token_expires"] = expires
                self._row = {"id": user["id"]}
            else:
                self._row = None
            return
        if "reset_token=NULL" in compact and user:
            user["password"] = values[0]
            user["reset_token"] = None
            user["reset_token_expires"] = None
        self._row = None

    def fetchone(self):
        return self._row

    def close(self):
        return None

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


def client_user(**overrides):
    user = {
        "id": 17,
        "name": "Анна Директор",
        "email": "anna@client.test",
        "role": "директор",
        "company_id": 42,
        "platform_account_id": 3,
        "reset_token": password_reset_token_hash(SECRET, "anna@client.test", OLD_TOKEN),
        "reset_token_expires": datetime.now() + timedelta(minutes=10),
        "password": "old-password",
    }
    user.update(overrides)
    return user


def build_client(state, holder, mail):
    app = FastAPI()

    def get_db():
        state.opens += 1
        return Conn(state)

    def require_roles(*roles):
        allowed = set(roles)

        def _dep(user: dict = Depends(lambda: holder["user"])):
            if user.get("role") not in allowed:
                raise HTTPException(status_code=403, detail="Недостаточно прав")
            return user

        return _dep

    register_platform_admin_routes(app, {
        "get_db": get_db,
        "require_roles": require_roles,
        "auth_secret": SECRET,
        "app_public_url": PUBLIC,
        "send_email": lambda *args: mail["send"](*args),
        "skip_password_reset_email": mail.get("skip"),
    })
    register_password_reset_module(app, {
        "APP_PUBLIC_URL": PUBLIC,
        "AUTH_SECRET": SECRET,
        "SYSTEM_PROJECT_NAME": "Система",
        "_password_reset_dedupe_key": lambda user_id: f"PASSWORD_RESET:{user_id}",
        "_send_email": mail["send"],
        "_should_skip_password_reset_email": lambda _email: False,
        "get_db": get_db,
        "log_audit": lambda **kwargs: mail["reset_audits"].append(kwargs),
    })
    return TestClient(app)


def link_token(link):
    query = parse_qs(urlparse(link).query)
    return query["passwordReset"][0], query["email"][0]


class BoomCursor:
    def execute(self, *_args, **_kwargs):
        raise AssertionError("platform audit must not query tenant tables")

    def fetchone(self):
        return None

    def fetchall(self):
        return []


class ClientPasswordResetTests(unittest.TestCase):
    def setUp(self):
        self.audits = []
        self.sent = []
        self.reset_audits = []
        self.holder = {"user": {"id": 1, "role": "system_owner", "name": "Владелец", "email": "owner@platform.test"}}
        self.state = State(client_user())
        self.mail = {
            "send": self._send,
            "skip": None,
            "reset_audits": self.reset_audits,
        }
        self.client = build_client(self.state, self.holder, self.mail)
        self.audit_patch = patch(
            "backend.features.platform_admin.client_password_reset.log_audit",
            side_effect=self._audit,
        )
        self.audit_patch.start()

    def tearDown(self):
        self.audit_patch.stop()

    def _audit(self, **kwargs):
        self.audits.append(kwargs)

    def _send(self, email, subject, body):
        self.sent.append((email, subject, body))
        return True

    def issue(self, user_id=17, role="system_owner", body=None):
        self.holder["user"] = {**self.holder["user"], "role": role}
        stdout, stderr = io.StringIO(), io.StringIO()
        with patch.dict(os.environ, {"SHOW_RESET_CODE": "true"}):
            with redirect_stdout(stdout), redirect_stderr(stderr):
                response = self.client.post(
                    f"/system/client-users/{user_id}/password-reset-link",
                    json=body if body is not None else {"password": "owner-must-not-set-this"},
                )
        response.stdout = stdout.getvalue()
        response.stderr = stderr.getvalue()
        return response

    def assert_secret_hidden(self, token, response):
        self.assertNotIn(token, response.stdout)
        self.assertNotIn(token, response.stderr)
        self.assertNotIn("PASSWORD RESET CODE", response.stdout)
        rendered_audit = json.dumps(self.audits, ensure_ascii=False, default=str)
        self.assertNotIn(token, rendered_audit)
        self.assertNotIn("owner-must-not-set-this", rendered_audit)
        for sql, params in self.state.calls:
            if "platform_audit_log" in sql or "audit_log" in sql:
                self.assertNotIn(token, sql)
                self.assertNotIn(token, json.dumps(params, ensure_ascii=False, default=str))
                self.assertNotIn("owner-must-not-set-this", json.dumps(params, ensure_ascii=False, default=str))
        self.assertNotIn(token, json.dumps(self.reset_audits, ensure_ascii=False, default=str))

    def test_owner_and_platform_admin_receive_a_link_without_choosing_a_password(self):
        for role in ("system_owner", "platform_admin"):
            self.state.user = client_user()
            self.audits.clear()
            self.sent.clear()
            before = datetime.now()
            response = self.issue(role=role)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.headers["cache-control"], "no-store")
            payload = response.json()
            self.assertTrue(payload["ok"])
            self.assertEqual(payload["expiresInMinutes"], 30)
            self.assertEqual(payload["emailSent"], True)
            self.assertNotIn("password", payload)
            self.assertNotIn("code", payload)
            self.assertNotIn("token", payload)
            token, email = link_token(payload["resetLink"])
            self.assertEqual(email, "anna@client.test")
            self.assertRegex(token, r"^[0-9a-f]{32}$")
            self.assertNotEqual(self.state.user["reset_token"], token)
            self.assertEqual(
                self.state.user["reset_token"],
                password_reset_token_hash(SECRET, email, token),
            )
            self.assertFalse(verify_password_reset_token(SECRET, email, OLD_TOKEN, self.state.user["reset_token"]))
            self.assertTrue(verify_password_reset_token(SECRET, email, token, self.state.user["reset_token"]))
            self.assertGreater(self.state.user["reset_token_expires"], before + timedelta(minutes=29))
            self.assertLess(self.state.user["reset_token_expires"], before + RESET_TTL + timedelta(seconds=2))
            self.assertEqual(self.state.user["password"], "old-password")
            self.assertNotIn("owner-must-not-set-this", response.text)
            self.assertEqual(self.sent[-1][0], email)
            self.assertIn(payload["resetLink"], self.sent[-1][2])
            self.assertNotIn(token, self.audits[-1]["description"])
            self.assert_secret_hidden(token, response)

    def test_audit_names_actor_target_and_time_without_the_token(self):
        response = self.issue()
        token, _email = link_token(response.json()["resetLink"])
        self.assertEqual(len(self.audits), 1)
        audit = self.audits[0]
        self.assertEqual(audit["action"], AUDIT_ACTION)
        self.assertEqual(audit["user_id"], 1)
        self.assertEqual(audit["user_name"], "Владелец")
        self.assertEqual(audit["user_role"], "system_owner")
        self.assertEqual(audit["entity_type"], "user")
        self.assertEqual(audit["entity_id"], 17)
        self.assertEqual(audit["owner_scope"], "platform")
        self.assertIn("Анна Директор", audit["description"])
        self.assertIn("anna@client.test", audit["description"])
        self.assertRegex(audit["description"], r"\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}")
        self.assertNotIn(token, audit["description"])
        self.assertNotIn(response.json()["resetLink"], audit["description"])
        platform_audit = [call for call in self.state.calls if "INSERT INTO platform_audit_log" in call[0]]
        self.assertEqual(len(platform_audit), 1)
        self.assertIn(AUDIT_ACTION, platform_audit[0][1])
        self.assert_secret_hidden(token, response)
        owner = resolve_audit_owner(
            BoomCursor(),
            action=AUDIT_ACTION,
            entity_type="user",
            entity_id=17,
            user_id=1,
            owner_scope="platform",
        )
        self.assertEqual(owner["scope"], "platform")
        self.assertEqual(owner["reason"], "explicit_platform_owner")

    def test_new_link_replaces_old_token_and_reset_works_once(self):
        first = self.issue()
        first_token, email = link_token(first.json()["resetLink"])
        stale = self.client.post("/password-reset", json={
            "email": email,
            "code": OLD_TOKEN,
            "newPassword": "new-password-1",
        })
        self.assertEqual(stale.status_code, 401)
        self.assertEqual(self.state.user["password"], "old-password")
        self.assertTrue(verify_password_reset_token(SECRET, email, first_token, self.state.user["reset_token"]))

        second = self.issue()
        second_token, email = link_token(second.json()["resetLink"])
        self.assertNotEqual(first_token, second_token)
        self.assertFalse(verify_password_reset_token(SECRET, email, first_token, self.state.user["reset_token"]))
        replaced = self.client.post("/password-reset", json={
            "email": email,
            "code": first_token,
            "newPassword": "new-password-1",
        })
        self.assertEqual(replaced.status_code, 401)
        self.assertEqual(self.state.user["password"], "old-password")

        consumed = self.client.post("/password-reset", json={
            "email": email,
            "code": second_token,
            "newPassword": "new-password-1",
        })
        self.assertEqual(consumed.status_code, 200, consumed.text)
        self.assertIn("Пароль изменён", self.sent[-1][1])
        self.assertNotIn(second_token, self.sent[-1][2])
        self.assertIn("МСК", self.sent[-2][2])
        self.assertIsNone(self.state.user["reset_token"])
        self.assertNotEqual(self.state.user["password"], "old-password")
        again = self.client.post("/password-reset", json={
            "email": email,
            "code": second_token,
            "newPassword": "another-password-2",
        })
        self.assertEqual(again.status_code, 401)
        self.assertNotIn(second_token, json.dumps(self.reset_audits, ensure_ascii=False))
        self.assert_secret_hidden(first_token, second)
        self.assert_secret_hidden(second_token, second)

    def test_local_mailbox_is_not_sent_but_the_link_is_still_returned(self):
        self.state.user = client_user(email="anna@stroyka.local")

        def explode(*_args):
            raise AssertionError("local mailbox must not be contacted")

        self.mail["send"] = explode
        response = self.issue(body={})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertFalse(response.json()["emailSent"])
        token, email = link_token(response.json()["resetLink"])
        self.assertEqual(email, "anna@stroyka.local")
        self.assertTrue(verify_password_reset_token(SECRET, email, token, self.state.user["reset_token"]))

    def test_company_roles_and_limited_platform_roles_get_403(self):
        opens = {"n": 0}

        def get_db():
            opens["n"] += 1
            raise AssertionError("forbidden role reached the database")

        holder = {"user": {"id": 4, "role": "директор", "name": "Чужой"}}
        app = FastAPI()

        def require_roles(*roles):
            allowed = set(roles)

            def _dep(user: dict = Depends(lambda: holder["user"])):
                if user.get("role") not in allowed:
                    raise HTTPException(status_code=403, detail="Недостаточно прав")
                return user

            return _dep

        register_platform_admin_routes(app, {
            "get_db": get_db,
            "require_roles": require_roles,
            "auth_secret": SECRET,
            "app_public_url": PUBLIC,
            "send_email": lambda *_args: False,
        })
        client = TestClient(app)
        for role in (
            "директор",
            "зам_директора",
            "бухгалтер",
            "прораб",
            "account_owner",
            "platform_support",
            "billing_admin",
        ):
            holder["user"] = {"id": 4, "role": role, "name": "Чужой"}
            response = client.post("/system/client-users/17/password-reset-link", json={"password": "secret-password"})
            self.assertEqual(response.status_code, 403, role)
            self.assertIn("Недостаточно прав", response.text)
            self.assertNotIn("secret-password", response.text)
        self.assertEqual(opens["n"], 0)
        self.assertEqual(self.audits, [])

    def test_self_platform_user_and_unrelated_user_are_rejected(self):
        self.holder["user"]["id"] = 17
        denied_self = self.issue(user_id=17)
        self.assertEqual(denied_self.status_code, 403)
        self.assertIn("самому себе", denied_self.text)
        self.assertEqual(self.state.opens, 0)
        self.assertEqual(self.audits, [])
        self.assertEqual(self.state.user["reset_token"], password_reset_token_hash(SECRET, "anna@client.test", OLD_TOKEN))

        self.holder["user"]["id"] = 1
        for role in ("system_owner", "platform_admin", "platform_support", "billing_admin"):
            self.state.user = client_user(role=role, name="Платформа")
            self.state.calls.clear()
            response = self.issue()
            self.assertEqual(response.status_code, 403, role)
            self.assertIn("Платформенные роли", response.text)
            self.assertFalse(any(sql.startswith("UPDATE users") for sql, _params in self.state.calls))
            self.assertEqual(self.audits, [])

        self.state.user = client_user(company_id=1, role="директор")
        response = self.issue()
        self.assertEqual(response.status_code, 403)
        self.assertIn("компании-клиента", response.text)

        self.state.user = client_user(company_id=None, platform_account_id=None, role="директор")
        response = self.issue()
        self.assertEqual(response.status_code, 403)

        self.state.user = None
        missing = self.issue()
        self.assertEqual(missing.status_code, 404)

        self.state.user = client_user(email="")
        without_email = self.issue()
        self.assertEqual(without_email.status_code, 400)
        self.assertFalse(any(sql.startswith("UPDATE users") for sql, _params in self.state.calls))
        self.assertEqual(self.audits, [])

    def test_public_six_digit_code_still_uses_the_same_hash(self):
        code = new_password_reset_code()
        self.assertRegex(code, r"^\d{6}$")
        stored = password_reset_token_hash(SECRET, "A@B.C", code)
        self.assertTrue(verify_password_reset_token(SECRET, "a@b.c", code, stored))
        self.assertFalse(verify_password_reset_token(SECRET, "a@b.c", "000000", stored))
        self.assertTrue(verify_password_reset_token(SECRET, "a@b.c", "123456", "123456"))
        self.assertEqual(int(RESET_TTL.total_seconds()), 30 * 60)


if __name__ == "__main__":
    unittest.main()
