import unittest
from types import SimpleNamespace

from psycopg2.errors import UniqueViolation

from fastapi import HTTPException

from backend.features.projects.routes import ProjectModel, register_projects_module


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


class ProjectWriteConflict(UniqueViolation):
    def __init__(self, constraint):
        super().__init__('duplicate key')
        self.constraint = constraint

    @property
    def diag(self):
        return SimpleNamespace(constraint_name=self.constraint)


class ConflictCursor(FakeCursor):
    def __init__(self, prefix, constraint, **kwargs):
        super().__init__(**kwargs)
        self.prefix = prefix
        self.constraint = constraint

    def execute(self, sql, params=()):
        super().execute(sql, params)
        if sql.startswith(self.prefix):
            raise ProjectWriteConflict(self.constraint)


class FakeConnection:
    def __init__(self, cursor):
        self._cursor = cursor
        self.committed = False
        self.rolled_back = False

    def cursor(self, **_kwargs):
        return self._cursor

    def commit(self):
        self.committed = True

    def rollback(self):
        self.rolled_back = True

    def close(self):
        self.closed = True


def build(cursor, actors=None, audit_calls=None):
    app = FakeApp()
    connection = FakeConnection(cursor)
    audit_log = audit_calls if audit_calls is not None else []
    actor_list = actors if actors is not None else [{"companyId": 3, "role": "директор", "name": "Тест"}]
    register_projects_module(app, {
        "get_db": lambda: connection,
        "get_current_user": lambda: {},
        "require_roles": lambda *roles: (lambda: None),
        "leadership_roles": ("директор",),
        "project_card_write_roles": ("директор",),
        "worker_execution_roles": ("мастер",),
        "project_public_select": 'COALESCE(public_show_on_site,false) as "publicShowOnSite"',
        "project_access_helpers": lambda: (
            lambda actors, roles: ("p.company_id=%s", [3]),
            lambda actor, company_id: None,
            lambda actors, roles: actor_list[0],
        ),
        "resolve_work_company_context": lambda cur, user, claimed, mode, **kw: {"mode": "company", "companyId": 3},
        "effective_company_actors": lambda user, ctx: list(actor_list),
        "require_project_access": lambda user, project: None,
        "log_audit": lambda **kw: audit_log.append(kw),
    })
    return app, connection


ROW = {"id": 1, "companyId": 3, "name": "Объект", "clientId": 7, "client": "Клиент", "status": "В работе",
       "budget": 1000000, "deadline": "", "progress": 40, "tasks": [], "pricelistId": 5,
       "floors": 2, "liters": "", "warrantyStartDate": "2026-01-01", "warrantyEndDate": "2027-01-01",
       "warrantyContact": "+7", "archived": False, "archivedAt": None, "publicShowOnSite": False}


