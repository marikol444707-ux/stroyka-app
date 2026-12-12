"""View-only non-payment lock, then login is switched off."""
import datetime as dt
import unittest
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from backend.auth import hash_password
from backend.features.auth_login.routes import register_auth_login_module
from backend.features.client_account.subscription_access import register_subscription_read_only_middleware
from backend.features.platform_admin.payment_access import (
    apply_login_payment_gate,
    apply_payment_action,
    clear_payment_lock,
    register_payment_access,
    suspend_due_companies,
)


TODAY = dt.date(2026, 12, 11)
PASSWORD = "Correct-password-2026"


class CompanyCursor:
    def __init__(self, companies, sessions=None):
        self.companies = {int(company["id"]): dict(company) for company in companies}
        self.sessions = [dict(session) for session in (sessions or [])]
        self.audits = []
        self.calls = []
        self._one = None
        self._many = []

    def execute(self, sql, params=()):
        text = " ".join(str(sql).split())
        lowered = text.lower()
        params = tuple(params or ())
        self.calls.append((text, params))
        self.rowcount = 0
        self._one = None
        self._many = []
        if lowered.startswith("insert into platform_audit_log"):
            self.audits.append(params)
            return
        if "from companies c" in lowered and "user_company_roles" in lowered:
            user_company_id = int(params[0] or 0)
            user_id = params[1]
            rows = []
            for company in self.companies.values():
                if int(company["id"]) == 1:
                    continue
                linked = int(company["id"]) == user_company_id or user_id in company.get("member_ids", [])
                if linked:
                    rows.append(dict(company))
            self._many = rows
            return
        if lowered.startswith("select") and "from companies" in lowered:
            company = self.companies.get(int(params[0]))
            self._one = dict(company) if company else None
            return
        if lowered.startswith("update user_sessions"):
            company_ids = set()
            for param in params:
                if isinstance(param, (list, tuple)) and param and not isinstance(param[0], str):
                    company_ids.update(int(item) for item in param)
            for session in self.sessions:
                if int(session["company_id"]) in company_ids and session.get("revoked_at") is None:
                    session["revoked_at"] = "now"
                    self.rowcount += 1
            return
        if lowered.startswith("update companies") and "payment_suspend_on is not null" in lowered:
            today = params[2]
            limited = None
            if len(params) > 3:
                limited = {int(item) for item in params[3]}
            changed = []
            for company in self.companies.values():
                if int(company["id"]) == 1 or company.get("is_demo"):
                    continue
                if limited is not None and int(company["id"]) not in limited:
                    continue
                suspend_on = company.get("payment_suspend_on")
                if (
                    company.get("payment_access_status") == "read_only"
                    and suspend_on is not None
                    and suspend_on <= today
                ):
                    company["payment_access_status"] = "suspended"
                    changed.append(dict(company))
            self._many = changed
            return
        if lowered.startswith("update companies") and "payment_read_only_since=null" in lowered:
            company = self.companies.get(int(params[1]))
            if company and int(company["id"]) != 1 and company.get("payment_access_status") != "active":
                company["payment_access_status"] = "active"
                company["payment_read_only_since"] = None
                company["payment_suspend_on"] = None
                self._one = {"id": company["id"]}
            return
        if lowered.startswith("update companies") and "payment_read_only_since=%s" in lowered:
            status, since, days, suspend_on, company_id = params
            company = self.companies[int(company_id)]
            company.update({
                "payment_access_status": status,
                "payment_read_only_since": since,
                "payment_grace_days": days,
                "payment_suspend_on": suspend_on,
            })
            self._one = dict(company)
            return
        if lowered.startswith("update companies") and "coalesce(payment_read_only_since" in lowered:
            status, since, suspend_on, company_id = params
            company = self.companies[int(company_id)]
            company["payment_access_status"] = status
            company["payment_read_only_since"] = company.get("payment_read_only_since") or since
            company["payment_suspend_on"] = suspend_on
            self._one = dict(company)
            return
        if lowered.startswith("update companies") and "payment_grace_days=%s" in lowered and "case" in lowered:
            days, _status, delta, company_id = params
            company = self.companies[int(company_id)]
            company["payment_grace_days"] = days
            if company.get("payment_access_status") == "read_only" and company.get("payment_read_only_since"):
                company["payment_suspend_on"] = company["payment_read_only_since"] + delta
            self._one = dict(company)
            return
        if lowered.startswith("update companies set payment_grace_days=%s where"):
            company = self.companies[int(params[1])]
            company["payment_grace_days"] = params[0]
            return
        raise AssertionError("unexpected payment sql: " + lowered)

    def fetchone(self):
        return self._one

    def fetchall(self):
        return list(self._many)

    def close(self):
        return None


