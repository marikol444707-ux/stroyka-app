"""Regression coverage for acceptance stock scope and persisted units."""
import unittest

from backend.features.work_journal import helpers


class _Cursor:
    def __init__(self):
        self.queries = []

    def execute(self, sql, params):
        self.queries.append((sql, params))

    def fetchall(self):
        if len(self.queries) == 1:
            return []
        return [{"id": 9, "name": "Гипсокартон", "quantity": 10, "unit": "лист", "price": 100}]


class StockScopeFollowupTests(unittest.TestCase):
    def setUp(self):
        self._patch("_norm_base_unit", lambda value: str(value or "").strip().lower())
        self._patch("_sql_norm_unit", lambda column: "NORMALIZED(" + column + ")")
        self._patch("_positive_int_or_none", lambda value: int(value or 0) or None)
        self._patch("_material_control_key_resolved", lambda cur, project, name, unit, company_id=None: (
            str(name or "").strip().lower(), str(unit or "").strip().lower()
        ))

    def _patch(self, name, value):
        original = getattr(helpers, name)
        setattr(helpers, name, value)
        self.addCleanup(setattr, helpers, name, original)

    def test_object_stock_is_found_outside_work_package(self):
        cur = _Cursor()
        rows = helpers._stock_row_by_material_key(
            cur,
            project="Школа №14",
            material_name="Гипсокартон",
            unit="лист",
            work_package="Раздел 2",
            company_id=55,
            strict_work_package=False,
            all_rows=True,
        )
        self.assertEqual([row["id"] for row in rows], [9])
        self.assertEqual(len(cur.queries), 2)

    def test_writeoff_returns_normalized_unit_for_persisted_materials(self):
        movements = []
        self._patch("_personal_material_balance", lambda *args, **kwargs: {
            "issued": 10, "available": 10, "used": 0, "returned": 0,
        })
        original_insert = helpers.insert_movement
        helpers.insert_movement = lambda cur, **kwargs: movements.append(kwargs)
        self.addCleanup(setattr, helpers, "insert_movement", original_insert)
        result = helpers._apply_material_work_writeoff(
            object(),
            "Школа №14",
            {"name": "Гипсокартон", "unit": "л", "quantity": 1},
            {"id": 7, "name": "Мастер", "companyId": 55, "role": "мастер"},
            "2027-01-01",
            project_id=11,
        )
        self.assertEqual(result["unit"], "лист")
        self.assertEqual(movements[0]["unit"], "лист")


if __name__ == "__main__":
    unittest.main()
