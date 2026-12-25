import unittest

from .one_c import reconciliation_summary


class OneCReconciliationSummaryTests(unittest.TestCase):
    def test_preview_separates_new_posted_duplicates_and_errors(self):
        rows = [
            {"state": "ready"},
            {"state": "review"},
            {"state": "posted"},
            {"state": "posted"},
            {"state": "conflict"},
            {"state": "excess"},
            {"state": "reversed"},
        ]
        self.assertEqual(
            reconciliation_summary(rows),
            dict(new=2, posted=2, skipped=2, errors=3, confirmed=2),
        )

    def test_reimport_of_posted_rows_does_not_count_as_new(self):
        first = reconciliation_summary([{"state": "ready"}, {"state": "ready"}])
        again = reconciliation_summary([{"state": "posted"}, {"state": "posted"}])
        self.assertEqual(first["confirmed"], 0)
        self.assertEqual(again["new"], 0)
        self.assertEqual(again["skipped"], 2)
        self.assertEqual(again["confirmed"], 2)
