"""An outsider who knows an email must not lock the real user out of login."""
import unittest
from datetime import datetime, timedelta

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.auth import hash_password
from backend.features.auth_login.routes import register_auth_login_module


ATTACKER = "203.0.113.10"
OWNER = "203.0.113.20"
OTHER = "203.0.113.30"
PASSWORD = "Correct-password-2026"
LEGACY = "legacy-plain-password"


class LoginLimitTests(unittest.TestCase):
    def setUp(self):
        self.store = _Store()
        self.store.add("master@example.test", PASSWORD, "мастер", hashed=True)
        self.store.add("director@example.test", PASSWORD, "директор", hashed=True)
        self.store.add("legacy@example.test", LEGACY, "мастер", hashed=False)
        self.store.add("disabled@example.test", PASSWORD, "бухгалтер", hashed=True, active=False)
        app = FastAPI()
        register_auth_login_module(app, {
            "get_db": self.store.connect,
            "public_user": lambda user, include_token=False, two_factor_passed=False: {
                "id": user["id"],
                "email": user["email"],
                "role": user["role"],
            },
            "enrich_worker_project_links": lambda cur, user: user,
            "log_audit": lambda **_kwargs: None,
        })
        self.client = TestClient(app)
        self.addCleanup(self.client.close)

    def login(self, email, password, ip, forwarded=True):
        headers = {"X-Forwarded-For": ip} if forwarded else {}
        return self.client.post("/login", json={"email": email, "password": password}, headers=headers)

    def test_failures_from_another_address_do_not_block_the_owner(self):
        for _ in range(20):
            failed = self.login("director@example.test", "wrong-password", ATTACKER)
            self.assertIn(failed.status_code, (401, 429), failed.text)
            self.assertNotIn(PASSWORD, failed.text)
        owner = self.login("director@example.test", PASSWORD, OWNER)
        self.assertEqual(owner.status_code, 200, owner.text)
        self.assertTrue(owner.json().get("twoFactorSetupRequired") or owner.json().get("twoFactorRequired"))
        self.assertIsNone(self.store.user("director@example.test").get("last_login_at"))
        master = self.login("master@example.test", PASSWORD, OWNER)
        self.assertEqual(master.status_code, 200, master.text)
        self.assertEqual(master.json()["role"], "мастер")
        self.assertEqual(self.store.user("master@example.test").get("last_login_at"), "now")
        user = self.store.user("director@example.test")
        self.assertIsNone(user["locked_until"])

    def test_same_address_is_limited_without_revealing_whether_the_email_exists(self):
        unknown = [self.login("missing@example.test", "wrong-password", ATTACKER) for _ in range(5)]
        known = [self.login("master@example.test", "wrong-password", OTHER) for _ in range(5)]
        self.assertEqual(unknown[-1].status_code, 429, unknown[-1].text)
        self.assertEqual(known[-1].status_code, 429, known[-1].text)
        self.assertEqual(unknown[-1].json()["detail"], known[-1].json()["detail"])
        self.assertIn("попыт", unknown[-1].json()["detail"].lower())
        self.assertNotIn("missing@example.test", unknown[-1].text)
        self.assertNotIn("master@example.test", known[-1].text)
        blocked = self.login("master@example.test", PASSWORD, OTHER)
        self.assertEqual(blocked.status_code, 429, blocked.text)
        fresh = self.login("master@example.test", PASSWORD, "203.0.113.40")
        self.assertEqual(fresh.status_code, 200, fresh.text)

    def test_one_address_cannot_spray_logins_forever(self):
        from backend.features.auth_login import attempt_limits

        original = attempt_limits.IP_ATTEMPT_LIMIT
        attempt_limits.IP_ATTEMPT_LIMIT = 3
        self.addCleanup(setattr, attempt_limits, "IP_ATTEMPT_LIMIT", original)
        statuses = [
            self.login(f"person{index}@example.test", "wrong-password", ATTACKER).status_code
            for index in range(4)
        ]
        self.assertEqual(statuses[:3], [401, 401, 401])
        self.assertEqual(statuses[3], 429)
        other = self.login("master@example.test", PASSWORD, OWNER)
        self.assertEqual(other.status_code, 200, other.text)

    def test_first_login_legacy_password_and_disabled_account_still_work(self):
        ok = self.login("master@example.test", PASSWORD, OWNER)
        self.assertEqual(ok.status_code, 200, ok.text)
        legacy = self.login("legacy@example.test", LEGACY, OWNER)
        self.assertEqual(legacy.status_code, 200, legacy.text)
        stored = self.store.user("legacy@example.test")["password"]
        self.assertTrue(stored.startswith("pbkdf2_sha256$"))
        self.assertNotIn(LEGACY, stored)
        disabled = self.login("disabled@example.test", PASSWORD, OWNER)
        self.assertEqual(disabled.status_code, 403, disabled.text)
        self.assertIn("войти нельзя", disabled.json()["detail"].lower())
        self.assertEqual(self.store.user("master@example.test").get("last_login_at"), "now")

    def test_spoofed_forwarded_prefix_does_not_move_the_limit(self):
        from backend.features.auth_login import attempt_limits

        original = attempt_limits.IP_ATTEMPT_LIMIT
        attempt_limits.IP_ATTEMPT_LIMIT = 2
        self.addCleanup(setattr, attempt_limits, "IP_ATTEMPT_LIMIT", original)
        real = "203.0.113.77"
        headers = {"X-Forwarded-For": "198.51.100.9, " + real}
        first = self.client.post("/login", json={"email": "missing@example.test", "password": "nope"}, headers=headers)
        second = self.client.post("/login", json={"email": "other-missing@example.test", "password": "nope"}, headers=headers)
        third = self.client.post("/login", json={"email": "third-missing@example.test", "password": "nope"}, headers=headers)
        self.assertEqual([first.status_code, second.status_code, third.status_code], [401, 401, 429])
        untouched = self.login("master@example.test", PASSWORD, "198.51.100.9")
        self.assertEqual(untouched.status_code, 200, untouched.text)

    def test_account_limit_follows_user_across_addresses(self):
        for index in range(10):
            self.login("master@example.test", "wrong-password", f"192.0.2.{index+1}")
        denied = self.login("master@example.test", PASSWORD, OWNER)
        self.assertEqual(denied.status_code, 429)
        self.assertIn("мин", denied.json()["detail"])
        self.assertGreater(int(denied.headers["Retry-After"]), 0)

    def test_direct_client_address_is_limited_too(self):
        from backend.features.auth_login import attempt_limits

        original = attempt_limits.IP_ATTEMPT_LIMIT
        attempt_limits.IP_ATTEMPT_LIMIT = 2
        self.addCleanup(setattr, attempt_limits, "IP_ATTEMPT_LIMIT", original)
        app = FastAPI()
        register_auth_login_module(app, {
            "get_db": self.store.connect,
            "public_user": lambda user, include_token=False, two_factor_passed=False: {"id": user["id"]},
            "enrich_worker_project_links": lambda cur, user: user,
            "log_audit": lambda **_kwargs: None,
        })
        client = TestClient(app, client=("198.51.100.8", 50000))
        self.addCleanup(client.close)
        first = client.post("/login", json={"email": "missing@example.test", "password": "nope"})
        second = client.post("/login", json={"email": "other-missing@example.test", "password": "nope"})
        third = client.post("/login", json={"email": "third-missing@example.test", "password": "nope"})
        self.assertEqual([first.status_code, second.status_code, third.status_code], [401, 401, 429])


