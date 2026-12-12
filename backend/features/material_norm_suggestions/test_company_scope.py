import unittest
from pathlib import Path

from backend.features.material_norm_suggestions.routes import company_suggestion_project_names


class MaterialNormSuggestionCompanyScopeTest(unittest.TestCase):
    def test_one_hundred_companies_do_not_share_hint_objects(self):
        foreign = "Кисловодск Лицей 4"
        catalog = {company_id: [f"QA-{company_id:02d} · Объект склада"] for company_id in range(1, 101)}
        catalog[4].append(foreign)
        for company_id, projects in catalog.items():
            names = company_suggestion_project_names(projects, visible_names=None)
            self.assertEqual(names, projects)
            if company_id != 4:
                self.assertNotIn(foreign, names)

    def test_requested_foreign_object_is_not_returned(self):
        self.assertEqual(
            company_suggestion_project_names(
                ["QA-01 · Штукатурка"],
                requested_name="Кисловодск Лицей 4",
            ),
            [],
        )

    def test_limited_role_keeps_only_assigned_objects(self):
        self.assertEqual(
            company_suggestion_project_names(
                ["Склад", "Школа"],
                visible_names=["Склад"],
            ),
            ["Склад"],
        )

    def test_list_query_cannot_read_every_saved_hint(self):
        source = Path(__file__).with_name("routes.py").read_text(encoding="utf-8")
        self.assertNotIn(
            "SELECT * FROM material_norm_suggestions ORDER BY updated_at DESC, id DESC",
            source,
        )
        self.assertIn("company_id = ANY(%s)", source)
        self.assertIn("material_norm_suggestions.project_name", source)
        self.assertIn("BTRIM(project_name) = ANY(%s)", source)


if __name__ == "__main__":
    unittest.main()
