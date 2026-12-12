import unittest
from unittest.mock import patch

from fastapi import Depends, FastAPI, HTTPException
from fastapi.testclient import TestClient

from backend.features.demo_requests.routes import register_demo_requests_module
from backend.features.platform_admin import PLATFORM_MANAGE_ROLES, PLATFORM_VIEW_ROLES


class FakeApp:
    def __init__(self):
        self.routes = {}

    def get(self, path):
        return self._register("GET", path)

    def post(self, path):
        return self._register("POST", path)

    def put(self, path):
        return self._register("PUT", path)

    def _register(self, method, path):
        def decorator(handler):
            self.routes[(method, path)] = handler
            return handler
        return decorator


class FakeCursor:
    def __init__(self, rows=(), fetchone_results=()):
        self.rows = list(rows)
        self.fetchone_results = list(fetchone_results)
        self.calls = []

    def execute(self, sql, params=()):
        self.calls.append((" ".join(sql.split()), tuple(params)))

    def fetchall(self):
        return list(self.rows)

    def fetchone(self):
        return self.fetchone_results.pop(0) if self.fetchone_results else None

    def close(self):
        pass


class FakeConnection:
    def __init__(self, cursor):
        self._cursor = cursor
        self.closed = False

    def cursor(self, **_kwargs):
        return self._cursor

    def close(self):
        self.closed = True


def build(cursor):
    app = FakeApp()
    connection = FakeConnection(cursor)
    register_demo_requests_module(app, {
        "get_db": lambda: connection,
        "require_roles": lambda *roles: (lambda: None),
        "leadership_roles": ("директор",),
    })
    return app, connection


