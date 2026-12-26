import unittest
from unittest.mock import patch

from fastapi import HTTPException

from backend.features.project_payment_access.routes import register_project_payments_module


class FakeApp:
    def __init__(self):
        self.routes = {}

    def get(self, path):
        return self._register("GET", path)

    def post(self, path):
        return self._register("POST", path)

    def delete(self, path):
        return self._register("DELETE", path)

    def _register(self, method, path):
        def decorator(handler):
            self.routes[(method, path)] = handler
            return handler
        return decorator


class FakeCursor:
    def __init__(self, rows=(), fetchone_results=(), ledger_operation=None, ledger_exists=False, tool_refund=None):
        self.tool_refund = tool_refund
        self.rows = list(rows)
        self.fetchone_results = list(fetchone_results)
        self.calls = []
        self.ledger_operation = ledger_operation
        self.ledger_exists = ledger_exists or ledger_operation is not None

    def execute(self, sql, params=()):
        self.calls.append((" ".join(sql.split()), tuple(params)))

    def fetchall(self):
        return list(self.rows)

    def fetchone(self):
        if 'to_regclass' in self.calls[-1][0]:
            return {'ledger_exists': self.ledger_exists, 'tool_exists': self.tool_refund is not None}
        if 'owned_project' in self.calls[-1][0]:
            return getattr(self, 'project_owner', None)
        if 'FROM tool_deduction_events' in self.calls[-1][0]: return self.tool_refund
        if 'FROM supplier_payment_operations' in self.calls[-1][0]:
            return self.ledger_operation
        return self.fetchone_results.pop(0) if self.fetchone_results else None

    def close(self):
        pass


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


def build(cursor, visibility=("pp.company_id=%s", [3]), resolve_actor=None, role="директор", actors=None):
    app = FakeApp()
    connection = FakeConnection(cursor)

    def fake_visibility(actors, roles, **kwargs):
        sql, params = visibility
        return sql, list(params)

    deps = {
        "get_db": lambda: connection,
        "get_current_user": lambda: {},
        "finance_roles": ("директор",),
        "platform_staff_roles": ("system_owner",),
        "client_account_roles": ("account_owner",),
        "resolve_work_company_context": lambda cur, user, project, mode, **kw: {"mode": "company", "companyId": 3},
        "effective_company_actors": lambda user, ctx: actors or [{"companyId": 3, "role": role, "name": "Тест"}],
        "resolve_project_payment_actor": resolve_actor or (
            lambda cur, user, project, pkg, **kw: (3, {"name": "Тест"})
        ),
        "positive_int_or_none": lambda v: int(v) if v else None,
        "require_project_access": lambda user, project: None,
        "has_package_access": lambda user, pkg: True,
    }
    with patch("backend.features.project_payment_access.routes.project_payment_visibility_filter", fake_visibility):
        register_project_payments_module(app, deps)
    # visibility filter is resolved at call time inside handlers, keep patch active per-test
    return app, connection, fake_visibility


