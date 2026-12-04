import unittest

from fastapi import HTTPException

from backend.features.contractor_identity.selection import (
    NO_CABINET_ACCESS,
    company_performer_ids,
    require_named_performer,
)


class NameCursor:
    def __init__(self, rows):
        self.rows = rows
        self.calls = []

    def execute(self, sql, params=()):
        self.calls.append((" ".join(sql.split()), params))

    def fetchall(self):
        return list(self.rows)


class AssignmentVisibilityTests(unittest.TestCase):
    def test_name_match_stays_inside_the_selected_company(self):
        cursor = NameCursor([(41,)])
        self.assertEqual(company_performer_ids(cursor, 4, "Иван Петров"), [41])
        sql, params = cursor.calls[0]
        self.assertIn("m.company_id=%s", sql)
        self.assertEqual(params[0], 4)
        self.assertEqual(params[-1], "Иван Петров")
        self.assertNotIn("u.company_id=%s", sql)

    def test_text_brigade_binds_one_login_and_rejects_none_or_many(self):
        self.assertEqual(require_named_performer(NameCursor([(7,)]), 2, "Мастер Анна"), 7)
        with self.assertRaises(HTTPException) as missing:
            require_named_performer(NameCursor([]), 2, "Бригада без входа")
        self.assertEqual(missing.exception.status_code, 400)
        self.assertEqual(missing.exception.detail, NO_CABINET_ACCESS)
        with self.assertRaises(HTTPException) as ambiguous:
            require_named_performer(NameCursor([(7,), (8,)]), 2, "Иван")
        self.assertEqual(ambiguous.exception.status_code, 400)
        self.assertIn("несколько учётных записей", ambiguous.exception.detail)

    def test_blank_name_is_not_a_match(self):
        cursor = NameCursor([(1,)])
        self.assertEqual(company_performer_ids(cursor, 2, "  "), [])
        self.assertEqual(cursor.calls, [])