class DemoRequestsRoutesTest(unittest.TestCase):
    def test_registers_same_urls(self):
        app, _conn = build(FakeCursor())
        self.assertIn(("GET", "/demo-requests"), app.routes)
        self.assertIn(("POST", "/demo-request"), app.routes)
        self.assertIn(("PUT", "/demo-requests/{id}"), app.routes)
        self.assertIn(("POST", "/demo-requests/{id}/create-company"), app.routes)

    def test_empty_demo_request_is_rejected(self):
        app, _connection = build(FakeCursor())
        with self.assertRaises(HTTPException) as raised:
            app.routes[("POST", "/demo-request")]({})
        self.assertEqual(raised.exception.status_code, 422)
        self.assertIn("имя", raised.exception.detail.casefold())

    def test_public_create_returns_id_and_message(self):
        cursor = FakeCursor(fetchone_results=[{"id": 11}])
        app, connection = build(cursor)
        result = app.routes[("POST", "/demo-request")]({"companyName": "ООО Тест", "phone": "+7"})
        self.assertEqual(result["id"], 11)
        self.assertTrue(result["ok"])
        sql, params = cursor.calls[0]
        self.assertIn("INSERT INTO demo_requests", sql)
        self.assertEqual(params[0], "ООО Тест")
        self.assertEqual(params[7], "landing")
        self.assertTrue(connection.closed)

    def test_update_missing_request_raises_404(self):
        cursor = FakeCursor(fetchone_results=[None])
        app, _conn = build(cursor)
        with self.assertRaises(HTTPException) as ctx:
            app.routes[("PUT", "/demo-requests/{id}")](id=99, data={"status": "Обработана"}, current_user={})
        self.assertEqual(ctx.exception.status_code, 404)

    def test_update_writes_platform_audit(self):
        before = {"id": 5, "status": "Новая", "company_name": "ООО Тест", "assigned_company_id": None}
        after = {"id": 5, "status": "Обработана", "company_name": "ООО Тест", "assigned_company_id": 7}
        cursor = FakeCursor(fetchone_results=[before, after])
        app, connection = build(cursor)
        with patch("backend.features.demo_requests.routes.write_platform_audit") as audit:
            result = app.routes[("PUT", "/demo-requests/{id}")](
                id=5, data={"status": "Обработана"}, current_user={"id": 1, "role": "platform_admin"}
            )
        self.assertEqual(result, {"ok": True})
        audit.assert_called_once()
        args, kwargs = audit.call_args
        self.assertEqual(args[2], "demo_request_updated")
        self.assertEqual(kwargs["details"]["beforeStatus"], "Новая")
        self.assertEqual(kwargs["details"]["afterStatus"], "Обработана")
        update_sql = [c for c in cursor.calls if c[0].startswith("UPDATE demo_requests")]
        self.assertEqual(len(update_sql), 1)
        self.assertIn("processed_at=%s", update_sql[0][0])
        self.assertTrue(connection.closed)

    def test_client_director_cannot_list_or_update_demo_requests(self):
        holder = {"user": {"id": 9, "role": "директор", "companyId": 3}}
        granted = []
        opens = {"n": 0}
        cursor = FakeCursor(
            rows=[{"id": 1, "company_name": "Чужая заявка", "phone": "+79990000000"}],
            fetchone_results=[{"id": 11}],
        )
        connection = FakeConnection(cursor)

        def get_current_user():
            return holder["user"]

        def require_roles(*roles):
            granted.append(set(roles))
            allowed = set(roles)

            def _dep(user: dict = Depends(get_current_user)):
                if user.get("role") not in allowed:
                    raise HTTPException(status_code=403, detail="Недостаточно прав")
                return user

            return _dep

        def get_db():
            opens["n"] += 1
            return connection

        app = FastAPI()
        register_demo_requests_module(app, {
            "get_db": get_db,
            "require_roles": require_roles,
            "leadership_roles": ("директор", "зам_директора"),
        })
        self.assertEqual(granted[0], set(PLATFORM_VIEW_ROLES))
        self.assertEqual(granted[1], set(PLATFORM_MANAGE_ROLES))
        self.assertEqual(granted[2], set(PLATFORM_MANAGE_ROLES))
        self.assertTrue({"директор", "зам_директора", "platform_support", "billing_admin"}.isdisjoint(granted[1] | granted[2]))

        client = TestClient(app)
        for role in ("директор", "зам_директора"):
            holder["user"] = {"id": 9, "role": role, "companyId": 3}
            self.assertEqual(client.get("/demo-requests").status_code, 403)
            denied = client.put("/demo-requests/5", json={"status": "Обработана"})
            self.assertEqual(denied.status_code, 403)
            self.assertNotIn("Чужая заявка", denied.text)
            created_denied = client.post("/demo-requests/5/create-company", json={"name": "Чужая"})
            self.assertEqual(created_denied.status_code, 403)
        self.assertEqual(opens["n"], 0)
        self.assertEqual(cursor.calls, [])

        created = client.post("/demo-request", json={"companyName": "ООО Сайт", "phone": "+7"})
        self.assertEqual(created.status_code, 200)
        self.assertEqual(created.json()["ok"], True)
        self.assertEqual(created.json()["id"], 11)

        holder["user"] = {"id": 4, "role": "platform_support"}
        listed = client.get("/demo-requests")
        self.assertEqual(listed.status_code, 200)
        self.assertEqual(listed.json()[0]["company_name"], "Чужая заявка")
        self.assertEqual(client.put("/demo-requests/5", json={"status": "Обработана"}).status_code, 403)
        self.assertEqual(client.post("/demo-requests/5/create-company", json={"name": "Чужая"}).status_code, 403)

        holder["user"] = {"id": 4, "role": "billing_admin"}
        self.assertEqual(client.get("/demo-requests").status_code, 200)
        self.assertEqual(client.put("/demo-requests/5", json={"status": "Отклонена"}).status_code, 403)
        self.assertEqual(client.post("/demo-requests/5/create-company", json={}).status_code, 403)

        cursor.fetchone_results = [
            {"id": 5, "status": "Новая", "company_name": "ООО Сайт", "assigned_company_id": None},
            {"id": 5, "status": "Обработана", "company_name": "ООО Сайт", "assigned_company_id": None},
        ]
        holder["user"] = {"id": 1, "role": "system_owner"}
        with patch("backend.features.demo_requests.routes.write_platform_audit"):
            updated = client.put("/demo-requests/5", json={"status": "Обработана"})
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json(), {"ok": True})


if __name__ == "__main__":
    unittest.main()
