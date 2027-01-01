"""Regression tests for material unit aliases used by acceptance write-off."""
import unittest

from backend.core import shared
from backend.features.estimates import calculations
from backend.features.work_journal import helpers


class MaterialUnitNormalizationTests(unittest.TestCase):
    def _patch(self, module, name, value):
        original = getattr(module, name)
        setattr(module, name, value)
        self.addCleanup(setattr, module, name, original)

    def setUp(self):
        self._patch(shared, "_norm_key_text", lambda value: str(value or "").strip().lower())
        self._patch(helpers, "_norm_base_unit", shared._norm_base_unit)
        self._patch(helpers, "WORKER_EXECUTION_ROLES", {"мастер"})
        self._patch(helpers, "_positive_int_or_none", lambda value: int(value or 0) or None)
        self._patch(helpers, "_float_or_zero", lambda value: float(value or 0))
        self._patch(helpers, "_sql_norm_unit", calculations._sql_norm_unit)
        self._patch(helpers, "_material_control_key_resolved", lambda cur, project, name, unit, company_id=None: (
            str(name or "").strip().lower(), shared._norm_base_unit(unit)
        ))
        self._patch(helpers, "_personal_material_balance", lambda *args, **kwargs: {
            "issued": 10, "available": 10, "used": 0, "returned": 0,
        })

    def test_sheet_aliases_normalize_to_sheet(self):
        self.assertEqual(shared._norm_base_unit("лист"), "лист")
        self.assertEqual(shared._norm_base_unit("лис."), "лист")

    def test_ordinary_liters_remain_liters(self):
        self.assertEqual(shared._norm_base_unit("л"), "л")

    def test_primer_for_gypsum_is_not_a_sheet_alias(self):
        movements = []
        original_insert = helpers.insert_movement
        helpers.insert_movement = lambda cur, **kwargs: movements.append(kwargs)
        self.addCleanup(setattr, helpers, "insert_movement", original_insert)
        result = helpers._apply_material_work_writeoff(
            object(),
            "Объект",
            {"name": "Грунтовка для гипсокартона", "unit": "л", "quantity": 1},
            {"id": 7, "name": "Мастер", "companyId": 55, "role": "мастер"},
            "2027-01-01",
            project_id=11,
            allow_object_fallback=True,
        )
        self.assertEqual(result["personalQuantity"], 1)
        self.assertEqual(movements[0]["unit"], "л")

    def test_stock_lookup_canonicalizes_legacy_sheet_unit(self):
        class Cursor:
            def __init__(self):
                self.sql = ""
                self.params = None
            def execute(self, sql, params):
                self.sql, self.params = sql, params
            def fetchall(self):
                return [{"id": 9, "name": "Гипсокартон", "quantity": 5, "unit": "лис.", "price": 100}]

        cur = Cursor()
        rows = helpers._stock_row_by_material_key(
            cur,
            project="Объект",
            material_name="Гипсокартон",
            unit="лист",
            work_package="Основная",
            company_id=55,
            strict_work_package=True,
            all_rows=True,
        )
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["id"], 9)
        self.assertIn("CASE", cur.sql)
        self.assertIn("лист", cur.params)

    def test_gypsum_l_alias_is_posted_as_sheet(self):
        movements = []
        original_insert = helpers.insert_movement
        helpers.insert_movement = lambda cur, **kwargs: movements.append(kwargs)
        try:
            result = helpers._apply_material_work_writeoff(
                object(),
                "Объект",
                {"name": "Гипсокартон влагостойкий", "unit": "л", "quantity": 1},
                {"id": 7, "name": "Мастер", "companyId": 55, "role": "мастер"},
                "2027-01-01",
                project_id=11,
                allow_object_fallback=True,
            )
        finally:
            helpers.insert_movement = original_insert
        self.assertEqual(result["personalQuantity"], 1)
        self.assertEqual(movements[0]["unit"], "лист")
        self.assertEqual(movements[0]["movement_type"], "расход (работа мастера)")


if __name__ == "__main__":
    unittest.main()