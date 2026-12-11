"""Usage totals stay aggregated, role-gated and free of client document text."""
import datetime as dt
import unittest

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from backend.features.platform_admin.routes import _system_client_user_row
from backend.features.platform_admin.usage_stats import (
    fill_activity_days,
    present_usage_row,
    register_usage_routes,
)


TODAY = dt.date(2026, 12, 11)
SECRET = "pbkdf2_secret_should_not_show"
DOCUMENT = "Секретная смета на кровлю"


def company_row(**overrides):
    row = {
        "id": 2,
        "name": "Клиент",
        "plan": "pro",
        "trial_until": None,
        "plan_expires_at": TODAY + dt.timedelta(days=5),
        "payment_status": "active",
        "payment_access_status": "read_only",
        "payment_read_only_since": TODAY,
        "payment_grace_days": 14,
        "payment_suspend_on": TODAY + dt.timedelta(days=14),
        "active": True,
        "users_total": 4,
        "users_active": 3,
        "users_7d": 2,
        "users_30d": 3,
        "last_login_at": dt.datetime(2026, 11, 1, 9, 0, 0),
        "actions_7d": 1,
        "actions_30d": 12,
        "projects_count": 2,
        "estimates_count": 5,
        "requests_count": 8,
        "notes": DOCUMENT,
        "password": SECRET,
        "estimate_name": DOCUMENT,
    }
    row.update(overrides)
    return row


class UsageCursor:
    def __init__(self, rows):
        self.rows = [dict(row) for row in rows]
        self.calls = []
        self._many = []

    def execute(self, sql, params=()):
        text = " ".join(str(sql).split())
        lowered = text.lower()
        self.calls.append((text, tuple(params or ())))
        self._many = []
        if "group by 1" in lowered:
            self._many = [{"day": dt.date.today(), "actions": 3, "description": DOCUMENT}]
            return
        company_id = params[-1] if len(params or ()) > 1 else None
        chosen = self.rows
        if company_id is not None:
            chosen = [row for row in self.rows if int(row["id"]) == int(company_id)]
        self._many = [dict(row) for row in chosen]

    def fetchall(self):
        return list(self._many)

    def fetchone(self):
        return self._many[0] if self._many else None

    def close(self):
        return None


class UsageConnection:
    def __init__(self, cursor):
        self.cursor_value = cursor
        self.closed = False

    def cursor(self, **_kwargs):
        return self.cursor_value

    def close(self):
        self.closed = True


def client_for(role, rows):
    cursor = UsageCursor(rows)
    opened = {"count": 0}

    def get_db():
        opened["count"] += 1
        return UsageConnection(cursor)

    def require_roles(*allowed):
        def _dep():
            if role not in allowed:
                raise HTTPException(status_code=403, detail="Недостаточно прав")
            return {"id": 3, "role": role, "name": "Actor"}
        return _dep

    app = FastAPI()
    register_usage_routes(app, {"get_db": get_db, "require_roles": require_roles})
    return TestClient(app), cursor, opened


class UsagePresentationTests(unittest.TestCase):
    def test_flags_and_counts_do_not_copy_document_text(self):
        presented = present_usage_row(company_row(), TODAY)
        self.assertEqual(presented["usersTotal"], 4)
        self.assertEqual(presented["usersActive"], 3)
        self.assertEqual(presented["activeUsers7d"], 2)
        self.assertEqual(presented["activeUsers30d"], 3)
        self.assertEqual(presented["actions7d"], 1)
        self.assertEqual(presented["actions30d"], 12)
        self.assertEqual(presented["projectsCount"], 2)
        self.assertEqual(presented["estimatesCount"], 5)
        self.assertEqual(presented["requestsCount"], 8)
        self.assertTrue(presented["staleLogin"])
        self.assertTrue(presented["planEndingSoon"])
        self.assertFalse(presented["planEnded"])
        self.assertEqual(presented["paymentAccess"]["status"], "read_only")
        self.assertEqual(presented["paymentAccess"]["label"], "Только просмотр")
        blob = str(presented)
        self.assertNotIn(SECRET, blob)
        self.assertNotIn(DOCUMENT, blob)
        self.assertNotIn("notes", presented)
        self.assertNotIn("password", presented)

    def test_recent_login_and_distant_plan_are_quiet(self):
        presented = present_usage_row(company_row(
            last_login_at=TODAY - dt.timedelta(days=2),
            plan="starter",
            plan_expires_at=TODAY + dt.timedelta(days=40),
            payment_access_status="suspended",
        ), TODAY)
        self.assertFalse(presented["staleLogin"])
        self.assertFalse(presented["planEndingSoon"])
        self.assertFalse(presented["planEnded"])
        self.assertEqual(presented["paymentAccess"]["status"], "suspended")

    def test_missing_login_and_finished_demo_are_marked(self):
        presented = present_usage_row(company_row(
            last_login_at=None,
            plan="demo",
            trial_until=TODAY - dt.timedelta(days=1),
            plan_expires_at=None,
        ), TODAY)
        self.assertTrue(presented["staleLogin"])
        self.assertTrue(presented["planEnded"])
        self.assertFalse(presented["planEndingSoon"])
        self.assertEqual(presented["planEndsAt"], (TODAY - dt.timedelta(days=1)).isoformat())
        self.assertFalse(presented["isDemo"])

    def test_sample_demo_company_is_marked_and_not_treated_as_a_neglected_client(self):
        presented = present_usage_row(company_row(
            id=9,
            name="ООО «Учебный Образец»",
            plan="demo",
            is_demo=True,
            last_login_at=None,
            trial_until=TODAY - dt.timedelta(days=3),
            plan_expires_at=None,
        ), TODAY)
        self.assertTrue(presented["isDemo"])
        self.assertFalse(presented["staleLogin"])
        self.assertFalse(presented["planEnded"])
        self.assertFalse(presented["planEndingSoon"])
        self.assertNotIn(SECRET, str(presented))
        self.assertNotIn(DOCUMENT, str(presented))

    def test_activity_chart_fills_empty_days_without_descriptions(self):
        days = fill_activity_days([{"day": TODAY, "actions": 4, "description": DOCUMENT}], TODAY, days=30)
        self.assertEqual(len(days), 30)
        self.assertEqual(days[-1], {"date": TODAY.isoformat(), "actions": 4})
        self.assertEqual(days[0]["actions"], 0)
        self.assertNotIn(DOCUMENT, str(days))


