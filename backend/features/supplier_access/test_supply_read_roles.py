import unittest
from pathlib import Path

from backend.features.supplier_access.supply_read_roles import with_supply_view_role


ROOT = Path(__file__).resolve().parents[3]


class SupplyReadRoleTests(unittest.TestCase):
    def test_chief_engineer_is_added_to_readers_only(self):
        readers = ("директор", "прораб", "снабженец")
        self.assertEqual(with_supply_view_role(readers), (*readers, "главный_инженер"))
        self.assertEqual(with_supply_view_role((*readers, "главный_инженер")), (*readers, "главный_инженер"))

    def test_read_routes_use_the_view_set_and_writes_do_not(self):
        requests = (ROOT / "backend/features/supply_requests/routes.py").read_text(encoding="utf-8")
        offers = (ROOT / "backend/features/supplier_offers/routes.py").read_text(encoding="utf-8")
        self.assertEqual(requests.count('tuple(dict.fromkeys((*SUPPLY_INTERNAL_ROLES, "главный_инженер")))'), 3)
        self.assertIn("with_supply_view_role(SUPPLY_INTERNAL_ROLES)", offers)
        self.assertIn('role == "главный_инженер" and action not in ("confirm_prorab","approve_director","set_delivery_target")', requests)
        self.assertIn("if action == 'set_delivery_target':", requests)
        self.assertIn("if role not in DESTINATION_ROLES:", requests)
        self.assertIn('(_current_user or {}).get("role") or "") == "главный_инженер"', (
            ROOT / "backend/features/quality_journals/records.py"
        ).read_text(encoding="utf-8"))
