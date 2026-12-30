import unittest
from contextlib import contextmanager
from datetime import date, datetime, timezone
from types import SimpleNamespace

from fastapi import HTTPException

from backend.features.project_records.routes import register_project_records_module
from backend.features.project_records.owned_routes import register_owned_record_routes


class FakeApp:
    def __init__(self):
        self.routes = {}

    def _register(self, method, path):
        def decorator(handler):
            self.routes[(method, path)] = handler
            return handler
        return decorator

    def get(self, path):
        return self._register("GET", path)

    def post(self, path):
        return self._register("POST", path)

    def put(self, path):
        return self._register("PUT", path)

    def delete(self, path):
        return self._register("DELETE", path)


class FakeCursor:
    def __init__(self):
        self.calls = []

    def execute(self, sql, params=()):
        self.calls.append((" ".join(sql.split()), tuple(params)))

    def fetchall(self):
        return []

    def fetchone(self):
        return (1,)

    def close(self):
        pass


class FakeConnection:
    def __init__(self, cursor):
        self._cur = cursor

    def cursor(self):
        return self._cur

    def commit(self):
        pass

    def close(self):
        pass


def build_handler(visible_projects, selected_company_id=4, selected_role="директор"):
    cur = FakeCursor()
    conn = FakeConnection(cur)
    app = FakeApp()

    class Scope:
        @contextmanager
        def transaction(self, user, request, roles, **_kwargs):
            headers = request.headers if request else {}
            if headers.get('x-company-mode') == 'all_companies':
                raise HTTPException(400, 'Для документов выберите конкретную компанию')
            company_id = int(headers.get('x-company-id') or selected_company_id)
            yield cur, [{**user, 'companyId': company_id, 'role': selected_role}]

        def visible(self, actors, _roles):
            return 'p.company_id=%s', [actors[0]['companyId']]

    deps = {
        "get_db": lambda: conn,
        "require_roles": (lambda *roles: (lambda: None)),
        "require_project_access": lambda *args, **kwargs: None,
        "require_row_project_access": lambda *args, **kwargs: None,
        "visible_project_names": (lambda _user: visible_projects),
        "resolve_work_company_context": lambda *args, **kwargs: {},
        "effective_company_actors": lambda user, context: [user],
        "full_view_roles": ("директор",),
        "platform_staff_roles": ("system_owner",),
        "effective_company_user": lambda user, context: {
            **user,
            "companyId": context.get("companyId"),
            "company_id": context.get("companyId"),
            "role": context.get("effectiveRole") or user.get("role"),
        },
        "read_roles": (),
        "write_roles": (),
        "worker_execution_roles": (),
        "get_current_user": lambda: {},
        "record_scope": Scope(),
    }
    register_project_records_module(app, deps)
    return app.routes[("GET", "/project-documents")], cur


class ProjectDocumentsRouteTests(unittest.TestCase):
    def test_broad_project_documents_are_scoped_by_company(self):
        handler, cur = build_handler(None)
        handler(
            project_name=None,
            _current_user={"companyId": 99, "role": "директор"},
            request=SimpleNamespace(headers={'x-company-id':'4','x-company-mode':'company'}),
        )
        sql, params = cur.calls[0]
        self.assertIn("p.company_id=%s", sql)
        self.assertEqual(4, params[0])

    def test_all_companies_mode_is_rejected_for_project_documents(self):
        handler, cur = build_handler(None)
        with self.assertRaises(HTTPException) as error:
            handler(
                project_name=None,
                _current_user={"companyId": 4, "role": "директор"},
                request=SimpleNamespace(headers={'x-company-mode':'all_companies'}),
            )
        self.assertEqual(400, error.exception.status_code)
        self.assertEqual([], cur.calls)

    def test_named_project_document_is_scoped_by_company_even_with_same_name(self):
        handler, cur = build_handler(None)
        handler(
            project_name="Одинаковое имя",
            _current_user={"company_id": 99, "role": "директор"},
            request=SimpleNamespace(headers={'x-company-id':'7','x-company-mode':'company'}),
        )
        sql, params = cur.calls[0]
        self.assertIn("p.company_id=%s", sql)
        self.assertIn("p.name=%s", sql)
        self.assertEqual((7, "Одинаковое имя"), params[:2])


