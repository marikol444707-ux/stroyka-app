"""Full project-document lifecycle on an isolated authenticated database."""
import os
import unittest
from uuid import uuid4

from backend.features.customer_cabinet import test_hidden_acts_postgres as hidden_acts


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL required')
class ProjectDocumentLifecyclePostgresTest(unittest.TestCase):
    api = hidden_acts.CustomerHiddenActTests.api
    sql = hidden_acts.CustomerHiddenActTests.sql

    @classmethod
    def setUpClass(cls):
        hidden_acts.CustomerHiddenActTests.setUpClass.__func__(cls)
        from backend.features.project_records.lifecycle_schema import SCHEMA_SQL
        conn = cls.main.get_db()
        try:
            with conn, conn.cursor() as cur:
                cur.execute(SCHEMA_SQL)
        finally:
            conn.close()

    def setUp(self):
        self.director = self.fixture['users']['director']
        self.foreign = self.fixture['users']['stranger']
        self.project = self.fixture['projectId']

    def create(self, **extra):
        body = dict(projectId=self.project, side='contractor', docType='Акт выполненных работ',
                    number='Ж-' + uuid4().hex[:8], signStatus='Не подписан', notes='Черновик')
        body.update(extra)
        return self.api(self.director, 'POST', '/project-documents', body)

    def current(self, document_id, actor=None, company=2):
        rows = self.api(actor or self.director, 'GET', '/project-documents', company=company)
        return next(row for row in rows if row['id'] == document_id)

    def test_versions_review_signed_copy_and_archive_stay_separate(self):
        created = self.create()
        document_id = created['id']
        first = self.current(document_id)
        self.assertEqual(first['contentVersion'], 1)
        self.assertEqual(first['reviewStatus'], 'Черновик')

        self.api(self.director, 'PUT', f'/project-documents/{document_id}', {'notes': 'Уточнение'})
        versions = self.api(self.director, 'GET',
                            f'/document-versions?document_type=project_document&document_id={document_id}')
        self.assertGreaterEqual(len(versions), 1)
        previous = self.api(self.director, 'GET', f'/document-versions/{versions[-1]["id"]}')
        self.assertEqual(previous['snapshot']['notes'], 'Черновик')
        self.assertEqual(self.current(document_id)['notes'], 'Уточнение')

        submitted = self.api(self.director, 'POST', f'/project-documents/{document_id}/submit',
                             {'contentVersion': self.current(document_id)['contentVersion']})
        self.assertEqual(submitted['reviewStatus'], 'На согласовании')
        replay = self.api(self.director, 'POST', f'/project-documents/{document_id}/submit',
                          {'contentVersion': submitted['contentVersion']})
        self.assertEqual(replay['reviewStatus'], 'На согласовании')

        queue = self.api(self.director, 'GET', '/project-documents/review-queue')
        self.assertIn(document_id, [row['id'] for row in queue])
        returned = self.api(self.director, 'POST', f'/project-documents/{document_id}/review',
                            {'decision': 'return', 'reason': 'Исправить номер',
                             'dueAt': '2026-12-30', 'contentVersion': submitted['contentVersion']})
        self.assertEqual(returned['reviewStatus'], 'Возвращён')
        self.assertEqual(returned['reviewReason'], 'Исправить номер')
        queue_after = self.api(self.director, 'GET', '/project-documents/review-queue')
        pending = [row for row in queue_after if row['id'] == document_id]
        self.assertTrue(pending)
        self.assertEqual(pending[0]['reviewStatus'], 'Возвращён')
        self.assertFalse(any(row['id'] == document_id and row['reviewStatus'] == 'На согласовании'
                             for row in queue_after))
        self.assertEqual(self.current(document_id)['reviewStatus'], 'Возвращён')

        self.api(self.director, 'POST', f'/project-documents/{document_id}/submit',
                 {'contentVersion': self.current(document_id)['contentVersion']})
        approved = self.api(self.director, 'POST', f'/project-documents/{document_id}/review',
                            {'decision': 'approve',
                             'contentVersion': self.current(document_id)['contentVersion']})
        self.assertEqual(approved['reviewStatus'], 'Согласован')
        again = self.api(self.director, 'POST', f'/project-documents/{document_id}/review',
                         {'decision': 'approve', 'contentVersion': approved['contentVersion']})
        self.assertEqual(again['reviewStatus'], 'Согласован')

        self.api(self.director, 'PUT', f'/project-documents/{document_id}',
                 {'signStatus': 'Подписан', 'scanUrl': '/tenant-files/1/content'})
        signed = self.current(document_id)
        self.assertEqual(signed['signStatus'], 'Подписан')
        self.api(self.director, 'PUT', f'/project-documents/{document_id}',
                 {'scanUrl': '/tenant-files/2/content'}, expected=409)
        self.api(self.director, 'DELETE', f'/project-documents/{document_id}', expected=409)
        self.assertEqual(self.current(document_id)['scanUrl'], signed['scanUrl'] or signed['signedScanUrl'])

        archived = self.api(self.director, 'POST', f'/project-documents/{document_id}/archive', {})
        self.assertTrue(archived['archivedAt'])
        active = self.api(self.director, 'GET', '/project-documents?archived=false')
        stored = self.api(self.director, 'GET', '/project-documents?archived=true')
        self.assertNotIn(document_id, [row['id'] for row in active])
        self.assertIn(document_id, [row['id'] for row in stored])
        replay_archive = self.api(self.director, 'POST', f'/project-documents/{document_id}/archive', {})
        self.assertTrue(replay_archive['archivedAt'])
        self.api(self.director, 'PUT', f'/project-documents/{document_id}', {'notes': 'Архив'}, expected=409)

    def test_content_change_requires_new_approval_and_invalid_transitions_conflict(self):
        document_id = self.create()['id']
        self.api(self.director, 'POST', f'/project-documents/{document_id}/review',
                 {'decision': 'approve'}, expected=409)
        self.api(self.director, 'POST', f'/project-documents/{document_id}/archive', {}, expected=409)
        submitted = self.api(self.director, 'POST', f'/project-documents/{document_id}/submit', {})
        self.api(self.director, 'PUT', f'/project-documents/{document_id}', {'number': 'Ж-новая'})
        current = self.current(document_id)
        self.assertEqual(current['reviewStatus'], 'Черновик')
        self.assertGreater(current['contentVersion'], submitted['contentVersion'])
        self.api(self.director, 'POST', f'/project-documents/{document_id}/review',
                 {'decision': 'approve', 'contentVersion': submitted['contentVersion']}, expected=409)

    def test_foreign_company_cannot_read_or_change_lifecycle(self):
        document_id = self.create()['id']
        self.api(self.director, 'POST', f'/project-documents/{document_id}/submit', {})
        self.api(self.foreign, 'GET', '/project-documents', company=3)
        self.assertNotIn(document_id, [row['id'] for row in
                                       self.api(self.foreign, 'GET', '/project-documents', company=3)])
        self.api(self.foreign, 'POST', f'/project-documents/{document_id}/submit', {}, company=3, expected=404)
        self.api(self.foreign, 'POST', f'/project-documents/{document_id}/review',
                 {'decision': 'approve'}, company=3, expected=404)
        self.api(self.foreign, 'POST', f'/project-documents/{document_id}/archive', {}, company=3, expected=404)
        self.api(self.foreign, 'GET',
                 f'/document-versions?document_type=project_document&document_id={document_id}',
                 company=3)
        self.assertEqual(self.api(self.foreign, 'GET',
                                  f'/document-versions?document_type=project_document&document_id={document_id}',
                                  company=3), [])

    def test_create_request_id_is_idempotent(self):
        request_id = str(uuid4())
        first = self.create(clientRequestId=request_id)
        second = self.create(clientRequestId=request_id, notes='Другой текст')
        self.assertEqual(first['id'], second['id'])
        self.assertEqual(self.current(first['id'])['notes'], 'Черновик')

    def test_return_without_reason_or_due_date_is_rejected(self):
        document_id = self.create()['id']
        self.api(self.director, 'POST', f'/project-documents/{document_id}/submit', {})
        self.api(self.director, 'POST', f'/project-documents/{document_id}/review',
                 {'decision': 'return', 'dueAt': '2026-12-30'}, expected=422)
        self.api(self.director, 'POST', f'/project-documents/{document_id}/review',
                 {'decision': 'return', 'reason': 'Исправить'}, expected=422)