class ProjectsRoutesTest(unittest.TestCase):
    def test_buyer_project_omits_budget_without_hiding_directors_budget(self):
        app, _ = build(FakeCursor(rows=[dict(ROW), dict(ROW, id=2, companyId=4)]), actors=[
            {'companyId': 3, 'role': 'снабженец'}, {'companyId': 4, 'role': 'директор'}])
        buyer, director = app.routes[('GET', '/projects')](current_user={})
        self.assertNotIn('budget', buyer)
        self.assertNotIn('estimateSummary', buyer)
        self.assertEqual(director['budget'], 1000000)

    def test_customer_card_contains_only_customer_fields(self):
        row = {**ROW, 'futurePrivateField': 'secret'}
        app, _conn = build(FakeCursor(rows=[row]), actors=[{'companyId': 3, 'role': 'заказчик'}])
        result = app.routes[('GET', '/projects')](current_user={})[0]
        for key in ('tasks', 'pricelistId', 'publicShowOnSite', 'futurePrivateField', 'archivedAt'):
            self.assertNotIn(key, result)
        for key in ('id', 'companyId', 'name', 'status', 'budget', 'deadline', 'progress',
                    'warrantyStartDate', 'warrantyEndDate', 'warrantyContact'):
            self.assertEqual(result[key], row[key])

    def test_all_urls_registered(self):
        app, _conn = build(FakeCursor())
        for key in [("GET", "/projects"), ("POST", "/projects"),
                    ("PUT", "/projects/{id}"), ("GET", "/projects/{id}/closure-check"),
                    ("POST", "/projects/{id}/archive"), ("DELETE", "/projects/{id}")]:
            self.assertIn(key, app.routes)

    def test_worker_sees_no_budget_or_warranty(self):
        cursor = FakeCursor(rows=[dict(ROW)])
        app, _conn = build(cursor, actors=[{"companyId": 3, "role": "мастер"}])
        result = app.routes[("GET", "/projects")](
            x_company_id="3", x_company_mode="company", current_user={"role": "мастер"}
        )
        self.assertEqual(result[0]["budget"], 0)
        self.assertIsNone(result[0]["pricelistId"])
        self.assertEqual(result[0]["warrantyContact"], "")

    def test_director_sees_full_card(self):
        cursor = FakeCursor(rows=[dict(ROW)])
        app, _conn = build(cursor)
        result = app.routes[("GET", "/projects")](
            x_company_id="3", x_company_mode="company", current_user={"role": "директор"}
        )
        self.assertEqual(result[0]["budget"], 1000000)

    def test_archive_via_update_is_forbidden(self):
        app, _conn = build(FakeCursor())
        for payload in ({"archived": True}, {"status": "Завершён"}):
            with self.assertRaises(HTTPException) as ctx:
                app.routes[("PUT", "/projects/{id}")](
                    id=1, data=dict(payload), x_company_id="3", x_company_mode="company", current_user={}
                )
            self.assertEqual(ctx.exception.status_code, 403)

    def test_created_project_invalidates_only_own_cached_names(self):
        from .access_cache import project_names_cache
        token = project_names_cache.set({3: frozenset(), 8: frozenset({"Другой"})})
        try:
            cursor = FakeCursor(fetchone_results=[{"max_projects":None,"max_users":None},dict(ROW)])
            app, _ = build(cursor)
            app.routes[("POST", "/projects")](
                ProjectModel(name="Объект"), x_company_id="3", x_company_mode="company", current_user={}
            )
            self.assertEqual(project_names_cache.get(), {8: frozenset({"Другой"})})
        finally:
            project_names_cache.reset(token)

    def test_create_binds_actor_company_and_audits(self):
        audit = []
        cursor = FakeCursor(fetchone_results=[{"max_projects":None,"max_users":None},dict(ROW)])
        app, connection = build(cursor, audit_calls=audit)
        result = app.routes[("POST", "/projects")](
            ProjectModel(name="Объект"), x_company_id="3", x_company_mode="company", current_user={}
        )
        self.assertEqual(result["companyId"], 3)
        insert = next(call for call in cursor.calls if "INSERT INTO projects" in call[0])
        self.assertEqual(insert[1][0], 3)
        self.assertIn("address", insert[0])
        self.assertEqual(insert[1][-1], "")
        self.assertEqual(audit[0]["entity_type"], "project")
        self.assertTrue(connection.committed)

    def test_duplicate_project_create_returns_conflict_and_no_audit(self):
        audit = []
        cursor = ConflictCursor("INSERT INTO projects", "projects_company_name_unique",
                                fetchone_results=[{"max_projects": None, "max_users": None}])
        app, connection = build(cursor, audit_calls=audit)
        with self.assertRaises(HTTPException) as raised:
            app.routes[("POST", "/projects")](
                ProjectModel(name="Объект"), x_company_id="3", x_company_mode="company", current_user={}
            )
        self.assertEqual(raised.exception.status_code, 409)
        self.assertIn("Введите другое название", raised.exception.detail)
        self.assertTrue(connection.rolled_back)
        self.assertTrue(connection.closed)
        self.assertFalse(connection.committed)
        self.assertEqual(audit, [])

    def test_duplicate_rename_rolls_back_journal_changes_and_no_audit(self):
        audit = []
        cursor = ConflictCursor("UPDATE projects SET", "projects_company_name_unique",
                                fetchone_results=[{"company_id": 3, "name": "Старое"}, {"same_name_count": 1}])
        app, connection = build(cursor, audit_calls=audit)
        with self.assertRaises(HTTPException) as raised:
            app.routes[("PUT", "/projects/{id}")](
                id=1, data={"name": "Объект"},
                x_company_id="3", x_company_mode="company", current_user={}
            )
        self.assertEqual(raised.exception.status_code, 409)
        self.assertTrue(any("UPDATE work_journal" in sql for sql, _ in cursor.calls))
        self.assertTrue(connection.rolled_back)
        self.assertTrue(connection.closed)
        self.assertFalse(connection.committed)
        self.assertEqual(audit, [])

    def test_unrelated_unique_conflict_is_not_reported_as_duplicate_project_name(self):
        cursor = ConflictCursor("INSERT INTO projects", "another_unique_index",
                                fetchone_results=[{"max_projects": None, "max_users": None}])
        app, connection = build(cursor)
        with self.assertRaises(ProjectWriteConflict):
            app.routes[("POST", "/projects")](
                ProjectModel(name="Объект"), x_company_id="3", x_company_mode="company", current_user={}
            )
        self.assertTrue(connection.rolled_back)
        self.assertFalse(connection.committed)

    def test_create_resolves_exact_customer_inside_actor_company(self):
        audit = []
        cursor = FakeCursor(fetchone_results=[
            {"max_projects": None, "max_users": None},
            {"id": 7, "name": "ООО Точный заказчик"},
            dict(ROW, client="ООО Точный заказчик"),
        ])
        app, connection = build(cursor, audit_calls=audit)
        result = app.routes[("POST", "/projects")](
            ProjectModel(name="Объект", client="Подменённое имя", clientId=7),
            x_company_id="3", x_company_mode="company", current_user={},
        )
        lookup = next(call for call in cursor.calls if "FROM clients" in call[0])
        self.assertEqual(lookup[1], (7, 3))
        insert = next(call for call in cursor.calls if "INSERT INTO projects" in call[0])
        self.assertIn("client_id", insert[0])
        self.assertEqual(insert[1][1], 7)
        self.assertEqual(insert[1][3], "ООО Точный заказчик")
        self.assertEqual(result["clientId"], 7)
        self.assertTrue(connection.committed)

    def test_create_rejects_customer_from_another_company(self):
        cursor = FakeCursor(fetchone_results=[
            {"max_projects": None, "max_users": None},
            None,
        ])
        app, connection = build(cursor)
        with self.assertRaises(HTTPException) as raised:
            app.routes[("POST", "/projects")](
                ProjectModel(name="Объект", clientId=99),
                x_company_id="3", x_company_mode="company", current_user={},
            )
        self.assertEqual(raised.exception.status_code, 404)
        self.assertFalse(connection.committed)

    def test_archived_project_rejects_stale_card_edits(self):
        for archived, status in ((True, "В работе"), (False, "Завершён"), (False, "Архив")):
            with self.subTest(archived=archived, status=status):
                cursor = FakeCursor(fetchone_results=[{
                    "company_id": 3, "name": "Объект", "archived": archived, "status": status,
                }])
                app, connection = build(cursor)
                with self.assertRaises(HTTPException) as raised:
                    app.routes[("PUT", "/projects/{id}")](
                        id=1, data={"name": "Перезапись", "budget": 1, "archived": False},
                        x_company_id="3", x_company_mode="company", current_user={},
                    )
                self.assertEqual(raised.exception.status_code, 409)
                self.assertFalse(connection.committed)
                self.assertTrue(connection.closed)
                self.assertFalse(any("UPDATE " in q for q, args in cursor.calls))

    def test_update_replaces_customer_name_from_exact_selected_card(self):
        cursor = FakeCursor(fetchone_results=[
            {"company_id": 3, "name": "Объект"},
            {"id": 8, "name": "ООО Новый заказчик"},
            {"id": 1, "companyId": 3, "name": "Объект", "archived": False},
        ])
        app, connection = build(cursor)
        result = app.routes[("PUT", "/projects/{id}")](
            id=1, data={"clientId": 8, "client": "Подмена"},
            x_company_id="3", x_company_mode="company", current_user={},
        )
        self.assertEqual(result, {"ok": True})
        lookup = next(call for call in cursor.calls if "FROM clients" in call[0])
        self.assertEqual(lookup[1], (8, 3))
        update = next(call for call in cursor.calls if "UPDATE projects SET" in call[0])
        self.assertIn("client_id=%s", update[0])
        self.assertIn("client=%s", update[0])
        self.assertEqual(update[1][:2], (8, "ООО Новый заказчик"))
        self.assertTrue(connection.committed)

    def test_rename_keeps_journal_on_the_object_before_the_name_changes(self):
        cursor = FakeCursor(fetchone_results=[
            {"company_id": 3, "name": "Старое"},
            {"same_name_count": 1},
            {"id": 1, "companyId": 3, "name": "Новое", "archived": False},
        ])
        app, connection = build(cursor)
        result = app.routes[("PUT", "/projects/{id}")](
            id=1, data={"name": "Новое"},
            x_company_id="3", x_company_mode="company", current_user={},
        )
        self.assertEqual(result, {"ok": True})
        journal_updates = [call for call in cursor.calls if "UPDATE work_journal" in call[0]]
        self.assertEqual(len(journal_updates), 2)
        self.assertIn("project_id IS NULL", journal_updates[0][0])
        self.assertEqual(journal_updates[0][1], ("Новое", 1, 3, "Старое"))
        self.assertEqual(journal_updates[1][1], ("Новое", 3, 1, "Новое"))
        project_update = next(i for i, call in enumerate(cursor.calls) if "UPDATE projects SET" in call[0])
        self.assertLess(cursor.calls.index(journal_updates[0]), project_update)
        self.assertTrue(connection.committed)

    def test_delete_is_disabled(self):
        app, _conn = build(FakeCursor())
        with self.assertRaises(HTTPException) as ctx:
            app.routes[("DELETE", "/projects/{id}")](id=1, current_user={})
        self.assertEqual(ctx.exception.status_code, 405)

    def test_director_can_archive_with_warnings_without_deleting_data(self):
        cursor = FakeCursor(fetchone_results=[
            {"id": 1, "company_id": 3, "name": "Объект"},
            {"count": 2}, {"count": 1}, {"count": 0}, {"count": 4},
        ])
        audit = []
        app, connection = build(cursor, audit_calls=audit)

        result = app.routes[("POST", "/projects/{id}/archive")](
            id=1, x_company_id="3", x_company_mode="company", current_user={}
        )

        self.assertTrue(result["ok"])
        self.assertTrue(result["archived"])
        self.assertEqual(result["warnings"], [
            {"code": "stock", "label": "На объекте остались материалы", "count": 2},
            {"code": "supply", "label": "Есть незакрытые заявки снабжения", "count": 1},
            {"code": "tasks", "label": "Есть открытые задачи", "count": 4},
        ])
        self.assertTrue(connection.committed)
        self.assertTrue(any("UPDATE projects SET archived=TRUE" in sql for sql, _params in cursor.calls))
        self.assertFalse(any("DELETE" in sql for sql, _params in cursor.calls))
        self.assertEqual(audit[0]["action"], "archive")

    def test_archive_is_director_only(self):
        cursor = FakeCursor(fetchone_results=[{"id": 1, "company_id": 3, "name": "Объект"}])
        app, _connection = build(cursor, actors=[{"companyId": 3, "role": "зам_директора"}])

        with self.assertRaises(HTTPException) as ctx:
            app.routes[("GET", "/projects/{id}/closure-check")](
                id=1, x_company_id="3", x_company_mode="company", current_user={}
            )

        self.assertEqual(ctx.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main()
