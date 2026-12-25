import unittest
from contextlib import contextmanager

from fastapi import HTTPException

from backend.features.prescriptions.routes import register_prescriptions_module
from backend.features.supervisor_acts.routes import register_supervisor_acts_module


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


class FakeConnection:
    def __init__(self, cursor):
        self._cursor = cursor
        self.committed = False

    def cursor(self, **_kwargs):
        return self._cursor

    def commit(self):
        self.committed = True

    def close(self):
        self.closed = True


class TestRecordScope:
    def __init__(self, connection):
        self.connection = connection

    @contextmanager
    def transaction(self, user, request, roles, write=False):
        yield self.connection._cursor, [dict(user, id=user.get('id', 1))]
        if write:
            self.connection.commit()

    def visible(self, actors, roles):
        return "p.company_id=%s AND p.name=ANY(%s)", [1,["Объект"]]

    def parent(self, cur, actor, data, roles):
        return {'id':1, 'companyId':1, 'name':data['projectName']}

    def record(self, cur, actor, table, record_id, roles):
        return (1,1,1)


def deps_for(cursor, visible=None):
    connection = FakeConnection(cursor)
    return connection, {
        "get_db": lambda: connection,
        "get_current_user": lambda: {},
        "record_scope": TestRecordScope(connection),
        "require_roles": lambda *roles: (lambda: None),
        "read_roles": ("директор",),
        "write_roles": ("директор",),
        "worker_execution_roles": ("мастер",),
        "visible_project_names": lambda user: visible,
        "require_project_access": lambda user, project: None,
        "require_row_project_access": lambda cur, table, row_id, user, col: None,
    }


