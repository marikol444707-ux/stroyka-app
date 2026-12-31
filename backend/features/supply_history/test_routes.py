import inspect
import os
import unittest

from fastapi import HTTPException

from backend.features.contracts.routes import ContractModel, register_contracts_module
from backend.features.supply_history.routes import SupplyHistoryModel, register_supply_history_module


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
        self.rolled_back = False
        self.autocommit = True

    def cursor(self, **_kwargs):
        return self._cursor

    def rollback(self):
        self.rolled_back = True

    def commit(self):
        self.committed = True

    def close(self):
        self.closed = True


def contracts_build(cursor, visible=None):
    app = FakeApp()
    connection = FakeConnection(cursor)

    def resolve(_cur, user, _requested, action, x_company_id=None, x_company_mode=None):
        company_id = int(x_company_id or 2)
        return {
            "mode": "company", "companyId": company_id, "companyIds": [company_id],
            "role": user.get("role") or "директор", "effectiveRole": user.get("role") or "директор",
            "active": True, "companyActive": True, "assignedProjects": visible or ["Объект"],
        }

    register_contracts_module(app, {
        "get_db": lambda: connection,
        "require_roles": lambda *roles: (lambda: None),
        "resolve_work_company_context": resolve,
        "effective_company_actors": lambda user, context: [{
            **user, "role": context["role"], "companyId": context["companyId"],
            "active": True, "companyActive": True, "assignedProjects": context["assignedProjects"],
        }],
        "company_id_scope_filter": lambda context, column="company_id": (f" AND {column}=%s", [context["companyId"]]),
        "can_see_all_company_data": lambda user: user.get("role") == "директор",
        "user_project_names": lambda user: visible or ["Объект"],
        "contract_roles": ("директор", "мастер"),
        "create_roles": ("директор",),
        "delete_roles": ("директор",),
        "worker_execution_roles": ("мастер",),
        "require_project_access": lambda user, project: None,
    })
    return app, connection


def history_build(cursor, all_data=False):
    app = FakeApp()
    connection = FakeConnection(cursor)
    register_supply_history_module(app, {
        "resolve_work_company_context": lambda *args, **kwargs: {"mode": "company"},
        "effective_company_actors": lambda *args: [{"companyId": 3, "role": "директор"}],
        "get_db": lambda: connection,
        "get_current_user": lambda: {},
        "require_roles": lambda *roles: (lambda: None),
        "write_roles": ("директор",),
        "worker_execution_roles": ("мастер",),
        "limit_offset_sql": lambda limit, offset: (" LIMIT 200", []),
        "ensure_supply_runtime_columns": lambda cur: None,
        "can_see_all_company_data": lambda user: all_data,
        "scoped_project_where": lambda user, col: (" WHERE project = ANY(%s)", [["Объект"]]),
        "current_supplier_ids": lambda cur, user: [],
        "user_project_names": lambda user: ["Объект"],
        "package_access_filter": lambda user: ("", []),
        "has_package_access": lambda user, pkg: pkg != "чужой",
        "require_project_or_warehouse_access": lambda user, project: None,
        "company_id_for_project_or_user": lambda cur, project, user: 3,
    })
    return app, connection


