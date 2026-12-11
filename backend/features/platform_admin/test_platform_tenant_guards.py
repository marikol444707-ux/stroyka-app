import os
import unittest
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from backend.features.platform_admin.routes import register_platform_admin_routes


SECRET = "webhook-test-secret"
COMPANY = {
    "id": 1,
    "name": "Платформа",
    "platform_account_id": None,
    "plan": "pro",
    "trial_until": None,
    "plan_expires_at": None,
    "payment_status": "active",
    "suspended_at": None,
    "active": True,
    "max_projects": None,
    "max_users": None,
}


class GuardCursor:
    def __init__(self, row):
        self.row = row
        self.calls = []

    def execute(self, sql, params=()):
        self.calls.append((" ".join(str(sql).split()), tuple(params or ())))

    def fetchone(self):
        return self.row

    def fetchall(self):
        return []

    def close(self):
        self.closed = True


class GuardConnection:
    def __init__(self, cursor):
        self.cursor_value = cursor
        self.closed = False

    def cursor(self, **_kwargs):
        return self.cursor_value

    def close(self):
        self.closed = True


def company_route(row):
    cursor = GuardCursor(row)
    connection = GuardConnection(cursor)
    opens = {"n": 0}
    app = FastAPI()

    def get_db():
        opens["n"] += 1
        return connection

    register_platform_admin_routes(app, {
        "get_db": get_db,
        "require_roles": lambda *_roles: (lambda: {"id": 1, "role": "system_owner"}),
    })
    route = next(
        item for item in app.routes
        if getattr(item, "path", None) == "/system/companies/{id}" and "PUT" in (item.methods or set())
    )
    return route, cursor, connection, opens


def webhook_app():
    cursor = GuardCursor(None)
    connection = GuardConnection(cursor)
    opens = {"n": 0}
    app = FastAPI()

    def get_db():
        opens["n"] += 1
        return connection

    original_fetchone = cursor.fetchone

    def fetchone():
        if cursor.calls and "INSERT INTO platform_payment_events" in cursor.calls[-1][0]:
            return {"id": 15}
        return original_fetchone()

    cursor.fetchone = fetchone
    register_platform_admin_routes(app, {
        "get_db": get_db,
        "require_roles": lambda *_roles: (lambda: {"id": 1, "role": "system_owner"}),
    })
    return TestClient(app), cursor, opens


class SystemCompanyDeactivationTests(unittest.TestCase):
    def test_company_one_cannot_be_deactivated_by_active_flag(self):
        payloads = (
            {"active": False},
            {"active": 0},
            {"active": "false"},
            {"active": "False"},
            {"active": "0"},
            {"active": None},
            {"active": "off"},
        )
        for payload in payloads:
            route, cursor, connection, opens = company_route(dict(COMPANY))
            with self.subTest(payload=payload):
                with self.assertRaises(HTTPException) as caught:
                    route.endpoint(1, payload, current_user={"id": 1, "role": "system_owner"})
                self.assertEqual(caught.exception.status_code, 400)
                self.assertFalse(any(sql.startswith("UPDATE companies") for sql, _params in cursor.calls))
                self.assertTrue(connection.closed)
                self.assertEqual(opens["n"], 1)

    def test_company_one_suspend_actions_do_not_write(self):
        for action in ("suspend", "soft_suspend", "hard_suspend"):
            route, cursor, _connection, opens = company_route(dict(COMPANY))
            with self.subTest(action=action):
                with self.assertRaises(HTTPException) as caught:
                    route.endpoint(
                        1,
                        {"action": action, "reason": "audit"},
                        current_user={"id": 1, "role": "system_owner"},
                    )
                self.assertEqual(caught.exception.status_code, 400)
                self.assertEqual(opens["n"], 0)
                self.assertEqual(cursor.calls, [])

    def test_company_one_still_accepts_edits_that_leave_it_active(self):
        route, cursor, _connection, _opens = company_route(dict(COMPANY))
        result = route.endpoint(1, {"plan": "enterprise"}, current_user={"id": 1, "role": "system_owner"})
        self.assertEqual(result, {"ok": True})
        update = next(call for call in cursor.calls if call[0].startswith("UPDATE companies"))
        self.assertNotIn("active=%s", update[0])
        self.assertEqual(update[1][-1], 1)

        route, cursor, _connection, _opens = company_route(dict(COMPANY))
        result = route.endpoint(1, {"active": True}, current_user={"id": 1, "role": "system_owner"})
        self.assertEqual(result, {"ok": True})
        update = next(call for call in cursor.calls if call[0].startswith("UPDATE companies"))
        self.assertIn(True, update[1])

        route, cursor, _connection, _opens = company_route(dict(COMPANY))
        result = route.endpoint(1, {"action": "resume"}, current_user={"id": 1, "role": "system_owner"})
        self.assertEqual(result, {"ok": True})
        update = next(call for call in cursor.calls if call[0].startswith("UPDATE companies"))
        self.assertIn(True, update[1])
        self.assertNotIn(False, update[1])

    def test_other_company_can_still_be_deactivated(self):
        route, cursor, _connection, _opens = company_route({**COMPANY, "id": 2, "name": "Клиент"})
        result = route.endpoint(2, {"active": False}, current_user={"id": 1, "role": "system_owner"})
        self.assertEqual(result, {"ok": True})
        update = next(call for call in cursor.calls if call[0].startswith("UPDATE companies"))
        self.assertIn("active=%s", update[0])
        self.assertIn(False, update[1])
        self.assertEqual(update[1][-1], 2)


