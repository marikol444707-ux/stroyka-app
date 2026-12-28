import unittest
from unittest.mock import patch

from fastapi import HTTPException

from backend.features.demo_requests.convert import convert_demo_request


class Cursor:
    def __init__(self, rows):
        self.rows = list(rows)
        self.calls = []
        self.rowcount = 1

    def execute(self, sql, params=()):
        self.calls.append((" ".join(sql.split()), tuple(params or ())))

    def fetchone(self):
        return self.rows.pop(0) if self.rows else None

    def close(self):
        return None


class Connection:
    def __init__(self, cursor):
        self.cursor_value = cursor
        self.autocommit = True
        self.commits = 0
        self.rollbacks = 0

    def cursor(self, **_kwargs):
        return self.cursor_value

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1

    def close(self):
        return None


class DemoRequestConvertTests(unittest.TestCase):
    def test_second_click_returns_the_same_company(self):
        request_row = {
            "id": 5,
            "company_name": "ООО Заявка",
            "contact_name": "Анна",
            "phone": "+70000000001",
            "email": "anna@client.example",
            "assigned_company_id": 42,
            "referral_partner_id": 9,
            "status": "Обработана",
        }
        company = {"id": 42, "name": "ООО Заявка", "trial_until": "2026-12-25", "platform_account_id": 7}
        invite = {"code": "SAMECODE", "expires_at": "2026-12-30 10:00:00"}
        cursor = Cursor([request_row, company, invite])
        connection = Connection(cursor)
        with patch("backend.features.demo_requests.convert.provision_client_company") as provision:
            result = convert_demo_request(lambda: connection, {"id": 1, "role": "system_owner", "name": "Владелец"}, 5, {})
        provision.assert_not_called()
        self.assertTrue(result["alreadyCreated"])
        self.assertEqual(result["companyId"], 42)
        self.assertEqual(result["inviteCode"], "SAMECODE")
        self.assertFalse(any(sql.startswith("INSERT") for sql, _params in cursor.calls))
        self.assertEqual(connection.rollbacks, 0)

    def test_create_marks_the_request_and_writes_audit_without_the_invite_secret(self):
        request_row = {
            "id": 5,
            "company_name": "ООО Заявка",
            "contact_name": "Анна",
            "phone": "+70000000001",
            "email": "anna@client.example",
            "assigned_company_id": None,
            "referral_partner_id": 9,
            "status": "Новая",
        }
        cursor = Cursor([request_row])
        connection = Connection(cursor)
        created = {
            "id": 77,
            "inviteCode": "SECRETCODE",
            "trialUntil": "2026-12-25",
            "platformAccountId": 8,
            "onboarding": {"expiresAt": "2026-12-30 10:00:00"},
        }
        with patch("backend.features.demo_requests.convert.provision_client_company", return_value=created) as provision, \
             patch("backend.features.demo_requests.convert.log_audit") as audit:
            result = convert_demo_request(
                lambda: connection,
                {"id": 1, "role": "platform_admin", "name": "Админ"},
                5,
                {"name": "ООО Проверенная", "inn": "9900000010", "contactEmail": "director@client.example", "trialDays": 14},
            )
        provision.assert_called_once()
        payload = provision.call_args.args[1]
        self.assertEqual(payload["name"], "ООО Проверенная")
        self.assertEqual(payload["plan"], "demo")
        self.assertEqual(payload["trialDays"], 14)
        self.assertEqual(result["companyId"], 77)
        self.assertFalse(result["alreadyCreated"])
        self.assertEqual(result["inviteCode"], "SECRETCODE")
        update = [item for item in cursor.calls if item[0].startswith("UPDATE demo_requests")]
        self.assertEqual(update[0][1][0], "Обработана")
        self.assertEqual(update[0][1][1], 77)
        attribution = [params for sql, params in cursor.calls if sql.startswith("INSERT INTO public.referral_company_attributions")]
        self.assertEqual(attribution, [(77, 9)])
        self.assertEqual(audit.call_args.kwargs["action"], "demo_request_company_created")
        rendered = str(audit.call_args)
        self.assertNotIn("SECRETCODE", rendered)
        self.assertEqual(connection.commits, 1)

    def test_missing_email_does_not_create_a_company(self):
        request_row = {
            "id": 5,
            "company_name": "ООО Заявка",
            "email": "",
            "assigned_company_id": None,
        }
        cursor = Cursor([request_row])
        connection = Connection(cursor)
        with patch("backend.features.demo_requests.convert.provision_client_company") as provision:
            with self.assertRaises(HTTPException) as caught:
                convert_demo_request(lambda: connection, {"id": 1, "role": "system_owner"}, 5, {"name": "ООО Заявка"})
        self.assertEqual(caught.exception.status_code, 422)
        provision.assert_not_called()
        self.assertEqual(connection.rollbacks, 1)
        self.assertFalse(any(sql.startswith("INSERT") for sql, _params in cursor.calls))
