"""Responsible person on warehouse transfers is taken from the signed-in actor."""
import unittest

from fastapi import HTTPException

from backend.features.record_access.guards import warehouse_movement_responsible


class WarehouseMovementResponsibleTests(unittest.TestCase):
    def test_authenticated_name_is_required_and_client_spoof_is_ignored_by_helper(self):
        self.assertEqual(warehouse_movement_responsible({"name": "Кладовщик"}), "Кладовщик")
        with self.assertRaises(HTTPException) as caught:
            warehouse_movement_responsible({"name": "  ", "createdBy": "Чужое имя"})
        self.assertEqual(caught.exception.status_code, 400)
        with self.assertRaises(HTTPException):
            warehouse_movement_responsible({})


if __name__ == "__main__":
    unittest.main()
