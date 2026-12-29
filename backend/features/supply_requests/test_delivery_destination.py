import unittest

from .delivery_destination import (
    DESTINATION_ROLES, DeliveryDestinationError, changed_destination,
    effective_destination, requested_destination, shipment_destination,
)


class DeliveryDestinationTests(unittest.TestCase):
    def test_default_preserves_project_and_legacy_main(self):
        self.assertEqual(effective_destination("Объект"), "object")
        self.assertEqual(effective_destination("Основной склад"), "main")
        self.assertEqual(effective_destination("Объект", "main"), "main")
        self.assertIsNone(requested_destination("Объект", None, "мастер"))

    def test_only_agreed_roles_can_choose_main(self):
        for role in DESTINATION_ROLES:
            with self.subTest(role=role):
                self.assertEqual(requested_destination("Объект", "main", role), "main")
                self.assertIsNone(requested_destination("Объект", "object", role))
        for role in ("мастер", "прораб", "бухгалтер", "кладовщик", "поставщик", "admin", "", None):
            with self.subTest(role=role), self.assertRaises(DeliveryDestinationError) as err:
                requested_destination("Объект", "main", role)
            self.assertEqual(err.exception.status_code, 403)

    def test_unknown_values_and_ambiguous_projects_are_rejected(self):
        for target in ("", "warehouse", "MAIN", True, 1, [], {}):
            with self.subTest(target=target), self.assertRaises(DeliveryDestinationError) as err:
                requested_destination("Объект", target, "директор")
            self.assertEqual(err.exception.status_code, 400)
        for args in (("", None), ("Основной склад", "object"), ("Объект", "bad")):
            with self.subTest(args=args), self.assertRaises(DeliveryDestinationError):
                effective_destination(*args)

    def test_destination_change_is_explicit_and_only_before_shipment(self):
        self.assertEqual(changed_destination("Объект", "main", "снабженец", "КП запрошены", has_shipments=False), "main")
        self.assertIsNone(changed_destination("Объект", "object", "директор", "Новая", has_shipments=False))
        for status, shipped in (("Новая", True), ("В пути", True), ("Поставлено", False), ("Отменена", False), ("Неизвестно", False)):
            with self.subTest(status=status, shipped=shipped), self.assertRaises(DeliveryDestinationError) as err:
                changed_destination("Объект", "main", "директор", status, has_shipments=shipped)
            self.assertEqual(err.exception.status_code, 409)
        with self.assertRaises(DeliveryDestinationError):
            changed_destination("Объект", None, "директор", "Новая", has_shipments=False)

    def test_receipt_requires_dispatch_snapshot_to_agree_with_request(self):
        for args, target in (
            (("Объект", None, None), "object"),
            (("Объект", None, "object"), "object"),
            (("Объект", "main", "main"), "main"),
            (("Основной склад", None, None), "main"),
        ):
            with self.subTest(args=args):
                self.assertEqual(shipment_destination(*args), target)
        for args in (
            ("Объект", "main", None), ("Объект", None, "main"),
            ("Объект", "main", "object"), ("Объект", None, "bad"),
            ("Основной склад", None, "object"),
        ):
            with self.subTest(args=args), self.assertRaises(DeliveryDestinationError):
                shipment_destination(*args)
