import io
import os
import tempfile
import unittest
import zipfile
from unittest.mock import MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.features.document_recognition.file_text import (
    extract_bytes_text,
    local_upload_path,
    tenant_file_id,
)
from backend.features.document_recognition.routes import register_document_recognition_module


def _pdf_with_text(text):
    from reportlab.pdfgen.canvas import Canvas

    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    buffer = io.BytesIO()
    page = Canvas(buffer)
    font_path = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
    if "DejaVuSans" not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont("DejaVuSans", font_path))
    page.setFont("DejaVuSans", 12)
    page.drawString(40, 800, text)
    page.save()
    return buffer.getvalue()


def _docx_with_text(text):
    document = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<w:body><w:p><w:r><w:t>" + text + "</w:t></w:r></w:p></w:body></w:document>"
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("word/document.xml", document)
        archive.writestr("[Content_Types].xml", "<Types></Types>")
    return buffer.getvalue()


class FileTextHelpersTests(unittest.TestCase):
    def test_tenant_file_id_rejects_traversal(self):
        self.assertEqual(tenant_file_id("/tenant-files/12/content"), 12)
        self.assertIsNone(tenant_file_id("/tenant-files/../12/content"))
        self.assertIsNone(tenant_file_id("/tenant-files/12/content/../1"))
        self.assertIsNone(tenant_file_id("/uploads/../secret.pdf"))

    def test_legacy_upload_path_stays_inside_upload_dir(self):
        with tempfile.TemporaryDirectory() as folder:
            target = os.path.join(folder, "card.txt")
            with open(target, "w", encoding="utf-8") as handle:
                handle.write("ИНН 2632012345")
            self.assertEqual(local_upload_path("/uploads/card.txt", folder), os.path.abspath(target))
            self.assertEqual(local_upload_path("/uploads/../card.txt", folder), "")

    def test_extracts_pdf_and_docx_text(self):
        pdf_text, warning = extract_bytes_text(_pdf_with_text("INN 2632012345"), "card.pdf", "application/pdf")
        self.assertEqual(warning, "")
        self.assertIn("2632012345", pdf_text)
        docx_text, warning = extract_bytes_text(_docx_with_text("ООО Карточка"), "card.docx")
        self.assertEqual(warning, "")
        self.assertIn("ООО Карточка", docx_text)


