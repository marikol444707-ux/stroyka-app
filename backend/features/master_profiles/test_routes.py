import unittest

from fastapi import HTTPException

from backend.features.master_profiles.routes import register_master_profiles_module


class FakeApp:
    def __init__(self):
        self.routes = {}

    def get(self, path):
        return self._register("GET", path)

    def post(self, path):
        return self._register("POST", path)

    def _register(self, method, path):
        def decorator(handler):
            self.routes[(method, path)] = handler
            return handler
        return decorator


class FakeCursor:
    def __init__(self, rows=(), row=None):
        self.rows = list(rows)
        self.row = row
        self.calls = []

    def execute(self, sql, params=()):
        self.calls.append((" ".join(sql.split()), tuple(params)))

    def fetchall(self):
        if self.calls and "FROM users u" in self.calls[-1][0]:
            return [{"id": 42, "projects": ["Объект"], "project": ""}]
        return list(self.rows)

    def fetchone(self):
        return self.row

    def __enter__(self):
        return self

    def __exit__(self, *args):
        pass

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


def build(cursor, projects=("Объект",)):
    app = FakeApp()
    connection = FakeConnection(cursor)
    register_master_profiles_module(app, {
        "get_db": lambda: connection,
        "resolve_work_company_context": lambda *args, **kwargs: {},
        "effective_company_actors": lambda user, context: [{**user, "companyId": 2, "assignedProjects": ["Объект"]}],
        "get_current_user": lambda: {},
        "finance_roles": ("директор", "бухгалтер"),
        "worker_execution_roles": ("мастер",),
        "user_project_names": lambda user: list(projects),
    })
    return app, connection


PROFILE = {"id": 1, "userId": 42, "fullName": "Мастер Тест", "passport": "1234",
           "inn": "5678", "contractType": "ГПХ", "bankAccount": "408", "bankName": "Банк",
           "phone": "+7", "specialization": "электрик", "ogrnip": "9", "kpp": "123",
           "ogrn": "456", "legalAddress": "Адрес", "bankBik": "044", "bankCorr": "301",
           "signatoryName": "Иванов", "signatoryPosition": "Директор", "signatoryBasis": "Устава",
           "profileCompleted": True}


class MasterProfilesRoutesTest(unittest.TestCase):
    def test_registers_same_urls(self):
        app, _conn = build(FakeCursor())
        for key in [("GET", "/master-profiles"), ("GET", "/master-profile/{user_id}"), ("POST", "/master-profile")]:
            self.assertIn(key, app.routes)

    def test_foreman_list_hides_sensitive_fields(self):
        app, _conn = build(FakeCursor(rows=[dict(PROFILE)]))
        rows = app.routes[("GET", "/master-profiles")](current_user={"id": 1, "role": "прораб"})
        self.assertEqual(rows[0]["fullName"], "Мастер Тест")
        for hidden in ("passport", "inn", "bankAccount", "bankName", "ogrnip", "kpp", "ogrn",
                       "legalAddress", "bankBik", "bankCorr", "signatoryName", "signatoryPosition",
                       "signatoryBasis"):
            self.assertNotIn(hidden, rows[0])

    def test_finance_list_keeps_all_fields(self):
        app, _conn = build(FakeCursor(rows=[dict(PROFILE)]))
        rows = app.routes[("GET", "/master-profiles")](current_user={"id": 1, "role": "директор"})
        self.assertEqual(rows[0]["passport"], "••••")
        self.assertEqual(rows[0]["inn"], "••")
        self.assertEqual(rows[0]["bankAccount"], "••")
        self.assertEqual(rows[0]["bankName"], "Банк")

    def test_reveal_requires_reason_and_full_access(self):
        audits = []
        connections = []

        def checkout():
            connections.append(FakeConnection(FakeCursor(row=dict(PROFILE))))
            return connections[-1]

        from backend.features.master_profiles.routes import register_master_profiles_module
        fresh = FakeApp()
        register_master_profiles_module(fresh, {
            "get_db": checkout,
            "resolve_work_company_context": lambda *args, **kwargs: {"companyId": 2},
            "effective_company_actors": lambda user, context: [{**user, "companyId": 2, "assignedProjects": ["Объект"]}],
            "get_current_user": lambda: {},
            "finance_roles": ("директор", "бухгалтер"),
            "worker_execution_roles": ("мастер",),
            "user_project_names": lambda user: ["Объект"],
            "log_audit": lambda *args, **kwargs: audits.append((args, kwargs, connections[-1].closed)),
        })
        hidden = fresh.routes[("GET", "/master-profile/{user_id}/reveal")]
        with self.assertRaises(HTTPException) as missing:
            hidden(user_id=42, reason="", current_user={"id": 1, "role": "директор", "name": "Директор"})
        self.assertEqual(missing.exception.status_code, 400)
        with self.assertRaises(HTTPException) as forbidden:
            hidden(user_id=42, reason="смотрю чужое", current_user={"id": 1, "role": "прораб", "name": "Прораб"})
        self.assertEqual(forbidden.exception.status_code, 403)
        opened = hidden(
            user_id=42, reason="проверка договора", purpose="contract",
            current_user={"id": 1, "role": "директор", "name": "Директор"},
        )
        self.assertEqual(opened["passport"], "1234")
        self.assertTrue(audits[0][2])
        self.assertEqual(audits[0][0][2], "pd_contract")
        self.assertNotIn("1234", audits[0][0][5])

    def test_model_accepts_complete_legal_entity_requisites(self):
        from backend.features.master_profiles.routes import MasterProfileModel
        row = MasterProfileModel(userId=42, fullName="ООО Исполнитель", inn="1234567890",
            contractType="ООО", bankAccount="407", bankName="Банк", kpp="123456789",
            ogrn="1234567890123", legalAddress="Ставрополь", bankBik="044525000",
            bankCorr="30101810000000000000", signatoryName="Иванов И.И.",
            signatoryPosition="Директор", signatoryBasis="Устава")
        self.assertEqual(row.signatoryName, "Иванов И.И.")

    def test_unknown_role_list_is_limited_to_self(self):
        cursor = FakeCursor()
        app, _conn = build(cursor)
        rows = app.routes[("GET", "/master-profiles")](current_user={"id": 1, "role": "заказчик"})
        self.assertEqual(rows, [])
        self.assertEqual(cursor.calls[-1][1], ([1],))

    def test_profile_detail_forbidden_for_stranger(self):
        app, _conn = build(FakeCursor())
        with self.assertRaises(HTTPException) as ctx:
            app.routes[("GET", "/master-profile/{user_id}")](user_id=42, current_user={"id": 1, "role": "мастер"})
        self.assertEqual(ctx.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main()
