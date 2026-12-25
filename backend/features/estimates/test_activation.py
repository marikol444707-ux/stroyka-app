import unittest
from pathlib import Path

from backend.features.estimates.activation import can_activate_estimate


ROOT = Path(__file__).resolve().parents[3]


class EstimateActivationRoleTests(unittest.TestCase):
    def test_estimator_director_and_deputy_can_activate(self):
        for role in ("сметчик", "директор", "зам_директора"):
            with self.subTest(role=role):
                self.assertTrue(can_activate_estimate(role))

    def test_other_estimate_editors_cannot_activate(self):
        for role in ("прораб", "главный_инженер", "бухгалтер", "", None):
            with self.subTest(role=role):
                self.assertFalse(can_activate_estimate(role))

    def test_create_update_and_status_routes_use_the_shared_rule(self):
        routes = (ROOT / "backend/features/estimates/routes.py").read_text(encoding="utf-8")
        generation = (ROOT / "backend/features/estimate_generation/routes.py").read_text(encoding="utf-8")
        self.assertEqual(routes.count("can_activate_estimate("), 3)
        self.assertNotIn("supersede_other_active_estimates", generation)
        self.assertIn('status = "Черновик"', generation)
        self.assertNotIn(
            'status == "Активная" and actor.get("role") not in LEADERSHIP_ROLES',
            routes,
        )
        self.assertNotIn(
            'not in LEADERSHIP_ROLES',
            generation,
        )
