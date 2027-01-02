import unittest

from fastapi import HTTPException

from backend.features.interim_acts.routes import InterimActModel, register_interim_acts_module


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
    def __init__(self, rows=(), fetchone_results=(), staff_links=None):
        self.rows = list(rows)
        self.fetchone_results = list(fetchone_results)
        self.staff_links = list(staff_links if staff_links is not None else ({"user_id": 1672},))
        self.calls = []

    def execute(self, sql, params=()):
        if "pg_advisory_xact_lock" in sql: return
        self.tool_query = "tool_deduction_allocations" in sql
        self.retention_query = sql.startswith('SELECT retention_amount FROM interim_acts')
        self.project_query = sql.startswith('SELECT id FROM projects WHERE company_id=')
        self.staff_query = sql.startswith('SELECT id, name FROM staff WHERE id=')
        self.staff_link_query = 'FROM user_company_roles' in sql and 'staff_id=%s' in sql
        self.owner_query = sql.startswith('SELECT id FROM interim_acts WHERE id=%s AND company_id=')
        self.advance_query = "sum(amount)" in sql and "performer_advance_allocations" in sql
        self.calls.append((" ".join(sql.split()), tuple(params)))

    def fetchall(self):
        if getattr(self,"project_query",False): return [{"id":1}]
        if getattr(self,"staff_link_query",False): return list(self.staff_links)
        return list(self.rows)

    def fetchone(self):
        if getattr(self,"tool_query",False): return (0,) if "sum(" in self.calls[-1][0] else None
        if getattr(self,"retention_query",False): return (0,)
        if getattr(self, "staff_query",False): return (7, "Канонический мастер")
        if getattr(self,"owner_query",False): return (7,)
        if getattr(self, "advance_query", False): return (0,)
        return self.fetchone_results.pop(0) if self.fetchone_results else None

    def close(self):
        pass


class FakeConnection:
    def __init__(self, cursor):
        self._cursor = cursor
        self.committed = False
        self.rolled_back = False
        self.autocommit = True
        self.closed = False

    def cursor(self, **_kwargs):
        return self._cursor

    def commit(self):
        self.committed = True

    def rollback(self):
        self.rolled_back = True

    def close(self):
        self.closed = True


def build(cursor, confirmed_total=1000.0, audit_calls=None, actor=None, contract_roles=None, worker_roles=None, package_filter=None):
    app = FakeApp()
    connection = FakeConnection(cursor)
    audit_log = audit_calls if audit_calls is not None else []
    register_interim_acts_module(app, {
        "get_db": lambda: connection,
        "resolve_work_company_context": lambda *a,**kw:{"mode":"company","companyId":3},
        "effective_company_actors": lambda *a: [actor or {"role":"директор","name":"Тест","companyId":3}],
        "get_current_user": lambda: {},
        "require_roles": lambda *roles: (lambda: None),
        "contract_roles": contract_roles or ("директор", "мастер"),
        "finance_roles": ("директор",),
        "delete_roles": ("директор",),
        "worker_execution_roles": worker_roles or ("мастер",),
        "visible_project_names": lambda user: None,
        "package_access_filter": package_filter or (lambda user: ("", [])),
        "require_project_access": lambda user, project: None,
        "has_package_access": lambda user, pkg: True,
        "require_row_project_access": lambda cur, table, row_id, user, col: None,
        "confirmed_execution_total_for_act": lambda cur, mid, mn, pr, wp, ps, pe, company_id: confirmed_total,
        "resolve_project_payment_actor": lambda cur, user, project, pkg, **kw: (3, {"name": "Тест", "role": "директор"}),
        "daily_work_act_source_type": "daily_work",
        "interim_act_locked_statuses": ("Подписан", "Оплачен", "Частично оплачен"),
        "log_audit": lambda *args: audit_log.append(args),
    })
    return app, connection


def act_model(**over):
    base = dict(masterId=5, masterName="Мастер", project="Объект",
                periodStart="2026-07-01", periodEnd="2026-07-28",
                totalAmount=500, workJournalIds=[11, 12])
    base.update(over)
    return InterimActModel(**base)