class ContractsAndSupplyHistoryTest(unittest.TestCase):
    def test_all_urls_registered(self):
        capp, _c = contracts_build(FakeCursor())
        happ, _h = history_build(FakeCursor())
        for key in [("GET", "/contracts"), ("POST", "/contracts"), ("DELETE", "/contracts/{id}")]:
            self.assertIn(key, capp.routes)
        for key in [("GET", "/supply-history"), ("POST", "/supply-history"), ("PUT", "/supply-history/{id}")]:
            self.assertIn(key, happ.routes)

    def test_worker_sees_only_own_contracts(self):
        cursor = FakeCursor(rows=[])
        app, _conn = contracts_build(cursor, visible=["Объект"])
        app.routes[("GET", "/contracts")](
            _current_user={"id": 42, "staffId": 73, "name": "Мастер", "role": "мастер"},
            x_company_id="2", x_company_mode="company",
        )
        sql, params = cursor.calls[0]
        self.assertIn("master_id=NULLIF(%s,0)", sql)
        self.assertIn(73, params)
        self.assertNotIn(42, params)

    def test_contract_delete_is_soft(self):
        cursor = FakeCursor(fetchone_results=[{"id": 5, "project": "Объект"}])
        app, connection = contracts_build(cursor)
        result = app.routes[("DELETE", "/contracts/{id}")](
            id=5, _current_user={"role": "директор"}, x_company_id="2", x_company_mode="company",
        )
        self.assertEqual(result, {"ok": True})
        self.assertTrue(any("SET status='Аннулирован'" in sql and "company_id=%s" in sql for sql, _params in cursor.calls))
        self.assertTrue(connection.committed)

    def test_supplier_without_links_gets_empty_history(self):
        cursor = FakeCursor()
        app, connection = history_build(cursor)
        result = app.routes[("GET", "/supply-history")](limit=None, offset=0, current_user={"role": "поставщик"})
        self.assertEqual(result, [])
        self.assertFalse(connection.committed)
        self.assertTrue(connection.rolled_back)

    def test_get_history_reads_company_rows_without_writing(self):
        cursor = FakeCursor(rows=[{"id": 4, "companyId": 3, "materialName": "Цемент"}])
        schema_calls = []

        def ensure(_cur):
            schema_calls.append("schema")
            raise AssertionError("история снабжения не должна менять схему при чтении")

        app = FakeApp()
        connection = FakeConnection(cursor)
        readonly_user = lambda: {"role": "директор"}
        register_supply_history_module(app, {
            "resolve_work_company_context": lambda *args, **kwargs: {"mode": "company"},
            "effective_company_actors": lambda *args: [{"companyId": 3, "role": "директор"}],
            "get_db": lambda: connection,
            "get_current_user": lambda: (_ for _ in ()).throw(AssertionError("писатель сессии")),
            "get_current_user_readonly": readonly_user,
            "require_roles": lambda *roles: (lambda: None),
            "write_roles": ("директор",),
            "worker_execution_roles": ("мастер",),
            "limit_offset_sql": lambda limit, offset: (" LIMIT 200", []),
            "ensure_supply_runtime_columns": ensure,
            "can_see_all_company_data": lambda user: True,
            "scoped_project_where": lambda user, col: ("", []),
            "current_supplier_ids": lambda cur, user: [],
            "user_project_names": lambda user: ["Объект"],
            "package_access_filter": lambda user: ("", []),
            "has_package_access": lambda user, pkg: True,
            "require_project_or_warehouse_access": lambda user, project: None,
            "company_id_for_project_or_user": lambda cur, project, user: 3,
        })
        handler = app.routes[("GET", "/supply-history")]
        dependency = inspect.signature(handler).parameters["current_user"].default.dependency
        self.assertIs(dependency, readonly_user)
        result = handler(limit=None, offset=0, current_user={"role": "директор"})
        self.assertEqual(result, [{"id": 4, "companyId": 3, "materialName": "Цемент"}])
        self.assertEqual(schema_calls, [])
        self.assertFalse(connection.committed)
        self.assertTrue(connection.rolled_back)
        self.assertFalse(connection.autocommit)
        statements = [sql for sql, _params in cursor.calls]
        self.assertEqual(statements[0], "SET TRANSACTION READ ONLY")
        self.assertTrue(any("FROM supply_history" in sql and "company_id=%s" in sql for sql in statements))
        self.assertTrue(any(params == (3,) for _sql, params in cursor.calls))
        self.assertFalse(any(
            token in sql
            for sql in statements
            for token in ("INSERT", "UPDATE", "DELETE", "ALTER")
        ))

    def test_history_destination_uses_only_exact_linked_delivery_scope(self):
        rows = [{"id": 4, "companyId": 3, "deliveryWarehouseTarget": "main"},
                {"id": 5, "companyId": 3, "deliveryWarehouseTarget": None}]
        cursor = FakeCursor(rows=rows)
        app, connection = history_build(cursor, all_data=True)
        result = app.routes[("GET", "/supply-history")](limit=None, offset=0,
            current_user={"role": "директор"})
        self.assertEqual(result, rows)
        sql = next(sql for sql, _ in cursor.calls if 'FROM supply_history h' in sql)
        self.assertIn('FROM supply_deliveries d', sql)
        self.assertIn("d.id=NULLIF(to_jsonb(h)->>'delivery_id','')::int", sql)
        self.assertIn("d.request_id=NULLIF(to_jsonb(h)->>'request_id','')::int", sql)
        for predicate in ('d.company_id=h.company_id', 'd.supplier_id=h.supplier_id',
                          'd.project=h.project',
                          "to_jsonb(d)->>'delivery_warehouse_target'='main'",
                          "COALESCE(d.work_package,'')=COALESCE(h.work_package,'')",
                          'd.material_name=h.material_name', 'd.unit=h.unit'):
            self.assertIn(predicate, sql)
        self.assertIn('AS "deliveryWarehouseTarget"', sql)
        self.assertTrue(connection.rolled_back)
        self.assertFalse(connection.committed)

    def test_history_create_blocks_foreign_package(self):
        cursor = FakeCursor()
        app, _conn = history_build(cursor)
        with self.assertRaises(HTTPException) as ctx:
            app.routes[("POST", "/supply-history")](
                SupplyHistoryModel(supplierId=1, materialName="Цемент", quantity=5,
                                   pricePerUnit=100, totalPrice=500, workPackage="чужой"),
                _current_user={},
            )
        self.assertEqual(ctx.exception.status_code, 403)

    def test_history_create_resolves_company(self):
        row = {"id": 9, "companyId": 3}
        cursor = FakeCursor(fetchone_results=[{"id": 1}, row])
        app, connection = history_build(cursor)
        result = app.routes[("POST", "/supply-history")](
            SupplyHistoryModel(supplierId=1, materialName="Цемент", quantity=5,
                               pricePerUnit=100, totalPrice=500, project="Объект"),
            _current_user={},
        )
        self.assertEqual(result["companyId"], 3)
        insert = [c for c in cursor.calls if c[0].startswith("INSERT INTO supply_history")][0]
        self.assertEqual(insert[1][0], 3)
        self.assertTrue(connection.committed)


