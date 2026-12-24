import unittest

from backend.features.own_expenses.reimbursement_link import (
    DIRECT_EXPENSE_RETARGET_SQL,
    EXACT_NOTE_LINK_SQL,
    apply_reimbursement_links,
    reimbursement_payment_note,
)


class ReimbursementLinkSqlTests(unittest.TestCase):
    def test_note_matches_the_caption_written_for_a_reimbursement(self):
        self.assertEqual(
            reimbursement_payment_note("Доставка вагона.", "Директор"),
            "Возмещение «Доставка вагона.» — Директор",
        )

    def test_backfill_links_by_ids_and_exact_caption_not_similar_words(self):
        sql = (EXACT_NOTE_LINK_SQL + DIRECT_EXPENSE_RETARGET_SQL).lower()
        self.assertNotIn("like", sql)
        self.assertNotIn("similarity", sql)
        self.assertNotIn("direct.note", sql)
        self.assertNotIn("e.note", sql)
        self.assertIn("'возмещение «' || oe.description || '» — ' || oe.employee_name", sql)
        self.assertIn("own_candidates=1", sql)
        self.assertIn("payment_candidates=1", sql)
        self.assertIn("direct_candidates=1", sql)
        self.assertIn("direct.project_id=oe.project_id", sql)
        self.assertIn("oe.company_id=pp.company_id", sql)
        self.assertIn("btrim(direct.added_by)=btrim(coalesce(oe.employee_name,''))", sql)
        self.assertIn("btrim(direct.date::text)=btrim(coalesce(oe.date::text,''))", sql)
        self.assertIn("oe.linked_expense_id is null", sql)
        self.assertIn("oe.linked_warehouse_invoice_id is null", sql)

    def test_apply_skips_when_columns_are_missing_and_runs_both_updates_when_ready(self):
        class Cursor:
            def __init__(self, ready):
                self.ready = ready
                self.calls = []

            def execute(self, sql, params=None):
                self.calls.append((sql, params))

            def fetchone(self):
                return {"ready": self.ready}

        missing = Cursor(False)
        self.assertFalse(apply_reimbursement_links(missing))
        self.assertEqual(len(missing.calls), 1)

        ready = Cursor(True)
        self.assertTrue(apply_reimbursement_links(ready))
        self.assertEqual(len(ready.calls), 3)
        self.assertIn("own_expense_id", ready.calls[1][0])
        self.assertEqual(ready.calls[2][1], (None, None))
        self.assertIn("direct.project_id", ready.calls[2][0])


if __name__ == "__main__":
    unittest.main()
