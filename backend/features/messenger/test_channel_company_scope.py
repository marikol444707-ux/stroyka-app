import unittest
from unittest.mock import patch

from fastapi import HTTPException

from . import routes as routes_module


class FakeApp:
    def __init__(self):
        self.routes = {}

    def get(self, path):
        return self._register("GET", path)

    def post(self, path):
        return self._register("POST", path)

    def patch(self, path):
        return self._register("PATCH", path)

    def _register(self, method, path):
        def decorator(func):
            self.routes[(method, path)] = func
            return func
        return decorator


class FakeCursor:
    def __init__(self, channels):
        self.channels = {row["id"]: dict(row) for row in channels}
        self.calls = []
        self.sql = ""
        self.params = ()

    def execute(self, sql, params=()):
        self.sql = " ".join(sql.split())
        self.params = tuple(params)
        self.calls.append((self.sql, self.params))

    def fetchall(self):
        rows = list(self.channels.values())
        where = self.sql.split("WHERE", 1)[-1] if "WHERE" in self.sql else ""
        if "company_id = ANY(%s)" in where or "company_id=ANY(%s)" in where:
            allowed = self.params[-1]
            return [row for row in rows if row.get("company_id") in list(allowed or [])]
        return rows

    def _by_chat(self, chat_id):
        return next((row for row in self.channels.values() if row.get("chat_id") == chat_id), None)

    def fetchone(self):
        if "INSERT INTO messenger_channels" in self.sql:
            column_list = self.sql.split("INSERT INTO messenger_channels", 1)[1].split("VALUES", 1)[0]
            if "company_id" not in column_list:
                existing = self._by_chat(self.params[0])
                if existing:
                    return dict(existing)
                return channel(100, None, self.params[0])
            company_id, _project_id, _provider, chat_id, title = self.params[:5]
            existing = self._by_chat(chat_id)
            if existing is None:
                created = channel(100, company_id, chat_id)
                created["title"] = title
                return created
            if existing.get("company_id") == company_id or (
                existing.get("company_id") is None and "company_id IS NULL" in self.sql
            ):
                updated = dict(existing)
                updated["company_id"] = company_id
                updated["title"] = title
                return updated
            return None
        if "UPDATE messenger_channels" in self.sql and "company_id IS NOT NULL" in self.sql:
            return next((dict(row) for row in self.channels.values()
                         if row.get("chat_id") == self.params[-1] and row.get("company_id")), None)
        if "FROM messenger_channels" in self.sql and "WHERE id=%s" in self.sql:
            row = self.channels.get(self.params[0])
            where = self.sql.split("WHERE", 1)[-1]
            if "company_id" in where:
                allowed = self.params[1]
                if not row or row.get("company_id") not in list(allowed or []):
                    return None
            return dict(row) if row else None
        if self.sql.startswith("UPDATE messenger_channels"):
            row = next((item for item in self.params if item in self.channels), None)
            if row is None:
                return None
            updated = dict(self.channels[row])
            if len(self.params) > 2 and isinstance(self.params[2], str):
                updated["title"] = self.params[2]
            return updated
        return None

    def close(self):
        return None


class FakeConnection:
    def __init__(self, cursor):
        self.cursor_value = cursor
        self.committed = False
        self.rolled_back = False

    def cursor(self, **_kwargs):
        return self.cursor_value

    def commit(self):
        self.committed = True

    def rollback(self):
        self.rolled_back = True

    def close(self):
        return None


def channel(channel_id, company_id, chat_id):
    return {
        "id": channel_id,
        "company_id": company_id,
        "project_id": None,
        "provider": "max",
        "chat_id": chat_id,
        "title": chat_id,
        "channel_type": "marketing",
        "project_name": "",
        "source_label": "",
        "campaign_code": "",
        "default_stage": "Новый",
        "enabled": True,
        "metadata_json": {},
    }


