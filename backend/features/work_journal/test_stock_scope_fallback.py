"""Regression coverage for acceptance stock scope and persisted units."""
import unittest

from backend.features.work_journal import helpers


class _Cursor:
    def __init__(self, rows=None):
        self.queries = []
        self.rows = rows

    def execute(self, sql, params):
        self.queries.append((sql, params))

    def fetchall(self):
        if self.rows is not None:
            return self.rows if len(self.queries) > 1 else []
        if len(self.queries) == 1:
            return []
        return [{"id": 9, "name": "Гипсокартон", "quantity": 10, "unit": "лист", "price": 100}]


class _LegacyInPackageCursor:
    def __init__(self):
        self.queries = []

    def execute(self, sql, params):
        self.queries.append((sql, params))

    def fetchall(self):
        return [{"id": 8, "name": "Кабель ВВГ 3х1.5", "quantity": 10, "unit": "м", "price": 100}]


class _PersonalBalanceCursor:
    def __init__(self):
        self.queries = []

    def execute(self, sql, params):
        self.queries.append((sql, params))

    def fetchall(self):
        sql = self.queries[-1][0]
        if "FROM material_transfers" in sql:
            if "COALESCE(NULLIF(work_package" in sql:
                return []
            return [{
                "material_name": "Гипсокартон",
                "quantity": 6,
                "unit": "лист",
                "to_person": "Мастер",
                "to_user_id": 7,
            }]
        if "FROM work_journal" in sql or "FROM warehouse_history" in sql:
            return []
        return []


class StockScopeFollowupTests(unittest.TestCase):
    def setUp(self):
        self._patch("_norm_base_unit", lambda value: str(value or "").strip().lower())
        self._patch("_sql_norm_unit", lambda column: "NORMALIZED(" + column + ")")
        self._patch("_positive_int_or_none", lambda value: int(value or 0) or None)
        self._patch("WORKER_EXECUTION_ROLES", {"мастер"})
        self._patch("_material_control_key_resolved", lambda cur, project, name, unit, company_id=None: (
            str(name or "").strip().lower(), str(unit or "").strip().lower()
        ))
        self._patch("_material_units_compatible", lambda left, right: True)
        self._patch("_material_name_match_score", lambda left, right: 0.82)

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
            exact_only=True,
        )
        self.assertEqual([row["id"] for row in rows], [9])
        self.assertEqual(len(cur.queries), 2)

    def test_fallback_keeps_exact_material_identity(self):
        cur = _Cursor(rows=[
            {"id": 8, "name": "Гипсокартон влагостойкий", "quantity": 10, "unit": "лист", "price": 100},
            {"id": 9, "name": "Гипсокартон", "quantity": 10, "unit": "лист", "price": 100},
        ])
        rows = helpers._stock_row_by_material_key(
            cur,
            project="Школа №14",
            material_name="Гипсокартон",
            unit="лист",
            work_package="Раздел 2",
            company_id=55,
            strict_work_package=False,
            all_rows=True,
            exact_only=True,
        )
        self.assertEqual([row["id"] for row in rows], [9])

    def test_legacy_in_package_lookup_keeps_fuzzy_matching(self):
        cur = _LegacyInPackageCursor()
        rows = helpers._stock_row_by_material_key(
            cur,
            project="Школа №14",
            material_name="Кабель ВВГ 3х2.5",
            unit="м",
            work_package="Раздел 2",
            company_id=55,
            strict_work_package=False,
            all_rows=True,
            exact_only=False,
        )
        self.assertEqual([row["id"] for row in rows], [8])

    def test_personal_stock_is_found_outside_work_package(self):
        cur = _PersonalBalanceCursor()
        balance = helpers._personal_material_balance(
            cur,
            project="Школа №14",
            person_id=7,
            person_name="Мастер",
            material_name="Гипсокартон",
            work_package="Раздел 2",
            unit="лист",
            company_id=55,
        )
        self.assertEqual(balance["issued"], 6)
        self.assertEqual(balance["available"], 6)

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
