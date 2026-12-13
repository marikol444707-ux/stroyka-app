"""Behaviour of the previously shipped December corrections (N144)."""
import secrets
import unittest
from unittest.mock import Mock, patch

from fastapi import FastAPI, HTTPException

from backend.features.platform_admin.payment_access import register_payment_access
from backend.features.staff import test_routes as staff


class DecemberRegressionTests(unittest.TestCase):
    def assert_notice(self, send, audit, user_id, email, value):
        send.assert_called_once()
        self.assertEqual(send.call_args.args[0], email)
        self.assertIn("Пароль изменён", send.call_args.args[1])
        changed = [event for event in audit if event.get("action") == "password_change"]
        self.assertEqual([event["entity_id"] for event in changed], [user_id])
        self.assertNotIn(value, repr((send.call_args, audit)))

    def test_password_change_in_profile(self):
        app = FastAPI()
        send, audit, conn = Mock(), Mock(), Mock()
        conn.cursor.return_value.fetchone.return_value = {"id": 5, "password": "hash"}
        register_payment_access(app, {"get_db": lambda: conn, "require_roles": lambda *roles: lambda: None,
                                      "send_email": send, "log_audit": audit})
        change = next(r.endpoint for r in app.routes if r.path == "/account/password")
        value = secrets.token_urlsafe(16) + "aA1"
        with patch("backend.auth.verify_password", return_value=True), patch("backend.auth.hash_password", return_value="hash"):
            change({"newPassword": value}, user={"id": 5, "role": "мастер", "email": "user@example.test"})
        self.assert_notice(send, [call.kwargs for call in audit.call_args_list], 5, "user@example.test", value)

    def test_password_change_from_employee_record(self):
        send, audit = Mock(), []
        register = staff.register_staff_module
        def inject_email(app, deps):
            register(app, dict(deps, send_email=send))
        with patch.object(staff, 'register_staff_module', inject_email):
            app, conn, _ = staff.build([
                {"row": {"id": 7}},
                {"rows": [{"id": 41, "company_id": 4, "email": "user@example.test", "role": "мастер"}]},
                {"row": None}, {"row": None}, {"rowcount": 1}, {"rowcount": 1},
                {"rowcount": 1}, {"rowcount": 1},
            ], audit_calls=audit)
        value = secrets.token_urlsafe(16) + "aA1"
        with patch("backend.features.staff.routes.hash_password", return_value="hash"):
            staff.call(app.routes[("POST", "/staff")], staff.StaffModel(
                name="Сотрудник", role="мастер", systemRole="мастер", email="user@example.test", password=value))
        self.assertEqual(conn.commits, 1)
        self.assert_notice(send, [kwargs for args, kwargs in audit], 41, "user@example.test", value)

    def test_invalid_numbers_are_client_errors(self):
        from backend.features.input_validation import number
        for label in ("Количество", "Размер", "Сумма"):
            for raw in (None, "", "текст", False, "NaN", "Infinity"):
                with self.subTest(label=label, raw=raw), self.assertRaises(HTTPException) as caught:
                    number(raw, label, minimum=0)
                self.assertEqual(caught.exception.status_code, 400)
                self.assertIn(label, caught.exception.detail)
