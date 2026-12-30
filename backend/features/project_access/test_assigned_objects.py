import unittest

from fastapi import HTTPException

from backend.features.project_access.service import (
    assigned_object_filter,
    require_assigned_supply_object,
)


class AssignedObjectTests(unittest.TestCase):
    def test_selected_membership_replaces_a_stale_user_list(self):
        user = {"role": "снабженец", "assignedProjects": []}
        context = {
            "mode": "company",
            "companyId": 2,
            "companyIds": [2],
            "role": "снабженец",
            "active": True,
            "companyActive": True,
            "assignedProjects": ["Учебный объект"],
            "assignedPackages": [],
        }
        sql, params = assigned_object_filter(None, user, context, movements=True)
        self.assertIn("wm.company_id = %s", sql)
        self.assertEqual(params, [2, ["Учебный объект"], ["Учебный объект"]])

    def test_another_company_membership_is_not_used_as_a_fallback(self):
        user = {"role": "снабженец", "assignedProjects": ["Объект A"]}
        context = {"mode": "company", "companyIds": [3], "companies": []}
        for movements in (True, False):
            self.assertEqual(assigned_object_filter(None, user, context, movements=movements), ("FALSE", []))

    def test_unassigned_object_is_forbidden_for_supply_and_warehouse(self):
        user = {"role": "снабженец", "assignedProjects": ["Учебный объект"]}
        require_assigned_supply_object(user, "Учебный объект", lambda actor: actor["assignedProjects"])
        with self.assertRaises(HTTPException) as error:
            require_assigned_supply_object(
                {"role": "кладовщик", "assignedProjects": ["Склад"]},
                "Учебный объект",
                lambda actor: actor["assignedProjects"],
            )
        self.assertEqual(error.exception.status_code, 403)
        require_assigned_supply_object(
            {"role": "директор", "assignedProjects": []},
            "Чужой объект",
            lambda actor: actor["assignedProjects"],
        )

    def test_unassigned_supply_and_warehouse_can_reach_any_company_object(self):
        for role in ("снабженец", "кладовщик"):
            with self.subTest(role=role):
                require_assigned_supply_object(
                    {"role": role, "assignedProjects": []},
                    "Любой объект",
                    lambda actor: actor["assignedProjects"],
                )

    def test_numeric_assignment_rejects_the_other_same_named_project_id(self):
        user = {
            "role": "снабженец",
            "assignedProjects": ["Лицей"],
            "assignedProjectTokens": ["5"],
        }
        require_assigned_supply_object(user, "Лицей", lambda actor: actor["assignedProjects"], 5)
        with self.assertRaises(HTTPException) as error:
            require_assigned_supply_object(user, "Лицей", lambda actor: actor["assignedProjects"], 6)
        self.assertEqual(error.exception.status_code, 403)