class CompanyConnection:
    def __init__(self, cursor):
        self.cursor_value = cursor
        self.autocommit = True
        self.closed = False
        self.commits = 0

    def cursor(self, **_kwargs):
        return self.cursor_value

    def commit(self):
        self.commits += 1

    def rollback(self):
        return None

    def close(self):
        self.closed = True


def company(**overrides):
    row = {
        "id": 2,
        "name": "Клиент",
        "platform_account_id": 4,
        "payment_access_status": "active",
        "payment_read_only_since": None,
        "payment_grace_days": 14,
        "payment_suspend_on": None,
        "member_ids": [7],
    }
    row.update(overrides)
    return row


class PaymentAccessActionTests(unittest.TestCase):
    def setUp(self):
        self.cursor = CompanyCursor([
            company(),
            company(id=1, name="СтройКа", member_ids=[]),
        ])
        self.actor = {"id": 3, "role": "billing_admin", "name": "Биллинг"}
        self.audit = patch("backend.core.shared.log_audit", return_value=1)
        self.log_mock = self.audit.start()
        self.addCleanup(self.audit.stop)

    def test_read_only_sets_deadline_and_writes_both_audits(self):
        result = apply_payment_action(
            self.cursor, 2, "read_only", self.actor, {"graceDays": 10}, today=TODAY,
        )
        self.assertEqual(result["paymentAccess"]["status"], "read_only")
        self.assertEqual(result["paymentAccess"]["readOnlySince"], "2026-12-11")
        self.assertEqual(result["paymentAccess"]["suspendOn"], "2026-12-21")
        self.assertEqual(result["paymentAccess"]["graceDays"], 10)
        self.assertTrue(self.cursor.audits)
        self.log_mock.assert_called()
        self.assertEqual(self.log_mock.call_args.kwargs["action"], "company_payment_read_only")

    def test_company_one_cannot_be_locked(self):
        for action in ("read_only", "suspend", "restore", "set_grace_days"):
            with self.subTest(action=action):
                with self.assertRaises(HTTPException) as caught:
                    apply_payment_action(
                        self.cursor, 1, action, self.actor, {"graceDays": 7}, today=TODAY,
                    )
                self.assertEqual(caught.exception.status_code, 400)
        self.assertEqual(self.cursor.companies[1]["payment_access_status"], "active")
        self.assertFalse(any(sql.lower().startswith("update companies") for sql, _params in self.cursor.calls))

    def test_suspend_now_revokes_company_sessions(self):
        self.cursor.sessions.append({"user_id": 7, "company_id": 2, "revoked_at": None})
        self.cursor.sessions.append({"user_id": 8, "company_id": 9, "revoked_at": None})
        result = apply_payment_action(self.cursor, 2, "suspend", self.actor, {}, today=TODAY)
        self.assertEqual(result["paymentAccess"]["status"], "suspended")
        self.assertEqual(result["paymentAccess"]["loginDisabled"], True)
        self.assertEqual(self.cursor.sessions[0]["revoked_at"], "now")
        self.assertIsNone(self.cursor.sessions[1]["revoked_at"])
        self.assertTrue(any("user_sessions" in sql.lower() for sql, _params in self.cursor.calls))

    def test_due_date_moves_read_only_company_to_suspended_and_skips_company_one(self):
        self.cursor.companies[2].update({
            "payment_access_status": "read_only",
            "payment_suspend_on": TODAY,
        })
        self.cursor.companies[1].update({
            "payment_access_status": "read_only",
            "payment_suspend_on": TODAY,
        })
        self.cursor.sessions.append({"user_id": 7, "company_id": 2, "revoked_at": None})
        changed = suspend_due_companies(self.cursor, today=TODAY)
        self.assertEqual([row["id"] for row in changed], [2])
        self.assertEqual(self.cursor.companies[2]["payment_access_status"], "suspended")
        self.assertEqual(self.cursor.companies[1]["payment_access_status"], "read_only")
        self.assertEqual(self.cursor.sessions[0]["revoked_at"], "now")

    def test_sample_demo_company_is_not_locked_for_nonpayment(self):
        self.cursor.companies[8] = company(
            id=8,
            name="ООО «Учебный Образец»",
            is_demo=True,
            payment_access_status="read_only",
            payment_suspend_on=TODAY,
        )
        self.assertEqual(suspend_due_companies(self.cursor, today=TODAY), [])
        self.assertEqual(self.cursor.companies[8]["payment_access_status"], "read_only")
        for action in ("read_only", "suspend", "set_grace_days"):
            with self.subTest(action=action):
                with self.assertRaises(HTTPException) as caught:
                    apply_payment_action(
                        self.cursor, 8, action, self.actor, {"graceDays": 7}, today=TODAY,
                    )
                self.assertEqual(caught.exception.status_code, 400)
        self.assertEqual(self.cursor.companies[8]["payment_access_status"], "read_only")

    def test_future_deadline_does_not_suspend(self):
        self.cursor.companies[2].update({
            "payment_access_status": "read_only",
            "payment_suspend_on": TODAY + dt.timedelta(days=1),
        })
        self.assertEqual(suspend_due_companies(self.cursor, today=TODAY), [])
        self.assertEqual(self.cursor.companies[2]["payment_access_status"], "read_only")

    def test_payment_clears_the_lock_and_keeps_company_one(self):
        self.cursor.companies[2]["payment_access_status"] = "suspended"
        self.assertTrue(clear_payment_lock(self.cursor, 2))
        self.assertEqual(self.cursor.companies[2]["payment_access_status"], "active")
        self.assertIsNone(self.cursor.companies[2]["payment_suspend_on"])
        self.cursor.companies[1]["payment_access_status"] = "suspended"
        self.assertFalse(clear_payment_lock(self.cursor, 1))
        self.assertEqual(self.cursor.companies[1]["payment_access_status"], "suspended")

    def test_restore_action_audits_the_return_to_active(self):
        self.cursor.companies[2]["payment_access_status"] = "read_only"
        result = apply_payment_action(self.cursor, 2, "restore", self.actor, {}, today=TODAY)
        self.assertEqual(result["paymentAccess"]["status"], "active")
        self.assertEqual(self.log_mock.call_args.kwargs["action"], "company_payment_access_restored")


