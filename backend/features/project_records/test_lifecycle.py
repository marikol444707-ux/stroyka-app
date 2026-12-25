"""Unit checks for document lifecycle refusals and OCR field locks."""
from datetime import date
import unittest
from unittest.mock import Mock

from fastapi import HTTPException

from backend.features.document_recognition.routes import _build_project_document
from backend.features.project_records import lifecycle


class ProjectDocumentLifecycleUnitTest(unittest.TestCase):
    def test_signed_copy_cannot_be_replaced_without_a_new_version(self):
        record = {'sign_status': 'Подписан', 'signed_scan_url': '/tenant-files/7/content'}
        with self.assertRaises(HTTPException) as raised:
            lifecycle.refuse_signed_overwrite(record, {'scanUrl': '/tenant-files/8/content'})
        self.assertEqual(raised.exception.status_code, 409)
        lifecycle.refuse_signed_overwrite(record, {'notes': 'Комментарий'})

    def test_return_requires_reason_assignee_and_due_date(self):
        cur = Mock()
        actor = {'id': 5, 'role': 'директор', 'companyId': 3}
        current = {
            'id': 11, 'company_id': 3, 'project_id': 17, 'created_by_user_id': 9,
            'content_version': 2, 'review_status': 'На согласовании',
            'submitted_version': 2, 'archived_at': None, 'sign_status': 'Не подписан',
        }
        original_ready = lifecycle.schema_ready
        original_load = lifecycle.load_document
        lifecycle.schema_ready = lambda _cur: True
        lifecycle.load_document = lambda _cur, _id: dict(current)
        try:
            with self.assertRaises(HTTPException) as missing_reason:
                lifecycle.review(cur, actor, 11, {'decision': 'return', 'dueAt': '2026-12-30'})
            self.assertEqual(missing_reason.exception.status_code, 422)
            with self.assertRaises(HTTPException) as missing_due:
                lifecycle.review(cur, actor, 11, {'decision': 'return', 'reason': 'Исправить номер'})
            self.assertEqual(missing_due.exception.status_code, 422)
            with self.assertRaises(HTTPException) as wrong_role:
                lifecycle.review(cur, {**actor, 'role': 'прораб'}, 11,
                                 {'decision': 'approve', 'contentVersion': 2})
            self.assertEqual(wrong_role.exception.status_code, 403)
        finally:
            lifecycle.schema_ready = original_ready
            lifecycle.load_document = original_load

    def test_invalid_status_transitions_are_conflict(self):
        cur = Mock()
        actor = {'id': 5, 'role': 'директор', 'companyId': 3}
        current = {
            'id': 11, 'company_id': 3, 'project_id': 17, 'created_by_user_id': 9,
            'content_version': 1, 'review_status': 'Черновик',
            'submitted_version': None, 'archived_at': None, 'sign_status': 'Не подписан',
        }
        original_ready = lifecycle.schema_ready
        original_load = lifecycle.load_document
        lifecycle.schema_ready = lambda _cur: True
        lifecycle.load_document = lambda _cur, _id: dict(current)
        try:
            with self.assertRaises(HTTPException) as approve_draft:
                lifecycle.review(cur, actor, 11, {'decision': 'approve'})
            self.assertEqual(approve_draft.exception.status_code, 409)
            with self.assertRaises(HTTPException) as archive_draft:
                lifecycle.archive(cur, actor, 11, {})
            self.assertEqual(archive_draft.exception.status_code, 409)
        finally:
            lifecycle.schema_ready = original_ready
            lifecycle.load_document = original_load

    def test_recognition_does_not_overwrite_confirmed_manual_fields(self):
        patch = _build_project_document(
            {'docType': 'Счёт', 'number': 'OCR-1', 'docDate': '2026-01-02',
             'counterpartyName': 'OCR контрагент', 'amount': '10.00'},
            '/tenant-files/4/content',
            {'docType': 'Договор', 'number': '15', 'docDate': '2026-10-01',
             'counterparty': 'ООО Заказчик', 'amount': '1200.50',
             'scanUrl': '/tenant-files/9/content', 'signStatus': 'Не подписан'},
        )
        self.assertEqual(patch['docType'], 'Договор')
        self.assertEqual(patch['number'], '15')
        self.assertEqual(patch['counterparty'], 'ООО Заказчик')
        self.assertEqual(patch['amount'], '1200.50')
        self.assertNotIn('scanUrl', patch)

    def test_snapshot_visibility_follows_saved_recipient(self):
        from backend.features.document_versions.routes import _snapshot_visible
        snapshot = {'side': 'contractor', 'counterparty': 'Бригада А', 'created_by_user_id': 9}
        self.assertTrue(_snapshot_visible(snapshot, [{'companyId': 3, 'role': 'директор'}], 3))
        self.assertTrue(_snapshot_visible(snapshot, [{'companyId': 3, 'role': 'мастер', 'name': 'Бригада А', 'id': 4}], 3))
        self.assertFalse(_snapshot_visible(snapshot, [{'companyId': 3, 'role': 'мастер', 'name': 'Бригада Б', 'id': 8}], 3))
        self.assertFalse(_snapshot_visible(snapshot, [{'companyId': 3, 'role': 'заказчик'}], 3))

    def test_due_date_parser_rejects_invalid_values(self):
        self.assertEqual(lifecycle.parse_due('2026-12-30'), date(2026, 12, 30))
        with self.assertRaises(HTTPException) as raised:
            lifecycle.parse_due('30.12.2026')
        self.assertEqual(raised.exception.status_code, 422)


if __name__ == '__main__':
    unittest.main()