class ReadOnlySessionLookupTests(unittest.TestCase):
    def test_readonly_lookup_does_not_touch_last_seen(self):
        from backend.features.supply_history.session_read import load_cookie_session_user

        cursor = FakeCursor(fetchone_results=[{
            "id": 7,
            "auth_session_id": 15,
            "role": "директор",
            "company_id": 3,
        }])
        connection = FakeConnection(cursor)
        seen = []
        user = load_cookie_session_user(
            cursor,
            connection,
            "hash",
            touch_session=False,
            enrich=lambda cur, row: seen.append(row) or row,
        )
        self.assertEqual(user["company_id"], 3)
        self.assertEqual(seen, [user])
        self.assertFalse(connection.committed)
        statements = [sql for sql, _params in cursor.calls]
        self.assertEqual(statements[0], "SET TRANSACTION READ ONLY")
        self.assertIn("FROM user_sessions", statements[1])
        self.assertFalse(any("UPDATE" in sql or "INSERT" in sql or "ALTER" in sql for sql in statements))

    def test_ordinary_lookup_still_refreshes_last_seen(self):
        from backend.features.supply_history.session_read import load_cookie_session_user

        cursor = FakeCursor(fetchone_results=[{"id": 7, "auth_session_id": 15}])
        connection = FakeConnection(cursor)
        load_cookie_session_user(cursor, connection, "hash", touch_session=True)
        self.assertTrue(connection.committed)
        update = [call for call in cursor.calls if call[0].startswith("UPDATE user_sessions")]
        self.assertEqual(update, [("UPDATE user_sessions SET last_seen_at=NOW() WHERE id=%s", (15,))])


