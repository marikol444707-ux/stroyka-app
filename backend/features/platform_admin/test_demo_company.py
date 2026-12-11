import unittest
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from backend.features.platform_admin.demo_company import (
    DEMO_USERS,
    assert_sample_demo_target,
    create_sample_demo,
    delete_sample_company_rows,
    recreate_sample_demo,
)
from backend.features.platform_admin.routes import register_platform_admin_routes


class RecordingCursor:
    def __init__(self):
        self.calls = []
        self.rowcount = 1
        self._id = 100
        self._row = None
        self._rows = []

    def execute(self, sql, params=()):
        text = " ".join(str(sql).split())
        self.calls.append((text, tuple(params or ())))
        self._row = None
        self._rows = []
        if text.upper().startswith("INSERT") and "RETURNING" in text.upper():
            self._id += 1
            self._row = {"id": self._id}
        if text.startswith("DELETE FROM companies"):
            self.rowcount = 1

    def fetchone(self):
        return self._row

    def fetchall(self):
        return list(self._rows)

    def close(self):
        return None


class RecordingConnection:
    def __init__(self, cursor):
        self.cursor_value = cursor
        self.autocommit = True

    def cursor(self, **_kwargs):
        return self.cursor_value

    def commit(self):
        return None

    def rollback(self):
        return None

    def close(self):
        return None


class DemoCompanyGuardTests(unittest.TestCase):
    def test_catalog_uses_only_fictional_contacts(self):
        for person in DEMO_USERS:
            self.assertTrue(person["email"].endswith("@demo.invalid"), person["email"])
        from backend.features.platform_admin.demo_company import DEMO_EMAIL, DEMO_INN, DEMO_OFFER, DEMO_PHONE
        self.assertTrue(DEMO_EMAIL.endswith("@demo.invalid"))
        self.assertTrue(DEMO_OFFER["email"].endswith("@demo.invalid"))
        self.assertTrue(DEMO_INN.startswith("99"))
        self.assertTrue(DEMO_PHONE.startswith("+7000"))
        self.assertTrue(DEMO_OFFER["inn"].startswith("99"))

    def test_company_one_and_client_companies_are_not_deleted(self):
        cursor = RecordingCursor()
        for company in ({"id": 1, "is_demo": True}, {"id": 4, "is_demo": False, "name": "Клиент"}):
            with self.subTest(company=company["id"]):
                with self.assertRaises(HTTPException) as caught:
                    delete_sample_company_rows(cursor, company)
                self.assertEqual(caught.exception.status_code, 400)
        self.assertEqual(cursor.calls, [])
        with self.assertRaises(HTTPException):
            assert_sample_demo_target({"id": 1, "is_demo": False})

    def test_reset_deletes_only_the_sample_company(self):
        cursor = RecordingCursor()
        delete_sample_company_rows(cursor, {"id": 9, "is_demo": True, "platform_account_id": 15})
        company_delete = [item for item in cursor.calls if item[0].startswith("DELETE FROM companies")]
        self.assertEqual(len(company_delete), 1)
        self.assertIn("id<>1", company_delete[0][0])
        self.assertIn("is_demo IS TRUE", company_delete[0][0])
        self.assertEqual(company_delete[0][1], (9,))
        for sql, params in cursor.calls:
            self.assertNotIn(1, params, sql)
            self.assertNotIn(4, params, sql)
        account_delete = [item for item in cursor.calls if item[0].startswith("DELETE FROM platform_accounts")]
        self.assertIn("id<>1", account_delete[0][0])
        self.assertEqual(account_delete[0][1][0], 15)

    def test_recreate_without_confirmation_does_not_touch_the_database(self):
        cursor = RecordingCursor()
        with self.assertRaises(HTTPException) as caught:
            recreate_sample_demo(cursor, {"id": 1, "role": "system_owner"}, False)
        self.assertEqual(caught.exception.status_code, 400)
        self.assertEqual(cursor.calls, [])

    def test_sample_rows_belong_only_to_the_new_company(self):
        cursor = RecordingCursor()
        movements = []
        tasks = []

        def movement(_cur, _movement, company_id, _actor):
            movements.append(company_id)
            return {"id": 1}

        def task(_cur, _data, _actor, owner):
            tasks.append(owner["companyId"])
            return 1

        with patch("backend.features.record_access.guards._apply_warehouse_movement", movement), \
             patch("backend.features.ai_control.project_control._insert_ai_task", task), \
             patch("backend.features.platform_admin.demo_company.log_audit", create=True):
            result = create_sample_demo(cursor, {"id": 1, "name": "Владелец", "role": "system_owner"})
        self.assertTrue(result["created"])
        company_id = result["company"]["id"]
        self.assertNotEqual(company_id, 1)
        self.assertEqual(set(movements), {company_id})
        self.assertEqual(set(tasks), {company_id})
        self.assertEqual(len(result["users"]), len(DEMO_USERS))
        for sql, params in cursor.calls:
            if "INSERT INTO users" in sql or "INSERT INTO projects" in sql or "INSERT INTO estimates" in sql:
                self.assertIn(company_id, params, sql)
            if "INSERT INTO users" in sql:
                self.assertTrue(any(str(value).endswith("@demo.invalid") for value in params))
                self.assertTrue(any(str(value).startswith("pbkdf2_sha256$") for value in params))
            joined = " ".join(str(value) for value in params)
            self.assertNotIn("admin123", joined)
            self.assertNotIn("@stroyka.ru", joined)
        self.assertEqual(len(movements), 2)
        self.assertEqual(len(tasks), 3)

    def test_directors_and_non_manage_roles_get_403(self):
        opened = []

        def get_db():
            opened.append("db")
            raise AssertionError("база не должна открываться")

        holder = {"role": "директор"}

        def require_roles(*roles):
            allowed = set(roles)

            def _dep():
                if holder["role"] not in allowed:
                    raise HTTPException(status_code=403, detail="Недостаточно прав")
                return {"id": 3, "role": holder["role"], "name": "Actor"}

            return _dep

        app = FastAPI()
        register_platform_admin_routes(app, {"get_db": get_db, "require_roles": require_roles})
        client = TestClient(app)
        for role in ("директор", "platform_support", "billing_admin"):
            holder["role"] = role
            for path in ("/system/demo-company", "/system/demo-company/recreate"):
                response = client.post(path, json={"confirm": True})
                self.assertEqual(response.status_code, 403, role + " " + path)
            denied = client.post("/system/demo-company/users/3/access-link")
            self.assertEqual(denied.status_code, 403, role)
        self.assertEqual(opened, [])
        client.close()