class PaymentAccessRouteTests(unittest.TestCase):
    def client_for(self, role):
        cursor = CompanyCursor([company(), company(id=1, name="СтройКа")])
        connection = CompanyConnection(cursor)
        holder = {"role": role}
        app = FastAPI()

        def require_roles(*roles):
            allowed = set(roles)

            def _dep():
                user = {"id": 3, "role": holder["role"], "name": "Actor"}
                if user.get("role") not in allowed:
                    raise HTTPException(status_code=403, detail="Недостаточно прав")
                return user

            return _dep

        register_payment_access(app, {
            "get_db": lambda: connection,
            "require_roles": require_roles,
            "billing_roles": ("system_owner", "platform_admin", "billing_admin"),
        })
        return TestClient(app), cursor

    def test_billing_role_can_lock_and_company_roles_cannot(self):
        with patch("backend.core.shared.log_audit", return_value=1):
            client, cursor = self.client_for("billing_admin")
            allowed = client.post("/system/companies/2/payment-access", json={"action": "read_only", "graceDays": 14})
            self.assertEqual(allowed.status_code, 200, allowed.text)
            expected = (dt.date.today() + dt.timedelta(days=14)).isoformat()
            self.assertEqual(allowed.json()["paymentAccess"]["suspendOn"], expected)
            self.assertTrue(cursor.audits)

            for role in ("директор", "platform_support"):
                with self.subTest(role=role):
                    denied, _cursor = self.client_for(role)
                    response = denied.post("/system/companies/2/payment-access", json={"action": "suspend"})
                    self.assertEqual(response.status_code, 403)

    def test_sweep_endpoint_suspends_due_companies(self):
        client, cursor = self.client_for("system_owner")
        cursor.companies[2].update({
            "payment_access_status": "read_only",
            "payment_suspend_on": dt.date.today(),
        })
        with patch("backend.core.shared.log_audit", return_value=1):
            response = client.post("/system/payment-access/sweep")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["suspendedCompanyIds"], [2])
        self.assertEqual(cursor.companies[2]["payment_access_status"], "suspended")