class ProjectPaymentRoutesTest(unittest.TestCase):
    def test_payment_basis_stays_in_the_original_finance_scope(self):
        base = dict(id=11, company_id=3, stored_company_id=3, project_name='Цех', amount=100,
                    payer_company_id=3, operation_kind='payment', operation_id=15,
                    ledger_doc_kind='invoice', ledger_doc_id=21)
        rows = [base, dict(base, id=12, stored_company_id=5),
                dict(base, id=13, operation_id=None, brigade_basis_id=8),
                dict(base, id=14, operation_kind='refund'), dict(base, id=15, brigade_basis_id=8)]
        for role in ('директор', 'прораб'):
            cursor = FakeCursor(rows=rows, ledger_exists=True)
            with patch('backend.features.project_payment_access.routes.build_payment_access',
                       return_value=lambda *args: None):
                app, _, visibility = build(cursor, role=role)
            with patch('backend.features.project_payment_access.routes.project_payment_visibility_filter', visibility):
                result = app.routes[('GET', '/project-payments')](
                    project_name='', x_company_id='3', x_company_mode='company', current_user={'id':7})
            expected = [{'kind':'invoice','id':21}, None, {'kind':'brigade_contract','id':8}, None, None]
            self.assertEqual([row.get('paymentBasis') for row in result],
                             expected if role == 'директор' else [None] * len(rows))
            sql = cursor.calls[-1][0]
            self.assertIn('ledger.document_id AS ledger_doc_id', sql)
            self.assertIn('THEN bp.contract_id END AS brigade_basis_id', sql)

    def test_internal_payment_view_keeps_finance_memberships_when_ledger_is_enabled(self):
        finance = {"companyId": 3, "role": "директор"}
        customer = {"companyId": 4, "role": "заказчик", "assignedProjects": ["Объект"]}
        for enabled in (False, True):
            with self.subTest(ledger=enabled):
                cursor = FakeCursor(ledger_exists=enabled)
                app, connection, _ = build(cursor, actors=[finance, customer])
                app.routes[("GET", "/project-payments")](
                    project_name="Объект", x_company_id=None, x_company_mode="all_companies",
                    current_user={"id": 7})
                self.assertEqual(cursor.calls[-1][1], (3, 3, 3, "Объект"))
                self.assertTrue(connection.rolled_back)

    def test_unlinked_reversal_requires_exact_origin_and_excludes_other_ledgers(self):
        from .receipt_reversals import receipt_reversals
        receipt=dict(id=12,company_id=2,project_name='Лицей',work_package='Вода',
                     amount=55,note='Первый',verified_owner=True)
        undo=dict(receipt,id=14,amount=-55,note='Сторно платежа #12: Первый')
        self.assertEqual(receipt_reversals([undo,receipt]),{12:14})
        self.assertEqual(receipt_reversals([undo,receipt,dict(undo,id=15)]),{})
        for delta in (dict(company_id=3),dict(project_name='Другой'),dict(work_package=''),
                      dict(verified_owner=False),dict(note='Сторно платежа #12'),dict(amount=-50),
                      dict(operation_id=7),dict(ks_id=8),dict(expense_id=9),dict(tool_event_id=10),
                      dict(own_expense_id=11),dict(npd_receipt={})):
            with self.subTest(delta=delta):
                self.assertEqual(receipt_reversals([receipt,dict(undo,**delta)]),{})
                self.assertEqual(receipt_reversals([dict(receipt,**delta),undo]),{})
        payout=dict(receipt,note='Оплата бригаде')
        self.assertEqual(receipt_reversals([payout,dict(undo,note='Сторно платежа #12: Оплата бригаде')]),{})

    def test_act_reversal_needs_both_visible_payments_in_the_same_scope(self):
        from .receipt_reversals import act_receipt_reversals
        first = dict(id=19, company_id=2, ks_project_id=12, ks_id=13, work_package='Сети', amount=52)
        undo = dict(first, id=22, ks_cancelled_id=19, amount=-52)
        self.assertEqual(act_receipt_reversals([undo, first]), {19: 22})
        self.assertEqual(act_receipt_reversals([undo]), {})
        for changes in (dict(company_id=8), dict(ks_id=9), dict(ks_project_id=4), dict(work_package=''),
                        dict(ks_cancelled_id=3), dict(amount=-50), dict(ks_project_id=None)):
            with self.subTest(changes=changes):
                self.assertEqual(act_receipt_reversals([first, dict(undo, **changes)]), {})

    def test_brigade_reversal_needs_one_exact_verified_original_in_same_scope(self):
        from .receipt_reversals import brigade_reversals
        payment = dict(id=30, company_id=2, project_name="Школа", work_package="Вода",
                       verified_owner=True, amount=50, note="Оплата бригаде Монтаж")
        undo = dict(payment, id=31, amount=-50, note="Сторно платежа #30: Оплата бригаде Монтаж")
        self.assertEqual(brigade_reversals([payment, undo]), {30: 31})
        self.assertEqual(brigade_reversals([payment, undo, dict(undo, id=32)]), {})
        for changes in (dict(company_id=3), dict(project_name="Другой"), dict(work_package=""),
                        dict(verified_owner=False), dict(operation_id=7), dict(ks_id=4), dict(expense_id=5),
                        dict(note="Сторно платежа #30: Оплата бригаде Сварка"), dict(amount=-49), dict(id=29)):
            with self.subTest(changes=changes):
                self.assertEqual(brigade_reversals([payment, dict(undo, **changes)]), {})

    def test_deputy_does_not_get_unclassified_performer_payments(self):
        rows = [dict(id=1,company_id=3,amount=-20,note='Оплата бригаде'),
                dict(id=2,company_id=3,amount=-21,note='Произвольная заметка',npd_receipt={}),
                dict(id=3,company_id=3,amount=-22,expense_id=7)]
        app, _, fake = build(FakeCursor(rows=rows),role='зам_директора')
        with patch("backend.features.project_payment_access.routes.project_payment_visibility_filter",fake):
            result=app.routes[("GET","/project-payments")](project_name="",x_company_id="3",x_company_mode="company",current_user={})
        self.assertEqual([row['id'] for row in result],[3])

    def test_ledger_payment_cannot_be_reversed_through_legacy_endpoint(self):
        row = {'company_id': 3, 'project_name': 'Объект', 'work_package': '', 'amount': 500}
        cursor = FakeCursor(fetchone_results=[row, None, {'id': 88}], ledger_operation={'id': 12})
        app, connection, _ = build(cursor)
        with patch('backend.features.project_payment_access.routes.resolve_resource_company_actor',
                   lambda *a, **kw: ({}, {'name': 'Тест', 'role': 'директор'})):
            with self.assertRaises(HTTPException) as error:
                app.routes[('DELETE', '/project-payments/{id}')](
                    id=5, x_company_id='3', x_company_mode='company', _current_user={})
        self.assertEqual(error.exception.status_code, 409)
        self.assertTrue(connection.rolled_back)
        self.assertFalse(connection.committed)
        self.assertFalse(any(sql.startswith('INSERT') for sql, _ in cursor.calls))

    def test_tool_refund_cannot_be_reversed_separately_from_deduction_history(self):
        row={'company_id':3,'project_name':'Объект','work_package':'','amount':-600}
        cursor=FakeCursor(fetchone_results=[row,None,{'id':88}],tool_refund={'id':1})
        app,conn,_=build(cursor)
        with patch('backend.features.project_payment_access.routes.resolve_resource_company_actor',lambda *a,**kw:({}, {'name':'Тест','role':'директор'})):
            with self.assertRaises(HTTPException) as error:
                app.routes[('DELETE','/project-payments/{id}')](id=5,x_company_id='3',x_company_mode='company',_current_user={})
        self.assertEqual(error.exception.status_code,409)
        self.assertFalse(conn.committed)
        self.assertFalse(any(sql.startswith('INSERT') for sql,_ in cursor.calls))

    def test_registers_same_urls(self):
        app, _conn, _v = build(FakeCursor())
        for key in [("GET", "/project-payments"), ("POST", "/project-payments"), ("DELETE", "/project-payments/{id}")]:
            self.assertIn(key, app.routes)

    def test_read_scope_false_returns_empty(self):
        cursor = FakeCursor()
        app, _conn, fake = build(cursor, visibility=("FALSE", []))
        with patch("backend.features.project_payment_access.routes.project_payment_visibility_filter", fake):
            result = app.routes[("GET", "/project-payments")](
                project_name="", x_company_id=None, x_company_mode=None, current_user={}
            )
        self.assertEqual(result, [])
        self.assertEqual(cursor.calls, [])

    def test_invalid_amount_never_reaches_insert(self):
        for amount in ("NaN", "Infinity", "abc", 0, -5, "", None):
            cur = FakeCursor(fetchone_results=[{"id": 7}])
            app, _, _ = build(cur)
            with self.subTest(value=amount), self.assertRaises(HTTPException) as error:
                app.routes[("POST", "/project-payments")](
                    {"projectName": "Test", "amount": amount}, x_company_id="3",
                    x_company_mode="company", _current_user={"name": "Actor"})
            self.assertEqual(error.exception.status_code, 400)
            self.assertFalse(any("INSERT INTO" in call[0] for call in cur.calls))

    def test_create_with_note_short_circuits_duplicate(self):
        cursor = FakeCursor(fetchone_results=[{"id": 77}])
        app, connection, _v = build(cursor)
        result = app.routes[("POST", "/project-payments")](
            {"projectName": "Объект", "amount": 100, "note": "оплата"},
            x_company_id="3", x_company_mode="company", _current_user={},
        )
        self.assertEqual(result, {"id": 77, "companyId": 3, "ok": True, "duplicate": True})
        self.assertFalse(connection.committed)
        self.assertFalse(connection.autocommit)
        self.assertTrue(connection.closed)
        self.assertEqual(cursor.calls[0], (
            'SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))', ('project-payments:3',)))
        self.assertIn('SELECT id FROM project_payments', cursor.calls[1][0])

    def test_create_uses_project_id_and_stores_the_object_spelling(self):
        seen = {}

        def resolve(cur, user, project, pkg, **kw):
            seen["project"] = project
            seen["project_id"] = kw.get("project_id")
            return (3, {"name": "Тест", "resolvedProjectName": " Объект "})

        cursor = FakeCursor(fetchone_results=[None, {"id": 9}])
        app, connection, _visibility = build(cursor, resolve_actor=resolve)
        result = app.routes[("POST", "/project-payments")](
            {
                "projectName": "Объект",
                "projectId": 17,
                "amount": 500000,
                "note": "12",
                "date": "2026-12-07",
                "addedBy": "Директор",
            },
            x_company_id="3",
            x_company_mode="company",
            _current_user={},
        )
        self.assertEqual(result["id"], 9)
        self.assertEqual(seen["project"], "Объект")
        self.assertEqual(seen["project_id"], 17)
        insert = [call for call in cursor.calls if "INSERT INTO project_payments" in call[0]][0]
        self.assertEqual(insert[1][1], " Объект ")
        self.assertIn(500000, insert[1])
        self.assertIn("12", insert[1])
        self.assertTrue(connection.committed)

    def test_missing_object_in_selected_company_does_not_insert(self):
        def resolve(cur, user, project, pkg, **kw):
            raise HTTPException(status_code=404, detail="Объект не найден в выбранной компании")

        cursor = FakeCursor()
        app, connection, _visibility = build(cursor, resolve_actor=resolve)
        with self.assertRaises(HTTPException) as caught:
            app.routes[("POST", "/project-payments")](
                {"projectName": "Объект", "projectId": 17, "amount": 500000, "note": "12"},
                x_company_id="3",
                x_company_mode="company",
                _current_user={},
            )
        self.assertEqual(caught.exception.detail, "Объект не найден в выбранной компании")
        self.assertTrue(connection.rolled_back)
        self.assertFalse(any("INSERT INTO project_payments" in sql for sql, _params in cursor.calls))

    def test_delete_missing_payment_404(self):
        cursor = FakeCursor(fetchone_results=[None])
        app, connection, _v = build(cursor)
        with self.assertRaises(HTTPException) as ctx:
            app.routes[("DELETE", "/project-payments/{id}")](
                id=99, x_company_id=None, x_company_mode=None, _current_user={}
            )
        self.assertEqual(ctx.exception.status_code, 404)
        self.assertTrue(connection.rolled_back)

    def test_deputy_cannot_reverse_hidden_executor_payment(self):
        row = dict(company_id=3, project_name='Объект', work_package='', amount=-500)
        cursor = FakeCursor(fetchone_results=[row,None,{'id':88}], ledger_exists=True)
        app,connection,_ = build(cursor)
        with patch('backend.features.project_payment_access.routes.resolve_resource_company_actor',
                   lambda *a,**kw:({}, {'role':'зам_директора'})):
            with self.assertRaises(HTTPException) as error:
                app.routes[('DELETE','/project-payments/{id}')](id=5,x_company_id='3',x_company_mode='company',_current_user={})
        self.assertEqual(error.exception.status_code,403)
        self.assertFalse(connection.committed)

    def test_delete_creates_negative_reversal(self):
        row = {"company_id": 3, "project_name": "Объект", "work_package": "",
               "amount": 500, "note": "оплата", "date": "2026-07-28", "added_by": "Тест"}
        cursor = FakeCursor(fetchone_results=[row, None, {"id": 88}], ledger_exists=True)
        app, connection, _v = build(cursor)
        with patch("backend.features.project_payment_access.routes.resolve_resource_company_actor",
                   lambda *a, **kw: ({"mode": "company", "companyId": 3}, {"name": "Тест", "role": "директор"})):
            result = app.routes[("DELETE", "/project-payments/{id}")](
                id=5, x_company_id="3", x_company_mode="company", _current_user={}
            )
        self.assertEqual(result["reversalId"], 88)
        self.assertTrue(result["reversed"])
        self.assertTrue(connection.committed)
        insert = [c for c in cursor.calls if c[0].startswith("INSERT INTO project_payments")][0]
        self.assertEqual(insert[1][3], -500)
        self.assertIn("Сторно платежа #5", insert[1][4])

    def test_denied_actor_is_not_told_whether_payment_is_managed(self):
        row = {'company_id': 3, 'project_name': 'Объект', 'work_package': '', 'amount': 500}
        cursor = FakeCursor(fetchone_results=[row], ledger_operation={'id': 12})
        app, connection, _ = build(cursor)
        with patch('backend.features.project_payment_access.routes.resolve_resource_company_actor',
                   side_effect=HTTPException(403, 'Denied')):
            with self.assertRaises(HTTPException) as error:
                app.routes[('DELETE', '/project-payments/{id}')](
                    id=5, x_company_id='3', x_company_mode='company', _current_user={})
        self.assertEqual(error.exception.status_code, 403)
        self.assertTrue(connection.rolled_back)
        self.assertFalse(any('supplier_payment_operations' in sql for sql, _ in cursor.calls))

    def test_delete_already_reversed_is_idempotent(self):
        row = {"company_id": 3, "project_name": "Объект", "work_package": "",
               "amount": 500, "note": "", "date": "2026-07-28", "added_by": "Тест"}
        cursor = FakeCursor(fetchone_results=[row, {"id": 88}])
        app, connection, _v = build(cursor)
        with patch("backend.features.project_payment_access.routes.resolve_resource_company_actor",
                   lambda *a, **kw: ({"mode": "company", "companyId": 3}, {"name": "Тест", "role": "директор"})):
            result = app.routes[("DELETE", "/project-payments/{id}")](
                id=5, x_company_id="3", x_company_mode="company", _current_user={}
            )
        self.assertTrue(result["alreadyReversed"])
        self.assertFalse(connection.committed)

    def test_mixed_expense_requires_every_recorded_package_even_with_same_header_scope(self):
        class MixedCursor(FakeCursor):
            def fetchone(self):
                if 'to_regclass' in self.calls[-1][0]:
                    return {'ledger_exists': True, 'mixed_exists': True}
                return super().fetchone()
            def fetchall(self):
                if 'SELECT DISTINCT impact.operation_id' in self.calls[-1][0]:
                    return [dict(operation_id=1,id=10,company_id=3,project='Объект',payer_company_id=3,
                                 package_scope={'requiredPackages':['','Закрытый']})]
                return super().fetchall()
        rows=[dict(id=i,operation_id=i,company_id=3,project_name='Объект',work_package='',
                   payer_company_id=3,amount=100) for i in (1,2)]
        def authorize(cur,actor,company,project,package,payer):
            if package=='Закрытый':
                raise HTTPException(403,'Нет доступа')
        with patch('backend.features.project_payment_access.routes.build_payment_access',return_value=authorize):
            app,connection,visibility=build(MixedCursor(rows=rows))
        with patch('backend.features.project_payment_access.routes.project_payment_visibility_filter',visibility):
            result=app.routes[('GET','/project-payments')](project_name='',x_company_id='3',
                                                         x_company_mode='company',current_user={'id':7})
        self.assertEqual([row['id'] for row in result],[2])
        self.assertTrue(connection.rolled_back)

    def test_list_dedupes_by_the_resolved_project_company(self):
        cursor = FakeCursor(rows=[])
        app, _connection, visibility = build(cursor)
        with patch("backend.features.project_payment_access.routes.project_payment_visibility_filter", visibility):
            app.routes[("GET", "/project-payments")](
                project_name="", x_company_id="3", x_company_mode="company", current_user={"id": 7},
            )
        sql = cursor.calls[-1][0]
        self.assertIn("SELECT DISTINCT ON", sql)
        self.assertIn("COALESCE((SELECT MIN(owned_project.company_id)", sql)
        self.assertIn("AS company_id", sql)

    def test_conflicting_stored_company_cannot_be_reversed(self):
        row = {"company_id": 3, "project_name": "Объект", "work_package": "", "amount": 500}
        cursor = FakeCursor(fetchone_results=[row])
        cursor.project_owner = {"company_id": 8}
        app, connection, _ = build(cursor)
        with self.assertRaises(HTTPException) as error:
            app.routes[("DELETE", "/project-payments/{id}")](
                id=5, x_company_id="8", x_company_mode="company", _current_user={},
            )
        self.assertEqual(error.exception.status_code, 409)
        self.assertTrue(connection.rolled_back)
        self.assertFalse(any(sql.startswith("INSERT") for sql, _ in cursor.calls))

    def test_foreign_payment_is_refused_before_checking_ambiguous_name(self):
        cursor = FakeCursor(fetchone_results=[{"company_id": 4, "project_name": "Twin"}])
        cursor.project_owner = {"company_id": None, "named_count": 2}
        app, conn, _ = build(cursor)
        with self.assertRaises(HTTPException) as error:
            app.routes[("DELETE", "/project-payments/{id}")](
                id=5, x_company_id="3", x_company_mode="company", _current_user={})
        self.assertEqual(error.exception.status_code, 403)
        self.assertFalse(any("owned_project" in query for query, _ in cursor.calls))
        self.assertTrue(conn.rolled_back)

    def test_ambiguous_project_name_cannot_be_reversed(self):
        row = {"company_id": 3, "project_name": "Объект", "work_package": "", "amount": 500}
        cursor = FakeCursor(fetchone_results=[row])
        cursor.project_owner = {"company_id": None, "named_count": 2}
        app, connection, _ = build(cursor)
        with self.assertRaises(HTTPException) as error:
            app.routes[("DELETE", "/project-payments/{id}")](
                id=5, x_company_id="3", x_company_mode="company", _current_user={},
            )
        self.assertEqual(error.exception.status_code, 409)
        self.assertTrue(connection.rolled_back)
        self.assertFalse(any(sql.startswith("INSERT") for sql, _ in cursor.calls))

    def test_unowned_payment_reversal_uses_the_unique_project_company(self):
        row = {"company_id": None, "project_name": "Объект", "work_package": "",
               "amount": 500, "note": "оплата", "date": "2026-07-28", "added_by": "Тест"}
        cursor = FakeCursor(fetchone_results=[row, None, {"id": 88}], ledger_exists=True)
        cursor.project_owner = {"company_id": 8}
        app, connection, _ = build(cursor)
        seen = {}

        def resolve(cur, user, company_id, action, **kwargs):
            seen["company_id"] = company_id
            return {"mode": "company", "companyId": company_id}, {"name": "Тест", "role": "директор"}

        with patch("backend.features.project_payment_access.routes.resolve_resource_company_actor", resolve):
            result = app.routes[("DELETE", "/project-payments/{id}")](
                id=5, x_company_id="8", x_company_mode="company", _current_user={},
            )
        self.assertEqual(seen["company_id"], 8)
        self.assertEqual(result["companyId"], 8)
        insert = [call for call in cursor.calls if call[0].startswith("INSERT INTO project_payments")][0]
        self.assertEqual(insert[1][0], 8)


if __name__ == "__main__":
    unittest.main()
