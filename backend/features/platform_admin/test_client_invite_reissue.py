import unittest
from unittest.mock import MagicMock, Mock

from fastapi import HTTPException

from .client_invite_reissue import reissue_client_invite


class ReissueClientInviteTest(unittest.TestCase):
    def setUp(self):
        self.cursor = MagicMock()
        self.cursor.__enter__.return_value = self.cursor
        self.conn = Mock(cursor=Mock(return_value=self.cursor))
        self.audit = Mock()
        self.invite = dict(link_issue_count=4, role='директор', preset_name='QA', platform_account_id=9)
        self.args = (dict(get_db=lambda: self.conn), {'role': 'system_owner'}, 42, 164)

    def invoke(self, expected, rows):
        self.cursor.fetchone.side_effect = rows
        return reissue_client_invite(*self.args, expected, ['директор'], self.audit)

    def test_fifth_issue_updates_same_row_and_does_not_log_secret(self):
        result = self.invoke(4, [self.invite, {'id': 42}, {'link_issue_count': 5}])
        self.assertRegex(result['code'], r'^[0-9A-F]{20}$')
        self.assertEqual((result['inviteId'], result['issuedCount']), (164, 5))
        query, args = self.cursor.execute.call_args.args
        self.assertIn('WHERE id=%s AND used IS FALSE AND expires_at>LOCALTIMESTAMP', query)
        self.assertEqual(args, (result['code'], 164))
        self.assertNotIn(result['code'], repr(self.audit.call_args))
        self.conn.commit.assert_called_once()

    def test_limit_stale_scope_and_expiry_do_not_commit(self):
        for count, rows, status in (
            (5, [{**self.invite, 'link_issue_count': 5}, {'id': 42}], 409),
            (3, [self.invite, {'id': 42}], 409),
            (4, [None], 404),
            (4, [self.invite, None], 409),
            (4, [self.invite, {'id': 42}, None], 409),
            (True, [], 422),
        ):
            with self.subTest(rows=rows, count=count), self.assertRaises(HTTPException) as error:
                self.invoke(count, rows)
            self.assertEqual(error.exception.status_code, status)
        self.conn.commit.assert_not_called()
        self.audit.assert_not_called()
        self.assertEqual(self.conn.rollback.call_count, 5)

    def test_reissue_assigns_company_object_on_the_same_invitation(self):
        cursor = ProjectCursor(found=[{'id': 7, 'name': 'Учебный объект'}])
        self.conn.cursor.return_value = cursor
        result = reissue_client_invite(*self.args, 4, ['мастер'], self.audit, project_ids=[7])
        self.assertEqual(result['issuedCount'], 5)
        updates = [sql for sql, _params in cursor.queries if sql.startswith('UPDATE invite_codes')]
        inserts = [sql for sql, _params in cursor.queries if 'INSERT INTO invite_codes' in sql]
        self.assertEqual(inserts, [])
        self.assertIn('project_name=%s', updates[0])
        self.assertIn('WHERE id=%s AND used IS FALSE', updates[0])
        self.assertNotIn(result['code'], repr(self.audit.call_args))
        self.conn.commit.assert_called_once()

    def test_reissue_rejects_object_outside_the_invitation_company(self):
        cursor = ProjectCursor(found=[])
        self.conn.cursor.return_value = cursor
        with self.assertRaises(HTTPException) as error:
            reissue_client_invite(*self.args, 4, ['мастер'], self.audit, project_ids=[99])
        self.assertEqual(error.exception.status_code, 403)
        self.conn.commit.assert_not_called()
        self.assertFalse(any('INSERT INTO invite_codes' in sql for sql, _params in cursor.queries))


class ProjectCursor:
    def __init__(self, found):
        self.found = found
        self.queries = []
        self.last = ''

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def execute(self, sql, params=None):
        self.queries.append((sql, params))
        self.last = sql

    def fetchone(self):
        if 'FOR UPDATE' in self.last:
            return dict(link_issue_count=4, role='мастер', preset_name='Иван Мастеров', platform_account_id=9)
        if 'FROM companies' in self.last:
            return {'id': 42}
        if 'assigned_packages FROM invite_codes' in self.last:
            return {'assigned_packages': []}
        if 'RETURNING' in self.last:
            return {'link_issue_count': 5}
        raise AssertionError(self.last)

    def fetchall(self):
        if 'id=ANY' in self.last or 'name=ANY' in self.last:
            return self.found
        raise AssertionError(self.last)
