import unittest

from fastapi import HTTPException

from .work_claims import ACT_HOLDS_JOURNAL, JOURNAL_LINK_MATCH, journal_ids, lock_act_writers, other_act_holding_journal


class FakeCursor:
    def __init__(self, row=None):
        self.row = row
        self.calls = []

    def execute(self, sql, params=()):
        self.calls.append((" ".join(sql.split()), tuple(params)))

    def fetchone(self):
        return self.row


class WorkClaimTests(unittest.TestCase):
    def test_journal_ids_accept_numeric_and_string_values(self):
        self.assertEqual(journal_ids([11, "12"]), [11, 12])
        self.assertEqual(journal_ids('[11,"12"]'), [11, 12])

    def test_journal_ids_reject_broken_links(self):
        with self.assertRaises(HTTPException) as err:
            journal_ids("{")
        self.assertEqual(err.exception.status_code, 409)

    def test_claim_lookup_matches_numeric_and_string_json_ids(self):
        cursor = FakeCursor()
        other_act_holding_journal(cursor, 4, 42, 7)
        sql, params = cursor.calls[0]
        self.assertIn("jsonb_array_elements_text", sql)
        self.assertNotIn("::jsonb ?", sql)
        self.assertEqual(params, (4, 7, "42"))
        self.assertIn("company_id=%s", sql)
        self.assertIn("Аннулирован", sql)
        self.assertIn("paid_amount", sql)
        self.assertIn("paid_amount", ACT_HOLDS_JOURNAL)

    def test_daily_and_payable_writers_share_the_same_advisory_lock(self):
        cursor = FakeCursor()
        lock_act_writers(cursor)
        self.assertEqual(cursor.calls[0][0], "SELECT pg_advisory_xact_lock(721014)")
        self.assertIn("jsonb_array_elements_text", JOURNAL_LINK_MATCH)


if __name__ == "__main__":
    unittest.main()
