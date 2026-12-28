"""Owner-only removal of a client user: empty accounts go, history keeps the name."""
import copy
import inspect
import json
import re
import unittest
from unittest.mock import patch

import psycopg2
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from backend.features.platform_admin.client_user_delete import (
    delete_client_users,
    delete_one_client_user,
    email_is_taken,
    register_client_user_delete,
)
from backend.features.platform_admin import routes as platform_routes
from backend.features.platform_admin.routes import register_platform_admin_routes
from backend.features.company_users.routes import register_company_users
from backend.features.platform_admin.usage_stats import _SUMMARY_SQL


PASSWORD = "pbkdf2_secret_should_not_show"
OTP = "otp-secret"
RESET = "reset-link-secret"
SESSION = "session-hash-secret"
EMAIL = "ivan@client.test"


def person(**overrides):
    row = {
        "id": 8,
        "name": "Иван",
        "email": EMAIL,
        "role": "мастер",
        "active": True,
        "deleted_at": None,
        "company_id": 2,
        "company_name": "Ромашка",
        "company_active": True,
        "platform_account_id": 4,
        "user_platform_account_id": 4,
        "platform_account_name": "Группа",
        "project_name": "",
        "two_factor_required": False,
        "two_factor_enabled": False,
        "created_at": "2026-01-02 10:00:00",
        "last_login_at": None,
        "company_ids": [2],
        "password": PASSWORD,
        "reset_token": RESET,
        "reset_token_expires": "2099-01-01",
        "two_factor_secret": OTP,
    }
    row.update(overrides)
    return row


class DeleteCursor:
    def __init__(self, users, sessions=None, references=None, business_hits=None, blocked_directors=None, fail_hard=False):
        self.users = {int(user["id"]): dict(user) for user in users}
        self.sessions = [dict(session) for session in (sessions or [])]
        self.references = [dict(ref) for ref in (references or [])]
        self.business_hits = set(business_hits or [])
        self.blocked_directors = dict(blocked_directors or {})
        self.fail_hard = fail_hard
        self.audits = []
        self.calls = []
        self.rowcount = 0
        self._one = None
        self._many = []
        self._save = None

    def execute(self, sql, params=()):
        text = " ".join(str(sql).split())
        lowered = text.lower()
        params = tuple(params or ())
        self.calls.append((text, params))
        self.rowcount = 0
        self._one = None
        self._many = []
        if lowered.startswith("savepoint"):
            self._save = (copy.deepcopy(self.users), copy.deepcopy(self.sessions))
            return
        if lowered.startswith("release savepoint"):
            self._save = None
            return
        if lowered.startswith("rollback to savepoint"):
            if self._save:
                self.users, self.sessions = copy.deepcopy(self._save)
            return
        if "active-director-guard" in lowered:
            blocked = self.blocked_directors.get(int(params[4]))
            self._one = {"name": blocked} if blocked else None
            return
        if "user-reference-catalog" in lowered:
            self._many = [dict(ref) for ref in self.references]
            return
        if "user-business-columns" in lowered:
            self._many = [
                {"table_name": "supply_requests", "column_name": "requested_by_id"},
                {"table_name": "supply_requests", "column_name": "prorab_id"},
                {"table_name": "supply_requests", "column_name": "director_id"},
                {"table_name": "work_journal", "column_name": "master_id"},
            ]
            return
        if "identity-tables" in lowered:
            self._many = [
                {"table_name": "user_sessions"},
                {"table_name": "user_company_roles"},
                {"table_name": "master_profiles"},
            ]
            return
        if "user-reference-probe" in lowered:
            self._one = {"ok": 1} if self._hit(text) else None
            return
        if "count-open-sessions" in lowered:
            open_count = sum(
                1 for session in self.sessions
                if int(session["user_id"]) == int(params[0]) and session.get("revoked_at") is None
            )
            self._one = {"sessions": open_count}
            return
        if "from users u" in lowered and "where u.id" in lowered:
            user = self.users.get(int(params[0]))
            self._one = dict(user) if user else None
            return
        if lowered.startswith("select") and "lower(email)" in lowered:
            email = str(params[0]).lower()
            found = next((user for user in self.users.values() if str(user.get("email") or "").lower() == email), None)
            self._one = {"id": found["id"]} if found else None
            return
        if "soft-delete-user" in lowered:
            user = self.users[int(params[1])]
            user["email"] = params[0]
            user["active"] = False
            user["deleted_at"] = "now"
            user["reset_token"] = None
            user["reset_token_expires"] = None
            return
        if lowered.startswith("update user_sessions"):
            for session in self.sessions:
                if int(session["user_id"]) == int(params[0]) and session.get("revoked_at") is None:
                    session["revoked_at"] = "now"
                    self.rowcount += 1
            return
        if "hide-membership" in lowered or lowered.startswith("update user_company_roles"):
            return
        if "hard-delete-user" in lowered:
            if self.fail_hard:
                raise psycopg2.IntegrityError("still referenced")
            self.users.pop(int(params[0]), None)
            return
        if "detach-user-reference" in lowered:
            if "user_sessions" in lowered:
                before = len(self.sessions)
                self.sessions = [session for session in self.sessions if int(session["user_id"]) != int(params[0])]
                self.rowcount = before - len(self.sessions)
            return
        if lowered.startswith("insert into platform_audit_log"):
            self.audits.append(params)
            return
        raise AssertionError("unexpected delete sql: " + lowered)

    def _hit(self, text):
        for table, column in self.business_hits:
            if f'"{table}"' in text and f'"{column}"' in text:
                return True
        return False

    def fetchone(self):
        return self._one

    def fetchall(self):
        return list(self._many)

    def close(self):
        return None


