"""Regression proofs for the existing supplier recommendation endpoints."""

import ast
import os
import sqlite3
from pathlib import Path
from typing import Optional
import unittest

from fastapi import Depends, Header, HTTPException
import psycopg2.extras
from backend.features.supplier_access.procurement_scope import (
    authorize_procurement_document, procurement_read_cursor,
)


MAIN = Path(__file__).resolve().parents[1] / "supply_requests" / "routes.py"
NAMES = ("suggest_suppliers_for_request", "compare_kp_for_request")


class Cursor:
    def __init__(self, company_id=2, populated=False):
        self.company_id = company_id
        self.populated = populated
        self.calls = []
        self.closed = False

    def execute(self, query, params=()):
        self.calls.append((" ".join(query.split()), params))

    def fetchone(self):
        return {"id": 7, "company_id": self.company_id, "material_name": "Кабель",
                "category": "Электрика", "project": "Одинаковое имя", "work_package": "Основная",
                "quantity": 10, "unit": "м"}

    def fetchall(self):
        if self.populated:
            query, params = self.calls[-1]
            if "FROM company_supplier_links" in query:
                return [{"id": 10, "name": "Свой поставщик", "category": "Электрика",
                         "specialization": "", "rating": 2, "companySupplierLinkId": 20}]
            if "FROM suppliers" in query:
                return [{"id": 99, "name": "Чужая связь", "rating": 5, "specialization": ""}]
            if "FROM supply_history" in query:
                return [{"supplier_id": 10, "deliveries": 1 if "company_id=%s" in query else 200}]
            if "FROM supplier_offers" in query:
                if "price_per_unit" not in query:
                    return []
                ids = [10, 11] if "o.company_id=%s" in query else [10, 11, 99]
                return [{"id": identity, "supplier_id": identity, "supplier_name": "Поставщик " + str(identity),
                         "price_per_unit": 100, "total_price": 1000, "delivery_days": 3,
                         "payment_terms": "По факту", "vat_included": True, "valid_until": None,
                         "supplier_message": "", "rating": 2, "items_kp_json": [{"materialName": "Кабель", "quantity": 10, "unit": "м", "pricePerUnit": 100}]} for identity in ids]
        return []

    def close(self):
        self.closed = True


class Connection:
    def __init__(self, cursor):
        self.cur = cursor
        self.autocommit = True
        self.closed = False
        self.rollbacks = 0

    def cursor(self, **kwargs):
        return self.cur

    def close(self):
        self.closed = True

    def rollback(self):
        self.rollbacks += 1


def load_routes(connection, *, package_allowed=True, selected_role="прораб"):
    def resolve_actor(cur, user, company_id, mode, **kwargs):
        if not company_id:
            raise HTTPException(409, "Компания заявки не определена")
        if company_id != user["company_id"]:
            raise HTTPException(403, "Компания недоступна")
        return {"companyId": company_id}, {**user, "role": selected_role}

    namespace = {
        "Optional": Optional, "Depends": Depends, "Header": Header,
        "HTTPException": HTTPException, "psycopg2": psycopg2,
        "os": os, "YANDEX_API_KEY": "", "YANDEX_FOLDER_ID": "",
        "generate_supply_kp_comparison": lambda *args, **kwargs: "Сравнение своих КП",
        "SUPPLY_INTERNAL_ROLES": ("директор", "прораб"),
        "PLATFORM_STAFF_ROLES": (), "CLIENT_ACCOUNT_ROLES": (),
        "PACKAGE_LIMIT_ROLES": ("прораб",), "get_current_user": lambda: {},
        "require_roles": lambda *args: (lambda: {}), "get_db": lambda: connection,
        "authorize_procurement_document": authorize_procurement_document,
        "procurement_read_cursor": procurement_read_cursor,
        "resolve_resource_company_actor": resolve_actor,
        "require_project_access": lambda *args: None,
        "require_project_or_warehouse_access": lambda *args: None,
        "has_package_access": lambda *args: package_allowed,
    }
    functions = [node for node in ast.walk(ast.parse(MAIN.read_text()))
                 if isinstance(node, ast.FunctionDef) and node.name in NAMES]
    for node in functions:
        node.decorator_list = []
    exec(compile(ast.Module(body=functions, type_ignores=[]), str(MAIN), "exec"), namespace)
    return namespace