class PrescriptionsAndSupervisorActsTest(unittest.TestCase):
    def test_all_urls_registered(self):
        app = FakeApp()
        _conn, deps = deps_for(FakeCursor())
        register_prescriptions_module(app, deps)
        register_supervisor_acts_module(app, deps)
        for key in [("GET", "/prescriptions"), ("POST", "/prescriptions"),
                    ("PUT", "/prescriptions/{id}"), ("DELETE", "/prescriptions/{id}"),
                    ("GET", "/supervisor-acts"), ("POST", "/supervisor-acts"),
                    ("PUT", "/supervisor-acts/{id}"), ("DELETE", "/supervisor-acts/{id}")]:
            self.assertIn(key, app.routes)

    def test_customer_creation_stamps_own_identity(self):
        cursor = FakeCursor(fetchone_results=[(4,)])
        app = FakeApp()
        _conn, deps = deps_for(cursor)
        register_prescriptions_module(app, deps)
        app.routes[("POST", "/prescriptions")](
            {"projectName": "Объект", "violation":"Замечание", "issuedBy": "Чужой", "issuedByRole": "Прораб", "status":"Закрыто", "responsible":"Чужой"},
            current_user={"name": "Клиент Тест", "role": "заказчик"},
        )
        sql, params = cursor.calls[0]
        self.assertEqual(params[2], "Клиент Тест")
        self.assertEqual(params[3], "Заказчик")
        self.assertEqual(params[7], "Открыто")
        self.assertEqual(params[6], "")
        self.assertEqual(params[-3:], (1,1,1))

    def test_worker_can_only_send_to_review(self):
        cursor = FakeCursor(fetchone_results=[('Открыто','Test','','стройконтроль')])
        app = FakeApp()
        _conn, deps = deps_for(cursor)
        register_prescriptions_module(app, deps)
        with self.assertRaises(HTTPException) as ctx:
            app.routes[("PUT", "/prescriptions/{id}")](
                id=3, data={"status": "Закрыто"}, current_user={"role": "мастер"}
            )
        self.assertEqual(ctx.exception.status_code, 403)
        ok = app.routes[("PUT", "/prescriptions/{id}")](
            id=3, data={"status": "На проверке","fixNotes":"Проверено"}, current_user={"role": "мастер"}
        )
        self.assertEqual(ok, {"ok": True})

    def test_prescription_delete_is_soft(self):
        cursor = FakeCursor()
        app = FakeApp()
        connection, deps = deps_for(cursor)
        register_prescriptions_module(app, deps)
        result = app.routes[("DELETE", "/prescriptions/{id}")](id=3, current_user={"role":"директор"})
        self.assertEqual(result, {"ok": True})
        self.assertIn("SET status='Аннулировано'", cursor.calls[0][0])
        self.assertTrue(connection.committed)

    def test_supervisor_review_requires_the_displayed_revision(self):
        cursor = FakeCursor(fetchone_results=[(2,)])
        app = FakeApp()
        register_supervisor_acts_module(app, deps_for(cursor)[1])
        put = app.routes[("PUT", "/supervisor-acts/{id}")]
        with self.assertRaises(HTTPException) as missing:
            put(5, {"reviewDecision": "accepted"}, {"role": "технадзор", "name": "Надзор"})
        self.assertEqual(missing.exception.status_code, 422)
        with self.assertRaises(HTTPException) as stale:
            put(5, {"reviewDecision": "accepted", "contentRevision": 1}, {"role": "технадзор", "name": "Надзор"})
        self.assertEqual(stale.exception.status_code, 409)
        cursor.fetchone_results = [(2,)]
        result = put(5, {"reviewDecision": "accepted", "contentRevision": 2}, {"role": "технадзор", "name": "Надзор"})
        self.assertEqual(result, {"ok": True})
        self.assertIn("reviewed_revision=%s", cursor.calls[-1][0])
        self.assertEqual(cursor.calls[-1][1][2], 2)

    def test_supervisor_act_update_maps_only_known_fields(self):
        cursor = FakeCursor()
        app = FakeApp()
        connection, deps = deps_for(cursor)
        register_supervisor_acts_module(app, deps)
        result = app.routes[("PUT", "/supervisor-acts/{id}")](
            id=5, data={"status": "Закрыт", "hack": "x"}, current_user={}
        )
        self.assertEqual(result, {"ok": True})
        sql, vals = cursor.calls[0]
        self.assertIn("SET status=%s", sql)
        self.assertEqual(vals[0], "Закрыт")
        self.assertEqual(vals[-3], 5)

    def test_supervisor_act_autonumbers_when_missing(self):
        cursor = FakeCursor(fetchone_results=[(6,)])
        app = FakeApp()
        _conn, deps = deps_for(cursor)
        register_supervisor_acts_module(app, deps)
        app.routes[("POST", "/supervisor-acts")](
            {"projectName": "Объект"}, current_user={}
        )
        sql, params = cursor.calls[0]
        self.assertTrue(str(params[1]).startswith("САО-"))


if __name__ == "__main__":
    unittest.main()

class ReviewTests(unittest.TestCase):
    def test_review_is_independent(self):
        for role,status,old in [('прораб','Закрыто','На проверке'),('стройконтроль','Закрыто','На проверке'),
                                ('стройконтроль','В работе','На проверке'),('прораб','На проверке','Открыто')]:
            with self.subTest(role=role,status=status):
                cur=FakeCursor(fetchone_results=[(old,'Test','','стройконтроль'),(3,)])
                app=FakeApp()
                register_prescriptions_module(app,deps_for(cur)[1])
                put=app.routes['PUT','/prescriptions/{id}']
                if role=='прораб' and status=='Закрыто':
                    with self.assertRaises(HTTPException) as err:
                        put(3,{'status':status},{'id':2,'role':role})
                    self.assertEqual(err.exception.status_code,403)
                else:
                    put(3,{'status':status,'comment':'Ответ','fixNotes':'Ответ'},{'id':2,'role':role})
                    self.assertTrue(any(status in params for _,params in cur.calls))
                    if status=='На проверке':
                        self.assertTrue(any('INSERT INTO ai_tasks' in sql and 'стройконтроль' in params for sql,params in cur.calls))
