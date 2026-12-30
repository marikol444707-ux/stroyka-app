from unittest import TestCase
from unittest.mock import MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from .training import register_training_routes


class CompanyDemoTests(TestCase):
    def setUp(self):
        self.conn = MagicMock()
        self.cur = self.conn.cursor.return_value.__enter__.return_value
        self.cur.fetchone.return_value = None
        self.actor = {'role': 'директор', 'companyId': 11}
        self.context = {'mode': 'company', 'companyId': 11}
        self.app = FastAPI()
        register_training_routes(self.app, {
            'get_db': lambda: self.conn,
            'get_current_user': lambda: {'id': 2, 'role': 'директор', 'companyId': 4},
            'resolve_work_company_context': lambda *args, **kwargs: self.context,
            'effective_company_actors': lambda *_: [self.actor],
        })
        self.client = TestClient(self.app)
        self.headers = {'X-Company-Mode':'company', 'X-Company-Id':'11'}
        self.url = '/projects/demo/training'

    def test_rejects_missing_or_aggregate_context(self):
        for method in ('GET', 'POST', 'DELETE'):
            for headers in ({}, {'X-Company-Mode':'all_companies'}):
                self.assertEqual(self.client.request(method, self.url, headers=headers).status_code, 400)
        self.cur.execute.assert_not_called()

    def test_only_current_writable_director(self):
        for actor, readonly in [({'role':'директор','companyId':4}, False),
                                ({'role':'прораб','companyId':11}, False),
                                (self.actor, True)]:
            self.actor = actor
            self.context['readOnly'] = readonly
            for method in ('GET','POST','DELETE'):
                self.assertEqual(self.client.request(method, self.url, headers=self.headers).status_code, 403)
        self.cur.execute.assert_not_called()

    @patch('backend.features.projects.training.execute_values')
    def test_creation_and_repeat(self, insert):
        self.cur.fetchone.side_effect = [{'max_projects':0}, None, {'max_projects':0}]
        response = self.client.post(self.url, headers=self.headers)
        self.assertEqual(response.status_code, 200)
        rows = response.json()['records']
        self.assertEqual(set(rows), {'project','estimate','request','stock','act','expense'})
        self.assertEqual(rows['project']['budget'], rows['estimate']['total'])
        self.assertEqual(rows['stock']['amount'], rows['expense']['amount'])
        self.assertEqual(rows['request']['quantity'], rows['stock']['quantity'])
        self.assertTrue(all(cid == 11 and flag is True for cid, _, _, flag in insert.call_args.args[2]))
        self.cur.fetchall.return_value = [dict(kind=k,payload=v) for k,v in rows.items()]
        self.assertEqual(self.client.post(self.url, headers=self.headers).json(), response.json())
        insert.assert_called_once()

    def test_existing_company_denied_without_mutation(self):
        self.cur.fetchone.return_value = {'id':52}
        self.assertFalse(self.client.get(self.url, headers=self.headers).json()['available'])
        self.assertEqual(self.client.post(self.url, headers=self.headers).status_code, 409)
        self.conn.rollback.assert_called_once()

    def test_cleanup_uses_only_training_table_and_current_company(self):
        self.cur.fetchone.return_value = {'id':11}
        for _ in range(2):
            self.assertEqual(self.client.delete(self.url, headers=self.headers).json()['records'], {})
        deletes = [c.args for c in self.cur.execute.call_args_list if 'DELETE' in c.args[0]]
        self.assertEqual(deletes, [('DELETE FROM company_demo_records WHERE company_id=%s AND is_demo IS TRUE', (11,))]*2)

    @patch('backend.features.projects.training.execute_values', side_effect=RuntimeError)
    def test_rollback_after_failed_batch(self, _insert):
        self.cur.fetchone.side_effect = [{'max_projects':0}, None]
        with self.assertRaises(RuntimeError):
            self.client.post(self.url, headers=self.headers)
        self.conn.commit.assert_not_called()
        self.conn.rollback.assert_called_once()
        self.conn.close.assert_called_once()
