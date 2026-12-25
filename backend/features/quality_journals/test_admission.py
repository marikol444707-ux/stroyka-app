import unittest
from decimal import Decimal

from fastapi import HTTPException

from backend.features.quality_journals.admission import (
    assert_admitted_for_consumption,
    inspection_admission,
)


class FakeCursor:
    def __init__(self, rows, table=True):
        self.rows = rows
        self.table = table
        self.calls = []

    def execute(self, sql, params=()):
        self.calls.append((" ".join(sql.split()), tuple(params)))

    def fetchone(self):
        if self.calls and 'information_schema.columns' in self.calls[-1][0]:
            names = self.calls[-1][1][0] if self.calls[-1][1] else ()
            if not self.table:
                return (0,)
            return (len(names),)
        return ("material_inspection_journal",) if self.table else (None,)

    def fetchall(self):
        return list(self.rows)


class AdmissionTests(unittest.TestCase):
    def test_pending_batch_is_not_usable(self):
        cur = FakeCursor([(10, False, "", "Активна")])
        result = inspection_admission(
            cur, company_id=2, project_id=9, material_name="Кабель", unit="м",
            work_package="Основная", stock_qty=10,
        )
        self.assertEqual(result["usable"], Decimal("0"))
        self.assertEqual(result["pending"], Decimal("10"))
        with self.assertRaises(HTTPException) as err:
            assert_admitted_for_consumption(
                cur, company_id=2, project_id=9, material_name="Кабель", unit="м",
                work_package="Основная", stock_qty=10, quantity=1, action="выдача",
            )
        self.assertEqual(err.exception.status_code, 409)
        self.assertIn("входного контроля", err.exception.detail)

    def test_rejected_batch_is_not_usable(self):
        cur = FakeCursor([(4, True, "Не соответствует", "Активна")])
        result = inspection_admission(
            cur, company_id=2, project_id=9, material_name="Кабель", unit="м",
            work_package="", stock_qty=4,
        )
        self.assertEqual(result["usable"], Decimal("0"))
        self.assertEqual(result["rejected"], Decimal("4"))

    def test_admitted_and_unlinked_stock_remain_usable(self):
        cur = FakeCursor([(6, True, "Соответствует", "Активна"), (4, False, "", "Активна")])
        result = inspection_admission(
            cur, company_id=2, project_id=9, material_name="Кабель", unit="м",
            work_package="Основная", stock_qty=12,
        )
        self.assertEqual(result["usable"], Decimal("8"))
        assert_admitted_for_consumption(
            cur, company_id=2, project_id=9, material_name="Кабель", unit="м",
            work_package="Основная", stock_qty=12, quantity=8,
        )

    def test_legacy_stock_without_journal_stays_usable(self):
        cur = FakeCursor([])
        result = inspection_admission(
            cur, company_id=2, project_id=9, material_name="Песок", unit="т",
            work_package="Основная", stock_qty=3,
        )
        self.assertEqual(result["usable"], Decimal("3"))

    def test_disposed_rejected_quantity_does_not_block_remaining_good_stock(self):
        cur = FakeCursor([(0, True, "Не соответствует", "Активна"), (5, True, "Соответствует", "Активна")])
        result = inspection_admission(
            cur, company_id=2, project_id=9, material_name="Кабель", unit="м",
            work_package="Основная", stock_qty=5,
        )
        self.assertEqual(result["usable"], Decimal("5"))
        self.assertEqual(result["rejected"], Decimal("0"))
        assert_admitted_for_consumption(
            cur, company_id=2, project_id=9, material_name="Кабель", unit="м",
            work_package="Основная", stock_qty=5, quantity=5,
        )


if __name__ == "__main__":
    unittest.main()
