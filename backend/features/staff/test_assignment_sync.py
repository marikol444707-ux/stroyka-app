import unittest

from backend.features.staff.assignment_sync import next_primary_project


class AssignmentSyncHelpersTest(unittest.TestCase):
    def test_primary_project_stays_when_still_assigned(self):
        self.assertEqual(next_primary_project("Школа", ["Сад", "Школа"]), "Школа")

    def test_primary_project_moves_when_removed(self):
        self.assertEqual(next_primary_project("Школа", ["Сад"]), "Сад")

    def test_primary_project_clears_when_nothing_left(self):
        self.assertEqual(next_primary_project("Школа", []), "")

    def test_duplicate_names_do_not_change_primary(self):
        self.assertEqual(next_primary_project("Сад", ["Сад", "Сад"]), "Сад")