class MessengerChannelCompanyTests(unittest.TestCase):
    def build(self, channels):
        app = FakeApp()
        cursor = FakeCursor(channels)
        conn = FakeConnection(cursor)

        def resolve_context(_cur, _user, requested_company_id, action_mode, **kwargs):
            company_id = requested_company_id
            if company_id is None and kwargs.get("x_company_id"):
                company_id = int(kwargs["x_company_id"])
            if company_id is None:
                company_id = 4
            return {"mode": "company", "companyId": company_id, "actionMode": action_mode}

        with patch.object(routes_module, "ensure_messenger_schema"):
            routes_module.register_messenger_module(app, {
                "get_db": lambda: conn,
                "get_current_user": lambda: {},
                "require_roles": lambda *_roles: (lambda: {}),
                "create_warehouse_invoice_record": lambda *_args, **_kwargs: None,
                "warehouse_roles": (),
                "leadership_roles": ("директор", "зам_директора"),
                "supply_work_package": lambda *_args, **_kwargs: "",
                "hash_password": lambda value: value,
                "prepare_user_access_scope": lambda value: value,
                "safe_project_list": lambda value: value,
                "role_requires_2fa": lambda _role: False,
                "resolve_work_company_context": resolve_context,
                "effective_company_actors": lambda _user, context: [{
                    "companyId": context["companyId"],
                    "role": "директор",
                }],
                "user_project_names": lambda _user: [],
            })
        return app, cursor, conn

    def test_list_returns_only_the_caller_company(self):
        app, _cursor, _conn = self.build([
            channel(1, 4, "own"),
            channel(2, 9, "foreign"),
            channel(3, None, "unowned"),
        ])
        result = app.routes[("GET", "/messenger-channels")](
            "max", "", {"id": 1, "role": "директор"},
        )
        self.assertEqual([item["id"] for item in result["items"]], [1])
        self.assertEqual(result["items"][0]["companyId"], 4)

    def test_patch_of_another_company_channel_is_hidden(self):
        app, cursor, conn = self.build([channel(9, 8, "foreign-chat")])
        with self.assertRaises(HTTPException) as caught:
            app.routes[("PATCH", "/messenger-channels/{channel_id}")](
                9, {"title": "Захвачен"}, {"id": 1, "role": "директор"},
            )
        self.assertEqual(caught.exception.status_code, 404)
        self.assertIn("не найден", str(caught.exception.detail).lower())
        self.assertFalse(conn.committed)
        self.assertFalse(any(sql.startswith("UPDATE messenger_channels") for sql, _params in cursor.calls))

    def test_patch_of_the_same_company_still_saves(self):
        app, _cursor, conn = self.build([channel(3, 4, "own-chat")])
        result = app.routes[("PATCH", "/messenger-channels/{channel_id}")](
            3, {"title": "Свой канал"}, {"id": 1, "role": "директор"},
        )
        self.assertEqual(result["channel"]["companyId"], 4)
        self.assertEqual(result["channel"]["title"], "Свой канал")
        self.assertTrue(conn.committed)

    def test_save_does_not_take_a_channel_without_a_company(self):
        app, cursor, conn = self.build([channel(8, None, "unowned")])
        with self.assertRaises(HTTPException) as caught:
            app.routes[("POST", "/messenger-channels")](
                {"provider": "max", "chatId": "unowned", "title": "Наш", "channelType": "marketing"},
                "4",
                None,
                {"id": 1, "role": "директор"},
            )
        self.assertEqual(caught.exception.status_code, 409)
        self.assertIn("компани", str(caught.exception.detail).lower())
        self.assertFalse(conn.committed)
        self.assertNotIn("company_id IS NULL", cursor.calls[-1][0])

    def test_save_still_refuses_a_channel_owned_by_another_company(self):
        app, _cursor, conn = self.build([channel(8, 9, "owned-elsewhere")])
        with self.assertRaises(HTTPException) as caught:
            app.routes[("POST", "/messenger-channels")](
                {"provider": "max", "chatId": "owned-elsewhere", "title": "Наш", "channelType": "marketing"},
                "4",
                None,
                {"id": 1, "role": "директор"},
            )
        self.assertEqual(caught.exception.status_code, 409)
        self.assertFalse(conn.committed)

    def test_bot_does_not_create_or_claim_a_channel_without_a_company(self):
        app, cursor, conn = self.build([])
        result = app.routes[("POST", "/max/webhook")](
            {"update_type": "bot_added", "chat_id": "555"},
            {"role": "max_bot"},
        )
        outcome = result["results"][0]
        self.assertNotEqual(outcome.get("action"), "channel_linked")
        self.assertFalse(any("INSERT INTO messenger_channels" in sql for sql, _params in cursor.calls))
        self.assertFalse(conn.committed)
        self.assertIn("компани", str(outcome.get("detail") or outcome.get("reason") or "").lower())

    def test_bot_still_refreshes_a_channel_that_already_has_a_company(self):
        app, cursor, conn = self.build([channel(6, 4, "555")])
        result = app.routes[("POST", "/max/webhook")](
            {"update_type": "bot_added", "chat_id": "555", "title": "Обновлённое"},
            {"role": "max_bot"},
        )
        outcome = result["results"][0]
        self.assertEqual(outcome["action"], "channel_linked")
        self.assertEqual(outcome["channel"]["companyId"], 4)
        self.assertTrue(conn.committed)
        self.assertFalse(any(
            "INSERT INTO messenger_channels" in sql and "company_id" not in sql.split("VALUES", 1)[0]
            for sql, _params in cursor.calls
        ))


if __name__ == "__main__":
    unittest.main()