class UsageRouteTests(unittest.TestCase):
    def test_platform_roles_can_read_and_company_roles_cannot(self):
        rows = [company_row(), company_row(id=9, name="Вторая", users_total=1)]
        for role in ("system_owner", "platform_admin", "platform_support", "billing_admin"):
            with self.subTest(role=role):
                client, cursor, _opened = client_for(role, rows)
                response = client.get("/system/usage")
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(len(response.json()), 2)
                self.assertEqual(len(cursor.calls), 1)
                client.close()
        for role in ("директор", "мастер", "бухгалтер", "прораб", "снабженец"):
            with self.subTest(role=role):
                client, cursor, opened = client_for(role, rows)
                response = client.get("/system/usage")
                self.assertEqual(response.status_code, 403, response.text)
                self.assertEqual(cursor.calls, [])
                self.assertEqual(opened["count"], 0)
                client.close()

    def test_list_is_one_query_for_many_companies(self):
        rows = [company_row(id=index, name="Компания " + str(index)) for index in range(2, 42)]
        client, cursor, _opened = client_for("system_owner", rows)
        response = client.get("/system/usage")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(len(response.json()), 40)
        self.assertEqual(len(cursor.calls), 1)
        sql = cursor.calls[0][0].lower()
        self.assertIn("group by company_id", sql)
        self.assertNotIn("password", sql)
        self.assertNotIn("description", sql)
        self.assertNotIn("two_factor_secret", sql)
        self.assertNotIn(DOCUMENT, response.text)
        self.assertNotIn(SECRET, response.text)
        client.close()

    def test_company_card_is_two_queries_and_hides_company_one(self):
        client, cursor, opened = client_for("platform_support", [company_row()])
        missing_owner = client.get("/system/usage/1")
        self.assertEqual(missing_owner.status_code, 404)
        self.assertEqual(opened["count"], 0)
        response = client.get("/system/usage/2")
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(len(body["activityByDay"]), 30)
        self.assertEqual(body["activityByDay"][-1]["actions"], 3)
        self.assertEqual(len(cursor.calls), 2)
        self.assertNotIn(DOCUMENT, response.text)
        self.assertNotIn("description", body)
        absent = client.get("/system/usage/99")
        self.assertEqual(absent.status_code, 404)
        client.close()


class ClientUserRowPrivacyTests(unittest.TestCase):
    def test_public_user_keeps_login_facts_and_drops_secrets(self):
        row = _system_client_user_row({
            "id": 8,
            "name": "Иван",
            "email": "ivan@client.test",
            "role": "мастер",
            "active": True,
            "company_id": 2,
            "company_name": "Клиент",
            "created_at": "2026-01-02 10:00:00",
            "last_login_at": "2026-12-01 08:30:00",
            "actions_30d": 6,
            "password": SECRET,
            "reset_token": "reset-secret",
            "two_factor_secret": "otp-secret",
            "company_memberships": [],
        })
        self.assertEqual(row["email"], "ivan@client.test")
        self.assertEqual(row["lastLoginAt"], "2026-12-01 08:30:00")
        self.assertEqual(row["actions30d"], 6)
        self.assertNotIn("password", row)
        self.assertNotIn("reset_token", row)
        self.assertNotIn("two_factor_secret", row)
        self.assertNotIn(SECRET, str(row))


class UsageMigrationTests(unittest.TestCase):
    def test_revision_only_fills_empty_last_login(self):
        from pathlib import Path
        source = (Path(__file__).resolve().parents[3] / "migrations/versions/0132_user_last_login.py").read_text(encoding="utf-8")
        self.assertIn('revision = "0132_user_last_login"', source)
        self.assertIn('down_revision = "0131_company_payment_access"', source)
        self.assertLessEqual(len("0132_user_last_login"), 32)
        self.assertIn("u.last_login_at IS NULL", source)
        self.assertNotIn("company_id=1", source)
        self.assertNotIn("company_id = 1", source)
