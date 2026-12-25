"""Role and company isolation for the director summary HTTP surface."""
import unittest
from pathlib import Path

from fastapi import HTTPException

from backend.features.director_summary.routes import register_director_summary_module
from backend.features.director_summary.test_query import FakeCursor, fixture_tables


class FakeApp:
    def __init__(self):
        self.routes = {}

    def get(self, path):
        def decorator(fn):
            self.routes[("GET", path)] = fn
            return fn
        return decorator


class FakeConnection:
    def __init__(self, cursor):
        self._cursor = cursor
        self.closed = False

    def cursor(self, cursor_factory=None):
        return self._cursor

    def close(self):
        self.closed = True


class TrackingCursor(FakeCursor):
    def __init__(self, tables):
        super().__init__(tables)
        self.closed = False

    def close(self):
        self.closed = True


def actor(company_id=2, role="директор"):
    return {"id": 7, "companyId": company_id, "role": role, "name": "Директор"}


class DirectorSummaryRouteTests(unittest.TestCase):
    def build(self, *, role="директор", mode="company", company_id=2, actors=None):
        cursor = TrackingCursor(fixture_tables())
        conn = FakeConnection(cursor)
        app = FakeApp()
        selected = list(actors if actors is not None else [actor(company_id, role)])

        def resolve_context(_cur, _user, _requested, _action, **_kwargs):
            return {"mode": mode, "companyId": company_id if mode == "company" else None}

        register_director_summary_module(app, {
            "get_db": lambda: conn,
            "get_current_user": lambda: {"id": 7, "role": role},
            "resolve_work_company_context": resolve_context,
            "effective_company_actors": lambda _user, _context: selected,
            "finance_roles": ("директор", "зам_директора", "бухгалтер"),
        })
        return app, cursor, conn

    def test_director_reads_company_summary(self):
        app, cursor, conn = self.build()
        payload = app.routes[("GET", "/director-summary")](None, "2", "company", {"id": 7})
        self.assertTrue(payload["available"])
        self.assertEqual(payload["companyId"], 2)
        self.assertTrue(cursor.closed)
        self.assertTrue(conn.closed)
        records = app.routes[("GET", "/director-summary/records")](
            "payables", None, "2", "company", {"id": 7}
        )
        self.assertTrue(records["matched"])
        self.assertEqual(records["records"][0]["id"], 31)

    def test_accountant_and_deputy_can_read(self):
        for role in ("бухгалтер", "зам_директора"):
            app, _cursor, _conn = self.build(role=role)
            payload = app.routes[("GET", "/director-summary")](None, "2", "company", {"id": 7})
            self.assertEqual(payload["companyId"], 2)

    def test_roles_without_finance_summary_are_denied_before_totals(self):
        app, cursor, _conn = self.build(role="прораб", actors=[actor(2, "прораб")])
        with self.assertRaises(HTTPException) as caught:
            app.routes[("GET", "/director-summary")](None, "2", "company", {"id": 8})
        self.assertEqual(caught.exception.status_code, 403)
        with self.assertRaises(HTTPException) as records:
            app.routes[("GET", "/director-summary/records")](
                "cash", None, "2", "company", {"id": 8}
            )
        self.assertEqual(records.exception.status_code, 403)

    def test_all_companies_mode_is_rejected(self):
        app, _cursor, _conn = self.build(mode="all_companies")
        with self.assertRaises(HTTPException) as caught:
            app.routes[("GET", "/director-summary")](None, None, "all_companies", {"id": 7})
        self.assertEqual(caught.exception.status_code, 409)

    def test_unknown_metric_is_rejected(self):
        app, _cursor, _conn = self.build()
        with self.assertRaises(HTTPException) as caught:
            app.routes[("GET", "/director-summary/records")](
                "secret", None, "2", "company", {"id": 7}
            )
        self.assertEqual(caught.exception.status_code, 422)

    def test_main_registers_director_summary_module(self):
        source = " ".join((Path(__file__).resolve().parents[2] / "main.py").read_text(encoding="utf-8").split())
        self.assertIn("register_director_summary_module(app", source)
        self.assertIn('"finance_roles": FINANCE_ROLES', source)


if __name__ == "__main__":
    unittest.main()
