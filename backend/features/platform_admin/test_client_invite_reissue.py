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
