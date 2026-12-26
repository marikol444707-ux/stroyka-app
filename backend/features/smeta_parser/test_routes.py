import asyncio
import unittest
from contextlib import asynccontextmanager
from io import BytesIO
from inspect import iscoroutinefunction
from unittest.mock import patch
from zipfile import ZipFile

import openpyxl

from backend.features.smeta_parser.routes import _wait_for_parse_slot, register_smeta_parser_module


class FakeApp:
    def __init__(self):
        self.routes = {}

    def post(self, path):
        def decorator(handler):
            self.routes[("POST", path)] = handler
            return handler
        return decorator


class FakeUpload:
    def __init__(self, filename, content=b""):
        self.filename = filename
        self.file = BytesIO(content)


class SmetaParserRouteTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.app = FakeApp()
        register_smeta_parser_module(self.app, {"get_current_user": lambda: {}})

    def test_registers_same_url(self):
        self.assertIn(("POST", "/parse-smeta"), self.app.routes)
        self.assertFalse(iscoroutinefunction(self.app.routes[("POST", "/parse-smeta")]))

    async def test_queued_imports_wait_before_worker_and_release_after_cancel(self):
        slot = asynccontextmanager(_wait_for_parse_slot)
        entered = asyncio.Event()
        release = asyncio.Event()

        async def parse():
            async with slot():
                entered.set()
                await release.wait()

        async with slot():
            active = asyncio.create_task(parse())
            await asyncio.wait_for(entered.wait(), timeout=2)
            entered.clear()
            queued = asyncio.create_task(parse())
            await asyncio.sleep(0)
            self.assertFalse(entered.is_set())
            active.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await active
            await asyncio.wait_for(entered.wait(), timeout=2)
            queued.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await queued
            release.set()
            await asyncio.wait_for(asyncio.create_task(parse()), timeout=2)

    def test_read_only_import_keeps_sparse_rows_past_incorrect_dimension(self):
        book = openpyxl.Workbook()
        book.active.append(["Наименование", "Единица", "Количество", "Цена", "Сумма"])
        book.active.append(["Грунтовка", "кг", 3, 10, 30])
        book.active["A12"] = "Плитка"
        book.active["B12"] = "м2"
        book.active["C12"] = 2
        book.active["D12"] = 25
        book.active["E12"] = 50
        book.create_sheet("Другой лист").append(["Клей", "кг", 1, 50, 50])
        original, exported = BytesIO(), BytesIO()
        book.save(original)
        with ZipFile(original) as src, ZipFile(exported, "w") as dest:
            for name in src.namelist():
                contents = src.read(name)
                if name == "xl/worksheets/sheet1.xml":
                    self.assertIn(b'A1:E12', contents)
                    contents = contents.replace(b'A1:E12', b'A1:E2')
                dest.writestr(name, contents)
        with patch.object(openpyxl, "load_workbook", wraps=openpyxl.load_workbook) as reader:
            result = self.app.routes[("POST", "/parse-smeta")](
                file=FakeUpload("sparse.xlsx", exported.getvalue()), _current_user={})
        self.assertTrue(reader.call_args.kwargs["read_only"])
        self.assertEqual([(row["name"], row["lineTotal"]) for row in result["items"]],
                         [("Грунтовка", 30), ("Плитка", 50)])

    def test_rejects_non_excel_extension(self):
        handler = self.app.routes[("POST", "/parse-smeta")]
        result = handler(file=FakeUpload("smeta.xls"), _current_user={})
        self.assertIn("error", result)
        self.assertIn(".xlsx", result["error"])

    def test_rejects_oversized_file(self):
        handler = self.app.routes[("POST", "/parse-smeta")]
        result = handler(file=FakeUpload("smeta.xlsx", b"x" * (15 * 1024 * 1024 + 1)), _current_user={})
        self.assertIn("error", result)
        self.assertIn("15", result["error"])

    def test_rejects_completed_work_act_as_estimate(self):
        workbook = openpyxl.Workbook()
        sheet = workbook.active
        sheet["A1"] = "Акт о приемке выполненных работ № 7"
        sheet["A2"] = "Наименование работ"
        content = BytesIO()
        workbook.save(content)

        handler = self.app.routes[("POST", "/parse-smeta")]
        result = handler(file=FakeUpload("выполнение.xlsx", content.getvalue()), _current_user={})

        self.assertIn("error", result)
        self.assertIn("акт", result["error"].lower())
        self.assertIn("ЛСР", result["error"])

    def test_cargo_tonnes_in_a_new_section_are_not_materials_of_previous_work(self):
        workbook = openpyxl.Workbook()
        sheet = workbook.active
        sheet["A1"] = "ЛОКАЛЬНЫЙ СМЕТНЫЙ РАСЧЕТ (СМЕТА)"
        sheet.append(["№ п/п", "Обоснование", "Наименование работ и затрат", None, None, None,
                      None, "Единица измерения", "на единицу измерения", "коэффициенты",
                      "всего с учетом коэффициентов", "на единицу измерения", "индекс",
                      "в текущем уровне цен", "коэффициенты", "всего в текущем уровне цен"])
        sheet.append(["Раздел 1. Двери"])
        sheet.append([1, "ГЭСН09-04", "Установка дверей", None, None, None, None, "шт", 2, 1, 2])
        sheet.append([None, None, "Всего по позиции"] + [None] * 12 + [120])
        sheet.append(["Раздел 2. Строительный мусор"])
        for number, code, name, unit, qty in [
            (2, "47-1", "Погрузка в автотранспортное средство", "1т груза", 9.2966),
            (3, "49-1", "Погрузка в автотранспортное средство", "1 т. груза", 83.6694),
            (4, "02-15-1-01-0060", "Перевозка грузов I класса", "1т\u00a0груза", 92.966),
        ]:
            sheet.append([number, code, name, None, None, None, None, unit, qty, 1, qty,
                          None, None, 100, None, round(qty * 100, 2)])
            sheet.append([None, None, "Всего по позиции"] + [None] * 12 + [round(qty * 100, 2)])
        buf = BytesIO()
        workbook.save(buf)
        result = self.app.routes[("POST", "/parse-smeta")](file=FakeUpload("freight.xlsx", buf.getvalue()), _current_user={})
        first, *cargo = result["items"]
        self.assertEqual(first["positionBaseTotal"], 120)
        self.assertEqual([row["quantity"] for row in cargo], [9.2966, 83.6694, 92.966])
        for row in cargo:
            self.assertEqual((row["type"], row["unit"]), ("transport", "т"))
            self.assertFalse(row.get("parentWorkKey"))

    def test_scaled_measures_retain_source_precision_and_place_unit(self):
        workbook = openpyxl.Workbook()
        sheet = workbook.active
        sheet["A1"] = "ЛОКАЛЬНЫЙ СМЕТНЫЙ РАСЧЕТ (СМЕТА)"
        sheet.append(["№ п/п", "Обоснование", "Наименование работ и затрат", None, None, None,
                      None, "Единица измерения", "на единицу измерения", "коэффициенты",
                      "всего с учетом коэффициентов", "на единицу измерения", "индекс",
                      "в текущем уровне цен", "коэффициенты", "всего в текущем уровне цен"])
        for number, (unit, qty) in enumerate([("100 мест", 1.35), ("1000 шт", 0.36864), ("т", 1.0484584)], 1):
            sheet.append([number, "ГЭСНр58-01", "Ремонт", None, None, None, None, unit, qty, 1, qty])
            sheet.append([None, None, "Всего по позиции"] + [None] * 12 + [300])
        buf = BytesIO()
        workbook.save(buf)
        result = self.app.routes[("POST", "/parse-smeta")](file=FakeUpload("test.xlsx", buf.getvalue()), _current_user={})
        first, second, tonnes = result["items"]
        self.assertEqual((first["unit"], first["quantity"]), ("мест", 135))
        self.assertEqual(second["rawQuantity"], 0.36864)
        self.assertEqual(second["quantity"], 368.64)
        self.assertEqual((tonnes["unit"], tonnes["quantity"]), ("т", 1.0484584))

    def test_lsr_keeps_measure_notes_multipliers_and_tonnes(self):
        workbook = openpyxl.Workbook()
        sheet = workbook.active
        sheet["A1"] = "ЛОКАЛЬНЫЙ СМЕТНЫЙ РАСЧЕТ (СМЕТА)"
        sheet.append(["№ п/п", "Обоснование", "Наименование работ и затрат", None, None, None,
                      None, "Единица измерения", "на единицу измерения", "коэффициенты",
                      "всего с учетом коэффициентов", "на единицу измерения", "индекс",
                      "в текущем уровне цен", "коэффициенты", "всего в текущем уровне цен"])
        rows = [
            ("Штукатурка стен", "100 м2", 59.35, "м2", 5935.0, 100),
            ("Штукатурка по камню", "100 м2 оштукатуриваемой поверхности", 40.544, "м2", 4054.4, 100),
            ("Устройство стяжки", "100 м2 стяжки", 12.3, "м2", 1230.0, 100),
            ("Устройство покрытия", "100 м2 покрытия", 8.5, "м2", 850.0, 100),
            ("Окраска стен", "100 м2 окрашиваемой поверхности", 7.25, "м2", 725.0, 100),
            ("Облицовка стен", "100 м2 поверхности облицовки", 6.1, "м2", 610.0, 100),
            ("Изоляция воздуховодов", "100 м2 поверхности воздуховодов", 3.4, "м2", 340.0, 100),
            ("Разработка грунта", "100 м3 грунта", 1.25, "м3", 125.0, 100),
            ("Покрытие пола", "10 м2 покрытия", 4.5, "м2", 45.0, 10),
            ("Окраска фасада", "1000 м2 покрытия", 0.8, "м2", 800.0, 1000),
            ("Изоляция больших плоскостей", "10000 м2 покрытия", 0.12, "м2", 1200.0, 10000),
            ("Прокладка трубопровода", "100 м трубопровода", 2.2, "м", 220.0, 100),
            ("Монтаж изделий", "1000 шт изделий", 0.36864, "шт", 368.64, 1000),
            ("Подача смеси", "100 кг смеси", 1.5, "кг", 150.0, 100),
            ("Кладка стен", "10 м3 кладки", 2.4, "м3", 24.0, 10),
            ("Монтаж конструкций", "1 т конструкций", 0.535, "т", 0.535, 1),
            ("Монтаж оборудования", "1 т оборудования", 1.2, "т", 1.2, 1),
            ("Установка арматуры", "1 т арматуры", 0.84, "т", 0.84, 1),
            ("Монтаж металла", "1 т металла", 2.05, "т", 2.05, 1),
        ]
        for number, (name, unit, qty, _base, _scaled, _factor) in enumerate(rows, 1):
            sheet.append([number, "ГЭСН15-04", name, None, None, None, None, unit, qty, 1, qty])
            sheet.append([None, None, "Всего по позиции"] + [None] * 12 + [1000])
        buf = BytesIO()
        workbook.save(buf)
        result = self.app.routes[("POST", "/parse-smeta")](
            file=FakeUpload("kislovodsk-lsr.xlsx", buf.getvalue()), _current_user={})
        self.assertNotIn("error", result)
        self.assertEqual(len(result["items"]), len(rows))
        for item, (name, raw_unit, raw_qty, unit, quantity, factor) in zip(result["items"], rows):
            with self.subTest(name=name, raw_unit=raw_unit):
                self.assertEqual(item["name"], name)
                self.assertEqual(item["rawUnit"], raw_unit)
                self.assertEqual(item["rawQuantity"], raw_qty)
                self.assertEqual(item["unit"], unit)
                self.assertEqual(item["quantity"], quantity)
                self.assertEqual(item["unitFactor"], factor)

    def test_small_discrepancy_never_creates_a_balancing_item(self):
        for total in (300.08, 297):
            with self.subTest(total=total):
                workbook = openpyxl.Workbook()
                sheet = workbook.active
                sheet["A1"] = "ЛОКАЛЬНЫЙ СМЕТНЫЙ РАСЧЕТ (СМЕТА)"
                sheet.append(["№ п/п", "Обоснование", "Наименование работ и затрат", None, None, None,
                              None, "Единица измерения", "на единицу измерения", "коэффициенты",
                              "всего с учетом коэффициентов", "на единицу измерения", "индекс",
                              "в текущем уровне цен", "коэффициенты", "всего в текущем уровне цен"])
                sheet.append([1, "ФСБЦ-01", "Кабель", None, None, None, None, "м", 2, 1, 2, 100, 1.5, 150, 1, 300])
                sheet.append([None, None, "ВСЕГО по смете"] + [None] * 12 + [total])
                buf = BytesIO()
                workbook.save(buf)
                result = self.app.routes[("POST", "/parse-smeta")](file=FakeUpload("test.xlsx", buf.getvalue()), _current_user={})
                self.assertTrue(result["meta"]["totalMismatch"])
                self.assertEqual(result["meta"]["parsedTotal"], 300)
                self.assertEqual(result["count"], 1)

    def test_separate_vat_only_for_balanced_explicit_totals(self):
        for tax, gross, expected in [(66, 366, True), (60, 360, True), (65.99, 366, False),
                                     (None, 366, False), (66, 300, False), (-66, 366, False)]:
            with self.subTest(tax=tax, gross=gross):
                workbook = openpyxl.Workbook()
                sheet = workbook.active
                sheet["A1"] = "ЛОКАЛЬНЫЙ СМЕТНЫЙ РАСЧЕТ (СМЕТА)"
                sheet.append(["№ п/п", "Обоснование", "Наименование работ и затрат", None, None, None,
                              None, "Единица измерения", "на единицу измерения", "коэффициенты",
                              "всего с учетом коэффициентов", "на единицу измерения", "индекс",
                              "в текущем уровне цен", "коэффициенты", "всего в текущем уровне цен"])
                sheet.append([1, "ФСБЦ-01", "Кабель", None, None, None, None, "м", 2, 1, 2, 100, 1.5, 150, 1, 300])
                for label, value in [("Всего по позиции", 300), ("ВСЕГО по смете без НДС", 300),
                                     ("Налоги и обязательные платежи НДС", tax),
                                     ("ВСЕГО по смете с учётом НДС", gross)]:
                    sheet.append([None, None, label] + [None] * 12 + [value])
                buf = BytesIO()
                workbook.save(buf)
                result = self.app.routes[("POST", "/parse-smeta")](file=FakeUpload("test.xlsx", buf.getvalue()), _current_user={})
                self.assertNotIn("error", result)
                self.assertEqual(result["meta"]["parsedTotal"], gross if expected else 300)
                self.assertEqual(result["meta"]["totalMismatch"], not expected and gross != 300)
                self.assertEqual(result["items"][0]["total"], 300)
                self.assertEqual(result["count"], 2 if expected else 1)
                if expected:
                    self.assertEqual(result["meta"]["vat"]["vatAmount"], tax)
                    self.assertEqual(result["items"][1]["type"], "overhead")
                    self.assertEqual(result["items"][1]["totalWork"], 0)
                    self.assertEqual(result["items"][1]["totalMaterial"], 0)

    def test_uses_explicit_grand_total_and_keeps_all_position_costs(self):
        workbook = openpyxl.Workbook()
        sheet = workbook.active
        sheet["A1"] = "Индексы изменения сметной стоимости. Письмо Минстроя России № 69894-ИФ/09"
        sheet["A2"] = "Сметная стоимость"
        sheet["D2"] = 20.8
        sheet["E2"] = "тыс.руб."
        headers = {
            "A3": "№ п/п",
            "B3": "Обоснование",
            "C3": "Наименование работ и затрат",
            "H3": "Единица измерения",
            "I3": "на единицу измерения",
            "J3": "коэффициенты",
            "K3": "всего с учетом коэффициентов",
            "L3": "на единицу измерения в базисном уровне цен",
            "M3": "индекс",
            "N3": "на единицу измерения в текущем уровне цен",
            "O3": "коэффициенты",
            "P3": "всего в текущем уровне цен",
        }
        for cell, value in headers.items():
            sheet[cell] = value
        sheet.append([1, "ГЭСНм08-01", "Монтаж оборудования", None, None, None, None, "шт", 1, 1, 1])
        sheet.append([None, "1", "ОТ(ЗТ)", None, None, None, None, "чел.-ч", None, None, 1, None, None, None, None, 10000])
        sheet.append([None, "1", "ОТм(ЗТм)", None, None, None, None, "чел.-ч", None, None, 1, None, None, None, None, 2000])
        sheet.append([None, "4", "М", None, None, None, None, None, None, None, None, None, None, None, None, 3000])
        sheet.append([1.1, "421/пр_2020", "Вспомогательные ненормируемые материальные ресурсы", None, None, None, None, "%", 2, None, 2, None, None, None, None, 500])
        sheet.append([None, "Пр/812", "НР Монтажные работы", None, None, None, None, "%", 80, None, 80, None, None, None, None, 4000])
        sheet.append([None, "Пр/774", "СП Монтажные работы", None, None, None, None, "%", 20, None, 20, None, None, None, None, 1000])
        sheet.append([None, None, "Всего по позиции", None, None, None, None, None, None, None, None, None, None, 19000, None, 20500])
        sheet.append([2, "ФСБЦ-01", "Кабель", None, None, None, None, "м", 2, 1, 2, 100, 1.5, 150, 1, 300])
        sheet.append([None, None, "Всего по позиции", None, None, None, None, None, None, None, None, None, None, 150, None, 300])
        sheet.append([None, None, "ВСЕГО по смете", None, None, None, None, None, None, None, None, None, None, None, None, 20800])
        content = BytesIO()
        workbook.save(content)

        handler = self.app.routes[("POST", "/parse-smeta")]
        result = handler(file=FakeUpload("сети-связи.xlsx", content.getvalue()), _current_user={})

        self.assertNotIn("error", result)
        self.assertEqual(result["meta"]["declaredTotal"], 20800)
        self.assertEqual(result["meta"]["parsedTotal"], 20800)
        self.assertFalse(result["meta"]["totalMismatch"])
        cable = next(item for item in result["items"] if item["name"] == "Кабель")
        self.assertEqual(cable["total"], 300)
        self.assertFalse(any(item.get("importKind") == "reconciliation" for item in result["items"]))

    def test_uses_separate_current_total_column_in_legacy_grand_smeta(self):
        workbook = openpyxl.Workbook()
        sheet = workbook.active
        headers = {
            "A3": "№ п/п",
            "B3": "Обоснование",
            "C3": "Наименование работ и затрат",
            "F3": "Единица измерения",
            "G3": "Количество",
            "J3": "Сметная стоимость в базисном уровне цен, руб.",
            "M3": "Индексы",
            "N3": "Сметная стоимость в текущем уровне цен, руб.",
            "G4": "на единицу",
            "H4": "коэффициенты",
            "I4": "всего с учетом коэффициентов",
            "J4": "на единицу",
            "K4": "коэффициенты",
            "L4": "всего",
        }
        for cell, value in headers.items():
            sheet[cell] = value
        sheet.append([1, "ГЭСНм08-01", "Монтаж оборудования", None, None, "шт", 1, 1, 1])
        sheet.append([None, "Пр/812", "НР Монтажные работы", None, None, "%", 95, None, 95, None, None, 100, None, 3704])
        sheet.append([None, None, "Всего по позиции", None, None, None, None, None, None, None, None, 100, None, 3704])
        sheet.append([None, None, "ВСЕГО по смете", None, None, None, None, None, None, None, None, 100, None, 3704])
        content = BytesIO()
        workbook.save(content)

        handler = self.app.routes[("POST", "/parse-smeta")]
        result = handler(file=FakeUpload("старая-гранд-смета.xlsx", content.getvalue()), _current_user={})

        self.assertNotIn("error", result)
        work = next(item for item in result["items"] if item["name"] == "Монтаж оборудования")
        self.assertEqual(work["total"], 3704)
        self.assertEqual(result["meta"]["declaredTotal"], 3704)
        self.assertEqual(result["meta"]["parsedTotal"], 3704)
        self.assertFalse(any(item.get("importKind") == "reconciliation" for item in result["items"]))


if __name__ == "__main__":
    unittest.main()
