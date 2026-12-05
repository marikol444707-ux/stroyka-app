import unittest

from fastapi import HTTPException

from .settlement import require_reconciled


class InterimCursor:
    def __init__(self, *, foreign):
        self.foreign = foreign
        self.calls = []
        self.sql = ""

    def execute(self, sql, params=()):
        self.sql = " ".join(sql.split())
        self.calls.append((self.sql, tuple(params)))

    def fetchone(self):
        return None

    def fetchall(self):
        if "interim_acts" not in self.sql:
            return []
        scoped = "ia.company_id=%s" in self.sql and "p.id=%s" in self.sql
        if self.foreign:
            if scoped:
                return []
            return [{"contract_id": 90, "work_journal_ids": "{", "master_id": 3}]
        return [{"contract_id": 90, "work_journal_ids": "[]", "master_id": 7}]


def contract():
    return {
        "id": 5,
        "companyId": 2,
        "projectId": 11,
        "projectName": "Школа",
        "workPackage": "Основная",
        "contractorId": 7,
    }


class InterimActCompanyScopeTests(unittest.TestCase):
    def test_other_company_same_name_act_does_not_block(self):
        require_reconciled(InterimCursor(foreign=True), contract())

    def test_same_company_empty_act_for_the_same_master_still_blocks(self):
        with self.assertRaises(HTTPException) as caught:
            require_reconciled(InterimCursor(foreign=False), contract())
        self.assertEqual(caught.exception.status_code, 409)
        self.assertIn("сверк", str(caught.exception.detail).lower())


if __name__ == "__main__":
    unittest.main()
