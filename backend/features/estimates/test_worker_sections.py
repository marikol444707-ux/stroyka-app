import unittest

from backend.features.estimates.calculations import _sanitize_worker_estimate_sections


class WorkerEstimateSectionTests(unittest.TestCase):
    def test_removed_material_does_not_renumber_the_issued_work_key(self):
        sections = [
            {"name": "Материалы", "items": [
                {"name": "Кирпич", "type": "material", "priceMaterial": 10},
            ]},
            {"name": "Работы", "items": [
                {"name": "Подготовка", "type": "material", "priceMaterial": 5},
                {"name": "Кладка", "type": "work", "priceWork": 100},
                {"name": "Штукатурка", "type": "work", "estimateItemKey": "own-key", "priceWork": 80},
            ]},
        ]

        result = _sanitize_worker_estimate_sections(sections, allowed_items=None, estimate_id=51)

        self.assertEqual([section["name"] for section in result], ["Работы"])
        items = result[0]["items"]
        self.assertEqual([item["name"] for item in items], ["Кладка", "Штукатурка"])
        self.assertEqual(items[0]["estimateItemKey"], "51:1:1")
        self.assertEqual(items[1]["estimateItemKey"], "own-key")