class AttemptWindowTests(unittest.TestCase):
    def test_pair_block_expires_and_does_not_use_the_account_row(self):
        from backend.features.auth_login.attempt_limits import next_failure_state, pair_is_blocked

        start = datetime(2026, 12, 7, 12, 0, 0)
        state = None
        for _ in range(4):
            blocked, state = next_failure_state(state, start)
            self.assertFalse(blocked)
        blocked, state = next_failure_state(state, start)
        self.assertTrue(blocked)
        self.assertTrue(pair_is_blocked(state, start + timedelta(minutes=14)))
        self.assertFalse(pair_is_blocked(state, start + timedelta(minutes=16)))
        blocked, reset = next_failure_state(state, start + timedelta(minutes=16))
        self.assertFalse(blocked)
        self.assertEqual(reset["failed_count"], 1)


class _Store:
    def __init__(self):
        self.users = {}
        self.buckets = {}
        self._next_id = 1

    def add(self, email, password, role, *, hashed, active=True):
        self.users[email] = {
            "id": self._next_id,
            "name": email.split("@")[0],
            "email": email,
            "password": hash_password(password) if hashed else password,
            "role": role,
            "active": active,
            "failed_login_count": 0,
            "locked_until": None,
            "two_factor_secret": None,
            "two_factor_enabled": False,
            "two_factor_required": False,
        }
        self._next_id += 1

    def user(self, email):
        return self.users[email.lower()]

    def connect(self):
        return _Connection(self)


