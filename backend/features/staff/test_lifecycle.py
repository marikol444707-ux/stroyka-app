import unittest

from fastapi import HTTPException

from backend.features.staff.lifecycle import (
    assert_login_allowed_for_staff,
    disable_staff_login,
    dismiss_staff,
    lifecycle_preview,
    restore_staff,
    staff_is_fired,
)


class PatternCursor:
    def __init__(self, handlers):
        self.handlers = list(handlers)
        self.calls = []
        self.current = None
        self.rowcount = 1

    def execute(self, sql, params=()):
        compact = " ".join(sql.split())
        self.calls.append((compact, tuple(params or ())))
        if not self.handlers:
            raise AssertionError("unexpected SQL: " + compact)
        matcher, result = self.handlers.pop(0)
        if matcher not in compact:
            raise AssertionError(f"expected {matcher!r} in {compact!r}")
        self.current = result

    def fetchone(self):
        if isinstance(self.current, list):
            return self.current[0] if self.current else None
        return self.current

    def fetchall(self):
        if self.current is None:
            return []
        if isinstance(self.current, list):
            return list(self.current)
        return [self.current]


class StaffLifecycleTests(unittest.TestCase):
    def test_fired_status_and_date_are_detected(self):
        self.assertTrue(staff_is_fired("Уволен"))
        self.assertTrue(staff_is_fired("Активен", "2026-12-01"))
        self.assertFalse(staff_is_fired("Активен", ""))

    def test_preview_keeps_company_objects_role_and_open_items(self):
        cursor = PatternCursor([
            ("FROM public.staff", {
                "id": 5, "name": "Мастер", "role": "мастер", "status": "Активен",
                "project": "Школа", "fired_date": None, "email_work": "", "email_personal": "",
            }),
            ("FROM public.user_company_roles membership", {
                "id": 9, "user_id": 42, "role": "мастер",
                "assigned_projects": ["Школа", "Сад"], "assigned_packages": ["Кровля"],
                "active": True, "user_company_id": 4, "email": "master@example.test",
                "user_active": True, "shared": False,
            }),
            ("FROM public.tools", [{"id": 3, "name": "Перфоратор", "inventory_number": "INV-3"}]),
            ("FROM public.piecework", {"total": 1500}),
            ("FROM public.salary_payments", {"total": 400}),
            ("FROM public.companies", {"name": "Учебная компания"}),
        ])
        preview = lifecycle_preview(cursor, 4, 5, {"role": "директор"})
        self.assertEqual(preview["companyName"], "Учебная компания")
        self.assertEqual(preview["assignedProjects"], ["Школа", "Сад"])
        self.assertEqual(preview["accessRole"], "мастер")
        self.assertTrue(preview["hasOpenSettlements"])
        self.assertEqual(preview["outstandingTools"][0]["inventoryNumber"], "INV-3")
        self.assertEqual(preview["salaryPaidTotal"], 400)
        self.assertEqual(cursor.handlers, [])
        self.assertIn("membership.updated_at DESC", cursor.calls[1][0])

    def test_deputy_preview_hides_payroll_amounts(self):
        cursor = PatternCursor([
            ("FROM public.staff", {
                "id": 5, "name": "Мастер", "role": "мастер", "status": "Активен",
                "project": "Школа", "fired_date": None, "email_work": "", "email_personal": "",
            }),
            ("FROM public.user_company_roles membership", {
                "id": 9, "user_id": 42, "role": "мастер",
                "assigned_projects": ["Школа"], "assigned_packages": [],
                "active": True, "user_company_id": 4, "email": "master@example.test",
                "user_active": True, "shared": False,
            }),
            ("FROM public.tools", []),
            ("FROM public.piecework", {"total": 1500}),
            ("FROM public.salary_payments", {"total": 400}),
            ("FROM public.companies", {"name": "Учебная компания"}),
        ])
        preview = lifecycle_preview(cursor, 4, 5, {"role": "зам_директора"})
        self.assertTrue(preview["hasOpenSettlements"])
        self.assertNotIn("pieceworkTotal", preview)
        self.assertNotIn("salaryPaidTotal", preview)

    def test_disable_login_does_not_change_staff_status(self):
        revoked = []
        cursor = PatternCursor([
            ("UPDATE public.user_company_roles membership", [{"id": 42}]),
            ("FROM public.users", {"shared": False, "company_id": 4}),
            ("UPDATE public.users SET active=FALSE", None),
        ])
        result = disable_staff_login(
            cursor, 4, 5,
            {"email_work": "", "email_personal": ""},
            revoke_sessions=lambda _cur, user_id: revoked.append(user_id) or 1,
        )
        self.assertEqual(result["disabledUsers"], 1)
        self.assertEqual(revoked, [42])
        self.assertFalse(any("UPDATE staff" in sql or "UPDATE public.staff" in sql for sql, _ in cursor.calls))

    def test_dismiss_marks_staff_fired_and_disables_private_login(self):
        cursor = PatternCursor([
            ("UPDATE staff", None),
            ("UPDATE public.user_company_roles membership", [{"id": 42}]),
            ("FROM public.users", {"shared": False, "company_id": 4}),
            ("UPDATE public.users SET active=FALSE", None),
        ])
        result = dismiss_staff(
            cursor, 4, 5,
            {"status": "Активен", "fired_date": None, "email_work": "", "email_personal": ""},
            revoke_sessions=lambda *_args: 1,
        )
        self.assertEqual(result["status"], "Уволен")
        self.assertIn("status='Уволен'", cursor.calls[0][0])

    def test_dismiss_of_already_fired_staff_is_rejected(self):
        with self.assertRaises(HTTPException) as caught:
            dismiss_staff(PatternCursor([]), 4, 5, {"status": "Уволен", "fired_date": "2026-12-01"})
        self.assertEqual(caught.exception.status_code, 409)

    def test_restore_reenables_previous_role_without_creating_a_card(self):
        cursor = PatternCursor([
            ("FROM public.staff", {
                "id": 5, "name": "Мастер", "status": "Уволен",
                "fired_date": "2026-12-01", "project": "Школа",
            }),
            ("FROM public.user_company_roles membership", {
                "id": 9, "user_id": 42, "role": "мастер",
                "assigned_projects": ["Школа"], "assigned_packages": ["Кровля"],
                "active": False, "user_company_id": 4, "email": "master@example.test",
                "user_active": False, "shared": False,
            }),
            ("SELECT max_projects,max_users FROM companies", {"max_projects": None, "max_users": None}),
            ("UPDATE public.user_company_roles", None),
            ("INSERT INTO public.user_company_roles", None),
            ("FROM public.projects", {"id": 11}),
            ("UPDATE public.users", None),
            ("FROM public.staff", {"project": "Школа"}),
            ("UPDATE public.staff", None),
            ("UPDATE public.staff", None),
        ])
        result = restore_staff(cursor, 4, 5, {"role": "директор", "id": 1})
        self.assertEqual(result["status"], "Активен")
        self.assertTrue(result["accessRestored"])
        self.assertEqual(result["accessRole"], "мастер")
        self.assertEqual(result["assignedProjects"], ["Школа"])
        self.assertFalse(any("INSERT INTO public.staff" in sql for sql, _ in cursor.calls))
        self.assertEqual(cursor.handlers, [])

    def test_enable_login_is_blocked_while_staff_is_fired(self):
        cursor = PatternCursor([
            ("FROM public.staff", {"status": "Уволен", "fired_date": "2026-12-01"}),
        ])
        with self.assertRaises(HTTPException) as caught:
            assert_login_allowed_for_staff(cursor, 4, 5)
        self.assertEqual(caught.exception.status_code, 409)
        self.assertIn("восстановите", caught.exception.detail)


if __name__ == "__main__":
    unittest.main()
