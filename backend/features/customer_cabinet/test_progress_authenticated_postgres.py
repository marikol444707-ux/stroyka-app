"""Real authenticated project and journal customer projections."""
import os
import unittest
from . import test_authenticated_records_postgres as support


class CustomerProgressApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') != '1':
            raise unittest.SkipTest('isolated PostgreSQL required')
        support.AuthenticatedCustomerRecordTest.setUpClass.__func__(cls)

    api = support.AuthenticatedCustomerRecordTest.api

    def test_only_confirmed_owned_volumes_and_public_project_fields(self):
        project_id = self.fixture['projectId']
        conn = self.main.get_db()
        try:
            with conn.cursor() as cur:
                for company, status, description in ((2, 'Подтверждено', 'Visible'), (2, 'На проверке', 'Pending'), (3, 'Подтверждено', 'Foreign')):
                    cur.execute('''INSERT INTO work_journal(company_id,project,description,status,quantity,unit,comment,materials_used)
                        SELECT %s,name,%s,%s,3,'m2','Internal note','[]' FROM projects WHERE id=%s RETURNING id''',
                        (company, description, status, project_id))
            conn.commit()
        finally:
            conn.close()
        rows = self.api(self.customer, 'GET', '/work-journal')
        self.assertEqual([row['description'] for row in rows], ['Visible'])
        self.assertEqual((rows[0]['companyId'], rows[0]['projectId'], rows[0]['quantity']), (2, project_id, 3))
        for key in ('comment', 'materialsUsed', 'settlementContractId', 'masterId', 'responsibleItr'):
            self.assertNotIn(key, rows[0])
        projects = self.api(self.customer, 'GET', '/projects')
        for project in projects:
            for key in ('tasks', 'pricelistId', 'publicShowOnSite', 'archivedAt'):
                self.assertNotIn(key, project)
        self.api(self.customer, 'GET', '/work-journal', company=3, expected=403)

    def test_confirmed_work_matches_customer_estimate_by_public_work_key(self):
        import json
        estimate_id = self.fixture['estimateId']
        project_id = self.fixture['projectId']
        key = 'finish-wall-12'
        sections = [{'name': 'Отделка', 'items': [
            {'name': 'Окраска', 'unit': 'м2', 'type': 'work', 'workKey': key,
             'quantity': 5, 'priceWork': 300, 'priceBrigade': 120, 'internalNotes': 'private'},
            {'name': 'Окраска', 'unit': 'м2', 'type': 'work', 'workKey': 'finish-wall-13',
             'quantity': 5, 'priceWork': 400},
        ]}]
        conn = self.main.get_db()
        try:
            with conn, conn.cursor() as cur:
                cur.execute('SELECT sections_json FROM estimates WHERE id=%s AND company_id=2', (estimate_id,))
                original = cur.fetchone()[0]
                cur.execute('UPDATE estimates SET sections_json=%s WHERE id=%s AND company_id=2',
                            (json.dumps(sections, ensure_ascii=False), estimate_id))
                cur.execute("""INSERT INTO work_journal
                    (company_id, project, description, status, quantity, unit, materials_used, estimate_id, estimate_item_key)
                    SELECT 2,name,'Окраска','Подтверждено',2,'м2','[]',%s,%s
                    FROM projects WHERE id=%s RETURNING id""", (estimate_id, key, project_id))
                entry_id = cur.fetchone()[0]
        finally:
            conn.close()
        self.addCleanup(self._restore_work_fixture, estimate_id, original, entry_id)
        estimates = self.api(self.customer, 'GET', '/estimates?summary=false')
        estimate = next(row for row in estimates if row['id'] == estimate_id)
        summaries = self.api(self.customer, 'GET', '/estimates')
        summary = next(row for row in summaries if row['id'] == estimate_id)
        self.assertFalse(summary['sectionsLoaded'])
        self.assertEqual(summary['sections'], [])
        self.assertEqual(summary['summaryTotal'], estimate['summaryTotal'])
        journal = self.api(self.customer, 'GET', f'/work-journal?project_id={project_id}')
        entry = next(row for row in journal if row['id'] == entry_id)
        self.assertEqual((entry['estimateId'], entry['estimateItemKey']), (estimate_id, key))
        matching = [item for section in estimate['sections'] for item in section['items']
                    if item.get('workKey') == entry['estimateItemKey']]
        self.assertEqual(len(matching), 1)
        self.assertEqual(matching[0]['priceWork'] * entry['quantity'], 600)
        self.assertNotIn('priceBrigade', matching[0])
        self.assertNotIn('internalNotes', matching[0])

    def _restore_work_fixture(self, estimate_id, original, entry_id):
        conn = self.main.get_db()
        try:
            with conn, conn.cursor() as cur:
                cur.execute('DELETE FROM work_journal WHERE id=%s AND company_id=2', (entry_id,))
                cur.execute('UPDATE estimates SET sections_json=%s WHERE id=%s AND company_id=2',
                            (original, estimate_id))
        finally:
            conn.close()
