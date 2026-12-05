import sys
import types
import unittest
from unittest.mock import MagicMock

from fastapi import HTTPException

from .routes import register_vk_notifications_module


def requests_module():
    module = sys.modules.get("requests")
    if module is None or not isinstance(getattr(module, "post", None), MagicMock):
        module = types.ModuleType("requests")
        module.post = MagicMock()
        sys.modules["requests"] = module
    module.post.reset_mock()
    return module


class FakeCursor:
    def __init__(self, *, same_company):
        self.same_company = same_company
        self.sql = ""
        self.closed = False

    def execute(self, sql, params=()):
        self.sql = " ".join(sql.split())
        self.params = tuple(params)

    def fetchone(self):
        checks_company = "user_company_roles" in self.sql or "caller.company_id" in self.sql
        if checks_company:
            return (777,) if self.same_company else None
        if "vk_id" in self.sql:
            return (777,)
        return None

    def close(self):
        self.closed = True


class FakeConnection:
    def __init__(self, cursor):
        self.cursor_value = cursor
        self.closed = False

    def cursor(self, **_kwargs):
        return self.cursor_value

    def commit(self):
        return None

    def close(self):
        self.closed = True


class VkNotifyCompanyTests(unittest.TestCase):
    def route(self, *, same_company):
        app_routes = {}

        class App:
            def include_router(self, router):
                for route in router.routes:
                    app_routes[(tuple(sorted(route.methods)), route.path)] = route.endpoint

        cursor = FakeCursor(same_company=same_company)
        register_vk_notifications_module(App(), {
            "VK_TOKEN": "test-token",
            "get_current_user": lambda: {},
            "get_db": lambda: FakeConnection(cursor),
        })
        return app_routes[(("POST",), "/vk-notify")], cursor

    def test_message_to_another_company_is_not_sent(self):
        notify, _cursor = self.route(same_company=False)
        post = requests_module().post
        with self.assertRaises(HTTPException) as caught:
            notify({"userId": 99, "message": "чужая сумма"}, {"id": 4, "role": "директор"})
        self.assertEqual(caught.exception.status_code, 404)
        self.assertIn("компани", str(caught.exception.detail).lower())
        post.assert_not_called()

    def test_message_inside_the_same_company_is_still_sent(self):
        notify, _cursor = self.route(same_company=True)
        post = requests_module().post
        result = notify({"userId": 8, "message": "своя заявка"}, {"id": 4, "role": "директор"})
        self.assertEqual(result, {"ok": True})
        post.assert_called_once()
        self.assertEqual(post.call_args.kwargs["params"]["user_id"], 777)


if __name__ == "__main__":
    unittest.main()