class TenantFileRecognitionRouteTests(unittest.TestCase):
    def setUp(self):
        self.conn = MagicMock()
        self.cur = self.conn.cursor.return_value
        self.files = {}
        self.company_id = 7
        self.role = "директор"

        def open_local_file(file_url):
            content = self.files[file_url]
            return io.BytesIO(content), len(content)

        app = FastAPI()
        register_document_recognition_module(app, {
            "require_roles": lambda *_roles: (lambda: {"id": 3, "role": self.role, "companyId": self.company_id, "name": "Директор"}),
            "access_roles": ("директор", "бухгалтер"),
            "get_db": lambda: self.conn,
            "resolve_work_company_context": lambda *a, **k: {"mode": "company", "companyId": self.company_id},
            "open_local_file": open_local_file,
            "s3_enabled": lambda: False,
            "upload_dir": tempfile.mkdtemp(),
        })
        self.client = TestClient(app)

    def test_reads_own_tenant_pdf_and_docx(self):
        pdf = _pdf_with_text("ИНН 2632012345")
        self.files["/uploads/company-7/card.pdf"] = pdf
        self.cur.fetchone.side_effect = [
            {"enabled": True},
            {"plan": "starter"},  # Existing plan: director consent remains sufficient.
            {
                "id": 15,
                "company_id": 7,
                "file_url": "/uploads/company-7/card.pdf",
                "storage_key": "",
                "original_name": "card.pdf",
                "content_type": "application/pdf",
                "deletion_status": "active",
            },
        ]
        response = self.client.post("/document-recognition/analyze", json={"fileUrl": "/tenant-files/15/content"})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn("2632012345", response.json()["extracted"]["inn"] or response.text)
        sql, args = [call.args for call in self.cur.execute.call_args_list if "file_ownership" in call.args[0]][-1]
        self.assertIn("company_id=%s", sql)
        self.assertEqual(args, (15, 7))

        docx = _docx_with_text("Email: office@stroykomplekt.ru")
        self.files["/uploads/company-7/card.docx"] = docx
        self.cur.fetchone.side_effect = [
            {"enabled": False},
            {
                "id": 16,
                "company_id": 7,
                "file_url": "/uploads/company-7/card.docx",
                "storage_key": "",
                "original_name": "card.docx",
                "content_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "deletion_status": "active",
            },
        ]
        parsed = self.client.post("/company-requisites/parse", json={"fileUrl": "/tenant-files/16/content"})
        self.assertEqual(parsed.status_code, 200, parsed.text)
        self.assertEqual(parsed.json()["form"]["email"], "office@stroykomplekt.ru")

    def test_cross_tenant_file_is_rejected(self):
        self.cur.fetchone.side_effect = [
            {"enabled": True},
            {"plan": "starter"},
            None,
        ]
        response = self.client.post("/document-recognition/analyze", json={"fileUrl": "/tenant-files/99/content"})
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["source"], "empty")
        self.assertTrue(any("недоступен" in item for item in payload["warnings"]))
        sql, args = [call.args for call in self.cur.execute.call_args_list if "file_ownership" in call.args[0]][-1]
        self.assertEqual(args, (99, 7))
        self.assertNotIn("/uploads/", str(self.files))

    def test_ai_recognition_respects_plan_payment_and_consent(self):
        # Exercise the real entitlement decision while replacing only the external model.
        cases = [
            ("legacy", [{"enabled": True}, {"plan": "starter"}], True),
            ("unpaid_start", [{"enabled": True}, {"plan": "starter_v2"}, {"paid": False}], False),
            ("paid_start", [{"enabled": True}, {"plan": "starter_v2"}, {"paid": True}], True),
            ("consent_off", [{"enabled": False}], False),
        ]
        for label, rows, model_allowed in cases:
            with self.subTest(label=label):
                # Fresh cursor per case: Python 3.11 reset_mock(return_value=True)
                # resets magic __bool__ to a MagicMock instead of a bool.
                self.cur = MagicMock()
                self.conn.cursor.return_value = self.cur
                self.cur.fetchone.side_effect = rows
                with patch("backend.features.document_recognition.routes._ai_extract",
                           return_value=({}, "")) as model:
                    response = self.client.post("/document-recognition/analyze", json={"text": "ИНН 2632012345"})
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json()["extracted"]["inn"], "2632012345")
                self.assertEqual(model.called, model_allowed)
                queries = [call.args for call in self.cur.execute.call_args_list]
                plans = [(sql, args) for sql, args in queries if "SELECT plan" in sql]
                payments = [(sql, args) for sql, args in queries if "platform_billing_documents" in sql]
                self.assertEqual([args for _, args in plans], [] if label == "consent_off" else [(7,)])
                self.assertEqual([args for _, args in payments],
                                 [(7,)] if label in ("unpaid_start", "paid_start") else [])

    def test_parse_requires_constructor_or_crm_role(self):
        self.role = "заказчик"
        app = FastAPI()

        def require_roles(*roles):
            def dependency():
                if self.role not in roles:
                    from fastapi import HTTPException
                    raise HTTPException(403, "Недостаточно прав")
                return {"id": 3, "role": self.role, "companyId": 7}
            return dependency

        register_document_recognition_module(app, {
            "require_roles": require_roles,
            "access_roles": ("директор",),
            "get_db": lambda: self.conn,
            "resolve_work_company_context": lambda *a, **k: {"mode": "company", "companyId": 7},
        })
        client = TestClient(app)
        response = client.post("/company-requisites/parse", json={"text": "ИНН 2632012345"})
        self.assertEqual(response.status_code, 403)


class ProjectDocumentTests(unittest.TestCase):
    def test_suggests_supplier_instead_of_project_default(self):
        from backend.features.document_recognition.routes import _build_project_document, _heuristic_extract
        fields = _heuristic_extract("Заказчик: ООО Север\nПоставщик: ООО Восток\nСчёт № 12")
        suggestion = _build_project_document(fields, "", {"counterparty": "ООО Север", "counterpartyDefault": True})
        self.assertEqual(suggestion["counterparty"], "ООО Восток")

    def test_supplier_does_not_inherit_buyers_inn(self):
        from backend.features.document_recognition.routes import _heuristic_extract
        buyer = "Покупатель: ООО Север ИНН 2632012345"
        seller = "Поставщик: ООО Восток ИНН 2632023456"
        for text in [buyer + "\n" + seller, seller + "\n" + buyer]:
            fields = _heuristic_extract(text)
            self.assertEqual(fields["inn"], "2632023456")
            self.assertEqual(fields["counterpartyName"], "ООО Восток")

    def test_account_header_and_multiline_name(self):
        from backend.features.document_recognition.routes import _heuristic_extract
        fields = _heuristic_extract("Банк получателя: Банк Тест\nБИК 012345678\nр/с 12345678901234567890\nПоставщик:\nНаименование: ООО Восток\nИНН: 2632023456")
        self.assertEqual(fields["counterpartyName"], "ООО Восток")
        self.assertEqual(fields["bik"], "012345678")
        self.assertEqual(fields["bankAccount"], "12345678901234567890")

    def test_customer_contract_and_manual_counterparty(self):
        from backend.features.document_recognition.routes import _build_project_document
        fields = {"docType":"Договор","counterpartyName":"Наше ООО"}
        current = {"side":"customer","counterparty":"Заказчик","counterpartyDefault":True}
        self.assertEqual(_build_project_document(fields, "", current)["counterparty"], "Заказчик")
        current.pop("counterpartyDefault")
        fields["docType"] = "Счёт"
        self.assertEqual(_build_project_document(fields, "", current)["counterparty"], "Заказчик")
