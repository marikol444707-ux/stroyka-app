from unittest.mock import patch
import json
import unittest

from .summary import attach_signed_totals, summarize


class AcceptedProgressTests(unittest.TestCase):
    def test_signed_totals_not_loaded_for_deputy(self):
        projects = [{'companyId': 4, 'id': 8}]
        attach_signed_totals(None, projects, {4: {'role': 'зам_директора'}},
                             {'mode': 'company', 'companyId': 4})
        self.assertNotIn('signedActSummary', projects[0])

    @patch("backend.features.projects.summary._estimate_item_type_backend", lambda item, section: item["itemType"])
    def test_only_accepted_work_drives_progress(self):
        items = [
            dict(name='Монтаж', itemType='work', quantity=10, priceWork=3000, lineTotal=30000),
            dict(name='Радиатор', itemType='material', quantity=10, priceMaterial=9000, lineTotal=90000),
        ]
        estimates = [dict(estimate_id=7, package='Основная', sections=json.dumps([dict(items=items)]))]
        for quantity, expected in ((5, 50), (9.99, 99), (10, 100)):
            with self.subTest(quantity=quantity):
                result = summarize({}, estimates, [dict(line_key='7:0:0', estimate_id=None, quantity=quantity)])
                self.assertEqual(result['plan'], 120000)
                self.assertEqual(result['percent'], expected)

    @patch("backend.features.projects.summary._estimate_item_type_backend", lambda item, section: item["itemType"])
    def test_unlinked_row_does_not_hide_progress_of_linked_work(self):
        items = [dict(name='Монтаж', itemType='work', quantity=10, priceWork=1000, lineTotal=10000)]
        estimates = [dict(estimate_id=7, package='Основная', sections=json.dumps([dict(items=items)]))]
        result = summarize({}, estimates, [
            dict(line_key='7:0:0', estimate_id=7, quantity=1),
            dict(line_key='', estimate_id=None, quantity=2),
        ])
        self.assertEqual(result['source'], 'partial')
        self.assertEqual(result['percent'], 10)
        self.assertEqual(result['done'], 1000)