class DeleteConnection:
    def __init__(self, cursor):
        self.cursor_value = cursor
        self.autocommit = True
        self.committed = False
        self.rolled_back = False

    def cursor(self, **_kwargs):
        return self.cursor_value

    def commit(self):
        self.committed = True

    def rollback(self):
        self.rolled_back = True

    def close(self):
        return None


def owner():
    return {"id": 3, "role": "system_owner", "name": "Владелец"}


def secrets_absent(payload):
    rendered = json.dumps(payload, ensure_ascii=False, default=str)
    for secret in (PASSWORD, OTP, RESET, SESSION):
        if secret in rendered:
            return False
    return True


class ClientUserDeleteTests(unittest.TestCase):
    def setUp(self):
        self.audit = patch("backend.core.shared.log_audit", return_value=1)
        self.log_mock = self.audit.start()
        self.addCleanup(self.audit.stop)

    def test_empty_account_is_removed_and_email_can_be_registered_again(self):
        cursor = DeleteCursor(
            [person()],
            sessions=[{"user_id": 8, "revoked_at": None, "session_hash": SESSION}, {"user_id": 9, "revoked_at": None}],
            references=[{"schema_name": "public", "table_name": "user_sessions", "column_name": "user_id"}],
        )
        result = delete_one_client_user(cursor, owner(), 8, "тестовый аккаунт", EMAIL)
        self.assertEqual(result["mode"], "hard")
        self.assertNotIn(8, cursor.users)
        self.assertEqual(result["sessionsRevoked"], 1)
        self.assertFalse(any(int(session["user_id"]) == 8 for session in cursor.sessions))
        self.assertTrue(any(int(session["user_id"]) == 9 for session in cursor.sessions))
        self.assertFalse(email_is_taken(cursor, EMAIL))
        cursor.users[30] = person(id=30, email=EMAIL, name="Новый Иван")
        self.assertTrue(email_is_taken(cursor, EMAIL))
        self.assertEqual(cursor.users[30]["email"], EMAIL)
        self._assert_journal(cursor, mode="hard")

    def test_account_with_a_request_is_hidden_and_keeps_its_name(self):
        cursor = DeleteCursor(
            [person()],
            sessions=[{"user_id": 8, "revoked_at": None, "session_hash": SESSION}],
            business_hits={("supply_requests", "requested_by_id")},
        )
        result = delete_one_client_user(cursor, owner(), 8, "уже есть заявка", "УДАЛИТЬ")
        kept = cursor.users[8]
        self.assertEqual(result["mode"], "soft")
        self.assertEqual(kept["name"], "Иван")
        self.assertFalse(kept["active"])
        self.assertEqual(kept["deleted_at"], "now")
        self.assertIsNone(kept["reset_token"])
        self.assertNotEqual(kept["email"], EMAIL)
        self.assertRegex(kept["email"], r"^deleted-8-\d+@deleted\.invalid$")
        self.assertEqual(cursor.sessions[0]["revoked_at"], "now")
        self.assertFalse(email_is_taken(cursor, EMAIL))
        cursor.users[31] = person(id=31, email=EMAIL)
        self.assertTrue(email_is_taken(cursor, EMAIL))
        self.assertEqual(result["name"], "Иван")
        self.assertEqual(result["sessionsRevoked"], 1)
        self._assert_journal(cursor, mode="soft")

    def test_work_journal_and_a_real_foreign_key_also_keep_the_account(self):
        for hit in (
            {("work_journal", "master_id")},
            {("supplier_payment_ledger", "actor_id")},
        ):
            with self.subTest(hit=hit):
                cursor = DeleteCursor(
                    [person()],
                    references=[{
                        "schema_name": "public",
                        "table_name": "supplier_payment_ledger",
                        "column_name": "actor_id",
                    }] if "supplier_payment_ledger" in next(iter(hit)) else [],
                    business_hits=hit,
                )
                result = delete_one_client_user(cursor, owner(), 8, "есть история", "УДАЛИТЬ")
                self.assertEqual(result["mode"], "soft")
                self.assertEqual(cursor.users[8]["name"], "Иван")
                self.log_mock.reset_mock()

    def test_failed_physical_delete_falls_back_to_hiding_the_account(self):
        cursor = DeleteCursor(
            [person()],
            sessions=[{"user_id": 8, "revoked_at": None, "session_hash": SESSION}],
            fail_hard=True,
        )
        result = delete_one_client_user(cursor, owner(), 8, "мешает скрытая связь", "УДАЛИТЬ")
        self.assertEqual(result["mode"], "soft")
        self.assertIn(8, cursor.users)
        self.assertNotEqual(cursor.users[8]["email"], EMAIL)
        self.assertEqual(cursor.sessions[0]["revoked_at"], "now")
        self.assertEqual(cursor.sessions[0]["session_hash"], SESSION)

    def test_refuses_last_director_self_platform_and_company_one(self):
        cases = [
            (person(role="директор"), {8: "Ромашка"}, "последнего активного директора"),
            (person(id=3), {}, "свою учётную запись"),
            (person(role="platform_admin"), {}, "платформы"),
            (person(company_id=1, company_ids=[1]), {}, "системной компании"),
        ]
        for target, blocked, snippet in cases:
            with self.subTest(snippet=snippet):
                cursor = DeleteCursor([target], blocked_directors=blocked)
                with self.assertRaises(HTTPException) as caught:
                    delete_one_client_user(cursor, owner(), target["id"], "проверка", "УДАЛИТЬ")
                self.assertEqual(caught.exception.status_code, 400)
                self.assertIn(snippet, caught.exception.detail)
                self.assertIn(target["id"], cursor.users)
                self.assertEqual(cursor.users[target["id"]]["email"], target["email"])
                self.assertEqual(cursor.audits, [])
                self.assertFalse(self.log_mock.called)
                self.log_mock.reset_mock()

    def test_reason_and_confirmation_are_required(self):
        cursor = DeleteCursor([person()])
        with self.assertRaises(HTTPException) as missing_reason:
            delete_one_client_user(cursor, owner(), 8, "  ", EMAIL)
        self.assertEqual(missing_reason.exception.status_code, 400)
        self.assertIn("причину", missing_reason.exception.detail)
        with self.assertRaises(HTTPException) as missing_confirm:
            delete_one_client_user(cursor, owner(), 8, "тест", "не то слово")
        self.assertEqual(missing_confirm.exception.status_code, 400)
        self.assertIn("УДАЛИТЬ", missing_confirm.exception.detail)
        self.assertEqual(cursor.users[8]["email"], EMAIL)
        self.assertEqual(cursor.audits, [])

    def test_deleted_user_is_not_deleted_twice(self):
        cursor = DeleteCursor([person(deleted_at="2026-12-01", active=False, email="deleted-8-1@deleted.invalid")])
        with self.assertRaises(HTTPException) as caught:
            delete_one_client_user(cursor, owner(), 8, "ещё раз", "УДАЛИТЬ")
        self.assertEqual(caught.exception.status_code, 400)
        self.assertIn("уже удалён", caught.exception.detail)

    def test_bulk_delete_keeps_the_last_director_and_removes_the_others(self):
        cursor = DeleteCursor(
            [person(), person(id=9, name="Пётр", email="petr@client.test", role="директор")],
            blocked_directors={9: "Ромашка"},
        )
        result = delete_client_users(
            cursor, owner(), [8, 9], "чистка тестовых", "УДАЛИТЬ", company_id=2,
        )
        self.assertFalse(result["ok"])
        self.assertTrue(result["results"][0]["ok"])
        self.assertNotIn(8, cursor.users)
        self.assertFalse(result["results"][1]["ok"])
        self.assertIn("последнего активного директора", result["results"][1]["detail"])
        self.assertEqual(cursor.users[9]["email"], "petr@client.test")

    def test_bulk_without_the_word_does_not_delete_anyone(self):
        cursor = DeleteCursor([person(), person(id=9, email="petr@client.test")])
        with self.assertRaises(HTTPException) as caught:
            delete_client_users(cursor, owner(), [8, 9], "чистка", EMAIL, company_id=2)
        self.assertEqual(caught.exception.status_code, 400)
        self.assertIn(8, cursor.users)
        self.assertIn(9, cursor.users)

    def test_lists_hide_deleted_users(self):
        platform = inspect.getsource(register_platform_admin_routes)
        account_usage = inspect.getsource(platform_routes._system_account_usage)
        company = inspect.getsource(register_company_users)
        # The account and company's quota counts now share a filtered login query.
        from backend.features.company_limits.service import ACTIVE_LOGIN_SQL, active_company_user_roles, active_account_user_ids
        self.assertGreaterEqual(platform.count("deleted_at IS NULL"), 2)
        self.assertIn("active_company_user_roles", platform)
        self.assertIn("active_account_user_ids", account_usage)
        self.assertIn("u.deleted_at IS NULL", ACTIVE_LOGIN_SQL)
        self.assertIn("ACTIVE_LOGIN_SQL", inspect.getsource(active_company_user_roles))
        self.assertIn("ACTIVE_LOGIN_SQL", inspect.getsource(active_account_user_ids))
        self.assertIn("u.deleted_at IS NULL", company)
        self.assertIn("u.deleted_at IS NULL", _SUMMARY_SQL)

    def test_http_allows_only_the_platform_owner(self):
        def require_roles(*allowed):
            def _dep():
                user = {"id": 3, "role": holder["role"], "name": "Actor"}
                if user["role"] not in allowed:
                    raise HTTPException(status_code=403, detail="Недостаточно прав")
                return user
            return _dep

        holder = {"role": "system_owner"}
        cursor = DeleteCursor(
            [person()],
            sessions=[{"user_id": 8, "revoked_at": None, "session_hash": SESSION}],
        )
        app = FastAPI()
        register_client_user_delete(app, {"get_db": lambda: DeleteConnection(cursor), "require_roles": require_roles})
        client = TestClient(app)
        denied_roles = ("platform_admin", "platform_support", "billing_admin", "директор", "мастер")
        for role in denied_roles:
            holder["role"] = role
            denied = client.post("/system/client-users/delete", json={
                "userIds": [8], "reason": "тест", "confirm": "УДАЛИТЬ",
            })
            self.assertEqual(denied.status_code, 403, denied.text)
        self.assertIn(8, cursor.users)
        holder["role"] = "system_owner"
        allowed = client.post("/system/client-users/delete", json={
            "userIds": [8], "reason": "тестовый", "confirm": EMAIL, "companyId": 2,
        })
        self.assertEqual(allowed.status_code, 200, allowed.text)
        self.assertNotIn(PASSWORD, allowed.text)
        self.assertNotIn(OTP, allowed.text)
        self.assertNotIn(SESSION, allowed.text)
        self.assertEqual(allowed.json()["results"][0]["mode"], "hard")
        self.assertNotIn(8, cursor.users)
        client.close()

    def _assert_journal(self, cursor, mode):
        self.assertEqual(len(cursor.audits), 1)
        params = cursor.audits[0]
        self.assertEqual(params[1], "Владелец")
        self.assertEqual(params[2], "system_owner")
        self.assertEqual(params[3], "client_user_deleted")
        self.assertEqual(params[5], 8)
        self.assertEqual(params[6], "Иван")
        self.assertEqual(params[8], 2)
        details = json.loads(params[9])
        self.assertTrue(details["reason"])
        self.assertEqual(details["targetName"], "Иван")
        self.assertEqual(details["targetEmail"], EMAIL)
        self.assertEqual(details["companyId"], 2)
        self.assertEqual(details["companyName"], "Ромашка")
        self.assertEqual(details["mode"], mode)
        self.assertTrue(details["at"])
        self.assertTrue(secrets_absent(details))
        self.assertTrue(secrets_absent(params))
        self.assertEqual(self.log_mock.call_args.kwargs["action"], "client_user_deleted")
        self.assertEqual(self.log_mock.call_args.kwargs["company_id"], 2)
        self.assertEqual(self.log_mock.call_args.kwargs["user_name"], "Владелец")
        self.assertTrue(secrets_absent(self.log_mock.call_args.kwargs))
        self.assertNotRegex(json.dumps(details, ensure_ascii=False), re.compile(r"password|token|session_hash", re.I))


if __name__ == "__main__":
    unittest.main()
