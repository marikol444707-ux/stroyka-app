import unittest
from io import BytesIO

import openpyxl

from .grand_totals import contract_charges, lsr_charges
from .routes import register_smeta_parser_module
from .test_routes import FakeApp, FakeUpload


def row(label, base=None, index=None, current=None):
    return [None, None, label] + [None] * 8 + [base, index, current]


COLUMNS = dict(name=2, cost_total=11, cost_index=12, cost_current_total=13)


class GrandTotalsTests(unittest.TestCase):
    def parse(self, rows, grey=()):
        book = openpyxl.Workbook()
        ws = book.active
        ws.append(["№ п/п", "Обоснование", "Наименование работ и затрат", None, None, "Единица измерения",
                   "Количество", None, None, "Сметная стоимость в базисном уровне цен, руб.", None, None,
                   "Индексы", "Сметная стоимость в текущем уровне цен, руб."])
        ws.append([None] * 6 + ["на единицу", "коэффициенты", "всего с учетом коэффициентов",
                                "на единицу", "коэффициенты", "всего"])
        for values in rows:
            ws.append(values)
        for i in grey:
            ws.cell(i, 3).font = openpyxl.styles.Font(color="FF7F7F7F")
        stream = BytesIO()
        book.save(stream)
        app = FakeApp()
        register_smeta_parser_module(app, {"get_current_user": lambda: {}})
        return app.routes["POST", "/parse-smeta"](file=FakeUpload("test.xlsx", stream.getvalue()), _current_user={})

    def test_index_only_from_matching_group_base_and_printed_product(self):
        rows = [row("М", 100), row("Итоги по смете:"), row("материалы", 100, 7.22, 722)]
        items = [dict(type="material", sourceNumbered=False, baseTotal=100, total=721.98)]
        charge, = lsr_charges(rows, items, COLUMNS)
        self.assertEqual((charge["total"], charge["type"], charge["sourceRow"]), (0.02, "overhead", 3))
        self.assertEqual(items[0]["total"], 721.98)
        for unsafe in (row("материалы", 99, 7, 693), row("материалы", 100, 7.22, 722.03),
                       row("материалы", 100, 11, 1100), row("Всего", 100, 7.22, 722)):
            self.assertEqual(lsr_charges(rows[:2] + [unsafe], items, COLUMNS), [])

    def test_only_verified_inflation_and_tender_blocks(self):
        rows = [row("Итоги по смете:"), row("Индекс фактической инфляции 1,10", current=10),
                row("Всего с учетом доп. работ и затрат", current=110),
                row("С учетом тендерного коэффициента Ктенд.= 0,9", current=99)]
        items = [dict(type="work", total=100)]
        self.assertEqual([t["total"] for t in lsr_charges(rows, items, COLUMNS)], [10, -11])
        for i in range(1, 4):
            modified = [r.copy() for r in rows]
            modified[i][-1] += 0.01
            self.assertEqual(lsr_charges(modified, items, COLUMNS), [])

    def test_compensation_not_inferred_from_difference(self):
        rows = [row("Итоги по смете:"), row("Всего", current=100),
                row("Компенсация НДС при УСН", current=15), row("ВСЕГО по смете", current=115)]
        self.assertEqual(lsr_charges(rows, [{"total": 100}], COLUMNS)[0]["total"], 15)
        self.assertFalse(lsr_charges(rows, [{"total": 101}], COLUMNS))

    def test_contract_charges_skip_numbered_rows_and_duplicates(self):
        reserve = [None] * 4 + ["Непредвиденные затраты", None, None, "руб", 1, 15, 15]
        adjustment = [None, "Корректировка сметной стоимости"] + [None] * 8 + [-0.59]
        self.assertEqual([t["total"] for t in contract_charges([reserve, adjustment])], [15, -0.59])
        self.assertFalse(contract_charges([reserve, reserve, [3] + adjustment[1:]]))

    def test_gray_alternatives_require_balanced_sections_and_manual_review(self):
        rows = [["Раздел 1. Стены"],
                [1, "ФССЦ-01", "Плитка А", None, None, "м2", 1, 1, 1, 20, None, 20],
                row("Всего по позиции", 20),
                [1, "ФССЦ-02", "Плитка Б", None, None, "м2", 1, 1, 1, 100, None, 100],
                row("Всего по позиции", 100), row("Всего по разделу 1", 100),
                row("Итоги по смете:"), row("Строительные работы", 100, 2, 200),
                row("Всего", 100, current=200), row("Непредвиденные затраты 2%", current=4),
                row("Всего с непредвиденными", current=204), row("0,9", current=183.6),
                row("ВСЕГО по смете", current=183.6)]
        result = self.parse(rows, grey=[4])
        self.assertEqual(result["meta"]["excludedRows"], [4])
        self.assertTrue(result["meta"]["requiresReview"])
        self.assertFalse(result["meta"]["totalMismatch"])
        self.assertEqual(result["items"][0]["name"], "Плитка Б")
        self.assertEqual(result["items"][0]["total"], 100)
        self.assertTrue(self.parse(rows)["meta"]["totalMismatch"])
        rows[5][11] = 101
        unsafe = self.parse(rows, grey=[4])
        self.assertEqual(len(unsafe["items"]), 2)
        self.assertNotIn("excludedRows", unsafe["meta"])

    def test_photoelectric_item_and_zero_totals(self):
        result = self.parse([
            ["1\nО", "ФССЦ-01", "Извещатель фотоэлектрический", None, None, "шт", 2, 1, 2, 20, 1, 40],
            row("Всего по позиции", 40),
            [2, "ФССЦ-02", "Плитка для стен", None, None, "шт", 1, 1, 1, 1000, 0, 0],
            row("Итоги по смете:"), row("Инженерное оборудование", 40, 4, 160),
            row("Материалы", 0, 7, 0), row("ВСЕГО по смете", 40, current=160)])
        self.assertEqual(result["items"][0]["type"], "equipment")
        self.assertEqual(result["items"][1]["total"], 0)
        self.assertEqual(result["meta"]["parsedTotal"], 160)
