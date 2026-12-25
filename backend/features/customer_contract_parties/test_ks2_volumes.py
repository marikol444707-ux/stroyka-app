import unittest
from decimal import Decimal

from fastapi import HTTPException

from backend.features.customer_contract_parties.ks2_volumes import occupy_ks2_volumes


class Cursor:
    def __init__(self, rows):
        self.rows = list(rows)
        self.calls = []

    def execute(self, sql, params=()):
        self.calls.append((" ".join(sql.split()), tuple(params)))

    def fetchone(self):
        return self.rows.pop(0) if self.rows else None


DOCUMENT = {"id": 44, "company_id": 3, "project_id": 17, "project_name": "Лицей", "doc_type": "Акт КС-2"}
WORK = {"id": 8, "company_id": 3, "project_id": 17, "project": "Лицей", "status": "Подтверждено", "quantity": 25}


class Ks2VolumeOccupancyTest(unittest.TestCase):
    def test_first_act_can_take_twenty_of_twenty_five(self):
        cursor = Cursor([True, WORK, (Decimal("0"),)])
        saved = occupy_ks2_volumes(cursor, DOCUMENT, [{"journalId": 8, "quantity": "20"}])
        self.assertEqual(saved, [{"journalId": 8, "quantity": "20"}])
        self.assertTrue(any(sql.startswith("INSERT INTO customer_ks2_volumes") for sql, _ in cursor.calls))

    def test_second_act_cannot_take_more_than_the_remaining_five(self):
        cursor = Cursor([True, WORK, (Decimal("20"),)])
        with self.assertRaises(HTTPException) as raised:
            occupy_ks2_volumes(cursor, DOCUMENT, [{"journalId": 8, "quantity": "6"}])
        self.assertEqual(raised.exception.status_code, 409)
        self.assertIn("остаток", raised.exception.detail)
        self.assertFalse(any(sql.startswith("INSERT") for sql, _ in cursor.calls))

    def test_foreign_company_journal_row_is_rejected(self):
        cursor = Cursor([True, dict(WORK, company_id=9)])
        with self.assertRaises(HTTPException) as raised:
            occupy_ks2_volumes(cursor, DOCUMENT, [{"journalId": 8, "quantity": "5"}])
        self.assertEqual(raised.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main()
