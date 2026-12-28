import unittest
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from backend.features.platform_admin.company_ai import (
    AI_ACK_TEXT,
    AI_ACK_VERSION,
    AI_DISABLED_DETAIL,
    company_ai_is_enabled,
    company_ai_public,
    is_company_ai_path,
    register_company_ai,
)


class FakeApp:
    def __init__(self):
        self.routes = {}

    def get(self, path):
        return self._register("GET", path)

    def put(self, path):
        return self._register("PUT", path)

    def _register(self, method, path):
        def decorator(handler):
            self.routes[(method, path)] = handler
            return handler
        return decorator

    def middleware(self, _kind):
        def decorator(handler):
            return handler
        return decorator


class FakeCursor:
    def __init__(self, row=None):
        self.row = row
        self.calls = []

    def execute(self, sql, params=()):
        self.calls.append((" ".join(str(sql).split()), tuple(params or ())))

    def fetchone(self):
        statement = self.calls[-1][0] if self.calls else ""
        if statement.startswith("INSERT"):
            return {
                "enabled": True,
                "settings": {
                    "acknowledgedBy": "Анна",
                    "acknowledgementText": AI_ACK_TEXT,
                    "acknowledgementVersion": AI_ACK_VERSION,
                    "autoMigrated": False,
                },
                "changed_by": "Анна",
            }
        if "FROM public.user_company_roles" in statement:
            return getattr(self, "membership", None)
        if "FROM public.companies" in statement:
            return {"id": 2}
        return self.row

    def close(self):
        pass


class FakeConnection:
    def __init__(self, cursor):
        self.cursor_value = cursor
        self.autocommit = True
        self.committed = False

    def cursor(self, **_kwargs):
        return self.cursor_value

    def commit(self):
        self.committed = True

    def rollback(self):
        pass

    def close(self):
        pass


