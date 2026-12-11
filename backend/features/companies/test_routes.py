import unittest

import psycopg2.extras
from fastapi import FastAPI

from backend.features.companies.routes import register_companies_module


class FakeCursor:
    def __init__(self, rows):
        self.rows = rows
        self.factory = None
        self.sql = ""

    def execute(self, sql, params=()):
        self.sql = " ".join(sql.split())
        self.params = params

    def fetchall(self):
        return self.rows

    def close(self):
        self.closed = True


class ScopeCursor:
    def __init__(self, catalog, memberships=(), account_rows=(), legacy=None):
        self.catalog = list(catalog)
        self.memberships = list(memberships)
        self.account_rows = list(account_rows)
        self.legacy = legacy
        self.calls = []
        self.factory = None
        self._last = ""

    def execute(self, sql, params=()):
        self._last = " ".join(sql.split())
        self.calls.append((self._last, tuple(params)))

    def fetchall(self):
        if "user_company_roles" in self._last:
            return list(self.memberships)
        if "platform_account_id=%s" in self._last:
            return list(self.account_rows)
        if "logo_url" in self._last:
            if "ANY(%s)" in self._last:
                allowed = set(self.calls[-1][1][0])
                return [row for row in self.catalog if row["id"] in allowed]
            return list(self.catalog)
        return []

    def fetchone(self):
        if "WHERE c.id=%s" in self._last:
            return self.legacy
        return None

    def close(self):
        self.closed = True


class FakeConnection:
    def __init__(self, cursor):
        self.cursor_obj = cursor
        self.closed = False

    def cursor(self, cursor_factory=None):
        self.cursor_obj.factory = cursor_factory
        return self.cursor_obj

    def close(self):
        self.closed = True


