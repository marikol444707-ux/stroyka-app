import unittest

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

    def test_progress_and_comments_preserve_imported_plan(self):
        from .progress import progress_sections
        from fastapi import HTTPException
        old = _sections({"id": 1, "isImported": True, "name": "Work", "quantity": 2})
        edit = dict(old[0]["items"][0], doneQuantity=1, comment="Test")
        self.assertEqual(progress_sections(old, {"sections": _sections(edit)}, {}), _sections(edit))
        for key in ("lineTotal", "priceWork", "quantity", "name"):
            with self.assertRaises(HTTPException) as caught:
                progress_sections(old, {"sections": _sections({**edit, key: "changed"})}, {})
            self.assertEqual(caught.exception.status_code, 403)

    def test_grand_line_total_has_priority_over_auxiliary_breakdown(self):
        from .calculations import _estimate_sections_total_for_summary
        row = {"isImported": True, "lineTotal": "33.33", "totalWork": "33.33", "totalMaterial": "33.33"}
        self.assertEqual(_estimate_sections_total_for_summary(_sections(row)), float(row["lineTotal"]))
