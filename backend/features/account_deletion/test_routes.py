import unittest

from fastapi import HTTPException

from backend.features.account_deletion.routes import register_account_deletion_module
from backend.features.account_deletion.service import (
    SOLE_DIRECTOR_DETAIL,
    SYSTEM_OWNER_DETAIL,
    NO_PASSWORD_DETAIL,
    WRONG_CONFIRM_DETAIL,
    WRONG_PASSWORD_DETAIL,
    delete_own_account,
)


class FakeApp:
    def __init__(self):
        self.routes = {}

    def post(self, path):
        def decorator(handler):
            self.routes[path] = handler
            return handler
        return decorator


class FakeCursor:
    def __init__(self, store):
        self.store = store
        self.rowcount = 0
        self._result = None
        self._results = []

    def execute(self, sql, params=()):
        text = " ".join(str(sql).split())
        self.store["calls"].append((text, tuple(params) if params is not None else ()))
        self._result = None
        self._results = []
        self.rowcount = 0
        lowered = text.lower()

        if "account-delete-table" in text:
            table = params[0]
            self._result = {"ok": 1} if table in self.store["tables"] else None
            return
        if "account-delete-column" in text:
            table, column = params
            cols = self.store["columns"].get(table, set())
            self._result = {"ok": 1} if column in cols else None
            return
        if "account-delete-load" in text:
            user = self.store["users"].get(int(params[0]))
            self._result = dict(user) if user else None
            return
        if "account-delete-has-memberships" in text:
            user_id = int(params[0])
            found = any(row["user_id"] == user_id for row in self.store["memberships"])
            self._result = {"ok": 1} if found else None
            return
        if "account-delete-companies" in text:
            user_id = int(params[0])
            self._results = [
                {"company_id": row["company_id"]}
                for row in self.store["memberships"]
                if row["user_id"] == user_id and row.get("active", True)
            ]
            return
        if "account-delete-owner-role" in text:
            user_id, company_id, roles = params
            found = any(
                row["user_id"] == int(user_id)
                and row["company_id"] == int(company_id)
                and row["role"] in set(roles)
                and row.get("active", True)
                for row in self.store["memberships"]
            )
            self._result = {"ok": 1} if found else None
            return
        if "account-delete-legacy-members" in text:
            company_id, exclude = params
            member_ids = {row["user_id"] for row in self.store["memberships"]}
            self._results = [
                {"id": user["id"]}
                for user in self.store["users"].values()
                if user.get("company_id") == int(company_id)
                and user["id"] != int(exclude)
                and user["id"] not in member_ids
                and not user.get("deleted_at")
                and user.get("active") is not False
            ]
            return
        if "account-delete-legacy-directors" in text:
            company_id, exclude, roles = params
            member_ids = {row["user_id"] for row in self.store["memberships"]}
            self._results = [
                {"id": user["id"]}
                for user in self.store["users"].values()
                if user.get("company_id") == int(company_id)
                and user["id"] != int(exclude)
                and user["id"] not in member_ids
                and not user.get("deleted_at")
                and user.get("active") is not False
                and user.get("role") in set(roles)
            ]
            return
        if "account-delete-company-users" in text:
            company_id, exclude = params
            self._results = [
                {"id": user["id"]}
                for user in self.store["users"].values()
                if user.get("company_id") == int(company_id)
                and user["id"] != int(exclude)
                and not user.get("deleted_at")
                and user.get("active") is not False
            ]
            return
        if "account-delete-company-members" in text:
            company_id, exclude = params
            ids = []
            for row in self.store["memberships"]:
                other = self.store["users"].get(row["user_id"])
                if (
                    row["company_id"] == int(company_id)
                    and row["user_id"] != int(exclude)
                    and row.get("active", True)
                    and other
                    and not other.get("deleted_at")
                    and other.get("active") is not False
                ):
                    ids.append({"user_id": row["user_id"]})
            self._results = ids
            return
        if "account-delete-other-directors" in text:
            company_id, exclude, roles = params
            self._results = [
                {"id": user["id"]}
                for user in self.store["users"].values()
                if user.get("company_id") == int(company_id)
                and user["id"] != int(exclude)
                and not user.get("deleted_at")
                and user.get("active") is not False
                and user.get("role") in set(roles)
            ]
            return
        if "account-delete-other-owner-roles" in text:
            company_id, exclude, roles = params
            ids = []
            for row in self.store["memberships"]:
                other = self.store["users"].get(row["user_id"])
                if (
                    row["company_id"] == int(company_id)
                    and row["user_id"] != int(exclude)
                    and row["role"] in set(roles)
                    and row.get("active", True)
                    and other
                    and not other.get("deleted_at")
                    and other.get("active") is not False
                ):
                    ids.append({"user_id": row["user_id"]})
            self._results = ids
            return
        if "account-delete-staff-ids" in text:
            user_id = int(params[0])
            taken = {
                row["staff_id"]
                for row in self.store["memberships"]
                if row["user_id"] != user_id and row.get("staff_id") and row.get("active", True)
            }
            self._results = [
                {"staff_id": row["staff_id"]}
                for row in self.store["memberships"]
                if row["user_id"] == user_id and row.get("staff_id") and row["staff_id"] not in taken
            ]
            return
        if "account-delete-user" in lowered or "account-delete-user" in text:
            email, name, password, user_id = params
            user = self.store["users"][int(user_id)]
            user.update({
                "active": False,
                "deleted_at": "now",
                "email": email,
                "name": name,
                "password": password,
            })
            self.rowcount = 1
            return
        if "account-delete-sessions" in text:
            user_id = int(params[0])
            revoked = 0
            for session in self.store["sessions"]:
                if session["user_id"] == user_id and not session.get("revoked_at"):
                    session["revoked_at"] = "now"
                    revoked += 1
            self.rowcount = revoked
            return
        if "account-delete-membership" in text:
            user_id = int(params[0])
            for row in self.store["memberships"]:
                if row["user_id"] == user_id:
                    row["active"] = False
            return
        if "account-delete-staff" in text:
            staff_ids = set(params[-1])
            for staff_id in staff_ids:
                staff = self.store["staff"].get(staff_id)
                if staff:
                    staff["name"] = params[0]
                    staff["phone"] = None
                    staff["passport_number"] = None
            return
        if "account-delete-master-profile" in text:
            user_id = int(params[-1])
            profile = self.store["profiles"].get(user_id)
            if profile:
                profile["full_name"] = params[0]
                profile["phone"] = None
                profile["passport"] = None
            return

    def fetchone(self):
        return self._result

    def fetchall(self):
        return list(self._results)

    def close(self):
        return None


