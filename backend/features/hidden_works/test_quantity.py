import unittest
from unittest.mock import Mock, patch

from fastapi import HTTPException

from .quantity import require_act_quantity
from ..work_journal import helpers


class ActQuantityTest(unittest.TestCase):
    def test_journal_float_noise_does_not_block_an_exact_quantity(self):
        for quantity in (0.0001, 0.3 - 0.2, 1.2345, 9999999999.9999):
            require_act_quantity(quantity)
        for quantity in (0.000125, 1e-15, 12345678901, float('nan'), float('inf')):
            with self.assertRaises(HTTPException) as error:
                require_act_quantity(quantity)
            self.assertEqual(error.exception.status_code, 422)

    @patch.object(helpers, '_positive_int_or_none', side_effect=int)
    def test_automatic_insert_and_update_cannot_round_a_journal_quantity(self, _):
        row = dict(id=2, company_id=5, project='А', description='Крепёж', hidden_work=True, quantity=0.000125)
        for existing in (None, (7, 'Черновик')):
            cur = Mock()
            cur.fetchone.return_value = existing
            with self.assertRaises(HTTPException) as error:
                helpers._sync_hidden_work_act_from_journal(cur, row)
            self.assertEqual(error.exception.status_code, 422)
            self.assertTrue(all(call.args[0].startswith('SELECT') for call in cur.execute.call_args_list))
        cur.fetchone.return_value = (7, 'Подписан')
        self.assertEqual(helpers._sync_hidden_work_act_from_journal(cur, row), 0)
