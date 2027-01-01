"""Regression coverage for legacy v1 records reaching acceptance history."""
import unittest

from backend.features.work_acceptance import records


class _Cursor:
    def __init__(self, row):
        self.row = row
        self.sql = None
        self.params = None

    def execute(self, sql, params):
        self.sql = sql
        self.params = params

    def fetchone(self):
        return self.row


class LegacyAcceptanceRecordTests(unittest.TestCase):
    def test_load_allows_v1_record(self):
        row = {
            "id": 321,
            "company_id": 55,
            "material_accounting_version": 1,
            "status": "На проверке",
        }
        cur = _Cursor(row)
        loaded = records.load(cur, 321, 55)
        self.assertEqual(loaded["id"], 321)
        self.assertEqual(loaded["material_accounting_version"], 1)
        self.assertIn("FOR UPDATE", cur.sql)
        self.assertEqual(cur.params, (321, 55))


if __name__ == "__main__":
    unittest.main()