class ReviewHistoryTests(unittest.TestCase):
    def setup_history(self, owner=(4, 17), table=True, actor_role='прораб', mode='company'):
        class Cursor(FakeCursor):
            def fetchone(self):
                if 'FROM project_documents r' in self.calls[-1][0]:
                    return owner
                return ('project_document_reviews' if table else None,)

            def fetchall(self):
                return [(2, 3, 7, 'директор', 'return', 'Уточнить объём', 8,
                         date(2026,12,30), datetime(2026,12,26,5,0,tzinfo=timezone.utc), 'Тест Директор'),
                        (1, 2, 8, 'прораб', 'submit', '', None, None,
                         datetime(2026,12,25,5,0,tzinfo=timezone.utc), None)]

        cur = Cursor()
        app = FakeApp()

        class Scope:
            @contextmanager
            def transaction(self, user, request, roles, **kwargs):
                assert not kwargs.get('write')
                yield cur, [user] if user['role'] in roles else []

            def visible(self, actors, roles):
                return 'p.company_id=%s AND p.id=%s', [actors[0]['companyId'], 17]

        roles = ('директор', 'прораб', 'главный_инженер', 'сметчик', 'бухгалтер', 'заказчик', 'технадзор')
        register_owned_record_routes(app, {'read_roles': roles, 'write_roles': roles,
            'worker_execution_roles': (), 'get_current_user': lambda: {}, 'record_scope': Scope()})
        handler = app.routes[('GET', '/project-documents/{id}/review-history')]
        user = {'id':8,'role':actor_role,'companyId':4}
        request = SimpleNamespace(headers={'x-company-mode':mode})
        return lambda: handler(11, _current_user=user, request=request), cur

    def test_history_reads_recorded_decisions_and_exact_document_owner(self):
        run, cur = self.setup_history()
        result = run()
        self.assertEqual((result['companyId'], result['projectId'], result['documentId']), (4,17,11))
        self.assertTrue(result['available'])
        self.assertEqual([row['decision'] for row in result['events']], ['return','submit'])
        self.assertEqual(result['events'][0]['dueAt'], '2026-12-30')
        self.assertEqual(result['events'][0]['assigneeId'], 8)
        self.assertEqual(result['events'][0]['actorName'], 'Тест Директор')
        self.assertIsNone(result['events'][1]['actorName'])
        self.assertEqual(result['events'][0]['createdAt'], '2026-12-26T05:00:00+00:00')
        self.assertEqual(cur.calls[0][1], (11, 4, 17))
        self.assertEqual(cur.calls[-1][1], (4,17,11))
        self.assertTrue(all(sql.startswith('SELECT') for sql, _ in cur.calls))

    def test_history_names_follow_company_membership_without_losing_decisions(self):
        import sqlite3

        run, cur = self.setup_history()
        run()
        query, params = cur.calls[-1]
        db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE companies (id INTEGER PRIMARY KEY, platform_account_id INTEGER);
            CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, company_id INTEGER,
                                platform_account_id INTEGER, active BOOLEAN, deleted_at TEXT);
            CREATE TABLE user_company_roles (user_id INTEGER, company_id INTEGER,
                                             platform_account_id INTEGER, active BOOLEAN);
            CREATE TABLE project_document_reviews (
                id INTEGER PRIMARY KEY, company_id INTEGER, project_id INTEGER, document_id INTEGER,
                actor_id INTEGER, content_version INTEGER, actor_role TEXT, decision TEXT,
                reason TEXT, assignee_id INTEGER, due_at TEXT, created_at TEXT);
            INSERT INTO companies VALUES (4,10),(5,20);
            INSERT INTO users VALUES
                (1,'Legacy',4,10,TRUE,NULL), (2,'Member',6,10,TRUE,NULL),
                (3,'Other',5,20,TRUE,NULL), (4,'Inactive',4,10,TRUE,NULL),
                (5,'Former',4,10,TRUE,NULL), (6,'Deleted',4,10,TRUE,'2026-01-01'),
                (7,'Mismatch',4,10,TRUE,NULL), (8,'Disabled',4,10,FALSE,NULL);
            INSERT INTO user_company_roles VALUES
                (2,4,10,TRUE),(2,4,10,TRUE),(4,4,10,FALSE),(5,6,10,TRUE),(7,4,20,TRUE);
            INSERT INTO project_document_reviews (id,company_id,project_id,document_id,actor_id)
                SELECT id,4,17,11,id FROM users;
            INSERT INTO project_document_reviews (id,company_id,project_id,document_id,actor_id)
                VALUES (9,4,17,11,99),(10,5,17,11,3),(11,4,18,11,1),(12,4,17,12,2);
        """)
        rows = db.execute(query.replace('%s', '?'), params).fetchall()
        self.assertEqual([r[0] for r in rows], list(range(9, 0, -1)))
        self.assertEqual([r[-1] for r in rows], [None] * 7 + ['Member', 'Legacy'])

    def test_history_absent_table_is_not_false_empty_history(self):
        run, cur = self.setup_history(table=False)
        self.assertEqual(run(), {'available':False,'companyId':4,'projectId':17,'documentId':11,'events':[]})
        self.assertEqual(len(cur.calls), 2)

    def test_unavailable_document_or_role_does_not_read_history(self):
        for options, calls in [({'owner':None}, 1), ({'actor_role':'заказчик'},0),
                              ({'actor_role':'бухгалтер'},0), ({'mode':'all_companies'},0)]:
            run, cur = self.setup_history(**options)
            with self.assertRaises(HTTPException) as error:
                run()
            self.assertEqual(error.exception.status_code, 404)
            self.assertEqual(len(cur.calls), calls)

if __name__ == "__main__":
    unittest.main()
