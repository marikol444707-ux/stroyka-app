import unittest
from unittest.mock import Mock, patch

from . import estimate_control as control
from .material_rows import row_package, is_supply_material, package_sections
from ..estimates import calculations


class MaterialPackages(unittest.TestCase):
    def test_only_effective_packages_count_once_per_estimate(self):
        source = [{"work_package": "Пакет-1", "sections_json": [{"items": [{"name": "Песок"}]}]}]
        self.assertEqual(package_sections(source, lambda x: x, "Пакет-3"), ({}, 0))
        source[0]["sections_json"][0]["items"].extend([{"workPackage": "Пакет-3"}] * 2)
        groups, count = package_sections(source, lambda x: x, "Пакет-3")
        self.assertEqual(list(groups), ["Пакет-3"])
        self.assertEqual(count, 1)

    def test_row_section_header_precedence(self):
        self.assertEqual(row_package({"work_package": " 3 "}, {"workPackage": "2"}, "1"), "3")
        self.assertEqual(row_package({"workPackage": " "}, {"workPackage": "2"}, "1"), "2")
        self.assertEqual(row_package({}, {}, "1"), "1")
        self.assertFalse(is_supply_material({"type": "work", "priceMaterial": 3}, "", lambda *_: "work"))

    def test_common_trade_category_with_cement_name_is_a_material(self):
        item = {
            "name": "Цемент ПЦ 500 Д0 (мешок 50 кг)",
            "type": "Общестрой",
            "unit": "шт",
            "priceMaterial": 0,
            "priceWork": 0,
        }
        with patch.object(calculations, "_norm_key_text", lambda value: str(value or "").lower()), \
             patch.object(calculations, "_float_or_zero", lambda value: float(value or 0)), \
             patch.object(calculations, "_estimate_import_line_total_backend", lambda item: 0):
            self.assertTrue(is_supply_material(item, "Материалы и комплектация", calculations._estimate_item_type_backend))

    def test_request_uses_only_row_package_and_scoped_estimate(self):
        row = dict(name="Цемент ПЦ 500", unit="шт", quantity=48, type="Общестрой",
                   priceMaterial=100, workPackage="Пакет-3")
        estimate = dict(work_package="Пакет-1", sections_json=[
            {"items": [dict(row, workPackage="Пакет-1", quantity=9)]}, {"items": []}, {"items": [row]}])
        cur = Mock()
        cur.fetchall.side_effect = [[estimate]] + [[]] * 8
        with patch.multiple(control, _positive_int_or_none=int, _estimate_sections=lambda x: x,
                            _material_control_key_resolved=lambda c, p, n, u, **kw: (n, u),
                            _cursor_rows_as_dicts=lambda c, rows: rows, _norm_base_unit=str,
                            _estimate_item_type_backend=lambda *_: "work", _float_or_zero=float,
                            _estimate_imported_quantity=lambda it: it["quantity"],
                            _estimate_import_line_total_backend=lambda it: 0,
                            _estimate_material_sum_backend=lambda it: 4800,
                            _estimate_item_sum_backend=lambda it: 4800,
                            _estimate_material_plan_issue_backend=lambda *_: "",
                            _material_match_tokens=str.split):
            result = control._supply_material_estimate_control(
                cur, {"name": "Школа", "companyId": 4, "id": 153}, row["name"], "шт", "Пакет-3")
        self.assertEqual(cur.execute.call_args_list[0].args[1], (4, 153))
        self.assertEqual(result["plannedQty"], 48)
        self.assertEqual(result["canonicalWorkPackage"], "Пакет-3")
        self.assertEqual(result["status"], "shortage_open")