def subscription_client(company, role="директор"):
    app = FastAPI()

    class Connection:
        def __init__(self):
            self.closed = False

        def cursor(self, **_kwargs):
            return self

        def execute(self, *_args, **_kwargs):
            return None

        def fetchone(self):
            return dict(company)

        def rollback(self):
            return None

        def close(self):
            self.closed = True

    register_subscription_read_only_middleware(app, {
        "get_db": Connection,
        "request_user_snapshot": lambda *_args: {"id": 7, "role": role, "companyId": 2},
        "resolve_work_company_context": lambda *_args, **_kwargs: {"mode": "company", "companyId": 2},
        "platform_staff_roles": ("system_owner", "platform_admin", "platform_support", "billing_admin"),
        "today": lambda: TODAY,
    })

    @app.get("/records")
    def read_records():
        return {"ok": True}

    @app.post("/records")
    def create_record():
        return {"created": True}

    @app.put("/records")
    def replace_record():
        return {"updated": True}

    @app.patch("/records")
    def update_record():
        return {"updated": True}

    @app.delete("/records")
    def delete_record():
        return {"deleted": True}

    @app.post("/account/password")
    def change_password():
        return {"password": True}

    @app.post("/password-reset")
    def reset_password():
        return {"reset": True}

    @app.post("/account/export")
    def export_own_data():
        return {"exported": True}

    return TestClient(app)


class ReadOnlyMiddlewareTests(unittest.TestCase):
    def company(self, **overrides):
        row = {
            "id": 2,
            "plan": "pro",
            "plan_expires_at": TODAY + dt.timedelta(days=30),
            "payment_status": "active",
            "suspended_at": None,
            "payment_access_status": "read_only",
            "payment_read_only_since": TODAY,
            "payment_grace_days": 14,
            "payment_suspend_on": TODAY + dt.timedelta(days=14),
        }
        row.update(overrides)
        return row

    def test_read_only_blocks_writes_and_allows_reads_and_exceptions(self):
        client = subscription_client(self.company())
        self.assertEqual(client.get("/records").status_code, 200)
        for method in ("post", "put", "patch", "delete"):
            with self.subTest(method=method):
                response = getattr(client, method)("/records")
                self.assertEqual(response.status_code, 402)
                self.assertEqual(response.json()["code"], "payment_read_only")
                self.assertEqual(response.json()["detail"], "Доступ только для просмотра: оплатите подписку")
        self.assertEqual(client.post("/account/password").status_code, 200)
        self.assertEqual(client.post("/password-reset").status_code, 200)
        self.assertEqual(client.post("/account/export").status_code, 200)

    def test_platform_role_is_not_blocked(self):
        client = subscription_client(self.company(), role="billing_admin")
        self.assertEqual(client.post("/records").status_code, 200)

    def test_company_one_stays_writable_even_if_the_flag_was_set(self):
        client = subscription_client(self.company(id=1, payment_access_status="read_only"))
        self.assertEqual(client.post("/records").status_code, 200)

    def test_expired_subscription_still_uses_the_existing_forbidden_response(self):
        client = subscription_client(self.company(
            payment_access_status="active",
            plan_expires_at=TODAY - dt.timedelta(days=1),
        ))
        response = client.post("/records")
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["code"], "subscription_read_only")