class PaymentWebhookAuthTests(unittest.TestCase):
    def test_header_token_works_and_query_token_does_not(self):
        client, cursor, opens = webhook_app()
        payload = {"event": "payment.waiting", "object": {"id": "evt-1", "status": "pending"}}
        with patch.dict(os.environ, {"PLATFORM_PAYMENT_WEBHOOK_TOKEN": SECRET}):
            with self.assertLogs("backend.features.platform_admin.routes", level="WARNING") as captured:
                denied = client.post(
                    "/system/payment-webhooks/yukassa",
                    params={"token": SECRET},
                    json=payload,
                )
        self.assertEqual(denied.status_code, 401)
        self.assertEqual(opens["n"], 0)
        self.assertEqual(cursor.calls, [])
        rendered = "\n".join(captured.output)
        self.assertIn("query token ignored", rendered)
        self.assertNotIn(SECRET, rendered)
        self.assertNotIn(SECRET, denied.text)

        with patch.dict(os.environ, {"PLATFORM_PAYMENT_WEBHOOK_TOKEN": SECRET}):
            accepted = client.post(
                "/system/payment-webhooks/yukassa",
                headers={"X-Stroyka-Webhook-Token": SECRET},
                json=payload,
            )
        self.assertEqual(accepted.status_code, 200)
        self.assertEqual(accepted.json()["ok"], True)
        self.assertEqual(accepted.json()["eventId"], 15)
        self.assertNotIn(SECRET, accepted.text)
        self.assertTrue(any("INSERT INTO platform_payment_events" in sql for sql, _params in cursor.calls))

        with patch.dict(os.environ, {"PLATFORM_PAYMENT_WEBHOOK_TOKEN": SECRET}):
            wrong = client.post(
                "/system/payment-webhooks/yukassa",
                headers={"X-Stroyka-Webhook-Token": "not-the-webhook-secret"},
                json=payload,
            )
        self.assertEqual(wrong.status_code, 401)
        self.assertNotIn(SECRET, wrong.text)

    def test_webhook_stays_disabled_without_configured_token(self):
        client, cursor, opens = webhook_app()
        with patch.dict(os.environ, {"PLATFORM_PAYMENT_WEBHOOK_TOKEN": ""}):
            response = client.post(
                "/system/payment-webhooks/yukassa",
                headers={"X-Stroyka-Webhook-Token": SECRET},
                json={"event": "payment.waiting"},
            )
        self.assertEqual(response.status_code, 503)
        self.assertEqual(opens["n"], 0)
        self.assertEqual(cursor.calls, [])
        self.assertNotIn(SECRET, response.text)


if __name__ == "__main__":
    unittest.main()
