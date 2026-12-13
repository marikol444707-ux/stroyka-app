from io import BytesIO
import unittest

from fastapi import FastAPI, UploadFile
from openpyxl import Workbook
from .routes import register_smeta_parser_module


class SimpleWorkbook(unittest.TestCase):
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

    def test_missing_prices_warn(self):
        self.assertIn("цены не распознаны", self.parse(False)["meta"]["warning"])
