import unittest
from pathlib import Path

from backend.features.estimates.row_deletion import foreman_removed_estimate_rows


def _sections(*items):
    return [{"id": 1, "name": "Отделка", "items": list(items)}]


class ForemanEstimateRowDeletionTests(unittest.TestCase):
    def test_price_edit_and_added_row_are_not_deletion(self):
        old = _sections({"id": 9, "name": "Стены", "quantity": 10, "priceWork": 100})
        edited = _sections({"id": 9, "name": "Стены", "quantity": 12, "priceWork": 180})
        added = _sections(
            {"id": 9, "name": "Стены", "quantity": 10, "priceWork": 100},
            {"id": 10, "name": "Потолок", "quantity": 4, "priceWork": 50},
        )
        self.assertFalse(foreman_removed_estimate_rows(old, edited))
        self.assertFalse(foreman_removed_estimate_rows(old, added))

    def test_missing_row_or_section_is_deletion(self):
        old = [
            {"id": 1, "name": "Отделка", "items": [
                {"id": 9, "name": "Стены", "unit": "м2"},
                {"estimateItemKey": "row-2", "name": "Пол", "unit": "м2"},
            ]},
            {"id": 2, "name": "Электрика", "items": [
                {"name": "Кабель", "unit": "м"},
            ]},
        ]
        without_id = [
            {"id": 1, "name": "Отделка", "items": [
                {"estimateItemKey": "row-2", "name": "Пол", "unit": "м2"},
            ]},
            {"id": 2, "name": "Электрика", "items": [
                {"name": "Кабель", "unit": "м"},
            ]},
        ]
        without_section = [
            {"id": 1, "name": "Отделка", "items": [
                {"id": 9, "name": "Стены", "unit": "м2"},
                {"estimateItemKey": "row-2", "name": "Пол", "unit": "м2"},
            ]},
        ]
        self.assertTrue(foreman_removed_estimate_rows(old, without_id))
        self.assertTrue(foreman_removed_estimate_rows(old, without_section))

    def test_rename_keeps_the_same_row_identity(self):
        old = _sections({"id": 9, "name": "Стены", "priceWork": 100})
        renamed = _sections({"id": 9, "name": "Стены грунтовка", "priceWork": 100})
        self.assertFalse(foreman_removed_estimate_rows(old, renamed))

    def test_update_route_denies_only_the_foreman(self):
        source = Path(__file__).resolve().parent.joinpath("routes.py").read_text(encoding="utf-8")
        self.assertIn('if _current_user.get("role") == "прораб" and foreman_removed_estimate_rows(', source)
        self.assertIn("Прораб не может удалять строки сметы", source)
