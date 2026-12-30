from io import BytesIO
import unittest

from fastapi import FastAPI, UploadFile
from openpyxl import Workbook
from .routes import register_smeta_parser_module


class SimpleWorkbook(unittest.TestCase):
    def test_reordered_grand_columns_check_amounts_without_replacing_source(self):
        app = FastAPI()
        register_smeta_parser_module(app, {"get_current_user": lambda: {}})
        book = Workbook()
        sheet = book.active
        sheet.append(["Цена за единицу", "Единица измерения", "Количество", "Обоснование",
                      "Наименование работ и затрат", "Общая стоимость", "№ п/п"])
        sheet.append(["137,35", "м2", "2,5", "ГЭСН15", "Окраска", "343,38", 1])
        sheet.append([137.35, "м2", 2, "ГЭСН15", "Монтаж", 27.47, 2])
        sheet.append([25, "м2", "—", "ГЭСН15", "Ремонт", None, 3])
        sheet.append(["1,005", "м2", 1, "ГЭСН15", "Укладка", None, 4])
        sheet.append([5, "м2", None, "ГЭСН15", "Облицовка", 50, 5])
        sheet.append(["?", "м2", 5, "ГЭСН15", "Затирка", 50, 6])
        sheet.append([None, None, None, None, "Заголовок", None, None])
        sheet.append([1e100, "м2", 10, "ГЭСН15", "Проверка", None, 7])
        stream = BytesIO()
        book.save(stream)
        stream.seek(0)
        parse = next(r.endpoint for r in app.routes if r.path == "/parse-smeta")
        result = parse(UploadFile(stream, filename="grand.xlsx"), {})
        self.assertEqual(result["count"], 5)
        self.assertEqual([row["sourceRow"] for row in result["items"]], [2, 3, 5, 7, 9])
        self.assertIsNone(result["items"][3]["priceWork"])
        self.assertEqual(result["items"][1]["lineTotal"], 27.47)
        self.assertEqual(result["items"][2]["lineTotal"], 1.01)
        self.assertTrue(result["meta"]["requiresReview"])
        self.assertEqual([problem["row"] for problem in result["meta"]["lineIssues"]], [3, 4, 6, 7, 9])
        self.assertIn("274,70", result["meta"]["warning"])
        self.assertIn("строка пропущена", result["meta"]["warning"])
        from ..estimates.manual_rows import validated_sections
        validated_sections([{"items": result["items"]}])

    def test_scaled_rate_converted_once_and_checked_against_source_volume(self):
        app = FastAPI()
        register_smeta_parser_module(app, {"get_current_user": lambda: {}})
        book = Workbook()
        sheet = book.active
        sheet.append(["Наименование", "Ед.", "Кол-во", "Цена", "Сумма"])
        sheet.append(["Монтаж кабеля", "100 м", "2,5", "137,35", "343,38"])
        stream = BytesIO()
        book.save(stream)
        stream.seek(0)
        parse = next(r.endpoint for r in app.routes if r.path == "/parse-smeta")
        result = parse(UploadFile(stream, filename="cable.xlsx"), {})
        row = result["items"][0]
        self.assertEqual((row["quantity"], row["unit"], row["unitFactor"]), (250, "м", 100))
        self.assertEqual((row["rawQuantity"], row["baseUnitPrice"]), (2.5, 137.35))
        self.assertAlmostEqual(row["priceWork"], 1.3735)
        self.assertEqual(row["lineTotal"], 343.38)
        self.assertFalse(result["meta"].get("requiresReview"))

    def parse(self, money):
        app = FastAPI()
        register_smeta_parser_module(app, {"get_current_user": lambda: {}})
        book = Workbook()
        sheet = book.active
        sheet.append(["Наименование", "Ед.", "Кол-во"] + (["Цена", "Сумма"] if money else []))
        sheet.append(["Монтаж", "шт", 2] + ([0, 0] if money else []))
        stream = BytesIO()
        book.save(stream)
        stream.seek(0)
        file = UploadFile(stream, filename="simple.xlsx")
        return next(r.endpoint for r in app.routes if r.path == "/parse-smeta")(file, {})

    def test_named_columns_preserve_explicit_zero(self):
        result = self.parse(True)
        self.assertEqual(result["items"][0]["quantity"], 2)
        self.assertEqual(result["items"][0]["priceWork"], 0)
        self.assertFalse(result["meta"].get("warning"))

    def test_simple_table_with_code_does_not_multiply_quantity_by_price(self):
        app = FastAPI()
        register_smeta_parser_module(app, {"get_current_user": lambda: {}})
        book = Workbook()
        book.active.append(["№ п/п","Обоснование","Наименование работ и затрат","Единица измерения",
                            "Количество","Цена за единицу, руб.","Общая стоимость, руб."])
        book.active.append([1,"ГЭСН15-04-001-01","Монтаж","м2",2,137.35,274.70])
        stream = BytesIO()
        book.save(stream)
        stream.seek(0)
        parse = next(r.endpoint for r in app.routes if r.path == "/parse-smeta")
        row = parse(UploadFile(stream, filename="simple.xlsx"), {})["items"][0]
        self.assertEqual((row["quantity"], row["priceWork"], row["lineTotal"]), (2,137.35,274.70))

    def test_missing_prices_warn(self):
        meta = self.parse(False)["meta"]
        self.assertIn("цены не распознаны", meta["warning"])
        self.assertTrue(meta["requiresReview"])
