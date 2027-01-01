"""Unit coverage for acceptance-time physical material posting orchestration."""
import json
import unittest

from backend.features.work_acceptance import service


class AcceptanceMaterialWriteoffTests(unittest.TestCase):
    def deps(self, calls, split=None):
        def items(raw, package):
            return json.loads(raw) if isinstance(raw, str) else list(raw or [])
        def scale(rows, ratio):
            return [{**row, "quantity": round(float(row["quantity"]) * ratio, 6)} for row in rows]
        def material_map(rows, cur, project, company_id=None):
            return {(row["name"], row.get("unit", "")): dict(row) for row in rows}
        def apply(cur, project, material, owner, date_value, fallback, **kwargs):
            calls.append((project, dict(material), dict(owner), kwargs))
            return split or {"personalQuantity": material["quantity"], "warehouseQuantity": 0}
        return {
            "work_material_items": items,
            "scale_work_materials": scale,
            "estimate_norm_materials": lambda cur, work, qty: [],
            "force_material_package": lambda rows, package: rows,
            "work_material_map": material_map,
            "apply_material_work_writeoff": apply,
        }

    def test_consumes_accepted_quantity_once_and_uses_master_then_object(self):
        calls = []
        work = {
            "quantity": 2,
            "materials_used": json.dumps([{"name": "Гипсокартон", "unit": "лист", "quantity": 2}]),
            "material_accounting_version": 1,
            "master_id": 7,
            "master_name": "Мастер",
            "company_id": 55,
            "date": "2027-01-01",
            "work_package": "Основная",
        }
        rows, warnings = service.acceptance_material_writeoff(
            object(), work, {"id": 11, "name": "Объект", "companyId": 55}, 1,
            self.deps(calls, {"personalQuantity": 0.5, "warehouseQuantity": 0.5}),
        )
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][1]["quantity"], 1.0)
        self.assertTrue(calls[0][3]["allow_object_fallback"])
        self.assertEqual(rows[0]["warehouseQuantity"], 0.5)
        self.assertEqual(warnings, [])

    def test_missing_object_stock_is_warning_and_does_not_block_acceptance(self):
        calls = []
        work = {
            "quantity": 1,
            "materials_used": [{"name": "Профиль ПН", "unit": "шт", "quantity": 1}],
            "master_id": 7,
            "master_name": "Мастер",
            "company_id": 55,
            "date": "2027-01-01",
            "work_package": "Основная",
        }
        rows, warnings = service.acceptance_material_writeoff(
            object(), work, {"id": 11, "name": "Объект", "companyId": 55}, 1,
            self.deps(calls, {
                "personalQuantity": 0,
                "warehouseQuantity": 0,
                "stockWarning": "Материал «Профиль ПН» не найден",
            }),
        )
        self.assertEqual(len(rows), 1)
        self.assertEqual(warnings, ["Материал «Профиль ПН» не найден"])

    def test_legacy_rows_with_persisted_split_are_not_written_again(self):
        calls = []
        rows, warnings = service.acceptance_material_writeoff(
            object(),
            {
                "quantity": 1,
                "materials_used": json.dumps([{
                    "name": "Гипсокартон",
                    "unit": "лист",
                    "quantity": 1,
                    "personalQuantity": 1,
                    "warehouseQuantity": 0,
                    "warehouseSources": [],
                }]),
                "material_accounting_version": 1,
            },
            {"id": 11, "name": "Объект", "companyId": 55},
            1,
            self.deps(calls),
        )
        self.assertEqual(len(rows), 1)
        self.assertEqual((warnings, calls), ([], []))

    def test_v2_submission_is_not_written_again_on_acceptance(self):
        calls = []
        rows, warnings = service.acceptance_material_writeoff(
            object(),
            {"quantity": 1, "materials_used": "[]", "material_accounting_version": 2},
            {"id": 11, "name": "Объект", "companyId": 55},
            1,
            self.deps(calls),
        )
        self.assertEqual((rows, warnings, calls), ([], [], []))


if __name__ == "__main__":
    unittest.main()