class InterimActsRoutesTest(unittest.TestCase):
    def test_brigadier_sees_own_acts_and_not_an_empty_package_gate(self):
        cursor = FakeCursor(rows=[{
            "id": 3, "totalAmount": 256.68, "paidAmount": 0, "advanceAmount": 0,
            "retentionAmount": 0, "retentionReleased": 0, "toolDeductionAmount": 0,
            "masterId": 25, "masterName": "Бригадир",
        }])
        app, _conn = build(
            cursor,
            actor={"role": "бригадир", "name": "Бригадир", "companyId": 3, "id": 8, "staffId": 25},
            contract_roles=("директор", "бригадир"),
            worker_roles=("бригадир",),
            package_filter=lambda user: (" AND FALSE", []),
        )
        result = app.routes[("GET", "/interim-acts")]()
        sql, params = cursor.calls[-1]
        self.assertNotIn("FALSE", sql)
        self.assertIn("source_type=%s AND master_id=%s", sql)
        self.assertEqual(tuple(params[-4:]), ("daily_work", 8, "daily_work", 25))
        self.assertNotIn("lower(btrim(master_name))", sql)
        self.assertEqual(params.count(8), 1)
        self.assertNotIn("Бригадир", params)
        self.assertNotIn(4, params)
        self.assertEqual(result[0]["id"], 3)

    def test_registers_same_urls(self):
        app, _conn = build(FakeCursor())
        for key in [("GET", "/interim-acts"), ("POST", "/interim-acts"), ("PUT", "/interim-acts/{id}"),
                    ("POST", "/interim-acts/{id}/pay"), ("DELETE", "/interim-acts/{id}")]:
            self.assertIn(key, app.routes)

    def test_namesake_project_ceiling_is_scoped_by_company(self):
        from ..work_journal.helpers import _confirmed_execution_total_for_act
        cursor = FakeCursor()
        _confirmed_execution_total_for_act(cursor, 1, "Worker", "Shared", "", "2026-01-01", "2026-01-02", 7)
        self.assertEqual(len(cursor.calls), 2)
        self.assertIn("link.company_id=work_journal.company_id", cursor.calls[0][0])
        self.assertIn("link.user_id=work_journal.master_id", cursor.calls[0][0])
        self.assertIn("COUNT(DISTINCT link.staff_id)=1", cursor.calls[0][0])
        self.assertNotIn("user_company_roles", cursor.calls[1][0])
        for sql, args in cursor.calls:
            self.assertIn("company_id=%s", sql)
            self.assertIn(7, args)
        self.assertNotIn("lower(trim(coalesce(master_name", cursor.calls[0][0].lower())
        self.assertIn("COUNT(DISTINCT link.staff_id)", cursor.calls[0][0])
        self.assertIn("master_id=%s", cursor.calls[1][0])

    def test_create_rejects_amount_above_confirmed_work(self):
        app, _conn = build(FakeCursor(), confirmed_total=100.0)
        with self.assertRaises(HTTPException) as ctx:
            app.routes[("POST", "/interim-acts")](act_model(totalAmount=500), _current_user={"role": "директор"})
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertIn("100.00", ctx.exception.detail)

    def test_create_requires_exact_journal_match(self):
        cursor = FakeCursor(rows=[{"id": 11, "execution_total": 500}])
        app, _conn = build(cursor)
        with self.assertRaises(HTTPException) as ctx:
            app.routes[("POST", "/interim-acts")](act_model(), _current_user={"role": "директор"})
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertIn("12", ctx.exception.detail)

    def test_create_accepts_confirmed_work_without_room(self):
        cursor = FakeCursor(
            rows=[{"id": 11, "execution_total": 250}, {"id": 12, "execution_total": 250}],
            fetchone_results=[None, {"id": 99}],
        )
        app, connection = build(cursor, confirmed_total=500.0)
        result = app.routes[("POST", "/interim-acts")](
            act_model(totalAmount=500), _current_user={"role": "директор"}
        )
        self.assertEqual(result["id"], 99)
        self.assertTrue(connection.committed)
        work_query = next(sql for sql, _ in cursor.calls if "FROM work_journal" in sql)
        self.assertNotIn("room_id IS NOT NULL", work_query)
        self.assertIn("confirmed_at", work_query)
        self.assertIn("AT TIME ZONE 'Europe/Moscow')::date", work_query)
        self.assertNotIn("LOWER(TRIM(COALESCE(master_name", work_query)
        insert = next((args for sql, args in cursor.calls if sql.startswith("INSERT INTO interim_acts")), None)
        self.assertIsNotNone(insert)
        self.assertEqual(insert[2], "Канонический мастер")

    def test_create_returns_link_guidance_when_staff_account_link_is_missing(self):
        cursor = FakeCursor(rows=[], staff_links=[])
        app, _conn = build(cursor, confirmed_total=1000.0)
        with self.assertRaises(HTTPException) as ctx:
            app.routes[("POST", "/interim-acts")](act_model(totalAmount=500), _current_user={"role": "директор"})
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertIn("связана с единственным аккаунтом", ctx.exception.detail)
        self.assertIn("Персонал", ctx.exception.detail)


    def test_namesake_is_not_used_for_interim_act_selection(self):
        cursor = FakeCursor(
            rows=[{"id": 11, "execution_total": 500}, {"id": 12, "execution_total": 500}],
            fetchone_results=[None, {"id": 99}],
        )
        app, _conn = build(cursor, confirmed_total=1000.0)
        app.routes[("POST", "/interim-acts")](act_model(totalAmount=1000), _current_user={"role": "директор"})
        work_query = next(sql for sql, _ in cursor.calls if "FROM work_journal" in sql)
        self.assertNotIn("LOWER(TRIM(COALESCE(master_name", work_query)

    def test_pay_blocks_daily_control_act(self):
        act = (500, 0, "Объект", "", "Мастер", "daily_work")
        cursor = FakeCursor(fetchone_results=[act])
        app, connection = build(cursor)
        with self.assertRaises(HTTPException) as ctx:
            app.routes[("POST", "/interim-acts/{id}/pay")](
                id=7, data={"amount": 100}, x_company_id=None, x_company_mode=None, _current_user={}
            )
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertTrue(connection.rolled_back)

    def test_pay_mirrors_negative_project_payment_and_sets_status(self):
        act = (500, 400, "Объект", "Основная", "Мастер", "", 0, None, None, "[]", "Частично оплачен")
        cursor = FakeCursor(fetchone_results=[act, (77,)])
        audit = []
        app, connection = build(cursor, audit_calls=audit)
        result = app.routes[("POST", "/interim-acts/{id}/pay")](
            id=7, data={"amount": 100}, x_company_id="3", x_company_mode="company", _current_user={}
        )
        self.assertEqual(result["status"], "Оплачен")
        self.assertEqual(result["projectPaymentId"], 77)
        self.assertTrue(connection.committed)
        insert = [c for c in cursor.calls if c[0].startswith("INSERT INTO project_payments")][0]
        self.assertEqual(insert[1][2], -100)
        self.assertEqual(audit[0][2], "pay")

    def test_payment_for_owned_act_cannot_switch_company(self):
        cursor = FakeCursor(fetchone_results=[(500, 400, "Объект", "Основная", "Мастер", ""), (77,)])
        app, conn = build(cursor)
        with self.assertRaises(HTTPException) as error:
            app.routes[("POST", "/interim-acts/{id}/pay")](
                id=7, data={"amount": 100, "companyId": 4}, x_company_id="3", _current_user={})
        self.assertEqual(error.exception.status_code, 409)
        self.assertTrue(any("company_id=%s FOR UPDATE" in sql and args == (7, 3)
                            for sql, args in cursor.calls))
        self.assertFalse(conn.committed)

    def test_pay_rejects_overpayment(self):
        act = (500, 450, "Объект", "Основная", "Мастер", "", 0, None, None, "[]", "Частично оплачен")
        cursor = FakeCursor(fetchone_results=[act])
        app, connection = build(cursor)
        with self.assertRaises(HTTPException) as ctx:
            app.routes[("POST", "/interim-acts/{id}/pay")](
                id=7, data={"amount": 100}, x_company_id="3", x_company_mode="company", _current_user={}
            )
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertIn("50.00", ctx.exception.detail)
        self.assertFalse(connection.committed)

    def test_delete_is_soft_cancel_with_audit(self):
        audit = []
        cursor = FakeCursor(fetchone_results=[("Основная", "Объект", "Мастер")])
        app, connection = build(cursor, audit_calls=audit)
        result = app.routes[("DELETE", "/interim-acts/{id}")](id=7, _current_user={})
        self.assertEqual(result, {"ok": True})
        self.assertTrue(any("SET status='Аннулирован'" in sql for sql, _ in cursor.calls))
        self.assertEqual(audit[0][2], "cancel")
        self.assertTrue(connection.committed)


if __name__ == "__main__":
    unittest.main()