class CompanyAiFlagTests(unittest.TestCase):
    def test_missing_row_means_off_and_an_auto_migrated_row_stays_on(self):
        cursor = FakeCursor(row=None)
        self.assertFalse(company_ai_is_enabled(cursor, 9))
        self.assertFalse(company_ai_public(None, can_manage=True)["enabled"])
        migrated = company_ai_public(
            {"enabled": True, "settings": {"autoMigrated": True, "activation": "auto_migrated"}},
            can_manage=False,
        )
        self.assertTrue(migrated["enabled"])
        self.assertTrue(migrated["autoMigrated"])
        self.assertEqual(migrated["hint"], "")

    def test_local_assignments_do_not_enable_ai_generation(self):
        for path in ("/ai-tasks", "/ai-tasks/12", "/ai-tasks/12/reports", "/ai-tasks/12/close", "/ai-tasks/12/accept"):
            self.assertFalse(is_company_ai_path(path))
        self.assertFalse(is_company_ai_path("/ai-adapter/dataset"))
        for path in ("/ai-tasks/12/ai-chat", "/ai-tasks/generate", "/ai-control", "/scan-invoice"):
            self.assertTrue(is_company_ai_path(path))

    def test_model_routes_are_recognized_and_ordinary_pages_are_not(self):
        self.assertFalse(is_company_ai_path("/company/ai-feature"))
        self.assertFalse(is_company_ai_path("/company/ai-feature/?v=1"))
        self.assertTrue(is_company_ai_path("/company/ai-feature/ai-chat"))
        self.assertTrue(is_company_ai_path("/ai-chat"))
        self.assertFalse(is_company_ai_path("/document-recognition/analyze"))
        self.assertFalse(is_company_ai_path("/company-requisites/parse"))
        self.assertTrue(is_company_ai_path("/hidden-works-acts/4/ai-prefill"))
        self.assertTrue(is_company_ai_path("/scan-invoice"))
        self.assertFalse(is_company_ai_path("/projects"))
        self.assertFalse(is_company_ai_path("/system/client-card/recognize"))
        self.assertFalse(is_company_ai_path("/supply-requests/3/compare-kp"))

    def build(self, row, role="директор"):
        cursor = FakeCursor(row=row)
        conn = FakeConnection(cursor)
        app = FakeApp()
        register_company_ai(app, {
            "get_db": lambda: conn,
            "get_current_user": lambda: {"id": 5, "role": role, "name": "Анна", "company_id": 2},
        })
        return app, cursor, conn

    def test_get_ai_state_is_not_cached(self):
        from fastapi import Response
        app, _, _ = self.build(None)
        response = Response()
        app.routes[("GET", "/company/ai-feature")](response=response,
            current_user={"id": 5, "role": "директор", "company_id": 2}, x_company_id=None)
        self.assertEqual(response.headers["cache-control"], "no-store")

    def test_switch_uses_active_director_role_for_selected_company(self):
        app, cursor, conn = self.build(None)
        for membership in [None, {"role": "директор", "active": False}, {"role": "сметчик", "active": True}]:
            cursor.membership = membership
            with self.assertRaises(HTTPException) as denied:
                app.routes[("PUT", "/company/ai-feature")](
                    {"enabled": True, "acknowledged": True},
                    current_user={"id": 5, "role": "директор", "company_id": 2},
                    x_company_id="3",
                )
            self.assertEqual(denied.exception.status_code, 403)
        self.assertFalse(any(sql.startswith("INSERT") for sql, _ in cursor.calls))

    def test_legacy_null_activity_allows_selected_director_to_read_and_switch(self):
        from fastapi import Response
        app, cursor, _ = self.build(None)
        cursor.membership = {"role": "директор", "active": None}
        user = {"id": 5, "role": "сметчик", "company_id": 1, "name": "Анна"}
        app.routes["GET", "/company/ai-feature"](response=Response(), current_user=user, x_company_id="2")
        saved = app.routes["PUT", "/company/ai-feature"](
            {"enabled": True, "acknowledged": True}, current_user=user, x_company_id="2")
        self.assertTrue(saved["enabled"])

    def test_only_a_director_can_switch_ai_on_and_must_confirm_the_notice(self):
        app, cursor, conn = self.build(None, role="бухгалтер")
        with self.assertRaises(HTTPException) as denied:
            app.routes[("PUT", "/company/ai-feature")](
                {"enabled": True, "acknowledged": True},
                current_user={"id": 8, "role": "бухгалтер", "company_id": 2},
                x_company_id=None,
            )
        self.assertEqual(denied.exception.status_code, 403)

        app, cursor, conn = self.build(None)
        with self.assertRaises(HTTPException) as missing:
            app.routes[("PUT", "/company/ai-feature")](
                {"enabled": True, "acknowledged": False},
                current_user={"id": 5, "role": "директор", "name": "Анна", "company_id": 2},
                x_company_id=None,
            )
        self.assertEqual(missing.exception.status_code, 422)

        saved = app.routes[("PUT", "/company/ai-feature")](
            {"enabled": True, "acknowledged": True},
            current_user={"id": 5, "role": "директор", "name": "Анна", "company_id": 2},
            x_company_id=None,
        )
        self.assertTrue(saved["enabled"])
        self.assertEqual(saved["acknowledgementText"], AI_ACK_TEXT)
        self.assertEqual(saved["acknowledgementVersion"], AI_ACK_VERSION)
        self.assertEqual(saved["acknowledgedBy"], "Анна")
        self.assertFalse(saved["autoMigrated"])
        insert = next(call for call in cursor.calls if call[0].startswith("INSERT"))
        self.assertIn("company_ai", insert[1])
        stored = insert[1][3]
        stored = getattr(stored, "adapted", stored)
        self.assertEqual(stored["acknowledgementText"], AI_ACK_TEXT)
        self.assertEqual(stored["acknowledgementVersion"], AI_ACK_VERSION)
        self.assertEqual(stored["acknowledgedBy"], "Анна")
        self.assertTrue(conn.committed)

    def test_a_switched_off_company_cannot_call_the_model(self):
        cursor = FakeCursor(row={"enabled": False})
        app = FastAPI()

        @app.post("/ai-chat")
        def ai_chat():
            return {"ok": True}

        register_company_ai(app, {
            "get_db": lambda: FakeConnection(cursor),
            "get_current_user": lambda: {"id": 5, "role": "директор", "company_id": 2},
        })
        client = TestClient(app)
        with patch("backend.features.platform_admin.payment_access._request_has_credentials", return_value=True), \
                patch("backend.features.platform_admin.payment_access._snapshot_user", return_value={"id": 5, "company_id": 2, "role": "директор"}):
            response = client.post("/ai-chat", headers={"Authorization": "Bearer t"})
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["code"], "company_ai_disabled")
        self.assertEqual(response.json()["detail"], AI_DISABLED_DETAIL)
        self.assertIn("Настройки", response.json()["detail"])
        client.close()


if __name__ == "__main__":
    unittest.main()