class FakeConnection:
    def __init__(self, cursor):
        self.cursor_value = cursor
        self.autocommit = True
        self.committed = False
        self.rolled_back = False
        self.closed = False

    def cursor(self, **_kwargs):
        return self.cursor_value

    def commit(self):
        self.committed = True

    def rollback(self):
        self.rolled_back = True

    def close(self):
        self.closed = True


class Response:
    def __init__(self):
        self.cookies_cleared = False


def _store(**overrides):
    user = {
        "id": 7,
        "name": "Иван Петров",
        "email": "ivan@example.test",
        "password": "secret",
        "role": "прораб",
        "company_id": 3,
        "active": True,
        "deleted_at": None,
        "phone": "+7999",
    }
    user.update(overrides)
    return {
        "calls": [],
        "tables": {"user_company_roles", "staff", "master_profiles"},
        "columns": {
            "users": {
                "telegram_id", "telegram_chat_id", "vk_id", "two_factor_secret", "two_factor_enabled",
            },
            "user_company_roles": {"staff_id"},
            "staff": {
                "phone", "phone_extra", "email_work", "email_personal", "address",
                "passport_series", "passport_number", "passport_issued_by",
                "passport_issued_date", "inn", "snils", "bank_account", "bank_name",
                "bank_bik", "bank_corr", "card_number", "photo_url", "signature_url",
                "birth_date", "notes",
            },
            "master_profiles": {
                "full_name", "passport", "inn", "bank_account", "bank_name", "phone",
                "ogrnip", "kpp", "ogrn", "legal_address", "bank_bik", "bank_corr",
                "signatory_name",
            },
        },
        "users": {
            user["id"]: user,
            8: {
                "id": 8,
                "name": "Пётр",
                "email": "petr@example.test",
                "password": "x",
                "role": "прораб",
                "company_id": 3,
                "active": True,
                "deleted_at": None,
            },
        },
        "memberships": [
            {"user_id": 7, "company_id": 3, "role": user["role"], "active": True, "staff_id": 21},
            {"user_id": 8, "company_id": 3, "role": "прораб", "active": True, "staff_id": 22},
        ],
        "sessions": [
            {"user_id": 7, "revoked_at": None},
            {"user_id": 7, "revoked_at": None},
            {"user_id": 8, "revoked_at": None},
        ],
        "staff": {
            21: {"id": 21, "name": "Иван Петров", "phone": "+7999", "passport_number": "1234"},
        },
        "profiles": {
            7: {"user_id": 7, "full_name": "Иван Петров", "phone": "+7999", "passport": "1234"},
        },
    }


