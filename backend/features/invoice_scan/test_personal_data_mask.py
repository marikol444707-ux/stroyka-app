import unittest
from unittest.mock import patch

from backend.features.invoice_scan import scan_helpers
from backend.features.invoice_scan.routes import _mask_invoice_model_parts
from backend.features.model_gateway.contract import ModelInputPart


class InvoiceScanPersonalDataMaskTest(unittest.TestCase):
    def test_pdf_text_is_masked_before_it_can_reach_the_model(self):
        entry = {"mimeType": "application/pdf", "data": "abc"}
        with patch.object(scan_helpers, "_invoice_scan_pdf_bytes", return_value=b"%PDF"), \
             patch.object(
                 scan_helpers,
                 "_extract_invoice_scan_pdf_text",
                 return_value="Паспорт 4510 123456 счет 40817810099910004312",
             ), \
             patch.object(scan_helpers, "_render_invoice_scan_pdf_pages", return_value=["aaaa"]):
            parts = scan_helpers._invoice_scan_ai_content(entry, 1, 1)
        text = "\n".join(part.value for part in parts if part.kind == "text")
        self.assertNotIn("4510 123456", text)
        self.assertNotIn("40817810099910004312", text)
        self.assertIn("[скрыто]", text)
        self.assertTrue(any(part.kind == "image_data_url" for part in parts))

    def test_route_mask_covers_text_parts_and_leaves_images(self):
        parts = _mask_invoice_model_parts([
            ModelInputPart(kind="text", value="ИНН 770708389312"),
            ModelInputPart(kind="image_data_url", value="data:image/png;base64,abc"),
        ], ModelInputPart)
        self.assertNotIn("770708389312", parts[0].value)
        self.assertEqual(parts[1].value, "data:image/png;base64,abc")

    def test_own_expenses_do_not_call_the_model_and_max_uses_invoice_scan(self):
        from pathlib import Path

        root = Path(__file__).resolve().parents[3]
        own = (root / "backend/features/own_expenses/routes.py").read_text(encoding="utf-8")
        self.assertNotIn("generate_yandex", own)
        self.assertNotIn("build_yandex_model_adapter", own)
        messenger = (root / "backend/features/messenger/routes.py").read_text(encoding="utf-8")
        self.assertIn("scan_invoice", messenger)
        invoice = (root / "backend/features/invoice_scan/routes.py").read_text(encoding="utf-8")
        self.assertIn("mask_personal_text", invoice)
        self.assertIn("_mask_invoice_model_parts", invoice)


if __name__ == "__main__":
    unittest.main()
