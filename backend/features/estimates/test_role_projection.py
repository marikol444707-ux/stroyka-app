import unittest


class ProjectionTests(unittest.TestCase):
    def test_project_roles_cannot_see_customer_money(self):
        from .calculations import project_sections
        data = [{"items": [{"name": "Work", "type": "work", "lineTotal": "private"},
                           {"name": "Material", "type": "material", "priceMaterial": "private", "costIndex": "private"}]}]
        for role in ("снабженец", "кладовщик", "технадзор"):
            result = project_sections(role, data)
            self.assertNotIn("private", str(result))
            self.assertEqual(len(result[0]["items"]), 2 if role == "технадзор" else 1)
        self.assertNotIn("private", str(project_sections("прораб", data)))
        self.assertEqual(project_sections("директор", data), data)

    def test_author_from_session(self):
        from ..work_journal.service import confirmation_fields
        result = confirmation_fields({"status": "Подтверждено", "confirmedBy": "Other", "confirmedAt": "invalid"},
                                     "На проверке", {"name": "Actor"})
        self.assertEqual(result["confirmedBy"], "Actor")
        self.assertNotEqual(result["confirmedAt"], "invalid")

    def test_internal_error_does_not_disclose_driver_message(self):
        from ..input_validation import internal_error
        with self.assertLogs(level='ERROR'):
            self.assertNotIn("test_internal_detail", internal_error(RuntimeError("test_internal_detail")))
