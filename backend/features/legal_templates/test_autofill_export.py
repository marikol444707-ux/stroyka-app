import unittest
import zipfile
from io import BytesIO

from backend.features.legal_templates.autofill import _city_from_address, format_ru_date, project_values
from backend.features.legal_templates.export import docx_bytes, pdf_bytes
from backend.features.legal_templates.render import render_document
from backend.features.legal_templates.catalog import load_placeholders


class AutofillFormattingTests(unittest.TestCase):
    def test_city_skips_postal_code_and_region(self):
        self.assertEqual(
            _city_from_address("355000, Ставропольский край, г. Ставрополь, ул. Ленина, 1"),
            "Ставрополь",
        )
        self.assertEqual(_city_from_address("с. Красногвардейское, ул. Мира, 2"), "с. Красногвардейское")
        self.assertEqual(_city_from_address("Кисловодск"), "Кисловодск")

    def test_iso_deadline_becomes_russian_date(self):
        self.assertEqual(format_ru_date("2027-06-30"), "30.06.2027")
        values = project_values({"name": "Лицей", "deadline": "2027-06-30"})
        self.assertEqual(values["work_end_date"], "30.06.2027")
        self.assertEqual(values["contract_end_date"], "30.06.2027")


class ExportQualityTests(unittest.TestCase):
    def _html(self):
        values = {item["key"]: item.get("example") or "значение" for item in load_placeholders()}
        return render_document("08_prilozhenie_tz_smeta_grafik", values=values)["html"]

    def test_docx_starts_with_russian_title_and_real_table(self):
        html = self._html()
        payload = docx_bytes(html, "Приложение: ТЗ, смета и график")
        with zipfile.ZipFile(BytesIO(payload)) as archive:
            xml = archive.read("word/document.xml").decode("utf-8")
        self.assertNotIn("08_prilozhenie_tz_smeta_grafik", xml)
        self.assertNotIn("01_podryad_b2b", xml)
        self.assertIn("<w:tbl>", xml)
        self.assertIn("w:tblBorders", xml)
        self.assertIn("Приложение", xml)

    def test_docx_does_not_prepend_template_slug(self):
        html = render_document("01_podryad_b2b", values={
            item["key"]: item.get("example") or "значение" for item in load_placeholders()
        })["html"]
        payload = docx_bytes(html, "01_podryad_b2b")
        with zipfile.ZipFile(BytesIO(payload)) as archive:
            xml = archive.read("word/document.xml").decode("utf-8")
        self.assertNotIn("01_podryad_b2b", xml)
        self.assertIn("ДОГОВОР СТРОИТЕЛЬНОГО ПОДРЯДА", xml)

    def test_pdf_renders_table_grid(self):
        html = (
            "<article><h1>Приложение</h1>"
            "<table><tr><th>Поле</th><th>Значение</th></tr>"
            "<tr><td>Объект</td><td>Лицей</td></tr></table></article>"
        )
        payload = pdf_bytes(html, "Приложение")
        self.assertTrue(payload.startswith(b"%PDF"))
        from pypdf import PdfReader
        text = "\n".join(page.extract_text() or "" for page in PdfReader(BytesIO(payload)).pages)
        self.assertIn("Приложение", text)
        self.assertIn("Лицей", text)
