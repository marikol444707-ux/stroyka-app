"""The normal delivery read path must not request exclusive table locks."""
import re
import unittest
from unittest.mock import patch

from backend.features.supplier_access.supplier_delivery_disclosure import ensure_delivery_visibility_columns
from backend.features.supplier_matching.matching import _ensure_supply_request_recipients_table
from backend.features.supply_requests import estimate_control


class CatalogCursor:
    def __init__(self, ready):
        self.ready = ready
        self.checks = []
        self.ddl = []

    def execute(self, sql, params=None):
        if "pg_catalog.pg_attribute" in sql:
            self.checks.append(params)
        else:
            self.ddl.append(sql.strip())

    def fetchone(self):
        return self.ready


class SupplyRuntimeSchemaTests(unittest.TestCase):
    def check_columns(self, cur):
        with patch.object(estimate_control, "_ensure_supply_request_recipients_table",
                          _ensure_supply_request_recipients_table):
            estimate_control._ensure_supply_runtime_columns(cur)
        ensure_delivery_visibility_columns(cur)

    def test_complete_database_uses_only_catalog_reads(self):
        for result in [(True,), {"ready": True}]:
            with self.subTest(result=result):
                cur = CatalogCursor(result)
                self.check_columns(cur)
                self.assertEqual(len(cur.checks), 3)
                self.assertEqual(cur.ddl, [])

    def test_legacy_path_preserves_all_columns_and_indexes(self):
        cur = CatalogCursor({"ready": False})
        self.check_columns(cur)
        checked = {(table, col) for tables, cols, _ in cur.checks for table, col in zip(tables, cols)}
        indexes = {name for _, _, names in cur.checks for name in names}
        legacy = "\n".join(cur.ddl)
        self.assertIn("CREATE TABLE IF NOT EXISTS supply_request_recipients", legacy)
        self.assertEqual(set(re.findall(r"ALTER TABLE (\w+) ADD COLUMN IF NOT EXISTS (\w+)", legacy)),
                         checked)
        self.assertEqual(set(re.findall(r"INDEX IF NOT EXISTS (\w+)", legacy)), indexes)
        self.assertEqual(len(indexes), 4)

    def test_recipient_indexes_checked_even_if_main_columns_exist(self):
        cur = CatalogCursor((True,))
        with patch.object(cur, "fetchone", side_effect=[(True,), (False,), (True,)]):
            self.check_columns(cur)
        self.assertTrue(cur.ddl)
        self.assertTrue(all("supply_request_recipients" in statement for statement in cur.ddl))