class _Connection:
    def __init__(self, store):
        self.store = store
        self.autocommit = True
        self.closed = False
        self._cursor = _Cursor(store)

    def cursor(self, cursor_factory=None):
        return self._cursor

    def commit(self):
        return None

    def rollback(self):
        return None

    def close(self):
        self.closed = True


class _Cursor:
    def __init__(self, store):
        self.store = store
        self.rowcount = 0
        self._row = None

    def execute(self, sql, params=()):
        statement = " ".join(sql.split()).lower()
        self._row = None
        if statement.startswith("create table"):
            return
        if "pg_advisory_xact_lock" in statement or statement.startswith("update user_sessions") or statement.startswith("insert into user_sessions"):
            return
        if "from users where lower(email)" in statement and "failed_login_count" in statement:
            user = self.store.users.get(str(params[0]).lower())
            self._row = None if user is None else {
                "id": user["id"],
                "failed_login_count": user["failed_login_count"],
                "locked_until": user["locked_until"],
            }
            return
        if "select * from users" in statement:
            self._row = self.store.users.get(str(params[0]).lower())
            return
        if statement.startswith("update users set failed_login_count=%s, locked_until=%s"):
            count, until, user_id = params
            self._update_user(user_id, failed_login_count=count, locked_until=until)
            return
        if statement.startswith("update users set failed_login_count=%s where"):
            count, user_id = params
            self._update_user(user_id, failed_login_count=count)
            return
        if statement.startswith("update users set failed_login_count=0"):
            changes = {"failed_login_count": 0, "locked_until": None}
            if "last_login_at" in statement:
                changes["last_login_at"] = "now"
            if "two_factor_required=true" in statement:
                changes["two_factor_required"] = True
            self._update_user(params[-1], **changes)
            return
        if statement.startswith("update users set password=%s"):
            self._update_user(params[1], password=params[0])
            return
        if statement.startswith("update users set two_factor_secret"):
            self._update_user(params[1], two_factor_secret=params[0], two_factor_enabled=False, two_factor_required=True)
            return
        if "from login_attempt_buckets" in statement:
            self._row = self.store.buckets.get((params[0], params[1]))
            return
        if statement.startswith("insert into login_attempt_buckets"):
            ip, key, failed_count, attempt_count, started, blocked = params
            self.store.buckets[(ip, key)] = {
                "failed_count": failed_count,
                "attempt_count": attempt_count,
                "window_started_at": started,
                "blocked_until": blocked,
            }
            return
        if statement.startswith("delete from login_attempt_buckets"):
            self.store.buckets.pop((params[0], params[1]), None)
            return
        if "payment_access_status" in statement or "platform_audit_log" in statement:
            self._rows = []
            self._row = None
            return
        raise AssertionError("unexpected sql: " + statement)

    def _update_user(self, user_id, **changes):
        for user in self.store.users.values():
            if user["id"] == user_id:
                user.update(changes)
                return
        raise AssertionError("missing user " + str(user_id))

    def fetchone(self):
        return self._row

    def fetchall(self):
        return list(getattr(self, "_rows", []) or [])

    def close(self):
        return None


if __name__ == "__main__":
    unittest.main()
