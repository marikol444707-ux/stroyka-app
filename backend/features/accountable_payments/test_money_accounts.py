import unittest
from pathlib import Path
from unittest.mock import MagicMock

from fastapi import HTTPException

from backend.features.accountable_payments.money_accounts import (
    apply_money, command_key, digest_of, note_of, positive,
)
from backend.features.accountable_payments.money_schema import SCHEMA_SQL


class MoneyAccountValidationTests(unittest.TestCase):
    def test_rejects_non_positive_ids_and_missing_command(self):
        with self.assertRaises(HTTPException) as raised:
            positive(0)
        self.assertEqual(raised.exception.status_code, 422)
        with self.assertRaises(HTTPException) as raised:
            command_key({})
        self.assertEqual(raised.exception.status_code, 422)
        with self.assertRaises(HTTPException) as raised:
            note_of({'note': '  '})
        self.assertEqual(raised.exception.status_code, 422)

    def test_payload_digest_is_stable_for_retries(self):
        body = {'kind': 'transfer', 'amount': '10.00', 'fromAccountId': 1, 'toAccountId': 2}
        self.assertEqual(digest_of(body), digest_of(dict(body)))
        self.assertNotEqual(digest_of(body), digest_of(dict(body, amount='11.00')))

    def test_transfer_rejects_zero_and_negative_amounts_before_writes(self):
        cur = MagicMock()
        actor = {'companyId': 2, 'id': 7, 'name': 'Бухгалтер'}
        with self.assertRaises(HTTPException) as zero:
            apply_money(cur, actor, {'kind': 'transfer', 'amount': '0', 'commandId': '11111111-1111-1111-1111-111111111111',
                                     'note': 'Ноль', 'fromAccountId': 1, 'toAccountId': 2})
        self.assertEqual(zero.exception.status_code, 422)
        with self.assertRaises(HTTPException) as negative:
            apply_money(cur, actor, {'kind': 'transfer', 'amount': '-1', 'commandId': '11111111-1111-1111-1111-111111111111',
                                     'note': 'Минус', 'fromAccountId': 1, 'toAccountId': 2})
        self.assertIn(negative.exception.status_code, (400, 422))
        insert_calls = [call for call in cur.execute.call_args_list if 'INSERT INTO company_money_transfers' in str(call)]
        self.assertEqual(insert_calls, [])
        ddl_calls = [call for call in cur.execute.call_args_list
                     if any(token in str(call).upper() for token in ('ALTER TABLE', 'CREATE TABLE', 'CREATE UNIQUE INDEX'))]
        self.assertEqual(ddl_calls, [])

    def test_cash_request_path_does_not_run_schema_ddl(self):
        cash_book = Path(__file__).with_name('cash_book.py').read_text(encoding='utf-8')
        money_accounts = Path(__file__).with_name('money_accounts.py').read_text(encoding='utf-8')
        self.assertNotIn('ensure_company_money_schema', cash_book)
        self.assertNotIn('ensure_company_money_schema', money_accounts)
        self.assertNotIn('ALTER TABLE', cash_book)
        self.assertNotIn('ALTER TABLE', money_accounts)
        self.assertIn('NUMERIC(18,2)', SCHEMA_SQL)
        self.assertNotIn('ADD COLUMN IF NOT EXISTS', SCHEMA_SQL)