class SuspendedLoginTests(unittest.TestCase):
    def test_suspended_company_cannot_sign_in_and_due_lock_revokes_sessions(self):
        user = {
            "id": 7,
            "role": "прораб",
            "company_id": 2,
            "name": "Анна",
        }
        cursor = CompanyCursor([company(
            payment_access_status="read_only",
            payment_suspend_on=TODAY,
            member_ids=[7],
        )], sessions=[{"user_id": 7, "company_id": 2, "revoked_at": None}])
        with patch("backend.core.shared.log_audit", return_value=1):
            gate = apply_login_payment_gate(cursor, user, today=TODAY)
        self.assertTrue(gate["denied"])
        self.assertIn("подписка не оплачена", gate["message"])
        self.assertEqual(cursor.sessions[0]["revoked_at"], "now")
        self.assertEqual(cursor.companies[2]["payment_access_status"], "suspended")
        self.assertTrue(cursor.audits)

    def test_login_route_rejects_suspended_company_without_a_session(self):
        store = _LoginStore()
        app = FastAPI()
        register_auth_login_module(app, {
            "get_db": store.connect,
            "public_user": lambda user, include_token=False, two_factor_passed=False: {
                "id": user["id"], "role": user["role"],
            },
            "enrich_worker_project_links": lambda _cur, user: user,
            "log_audit": lambda **_kwargs: None,
        })
        client = TestClient(app)
        with patch("backend.core.shared.log_audit", return_value=1):
            response = client.post("/login", json={"email": "anna@client.test", "password": PASSWORD})
        self.assertEqual(response.status_code, 403, response.text)
        self.assertIn("подписка не оплачена", response.json()["detail"])
        self.assertEqual(store.sessions, [])
        self.assertEqual(store.company["payment_access_status"], "suspended")
        client.close()

    def test_director_may_sign_in_for_thirty_days_after_shutdown(self):
        user = {"id": 7, "role": "директор", "company_id": 2, "name": "Анна"}
        cursor = CompanyCursor([company(
            payment_access_status="suspended",
            payment_suspend_on=TODAY,
            member_ids=[7],
        )])
        gate = apply_login_payment_gate(cursor, user, today=TODAY)
        self.assertFalse(gate["denied"])
        still_open = apply_login_payment_gate(cursor, user, today=TODAY + dt.timedelta(days=30))
        self.assertFalse(still_open["denied"])
        closed = apply_login_payment_gate(cursor, user, today=TODAY + dt.timedelta(days=31))
        self.assertTrue(closed["denied"])
        self.assertIn("подписка не оплачена", closed["message"])

    def test_other_roles_stay_signed_out_while_the_director_window_is_open(self):
        user = {"id": 7, "role": "бухгалтер", "company_id": 2, "name": "Ольга"}
        cursor = CompanyCursor([company(
            payment_access_status="suspended",
            payment_suspend_on=TODAY,
            member_ids=[7],
        )])
        gate = apply_login_payment_gate(cursor, user, today=TODAY)
        self.assertTrue(gate["denied"])


class _LoginStore:
    def __init__(self):
        self.user = {
            "id": 7,
            "name": "Анна",
            "email": "anna@client.test",
            "password": hash_password(PASSWORD),
            "role": "мастер",
            "active": True,
            "company_id": 2,
            "failed_login_count": 0,
            "locked_until": None,
            "two_factor_secret": None,
            "two_factor_enabled": False,
            "two_factor_required": False,
        }
        self.company = company(
            payment_access_status="read_only",
            payment_read_only_since=dt.date.today() - dt.timedelta(days=14),
            payment_suspend_on=dt.date.today(),
            member_ids=[7],
        )
        self.sessions = []
        self.buckets = {}

    def connect(self):
        return _LoginConnection(self)


class _LoginConnection:
    def __init__(self, store):
        self.autocommit = True
        self._cursor = _LoginCursor(store)

    def cursor(self, cursor_factory=None):
        return self._cursor

    def commit(self):
        return None

    def rollback(self):
        return None

    def close(self):
        return None