class CompaniesRoutesTest(unittest.TestCase):
    def test_lists_active_companies_with_the_same_shape(self):
        cursor = FakeCursor([
            {"id": 4, "shortName": "СтройКа", "name": "ООО СтройКа", "inn": "2600000000",
             "logoUrl": "", "plan": "pro", "active": True},
        ])
        connection = FakeConnection(cursor)

        def get_current_user():
            return {"id": 1}

        app = FastAPI()
        register_companies_module(app, {
            "get_db": lambda: connection,
            "get_current_user": get_current_user,
        })
        route = next(item for item in app.routes if item.path == "/companies")
        self.assertIn("GET", route.methods)
        self.assertEqual(route.dependant.dependencies[0].call.__name__, "get_current_user")

        rows = route.endpoint(_current_user={"id": 1, "role": "system_owner"})

        self.assertEqual(rows, [{
            "id": 4, "shortName": "СтройКа", "name": "ООО СтройКа", "inn": "2600000000",
            "logoUrl": "", "plan": "pro", "active": True,
        }])
        self.assertIn("WHERE active=TRUE", cursor.sql)
        self.assertNotIn("ANY", cursor.sql)
        self.assertNotIn("user_company_roles", cursor.sql)
        self.assertIs(cursor.factory, psycopg2.extras.RealDictCursor)
        self.assertTrue(connection.closed)

    def listed(self, cursor, user):
        connection = FakeConnection(cursor)
        app = FastAPI()
        register_companies_module(app, {
            "get_db": lambda: connection,
            "get_current_user": lambda: user,
        })
        route = next(item for item in app.routes if item.path == "/companies")
        rows = route.endpoint(_current_user=user)
        self.assertTrue(connection.closed)
        return rows

    def test_platform_roles_see_every_active_company(self):
        catalog = [
            {"id": 4, "name": "ООО Своя", "shortName": "Своя", "inn": "2600000001",
             "logoUrl": "", "plan": "pro", "active": True},
            {"id": 9, "name": "Чужая", "shortName": "Чужая", "inn": "7700000000",
             "logoUrl": "https://cdn.example/secret.png", "plan": "demo", "active": True},
        ]
        for role in ("system_owner", "platform_admin", "platform_support", "billing_admin"):
            cursor = ScopeCursor(catalog)
            rows = self.listed(cursor, {"id": 1, "role": role})
            self.assertEqual([row["id"] for row in rows], [4, 9], role)
            self.assertFalse(any("user_company_roles" in sql for sql, _params in cursor.calls), role)
            self.assertNotIn("ANY", cursor.calls[0][0])

    def test_client_director_sees_only_own_companies(self):
        catalog = [
            {"id": 4, "name": "ООО Своя", "shortName": "Своя", "inn": "2600000001",
             "logoUrl": "", "plan": "pro", "active": True},
            {"id": 9, "name": "Чужая", "shortName": "Чужая", "inn": "7700000000",
             "logoUrl": "https://cdn.example/secret.png", "plan": "demo", "active": True},
        ]
        membership = {
            "membership_id": 1, "user_id": 2, "company_id": 4, "staff_id": None,
            "platform_account_id": 1, "role": "директор", "assigned_projects": [],
            "assigned_packages": [], "active": True, "is_default": True,
            "company_name": "ООО Своя", "short_name": "Своя", "company_active": True,
            "plan": "pro", "trial_until": None, "plan_expires_at": None,
            "payment_status": "active", "suspended_at": None,
        }
        for role in ("директор", "зам_директора", "прораб"):
            cursor = ScopeCursor(catalog, memberships=[{**membership, "role": role}])
            rows = self.listed(cursor, {"id": 2, "role": role, "companyId": 9})
            self.assertEqual([row["id"] for row in rows], [4], role)
            self.assertEqual(rows[0]["inn"], "2600000001")
            self.assertNotIn("7700000000", [row["inn"] for row in rows])
            self.assertNotIn("https://cdn.example/secret.png", [row["logoUrl"] for row in rows])
            listed = [call for call in cursor.calls if "logo_url" in call[0]]
            self.assertEqual(list(listed[0][1][0]), [4])
            self.assertIn("WHERE active=TRUE", listed[0][0])
            self.assertIn("id = ANY(%s)", listed[0][0])

    def test_legacy_company_and_account_companies_stay_visible(self):
        catalog = [
            {"id": 4, "name": "ООО Своя", "shortName": "Своя", "inn": "2600000001",
             "logoUrl": "", "plan": "pro", "active": True},
            {"id": 6, "name": "ООО Филиал", "shortName": "Филиал", "inn": "2600000006",
             "logoUrl": "", "plan": "pro", "active": True},
            {"id": 9, "name": "Чужая", "shortName": "Чужая", "inn": "7700000000",
             "logoUrl": "https://cdn.example/secret.png", "plan": "demo", "active": True},
        ]
        legacy_cursor = ScopeCursor(catalog, legacy={
            "company_id": 4, "platform_account_id": 1, "company_name": "ООО Своя",
            "short_name": "Своя", "company_active": True, "plan": "pro",
            "trial_until": None, "plan_expires_at": None, "payment_status": "active",
            "suspended_at": None,
        })
        legacy_rows = self.listed(legacy_cursor, {"id": 3, "role": "бухгалтер", "companyId": 4})
        self.assertEqual([row["id"] for row in legacy_rows], [4])
        self.assertNotIn("7700000000", [row["inn"] for row in legacy_rows])

        account_cursor = ScopeCursor(catalog, account_rows=[
            {"company_id": 6, "platform_account_id": 8, "company_name": "ООО Филиал",
             "short_name": "Филиал", "company_active": True, "plan": "pro",
             "trial_until": None, "plan_expires_at": None, "payment_status": "active",
             "suspended_at": None},
            {"company_id": 4, "platform_account_id": 8, "company_name": "ООО Своя",
             "short_name": "Своя", "company_active": True, "plan": "pro",
             "trial_until": None, "plan_expires_at": None, "payment_status": "active",
             "suspended_at": None},
        ])
        account_rows = self.listed(account_cursor, {
            "id": 5, "role": "account_owner", "platformAccountId": 8,
        })
        self.assertEqual([row["id"] for row in account_rows], [4, 6])
        self.assertNotIn("7700000000", [row["inn"] for row in account_rows])

    def test_user_without_company_access_gets_an_empty_list(self):
        catalog = [
            {"id": 9, "name": "Чужая", "shortName": "Чужая", "inn": "7700000000",
             "logoUrl": "https://cdn.example/secret.png", "plan": "demo", "active": True},
        ]
        cursor = ScopeCursor(catalog)
        rows = self.listed(cursor, {"id": 8, "role": "кладовщик"})
        self.assertEqual(rows, [])
        self.assertFalse(any("logo_url" in sql for sql, _params in cursor.calls))


if __name__ == "__main__":
    unittest.main()
