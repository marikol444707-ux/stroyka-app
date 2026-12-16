import unittest
from unittest.mock import Mock, patch

from fastapi import HTTPException

from backend.features.quality_journals import delivery_sources
from backend.features.work_journal import helpers


class ReceiptScopeTest(unittest.TestCase):
    @patch.object(delivery_sources, 'resolve_project_parent', return_value={'id': 3})
    def test_site_receipt_requires_matching_request(self, resolve):
        cur = Mock()
        delivery = dict(company_id=4, project='Дом', project_id=3, request_id=7)
        for project_id, request in [(3, None), (9, (1,))]:
            cur.fetchone.return_value = request
            with self.assertRaises(HTTPException) as error:
                delivery_sources.require_receipt_project(cur, {}, dict(delivery, project_id=project_id))
            self.assertEqual(error.exception.status_code, 409)
        delivery_sources.require_receipt_project(cur, {}, delivery)
        self.assertEqual(cur.execute.call_args.args[1], (7, 4, 3))

    @patch.object(helpers, '_positive_int_or_none', side_effect=int)
    def test_separate_act_per_journal_entry(self, _):
        cur = Mock()
        cur.fetchone.side_effect = [None, {'count': 1}]
        row = dict(id=2, company_id=5, estimate_id=7, description='Гидроизоляция', project='А', hidden_work=True)
        self.assertEqual(helpers._sync_hidden_work_act_from_journal(cur, row), 1)
        self.assertEqual(cur.execute.call_args.args[1][-1], 2)
        cur.fetchone.side_effect = [{'id': 4, 'status': 'Подписан'}]
        cur.execute.reset_mock()
        self.assertEqual(helpers._sync_hidden_work_act_from_journal(cur, row), 0)
        self.assertEqual(cur.execute.call_count, 1)

    def test_master_consumption_keeps_project(self):
        cur = Mock()
        with patch.multiple(helpers, _positive_int_or_none=int, _norm_base_unit=str,
                            WORKER_EXECUTION_ROLES=('мастер',),
                            _personal_material_balance=Mock(return_value={'issued': 2, 'available': 1})):
            helpers._apply_material_work_writeoff(cur, 'А', dict(name='Грунт', quantity=1),
                dict(id=3, role='мастер', companyId=4), '2026-12-16', project_id=6)
        self.assertEqual(cur.execute.call_args.args[1][:2], (4, 6))