class _LoginCursor:
    def __init__(self, store):
        self.store = store
        self.rowcount = 0
        self._row = None
        self._rows = []

    def execute(self, sql, params=()):
        statement = " ".join(sql.split()).lower()
        self._row = None
        self._rows = []
        if statement.startswith("create table") or "pg_advisory_xact_lock" in statement:
            return
        if "payment_access_status" in statement or "platform_audit_log" in statement or statement.startswith("update user_sessions") and "revoked_at=now()" in statement:
            company = self.store.company
            if statement.startswith("select") and "from companies" in statement:
                self._rows = [dict(company)]
                return
            if "payment_suspend_on is not null" in statement:
                suspend_on = company.get("payment_suspend_on")
                today = params[2]
                if company.get("is_demo"):
                    return
                if company.get("payment_access_status") == "read_only" and suspend_on is not None and suspend_on <= today:
                    company["payment_access_status"] = "suspended"
                    self._rows = [dict(company)]
                return
            return
        if statement.startswith("update user_sessions") or statement.startswith("insert into user_sessions"):
            if statement.startswith("insert into user_sessions"):
                self.store.sessions.append(params)
            return
        if "from login_attempt_buckets" in statement:
            self._row = self.store.buckets.get((params[0], params[1]))
            return
        if statement.startswith("insert into login_attempt_buckets"):
            self.store.buckets[(params[0], params[1])] = {
                "failed_count": params[2],
                "attempt_count": params[3],
                "window_started_at": params[4],
                "blocked_until": params[5],
            }
            return
        if statement.startswith("delete from login_attempt_buckets"):
            self.store.buckets.pop((params[0], params[1]), None)
            return
        if "select * from users" in statement:
            self._row = self.store.user
            return
        if statement.startswith("update users"):
            return
        raise AssertionError("unexpected login sql: " + statement)

    def fetchone(self):
        return self._row

    def fetchall(self):
        return list(self._rows)

    def close(self):
        return None


class SuspendedRequestTests(unittest.TestCase):
    def test_open_session_is_rejected_with_the_payment_message(self):
        cursor = CompanyCursor([company(payment_access_status="suspended")])
        app = FastAPI()
        register_payment_access(app, {
            "get_db": lambda: CompanyConnection(cursor),
            "require_roles": lambda *_roles: (lambda: {"id": 1, "role": "system_owner"}),
            "billing_roles": ("system_owner",),
            "request_user_snapshot": lambda *_args: {"id": 7, "role": "директор", "companyId": 2, "company_id": 2},
        })

        @app.get("/records")
        def read_records():
            return {"ok": True}

        client = TestClient(app)
        response = client.get("/records", headers={"Authorization": "Bearer test-token"})
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["detail"], "Доступ компании отключён: подписка не оплачена. Вход недоступен до оплаты.")
        client.close()

    def test_director_reaches_only_the_export_routes_for_thirty_days(self):
        today = dt.date.today()

        def client_for(role, suspend_on):
            cursor = CompanyCursor([company(
                payment_access_status="suspended",
                payment_suspend_on=suspend_on,
            )])
            app = FastAPI()
            register_payment_access(app, {
                "get_db": lambda: CompanyConnection(cursor),
                "require_roles": lambda *_roles: (lambda: {"id": 1, "role": "system_owner"}),
                "billing_roles": ("system_owner",),
                "request_user_snapshot": lambda *_args: {
                    "id": 7, "role": role, "companyId": 2, "company_id": 2,
                },
            })

            @app.get("/records")
            def read_records():
                return {"ok": True}

            @app.get("/company-export/archive")
            def export_archive():
                return {"ok": True}

            @app.post("/company-export")
            def export_post():
                return {"ok": True}

            @app.get("/pd-subject-requests")
            def subject_requests():
                return {"ok": True}

            return TestClient(app)

        open_client = client_for("директор", today)
        self.assertEqual(open_client.get("/company-export/archive", headers={"Authorization": "Bearer t"}).status_code, 200)
        self.assertEqual(open_client.post("/company-export", headers={"Authorization": "Bearer t"}).status_code, 200)
        self.assertEqual(open_client.get("/pd-subject-requests", headers={"Authorization": "Bearer t"}).status_code, 200)
        blocked = open_client.get("/records", headers={"Authorization": "Bearer t"})
        self.assertEqual(blocked.status_code, 403)
        self.assertEqual(blocked.json()["code"], "payment_export_only")
        self.assertIn("Выгрузка данных", blocked.json()["detail"])
        open_client.close()

        late = client_for("директор", today - dt.timedelta(days=31))
        expired = late.get("/company-export/archive", headers={"Authorization": "Bearer t"})
        self.assertEqual(expired.status_code, 403)
        self.assertEqual(expired.json()["code"], "payment_suspended")
        late.close()

        accountant = client_for("бухгалтер", today)
        refused = accountant.get("/company-export", headers={"Authorization": "Bearer t"})
        self.assertEqual(refused.status_code, 403)
        self.assertEqual(refused.json()["code"], "payment_suspended")
        accountant.close()


if __name__ == "__main__":
    unittest.main()
