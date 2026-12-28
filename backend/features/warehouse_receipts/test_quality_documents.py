import unittest
from unittest.mock import Mock

from fastapi import HTTPException

from .quality_documents import normalize_quality_documents, persist_quality_documents


class ReceiptQualityDocumentTests(unittest.TestCase):
    def test_orders_typed_files_by_id_and_declines_duplicates_and_external_urls(self):
        first = {"kind": "certificate", "url": "/tenant-files/8/content"}
        second = {"kind": "quality_passport", "url": "/tenant-files/34/content"}
        self.assertEqual(normalize_quality_documents([second, first]), [first, second])
        for invalid in ([first, first], [{"kind": "other", "url": first["url"]}],
                        [{"kind": "certificate", "url": "https://example.test/a"}],
                        [{"kind": ["certificate"], "url": first["url"]}]):
            with self.subTest(invalid=invalid), self.assertRaises(HTTPException):
                normalize_quality_documents(invalid)

    def test_checks_company_project_context_and_pins_evidence_separately(self):
        cur = Mock()
        cur.rowcount = 1
        cur.fetchone.return_value = {"content_type": "application/pdf"}
        documents = [{"kind": "certificate", "url": "/tenant-files/8/content"}]
        persist_quality_documents(cur, 33, 2, 17, documents, ["/tenant-files/10/content"])
        check, retain, attach = cur.execute.call_args_list
        self.assertEqual(check.args[1], (8, 2, 17, "receipt-quality"))
        self.assertIn("FOR UPDATE", check.args[0])
        self.assertEqual(retain.args[1], (8, 2))
        self.assertEqual(attach.args[1][0].adapted, documents)
        self.assertEqual(attach.args[1][1:], (33, 2))
        self.assertIn("receipt_quality_documents IS NULL", attach.args[0])

    def test_fails_when_file_is_unavailable_or_already_used_as_waybill(self):
        cur = Mock()
        cur.fetchone.return_value = None
        documents = [{"kind": "certificate", "url": "/tenant-files/8/content"}]
        with self.assertRaises(HTTPException) as unavailable:
            persist_quality_documents(cur, 33, 2, None, documents, ["/tenant-files/10/content"])
        self.assertEqual(unavailable.exception.status_code, 409)
        self.assertEqual(cur.execute.call_count, 1)
        cur.reset_mock()
        with self.assertRaises(HTTPException) as duplicate:
            persist_quality_documents(cur, 33, 2, None, documents, ["/tenant-files/8/content"])
        self.assertEqual(duplicate.exception.status_code, 422)
        cur.execute.assert_not_called()
