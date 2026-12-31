import unittest
from unittest.mock import Mock, patch

from fastapi import HTTPException
from . import helpers as journal
from .estimate_norms import load_position_norms, position_norm


def norm(value):
    return str(value or "").casefold().strip()


class PositionNormTests(unittest.TestCase):
    def setUp(self):
        self.work = dict(itemType="work", id=87, name="Окраска", workKey="W", quantity=20, unit="м2",
                         sourceNumbered=True, isImported=True, sourceRow=15)
        self.child = dict(itemType="material", name="Грунт", quantity=5, unit="кг", sourceRow=16,
                          parentWorkKey="W", isImported=True, sourceNumbered=False, importKind="resource",
                          resourceRole="material")
        self.sections = [{"name": "Стены", "items": [self.work, self.child]}]
        self.cur = Mock()
        self.cur.fetchone.return_value = {"sections_json": self.sections}
        self.options = dict(company_id=33, project_id=12, estimate_id=9, work_name="Окраска",
                            work_qty=4, work_unit="м2", section_name="Стены", estimate_item_key="87",
                            item_keys=lambda t, *a: [str(t["id"])], unit_key=norm)
        self.deps = patch.multiple(journal, _norm_key_text=norm, _norm_base_unit=norm,
                                   _estimate_item_key_candidates=self.options["item_keys"],
                                   _float_or_zero=lambda x: float(x or 0), WORKER_EXECUTION_ROLES={"мастер"},
                                   _material_control_key_resolved=lambda *a, **kw: ("грунт", "кг"))
        self.deps.start()
        self.addCleanup(self.deps.stop)

    def load(self, **kwargs):
        with patch("backend.features.estimates.calculations._work_no_material_norm_reason", return_value=""):
            return load_position_norms(self.cur, **{**self.options, **kwargs})

    def test_scopes_to_one_active_estimate_one_parent_and_exact_unit(self):
        values = self.load()
        sql, params = self.cur.execute.call_args.args
        self.assertEqual(params, (9, 33, 12))
        for part in ("company_id=%s", "project_id=%s", "status='Активная'"):
            self.assertIn(part, sql)
        self.assertEqual(position_norm(values, self.child, norm)["normQuantity"], 1)
        self.assertIsNone(position_norm(values, {**self.child, "unit": "л"}, norm))
        gkl = {"name": "ГКЛ перегородочный", "unit": "л"}
        self.assertEqual(
            position_norm({("гкл перегородочный", "лист"): 2}, gkl, norm)["normQuantity"],
            2,
        )
        for other in ({"work_unit": "м3"}, {"section_name": "Потолки"}, {"estimate_item_key": "88"},
                      {"work_name": "Штукатурка"}, {"project_id": None}, {"work_qty": 0}):
            self.assertEqual(self.load(**other), {})
        self.cur.fetchone.return_value = None
        self.assertEqual(self.load(), {})

    def test_ambiguity_deduction_or_standalone_material_does_not_create_limit(self):
        for variant in ({**self.work, "id": 88}, {**self.child, "quantity": -1, "itemType": "adjustment"},
                        {**self.child, "sourceNumbered": True}):
            self.sections[0]["items"] = [self.work, self.child, variant]
            self.assertEqual(self.load(), {})
        self.sections[0]["items"] = [self.work, self.child, {**self.child, "sourceRow": 17}]
        self.assertEqual(self.load(), {("грунт", "кг"): 2})

    def test_separate_batches_share_allowance_and_keep_stock_identifiers(self):
        opt = {k: v for k, v in self.options.items() if k not in ("item_keys", "unit_key")}
        parts = [{"name": n, "quantity": 3, "unit": "кг", "batch": i} for i, n in enumerate(("Грунт", "Грунт А"))]
        with patch.object(journal, "_server_work_material_norm", return_value={"normQuantity": 4.49}), \
                patch.object(journal, "load_position_norms") as load:
            check = journal._validate_work_material_norm_reasons
            with self.assertRaises(HTTPException) as error:
                check(parts, self.cur, actor_role="мастер", project="Дом", **opt)
            self.assertIn("1.51", error.exception.detail)
            with self.assertRaises(HTTPException):
                check(parts, self.cur, actor_role="директор", project="Дом", **opt)
            parts[1]["overNormReason"] = "Подтверждено замером"
            check(parts, self.cur, actor_role="директор", project="Дом", **opt)
            with self.assertRaises(HTTPException):
                check(parts, self.cur, actor_role="мастер", project="Дом", **opt)
            for t in parts:
                t["quantity"] = 2
            check(parts, self.cur, actor_role="мастер", project="Дом", **opt)
            self.assertEqual([t["batch"] for t in parts], [0, 1])
            load.assert_not_called()

    def test_fallback_uses_server_quantity_and_rejects_fake_norm(self):
        opt = {k: v for k, v in self.options.items() if k not in ("item_keys", "unit_key")}
        material = {"name": "Грунт", "quantity": 1, "unit": "кг", "normQuantity": 1000}
        with patch.object(journal, "_server_work_material_norm", return_value=None), \
                patch("backend.features.estimates.calculations._work_no_material_norm_reason", return_value=""):
            journal._validate_work_material_norm_reasons([material], self.cur, actor_role="мастер", **opt)
            self.assertEqual(material["normQuantity"], 1)
            self.cur.fetchone.return_value = None
            with self.assertRaises(HTTPException):
                journal._validate_work_material_norm_reasons([material], self.cur, actor_role="мастер", **opt)

    def test_flat_estimate_derives_materials_until_next_work(self):
        flat = [{"name": "Монтаж перегородок", "type": "work", "estimateItemKey": "flat-1",
                 "quantity": 85, "unit": "м2"},
                {"name": "Гипсокартон влагостойкий Knauf", "type": "material",
                 "quantity": 64, "unit": "л"},
                {"name": "Следующая работа", "type": "work", "quantity": 10,
                 "unit": "м2"},
                {"name": "Чужой материал", "type": "material", "quantity": 99,
                 "unit": "шт"}]
        self.cur.fetchone.return_value = {"sections_json": [{"name": "Общие работы", "items": flat}]}
        options = dict(self.options, section_name="Общие работы",
                       work_name="Монтаж перегородок", work_qty=8.5, estimate_item_key="flat-1",
                       item_keys=lambda t, *a: [str(t.get("estimateItemKey") or t.get("id") or "")])
        with patch("backend.features.estimates.calculations._work_no_material_norm_reason", return_value=""):
            values = load_position_norms(self.cur, **options)
        self.assertEqual(values, {("гипсокартон влагостойкий knauf", "л"): 6.4})
        alias_sections = [{"name": "Общие работы", "items": [
            {"name": "Укладка листов", "type": "work", "estimateItemKey": "flat-2", "quantity": 2, "unit": "м2"},
            {"name": "Лист", "type": "material", "quantity": 10, "unit": "штука"},
        ]}]
        self.cur.fetchone.return_value = {"sections_json": alias_sections}
        alias_options = dict(options, work_name="Укладка листов", work_qty=1, work_unit="м2",
                             estimate_item_key="flat-2",
                             unit_key=lambda value: {"штука": "шт"}.get(norm(value), norm(value)))
        with patch("backend.features.estimates.calculations._work_no_material_norm_reason", return_value=""):
            alias_values = load_position_norms(self.cur, **alias_options)
        self.assertEqual(alias_values, {("лист", "шт"): 5.0})

    def test_personal_sheet_alias_is_limited_to_gkl(self):
        with patch.object(journal, "_norm_base_unit", side_effect=norm):
            self.assertTrue(journal._personal_material_keys_match(
                ("гкл перегородочный", "лист"), ("гкл перегородочный", "л")
            ))
            self.assertFalse(journal._personal_material_keys_match(
                ("краска", "лист"), ("краска", "л")
            ))

    def test_cross_package_personal_issue_and_use_share_one_balance(self):
        cur = Mock()
        cur.fetchall.side_effect = [
            [],  # requested package has no issue
            [("ГКЛ", 5, "лист", "Мастер", 8)],  # signed issue in package A
            [{"materials_used": '[{"name":"ГКЛ","quantity":2,"unit":"лист","workPackage":"B"}]',
              "material_accounting_version": 1, "status": "Принято", "work_package": "B"}],
            [],  # no returns
        ]
        with patch.multiple(
            journal,
            _material_control_key_resolved=lambda *_args, **_kw: ("гкл", "лист"),
            _norm_base_unit=norm,
            _sql_norm_unit=lambda column: column,
            _positive_int_or_none=lambda value: int(value) if value else None,
        ):
            balance = journal._personal_material_balance(
                cur, "Объект", 8, "Мастер", "ГКЛ", "B", "лист", company_id=2,
            )
        self.assertEqual(balance["issued"], 5)
        self.assertEqual(balance["used"], 2)
        self.assertEqual(balance["available"], 3)

    def test_acceptance_shortage_records_warning_and_only_writes_available_stock(self):
        cur = Mock()
        cur.execute = Mock()
        with patch.multiple(
            journal,
            WORKER_EXECUTION_ROLES={"мастер"},
            _positive_int_or_none=lambda value: int(value) if value else None,
            _norm_base_unit=norm,
            _personal_material_balance=lambda *args, **kwargs: {"issued": 0, "available": 0},
            _stock_row_by_material_key=lambda *args, **kwargs: (7, "Песок", 2, "кг", 15),
            insert_movement=Mock(),
        ) as deps:
            result = journal._apply_material_work_writeoff(
                cur, "Объект", {"name": "Песок", "quantity": 5, "unit": "кг", "workPackage": "Основная"},
                {"id": 8, "name": "Мастер", "role": "мастер", "companyId": 2},
                "2026-12-31", project_id=12, allow_object_fallback=True,
            )
        self.assertEqual(result["warehouseQuantity"], 2)
        self.assertIn("Недостача материала", result["stockWarning"])
        self.assertEqual(cur.execute.call_args.args[1], (2, 7))

    def test_acceptance_missing_unit_does_not_block_or_create_zero_cost_movement(self):
        cur = Mock()
        with patch.multiple(
            journal,
            WORKER_EXECUTION_ROLES={"мастер"},
            _positive_int_or_none=lambda value: int(value) if value else None,
            _norm_base_unit=norm,
            _personal_material_balance=lambda *args, **kwargs: {"issued": 0, "available": 0},
            _stock_row_by_material_key=lambda *args, **kwargs: None,
        ):
            result = journal._apply_material_work_writeoff(
                cur, "Объект", {"name": "Краска", "quantity": 2, "unit": "лист", "workPackage": "Основная"},
                {"id": 8, "name": "Мастер", "role": "мастер", "companyId": 2},
                "2026-12-31", project_id=12, allow_object_fallback=True,
            )
        self.assertEqual(result["warehouseQuantity"], 0)
        self.assertIn("не найден на складе", result["stockWarning"])

    def test_strict_stock_lookup_prefers_exact_canonical_key_over_newer_fuzzy_row(self):
        cur = Mock()
        cur.fetchall.return_value = [
            (9, "Кабель ВВГ 3х1.5", 20, "м", 12),
            (8, "Кабель ВВГ 3х2.5", 5, "м", 18),
        ]
        with patch.multiple(
            journal,
            _material_control_key_resolved=lambda _cur, _project, name, unit, **_kw: (name, unit),
            _norm_base_unit=lambda value: value,
            _positive_int_or_none=lambda value: int(value) if value else None,
            _sql_norm_unit=lambda column: column,
            _material_units_compatible=lambda *_args: True,
            _material_name_match_score=lambda *_args: 0.9,
        ):
            row = journal._stock_row_by_material_key(
                cur, project="Объект", material_name="Кабель ВВГ 3х2.5", unit="м",
                work_package="Пакет-А", company_id=2, strict_work_package=True,
            )
        self.assertEqual(row[0], 8)

    def test_acceptance_estimate_norm_is_not_replaced_by_generic_server_rule(self):
        material = {
            "name": "Грунт", "quantity": 2, "unit": "кг",
            "normQuantity": 2, "normSource": "Ресурс позиции активной сметы",
            "autoNorm": True,
        }
        opt = {k: v for k, v in self.options.items() if k not in ("item_keys", "unit_key")}
        with patch.object(journal, "_server_work_material_norm",
                          return_value={"normQuantity": 1.2, "normSource": "primer"}), \
             patch.object(journal, "load_position_norms", return_value={("грунт", "кг"): 2}):
            journal._validate_work_material_norm_reasons(
                [material], self.cur, actor_role="директор", project="Дом",
                allow_acceptance_estimate_norm=True, **opt
            )
        self.assertEqual(material["normQuantity"], 2)
        self.assertEqual(material["normSource"], "Ресурс позиции активной сметы")

    def test_client_auto_norm_metadata_cannot_bypass_server_validation(self):
        material = {
            "name": "Грунт", "quantity": 5, "unit": "кг",
            "normQuantity": 1, "autoNorm": True,
            "autoNormSource": "acceptance_estimate",
        }
        opt = {k: v for k, v in self.options.items() if k not in ("item_keys", "unit_key")}
        with patch.object(journal, "_server_work_material_norm", return_value=None),                 patch.object(journal, "load_position_norms", return_value={}):
            with self.assertRaises(HTTPException):
                journal._validate_work_material_norm_reasons(
                    [material], self.cur, actor_role="мастер", project="Дом", **opt
                )