class ProcurementScopeTest(unittest.TestCase):
    def test_suggestions_skip_merged_sources_before_limit_without_promoting_pending_target(self):
        connection = Connection(Cursor(company_id=1, populated=True))
        load_routes(connection, selected_role="директор")[NAMES[0]](
            7, current_user={"id": 1, "role": "директор", "company_id": 1},
        )
        sql, params = next(call for call in connection.cur.calls if "FROM company_supplier_links" in call[0])
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE companies(id INT, platform_account_id INT);
            CREATE TABLE suppliers(id INT, name TEXT, status TEXT);
            CREATE TABLE company_supplier_links(id INT, supplier_id INT, company_id INT,
                platform_account_id INT, status TEXT, local_category TEXT, rating INT, profile TEXT);
            INSERT INTO companies VALUES(1, 9), (2, 9);
            INSERT INTO suppliers VALUES(10, 'Завод', 'Активный'), (11, 'Завод', 'Активный');
            INSERT INTO company_supplier_links VALUES
                (1, 10, 1, 9, 'На утверждении', '', 0, '{}'),
                (2, 11, 1, 9, 'Активный', '', 0, NULL),
                (3, 11, 2, 9, 'Активный', '', 0, '{"mergedIntoSupplierId":10}');
        """)
        for supplier_id in range(100, 202):
            db.execute("INSERT INTO suppliers VALUES(?, 'Архив', 'Активный')", (supplier_id,))
            db.execute("INSERT INTO company_supplier_links VALUES(?, ?, 1, 9, 'Активный', '', 0, ?)",
                       (supplier_id, supplier_id, '{"mergedIntoSupplierId":10}'))

        def candidates():
            return [row[0] for row in db.execute(sql.replace("%s", "?"), params)]

        self.assertEqual(candidates(), [11])
        db.execute("UPDATE company_supplier_links SET status='Активный' WHERE id=1")
        self.assertEqual(candidates(), [10, 11])

    def test_suggestions_count_received_deliveries_once_and_keep_manual_history(self):
        connection = Connection(Cursor(company_id=1, populated=True))
        load_routes(connection, selected_role="директор")[NAMES[0]](
            7, current_user={"id": 1, "role": "директор", "company_id": 1},
        )
        sql, params = next(call for call in connection.cur.calls if "FROM supply_history" in call[0])
        self.assertEqual(params, (1, [10]))
        # Exercise the actual aggregate, translating only PostgreSQL array binding.
        sql = sql.replace("=ANY(%s)", " IN (?)").replace("%s", "?")
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("CREATE TABLE supply_history(company_id INT, supplier_id INT, delivery_id INT, status TEXT)")
        db.executemany("INSERT INTO supply_history VALUES(?,?,?,?)", [
            (1, 10, 5, "Принято"), (1, 10, 6, "Принято"),
            (1, 10, 5, "Доставлено"), (1, 10, 7, "В пути"), (1, 10, 8, "Проблема"),
            (2, 10, 9, "Принято"), (1, 11, 10, "Принято"),
        ])
        self.assertEqual(db.execute(sql, (1, 10)).fetchall(), [(10, 2)])
        db.executemany("INSERT INTO supply_history VALUES(1,10,NULL,?)",
                       [("Доставлено",), ("Доставлено",), ("Ожидает поставки",)])
        self.assertEqual(db.execute(sql, (1, 10)).fetchall(), [(10, 4)])

    def test_rating_and_delivery_history_never_prove_material_capability(self):
        connection = Connection(Cursor(company_id=1, populated=True))
        result = load_routes(connection)[NAMES[0]](
            7, current_user={"id": 1, "role": "директор", "company_id": 1},
        )
        self.assertEqual(result["aiRecommendedCount"], 0)
        self.assertTrue(all(row.get("capabilityStatus") == "not_checked" for row in result["suppliers"]))
        self.assertTrue(all(row["aiRecommend"] is False for row in result["suppliers"]))

    def test_foreman_membership_cannot_compare_even_with_director_default(self):
        connection = Connection(Cursor(company_id=1,populated=True))
        with self.assertRaises(HTTPException) as error:
            load_routes(connection)[NAMES[1]](7,current_user={"id":1,"role":"директор","company_id":1})
        self.assertEqual(error.exception.status_code,403)
        self.assertTrue(connection.closed)

    def test_authorized_reads_use_only_company_links_history_and_offers(self):
        for name in NAMES:
            with self.subTest(route=name):
                connection = Connection(Cursor(company_id=1, populated=True))
                result = load_routes(connection,selected_role="директор")[name](
                    7, current_user={"id": 1, "role": "директор", "company_id": 1},
                )
                if name == NAMES[0]:
                    self.assertEqual([row["id"] for row in result["suppliers"]], [10])
                    self.assertEqual(result["suppliers"][0]["deliveriesCount"], 1)
                    self.assertEqual(result["suppliers"][0]["rating"], 2)
                else:
                    self.assertEqual({row["offerId"] for row in result["ranking"]}, {10, 11})
                self.assertEqual(connection.rollbacks, 1)
                self.assertTrue(connection.closed)
                self.assertTrue(connection.cur.closed)
                self.assertFalse(any(query.startswith(("INSERT", "UPDATE", "DELETE", "ALTER"))
                                     for query, _ in connection.cur.calls))

    def test_foreign_company_with_same_project_name_is_denied_before_supplier_reads(self):
        for name in NAMES:
            with self.subTest(route=name):
                cursor = Cursor(company_id=2)
                connection = Connection(cursor)
                route = load_routes(connection)[name]
                with self.assertRaises(HTTPException) as error:
                    route(7, current_user={"id": 1, "role": "директор", "company_id": 1})
                self.assertEqual(error.exception.status_code, 403)
                self.assertFalse(any("FROM suppliers" in query or "FROM supplier_offers" in query
                                     for query, _ in cursor.calls))
                self.assertTrue(connection.closed)
                self.assertTrue(cursor.closed)

    def test_missing_company_and_forbidden_package_fail_closed(self):
        for company_id, package_allowed, expected in ((None, True, 409), (1, False, 403)):
            for name in NAMES:
                with self.subTest(route=name, expected=expected):
                    connection = Connection(Cursor(company_id))
                    route = load_routes(connection, package_allowed=package_allowed)[name]
                    with self.assertRaises(HTTPException) as error:
                        route(7, current_user={"id": 1, "role": "директор", "company_id": 1})
                    self.assertEqual(error.exception.status_code, expected)
                    self.assertTrue(connection.closed)


if __name__ == "__main__":
    unittest.main()
