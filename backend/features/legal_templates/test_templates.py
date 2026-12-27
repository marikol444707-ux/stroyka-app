import json
import subprocess
import sys
import unittest
from pathlib import Path

from backend.features.legal_templates.catalog import (
    PLACEHOLDERS_PATH,
    catalog_payload,
    load_placeholders,
    template_files,
)
from backend.features.legal_templates.export import docx_bytes, html_bytes, pdf_bytes
from backend.features.legal_templates.render import render_document, strip_comments
from backend.features.legal_templates.templates import check_placeholders


ROOT = Path(__file__).resolve().parent
TEMPLATES = ROOT / "templates"


class LegalTemplateCatalogTests(unittest.TestCase):
    def test_thirteen_templates_and_286_keys(self):
        files = template_files()
        self.assertEqual(len(files), 13)
        placeholders = load_placeholders()
        self.assertEqual(len(placeholders), 286)
        catalog = catalog_payload()
        self.assertEqual(catalog["templateCount"], 13)
        self.assertEqual(catalog["placeholderCount"], 286)
        self.assertEqual([group["label"] for group in catalog["groups"]], [
            "Договоры", "Приложения и акты", "Письма и претензии",
        ])

    def test_placeholder_validator_and_no_personal_requisites(self):
        completed = subprocess.run(
            [sys.executable, str(TEMPLATES / "check_placeholders.py")],
            cwd=TEMPLATES,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(completed.returncode, 0, completed.stdout + completed.stderr)
        self.assertIn("ИТОГ: OK", completed.stdout)
        banned = ["Буцыкин", "Альянс", "261103507630", "2611008712", "Николай", "Красногвардейск"]
        for path in TEMPLATES.glob("*"):
            if path.suffix not in {".md", ".json"}:
                continue
            text = path.read_text(encoding="utf-8").lower()
            for item in banned:
                self.assertNotIn(item.lower(), text, path.name)

    def test_registry_keys_match_templates(self):
        used = set()
        for filename in template_files():
            text = (TEMPLATES / filename).read_text(encoding="utf-8")
            used.update(check_placeholders.TOKEN.findall(text))
        registry = {item["key"] for item in json.loads(PLACEHOLDERS_PATH.read_text(encoding="utf-8"))["placeholders"]}
        self.assertEqual(used, registry)


class LegalTemplateRenderTests(unittest.TestCase):
    def _values(self):
        return {item["key"]: item.get("example") or "значение" for item in load_placeholders()}

    def test_comments_are_stripped_from_every_export(self):
        values = self._values()
        for filename in template_files():
            with self.subTest(filename=filename):
                rendered = render_document(filename, values=values, modules=["A", "B", "C"], works_rows=[{
                    "row_name": "Кровля", "row_unit": "м2", "row_quantity": "10",
                    "row_price": "100", "row_amount": "1000", "row_materials_by": "Подрядчик",
                    "row_reason": "скрытые работы",
                }], schedule_rows=[{
                    "stage_name": "Подготовка", "stage_start_date": "01.02.2027",
                    "stage_end_date": "10.02.2027", "stage_amount": "1000",
                    "stage_result": "Акт",
                }])
                self.assertFalse(rendered["hasComments"])
                self.assertNotIn("<!--", rendered["html"])
                self.assertNotIn("-->", rendered["html"])
                self.assertNotIn("Служебный комментарий", rendered["html"])
                self.assertEqual(rendered["leftoverPlaceholders"], [])
                self.assertNotIn("{{", rendered["html"])
                self.assertNotIn("}}", rendered["html"])

    def test_unselected_claim_modules_are_omitted(self):
        values = self._values()
        rendered = render_document("13_pretenziya", values=values, modules=["A"])
        self.assertIn("Об оплате задолженности", rendered["html"])
        self.assertNotIn("О нарушении сроков выполнения работ", rendered["html"])
        self.assertNotIn("Об устранении недостатков", rendered["html"])
        self.assertIn("Требования", rendered["html"])
        self.assertNotIn("<!--", rendered["html"])

    def test_notice_keeps_common_part_and_selected_module(self):
        values = self._values()
        rendered = render_document("12_uvedomlenie_priostanovka_dopraboty", values=values, modules=["B"])
        self.assertIn("О препятствиях", rendered["html"])
        self.assertNotIn("О выявлении дополнительных работ", rendered["html"])
        self.assertIn("Фиксация простоя", rendered["html"])

    def test_empty_optional_fields_become_dashes(self):
        rendered = render_document("01_podryad_b2b", values={"company_full_name": "ООО Подрядчик"})
        self.assertIn("ООО Подрядчик", rendered["html"])
        self.assertIn("—", rendered["html"])
        self.assertEqual(rendered["leftoverPlaceholders"], [])

    def test_strip_comments_helper(self):
        self.assertEqual(strip_comments("A<!-- hidden -->B"), "AB")

    def test_html_pdf_docx_exports_omit_comments(self):
        rendered = render_document("01_podryad_b2b", values=self._values())
        html = html_bytes(rendered["html"]).decode("utf-8")
        self.assertNotIn("<!--", html)
        self.assertIn("ДОГОВОР СТРОИТЕЛЬНОГО ПОДРЯДА", html)
        pdf = pdf_bytes(rendered["html"], "contract")
        self.assertTrue(pdf.startswith(b"%PDF"))
        docx = docx_bytes(rendered["html"], "contract")
        self.assertTrue(docx.startswith(b"PK"))
