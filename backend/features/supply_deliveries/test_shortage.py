from decimal import Decimal
from unittest import TestCase
from unittest.mock import MagicMock
from fastapi import HTTPException

from .shortage import queue_shortage


class ShortageTest(TestCase):
    def setUp(self):
        self.delivery = dict(id=15, company_id=12, project_id=9, project='Школа', status='В пути',
                             material_name='Труба', unit='м', shipped_quantity='20')
        self.cursor = MagicMock()

    def queue(self, amount='18'):
        return queue_shortage(self.cursor, self.delivery, {'id': 4}, Decimal(amount))

    def test_scope_and_unposted_quantity(self):
        self.cursor.fetchone.side_effect = [{'id': 9}, None, {'id': 41}]
        self.assertEqual(self.queue(), 41)
        calls = self.cursor.execute.call_args_list
        self.assertEqual(calls[0].args[1], (9, 12, 'Школа'))
        self.assertEqual(calls[1].args[1], (12, 'DELIVERY_SHORTAGE:15'))
        self.assertIn('INSERT INTO ai_tasks', calls[2].args[0])
        self.assertIn('бухгалтер', calls[2].args[0])
        self.assertIn('не хватает 2 м', calls[2].args[1][4])
        self.assertEqual(len(calls), 3)

    def test_no_duplicate_or_silent_replacement(self):
        existing = {'id': 41, 'action_payload': '{"receivedQuantity":"18"}'}
        self.cursor.fetchone.side_effect = [{'id': 9}, existing] * 2
        self.assertEqual(self.queue('18.00'), 41)
        with self.assertRaises(HTTPException):
            self.queue('17')
        self.assertFalse(any('INSERT' in call.args[0] for call in self.cursor.execute.call_args_list))

    def test_mismatch_and_invalid_amounts_do_not_post(self):
        self.cursor.fetchone.return_value = None
        for quantity in ('20', '22', '-1', '18'):
            with self.assertRaises(HTTPException):
                self.queue(quantity)
        self.delivery['status'] = 'Принято'
        with self.assertRaises(HTTPException):
            self.queue()
        self.assertEqual(self.cursor.execute.call_count, 1)

    def test_main_warehouse_has_no_project_task_owner(self):
        self.delivery.update(project_id=None, project='Основной склад')
        with self.assertRaises(HTTPException) as caught:
            self.queue()
        self.assertEqual(caught.exception.status_code, 409)
        self.cursor.execute.assert_not_called()
