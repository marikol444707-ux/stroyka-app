import unittest
from contextlib import contextmanager

from backend.features.company_documents.routes import register_company_documents_module
from backend.features.project_checklists.routes import register_project_checklists_module
from backend.features.project_stages.routes import register_project_stages_module


class FakeApp:
    def __init__(self):
        self.routes = {}

    def get(self, path):
        return self._register("GET", path)

    def post(self, path):
        return self._register("POST", path)

    def put(self, path):
        return self._register("PUT", path)

    def delete(self, path):
        return self._register("DELETE", path)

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
        return list(self.rows)

    def fetchone(self):
        return self.row

    def close(self):
        pass


class FakeConnection:
    def __init__(self, cursor):
        self._cursor = cursor
        self.committed = False
        self.closed = False

    def cursor(self, **_kwargs):
        return self._cursor

    def commit(self):
        self.committed = True

    def close(self):
        self.closed = True


def common_deps(cursor, access_calls=None):
    connection = FakeConnection(cursor)
    access_log = access_calls if access_calls is not None else []
    class StageScope:
        @contextmanager
        def transaction(self, user, request, roles, write=False):
            yield cursor, [{'companyId': 1, 'role': 'директор'}]
            if write:
                connection.commit()

        def visible(self, actors, roles):
            return 'p.company_id=%s AND p.name=ANY(%s)', [1, ['Объект']]

        def parent(self, cur, actor, data, roles):
            access_log.append(data['projectName'])
            return {'id': 7, 'companyId': 1, 'name': data['projectName']}

    return connection, {
        'record_scope': StageScope(),
        "get_db": lambda: connection,
        "get_current_user": lambda: {},
        "require_roles": lambda *roles: (lambda: None),
        "finance_roles": ("директор",),
        "read_roles": ("директор",),
        "write_roles": ("директор",),
        "resolve_work_company_context": lambda _cur, user, _requested, action, x_company_id=None, x_company_mode=None: {
            "mode": "company", "companyId": int(x_company_id or 1), "companyIds": [int(x_company_id or 1)],
            "role": "директор", "effectiveRole": "директор", "active": True, "companyActive": True,
            "assignedProjects": ["Объект"],
        },
        "effective_company_actors": lambda user, context: [{
            **user, "role": "директор", "companyId": context["companyId"],
            "active": True, "companyActive": True, "assignedProjects": ["Объект"],
        }],
        "company_id_scope_filter": lambda context, column="company_id": (f" AND {column}=%s", [context["companyId"]]),
        "can_see_all_company_data": lambda user: True,
        "user_project_names": lambda user: ["Объект"],
        "project_name_from_payload": lambda cur, data: data.get("projectName", "Объект"),
        "require_project_access": lambda user, project: access_log.append(project),
    }


class RegionRoutesTest(unittest.TestCase):
    def test_company_documents_hidden_from_non_finance(self):
        cursor = FakeCursor(rows=[(1, 2, "Устав", "устав", "/f.pdf", "", "Тест")])
        app = FakeApp()
        connection, deps = common_deps(cursor)
        deps['resolve_work_company_context'] = lambda *a, **kw: {'mode': 'company', 'companyId': 2}
        deps['effective_company_actors'] = lambda user, context: [{**user, 'companyId': 2}]
        register_company_documents_module(app, deps)
        with self.assertRaises(Exception) as denied:
            app.routes[("GET", "/company-documents")](current_user={"role": "мастер"})
        self.assertEqual(denied.exception.status_code, 403)
        self.assertEqual(cursor.calls, [])
        rows = app.routes[("GET", "/company-documents")](current_user={"role": "директор"})
        self.assertEqual(rows[0]["docType"], "устав")

    def test_stage_create_resolves_and_checks_project(self):
        calls = []
        cursor = FakeCursor(row=(4,))
        app = FakeApp()
        connection, deps = common_deps(cursor, calls)
        register_project_stages_module(app, deps)
        result = app.routes[("POST", "/project-stages")](
            {"projectName": "Объект", "name": "Черновая"}, current_user={}
        )
        self.assertEqual(result, {"id": 4, "ok": True})
        self.assertEqual(calls, ["Объект"])
        self.assertTrue(connection.committed)
        self.assertEqual(cursor.calls[0][1][:2], (7, 'Объект'))

    def test_stage_list_scopes_to_visible_projects(self):
        cursor = FakeCursor(rows=[])
        app = FakeApp()
        _conn, deps = common_deps(cursor)
        register_project_stages_module(app, deps)
        app.routes[("GET", "/project-stages")](current_user={})
        self.assertIn('JOIN projects p ON p.id=s.project_id', cursor.calls[0][0])
        self.assertIn('p.company_id=%s', cursor.calls[0][0])
        self.assertEqual(cursor.calls[0][1], (1, ['Объект']))

    def test_checklist_summaries_are_scoped_and_include_empty_lists(self):
        cursor = FakeCursor(rows=[
            (5, 12, "Склад", "Монтаж", "", "В работе", "", "", 1, 8, 1),
            (6, 12, "Склад", "Осмотр", "", "В работе", "", "", 1, 0, 0),
        ])
        _, deps = common_deps(cursor)
        app = FakeApp()
        register_project_checklists_module(app, deps)
        rows = app.routes[("GET", "/project-checklists")](
            current_user={"role": "директор"}, x_company_id="1", x_company_mode="company",
        )
        self.assertEqual([(r["itemCount"], r["checkedCount"]) for r in rows], [(8, 1), (0, 0)])
        self.assertEqual(len(cursor.calls), 1)
        sql, params = cursor.calls[0]
        self.assertIn("LEFT JOIN checklist_items", sql)
        self.assertIn("i.company_id=c.company_id", sql)
        self.assertIn("i.checklist_id=c.id", sql)
        self.assertEqual(params, (1,))

    def test_checklist_delete_cascades_items_first(self):
        calls = []
        cursor = FakeCursor(row=("Объект",))
        app = FakeApp()
        connection, deps = common_deps(cursor, calls)
        register_project_checklists_module(app, deps)
        result = app.routes[("DELETE", "/project-checklists/{id}")](
            id=9, _current_user={"role": "директор"}, x_company_id="1", x_company_mode="company",
        )
        self.assertEqual(result, {"ok": True})
        self.assertIn("company_id=%s", cursor.calls[0][0])
        self.assertIn("DELETE FROM checklist_items WHERE checklist_id=%s", cursor.calls[1][0])
        self.assertIn("DELETE FROM project_checklists WHERE id=%s", cursor.calls[2][0])
        self.assertTrue(connection.committed)

    def test_all_urls_registered(self):
        app = FakeApp()
        _conn, deps = common_deps(FakeCursor())
        register_company_documents_module(app, deps)
        register_project_stages_module(app, deps)
        register_project_checklists_module(app, deps)
        expected = [
            ("GET", "/company-documents"), ("POST", "/company-documents"), ("DELETE", "/company-documents/{id}"),
            ("GET", "/project-stages"), ("POST", "/project-stages"), ("PUT", "/project-stages/{id}"), ("DELETE", "/project-stages/{id}"),
            ("GET", "/project-checklists"), ("POST", "/project-checklists"), ("DELETE", "/project-checklists/{id}"),
        ]
        for key in expected:
            self.assertIn(key, app.routes)


if __name__ == "__main__":
    unittest.main()