@unittest.skipUnless(os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1", "isolated PostgreSQL opt-in")
class SupplyHistoryDeliveryTargetPostgresTests(unittest.TestCase):
    """Execute the delivery-target lookup against PostgreSQL, not a SQL string mock."""

    @classmethod
    def setUpClass(cls):
        import psycopg2
        from ..supplier_access.test_postgres_chain_support import connection_settings, _assert_empty_database

        cls.settings = connection_settings(os.environ)
        cls.db = psycopg2.connect(**cls.settings)
        cls.addClassCleanup(cls.db.close)
        _assert_empty_database(cls.db, cls.settings)
        cls.db.autocommit = True
        with cls.db.cursor() as cur:
            cur.execute("""
                CREATE TABLE supply_history (
                    id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL, supplier_id INTEGER NOT NULL,
                    material_name TEXT NOT NULL, unit TEXT NOT NULL, work_package TEXT,
                    delivery_id INTEGER, request_id INTEGER, project TEXT
                );
                CREATE TABLE supply_deliveries (
                    id INTEGER PRIMARY KEY, request_id INTEGER NOT NULL, company_id INTEGER NOT NULL,
                    supplier_id INTEGER NOT NULL, project TEXT, material_name TEXT NOT NULL,
                    unit TEXT NOT NULL, work_package TEXT, delivery_warehouse_target TEXT
                );
            """)

    def sql(self, query, params=()):
        with self.db.cursor() as cur:
            cur.execute(query, params)
            return cur.fetchall() if cur.description else []

    def setUp(self):
        self.sql("TRUNCATE supply_history, supply_deliveries")
        self.sql("""
            INSERT INTO supply_history
                (id,company_id,supplier_id,material_name,unit,work_package,delivery_id,request_id,project)
            VALUES
                (1,2,7,'Гипсокартон','лист','Основная',101,501,'Старое имя объекта'),
                (2,2,7,'Краска','л','Основная',102,502,'Объект-2'),
                (3,2,7,'Цемент','кг','Основная',103,503,'Объект-3');
            INSERT INTO supply_deliveries
                (id,request_id,company_id,supplier_id,project,material_name,unit,work_package,delivery_warehouse_target)
            VALUES
                (101,501,2,7,'Объект-до-переименования','Гипсокартон','лист','Основная','main'),
                (102,502,2,7,'Другой объект','Краска','л','Основная','object'),
                (103,503,99,7,'Чужая компания','Цемент','кг','Основная','main');
        """)

    def test_delivery_target_keeps_explicit_main_but_not_object_or_foreign_rows(self):
        rows = self.sql("""
            SELECT h.id,
                (SELECT CASE
                    WHEN to_jsonb(d)->>'delivery_warehouse_target'='main' THEN 'main'
                    WHEN to_jsonb(d)->>'delivery_warehouse_target'='object'
                         AND d.project<>'Основной склад' THEN 'object'
                    WHEN to_jsonb(d)->>'delivery_warehouse_target' IS NULL THEN
                         CASE WHEN d.project='Основной склад' THEN 'main' ELSE 'object' END
                 END
                 FROM supply_deliveries d
                 WHERE d.id=NULLIF(to_jsonb(h)->>'delivery_id','')::int
                   AND d.request_id=NULLIF(to_jsonb(h)->>'request_id','')::int
                   AND d.company_id=h.company_id
                   AND d.supplier_id=h.supplier_id
                   AND (d.project=h.project OR to_jsonb(d)->>'delivery_warehouse_target'='main')
                   AND COALESCE(d.work_package,'')=COALESCE(h.work_package,'')
                   AND d.material_name=h.material_name
                   AND d.unit=h.unit) AS target
            FROM supply_history h ORDER BY h.id
        """)
        self.assertEqual(rows, [(1, 'main'), (2, None), (3, None)])


if __name__ == "__main__":
    unittest.main()
