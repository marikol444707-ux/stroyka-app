import unittest

from fastapi import HTTPException

from backend.features.staff.assignment_sync import (
    lock_staff_assignment_targets,
    next_primary_project,
)


class RecordingCursor:
    def __init__(self, rows):
        self.rows = list(rows)
        self.calls = []
        self.current = None

    def execute(self, sql, params=()):
        self.calls.append((" ".join(sql.split()), tuple(params or ())))
        self.current = self.rows.pop(0) if self.rows else None

    def fetchone(self):
        if isinstance(self.current, list):
            return self.current[0] if self.current else None
        return self.current

    def fetchall(self):
        if isinstance(self.current, list):
            return list(self.current)
        return [self.current] if self.current else []


class AssignmentSyncHelpersTest(unittest.TestCase):
    def test_primary_project_stays_when_still_assigned(self):
        self.assertEqual(next_primary_project("Школа", ["Сад", "Школа"]), "Школа")

    def test_primary_project_moves_when_removed(self):
        self.assertEqual(next_primary_project("Школа", ["Сад"]), "Сад")

    def test_primary_project_clears_when_nothing_left(self):
        self.assertEqual(next_primary_project("Школа", []), "")

    def test_duplicate_names_do_not_change_primary(self):
        self.assertEqual(next_primary_project("Сад", ["Сад", "Сад"]), "Сад")

    def test_assignment_lock_order_matches_user_administration(self):
        cursor = RecordingCursor([
            {"id": 5},
            {"user_id": 42},
            {"id": 42},
            [{"id": 7}],
            {"id": 5},
            {"user_id": 42},
        ])
        self.assertEqual(lock_staff_assignment_targets(cursor, 4, 5), 42)
        locked = [sql for sql, _params in cursor.calls if "FOR UPDATE" in sql]
        self.assertIn("FROM public.users", locked[0])
        self.assertIn("FROM public.user_company_roles", locked[1])
        self.assertIn("FROM public.staff", locked[2])
        self.assertNotIn("FROM public.staff", locked[0])

    def test_assignment_lock_rejects_missing_staff_before_account_locks(self):
        cursor = RecordingCursor([None])
        with self.assertRaises(HTTPException) as ctx:
            lock_staff_assignment_targets(cursor, 4, 5)
        self.assertEqual(ctx.exception.status_code, 404)
        self.assertEqual(len(cursor.calls), 1)
