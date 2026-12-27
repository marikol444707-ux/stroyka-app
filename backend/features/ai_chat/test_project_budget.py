import unittest

from .routes import _project_line


class ProjectBudgetTests(unittest.TestCase):
    def test_only_named_budget_is_displayed_for_finance_roles(self):
        row = ("Школа", "Строится", 18750000)
        self.assertIn("18750000,00", _project_line(row, True))
        self.assertNotIn("18750000", _project_line(row, False))
        self.assertIn("бюджет не задан", _project_line(("Школа", "", None), True))