def _verify(password, stored):
    return password == stored


class AccountDeletionTests(unittest.TestCase):
    def test_success_anonymizes_profile_and_revokes_sessions(self):
        store = _store()
        cur = FakeCursor(store)
        result = delete_own_account(
            cur,
            {"id": 7, "role": "прораб"},
            {"password": "secret", "confirm": "УДАЛИТЬ"},
            _verify,
        )
        user = store["users"][7]
        self.assertTrue(result["sessionsRevoked"] >= 2)
        self.assertFalse(user["active"])
        self.assertEqual(user["deleted_at"], "now")
        self.assertTrue(user["email"].startswith("deleted-7-"))
        self.assertTrue(user["email"].endswith("@deleted.local"))
        self.assertEqual(user["name"], "Удалённый пользователь")
        self.assertEqual(user["password"], "")
        self.assertEqual(store["sessions"][0]["revoked_at"], "now")
        self.assertEqual(store["sessions"][1]["revoked_at"], "now")
        self.assertIsNone(store["sessions"][2]["revoked_at"])
        self.assertEqual(store["staff"][21]["phone"], None)
        self.assertEqual(store["profiles"][7]["passport"], None)
        self.assertEqual(store["users"][8]["email"], "petr@example.test")

    def test_wrong_password_is_rejected(self):
        store = _store()
        with self.assertRaises(HTTPException) as raised:
            delete_own_account(
                FakeCursor(store),
                {"id": 7},
                {"password": "nope", "confirm": "УДАЛИТЬ"},
                _verify,
            )
        self.assertEqual(raised.exception.status_code, 400)
        self.assertEqual(raised.exception.detail, WRONG_PASSWORD_DETAIL)
        self.assertTrue(store["users"][7]["active"])
        self.assertIsNone(store["sessions"][0]["revoked_at"])

    def test_empty_password_cannot_delete_with_session_alone(self):
        store = _store()
        store["users"][7]["password"] = ""
        with self.assertRaises(HTTPException) as raised:
            delete_own_account(
                FakeCursor(store),
                {"id": 7},
                {"password": "", "confirm": "УДАЛИТЬ"},
                _verify,
            )
        self.assertEqual(raised.exception.status_code, 400)
        self.assertEqual(raised.exception.detail, NO_PASSWORD_DETAIL)
        self.assertTrue(store["users"][7]["active"])
        self.assertIsNone(store["sessions"][0]["revoked_at"])

    def test_wrong_confirmation_is_rejected(self):
        store = _store()
        with self.assertRaises(HTTPException) as raised:
            delete_own_account(
                FakeCursor(store),
                {"id": 7},
                {"password": "secret", "confirm": "удалить"},
                _verify,
            )
        self.assertEqual(raised.exception.detail, WRONG_CONFIRM_DETAIL)

    def test_sole_director_with_other_members_is_blocked(self):
        store = _store(role="директор")
        store["users"][7]["role"] = "директор"
        store["memberships"][0]["role"] = "директор"
        with self.assertRaises(HTTPException) as raised:
            delete_own_account(
                FakeCursor(store),
                {"id": 7, "role": "директор"},
                {"password": "secret", "confirm": "УДАЛИТЬ"},
                _verify,
            )
        self.assertEqual(raised.exception.status_code, 409)
        self.assertEqual(raised.exception.detail, SOLE_DIRECTOR_DETAIL)
        self.assertTrue(store["users"][7]["active"])

    def test_sole_director_alone_in_company_can_confirm(self):
        store = _store(role="директор")
        store["users"][7]["role"] = "директор"
        store["memberships"] = [
            {"user_id": 7, "company_id": 3, "role": "директор", "active": True, "staff_id": 21},
        ]
        store["users"].pop(8)
        result = delete_own_account(
            FakeCursor(store),
            {"id": 7, "role": "директор"},
            {"password": "secret", "confirm": "УДАЛИТЬ", "confirmSoleOwner": True},
            _verify,
        )
        self.assertTrue(result["sessionsRevoked"] >= 1)
        self.assertFalse(store["users"][7]["active"])

    def test_reassigned_staff_card_is_not_anonymized(self):
        store = _store()
        store["memberships"][0]["active"] = False
        store["memberships"].append({
            "user_id": 8, "company_id": 3, "role": "прораб", "active": True, "staff_id": 21,
        })
        delete_own_account(
            FakeCursor(store),
            {"id": 7, "role": "прораб"},
            {"password": "secret", "confirm": "УДАЛИТЬ"},
            _verify,
        )
        self.assertEqual(store["staff"][21]["phone"], "+7999")
        self.assertEqual(store["staff"][21]["name"], "Иван Петров")

    def test_revoked_director_membership_does_not_count_as_remaining_owner(self):
        store = _store(role="директор")
        store["users"][7]["role"] = "директор"
        store["memberships"][0]["role"] = "директор"
        store["users"][8]["role"] = "директор"
        store["memberships"][1]["role"] = "прораб"
        store["memberships"][1]["active"] = True
        with self.assertRaises(HTTPException) as raised:
            delete_own_account(
                FakeCursor(store),
                {"id": 7, "role": "директор"},
                {"password": "secret", "confirm": "УДАЛИТЬ"},
                _verify,
            )
        self.assertEqual(raised.exception.status_code, 409)
        self.assertTrue(store["users"][7]["active"])

    def test_system_owner_cannot_self_delete(self):
        store = _store(role="system_owner")
        store["users"][7]["role"] = "system_owner"
        with self.assertRaises(HTTPException) as raised:
            delete_own_account(
                FakeCursor(store),
                {"id": 7, "role": "system_owner"},
                {"password": "secret", "confirm": "УДАЛИТЬ"},
                _verify,
            )
        self.assertEqual(raised.exception.status_code, 403)
        self.assertEqual(raised.exception.detail, SYSTEM_OWNER_DETAIL)

    def test_route_clears_cookie_and_writes_audit(self):
        store = _store()
        cursor = FakeCursor(store)
        connection = FakeConnection(cursor)
        audit = []
        cleared = []
        app = FakeApp()
        register_account_deletion_module(app, {
            "get_current_user": lambda: {"id": 7, "role": "прораб"},
            "get_db": lambda: connection,
            "log_audit": lambda **kwargs: audit.append(kwargs),
            "verify_password": _verify,
            "clear_session_cookie": lambda response: cleared.append(response),
            "cursor_factory": None,
        })
        handler = app.routes["/auth/delete-account"]
        response = Response()
        payload = handler(
            data=type("Body", (), {
                "password": "secret",
                "confirm": "УДАЛИТЬ",
                "confirmation": "",
                "confirmSoleOwner": False,
                "model_dump": lambda self: {
                    "password": "secret",
                    "confirm": "УДАЛИТЬ",
                    "confirmation": "",
                    "confirmSoleOwner": False,
                },
            })(),
            response=response,
            request=None,
            current_user={"id": 7, "role": "прораб"},
        )
        self.assertTrue(payload["ok"])
        self.assertTrue(connection.committed)
        self.assertEqual(len(cleared), 1)
        self.assertEqual(audit[0]["action"], "account_self_delete")
        self.assertNotIn("ivan@example.test", audit[0]["description"])
        self.assertNotIn("+7999", str(audit[0]))
