import unittest

from backend.features.supply_requests.delivery_destination import (
    DeliveryDestinationError,
    changed_destination,
    destination_label,
    effective_destination,
    physical_invoice_location,
    receipt_location,
    requested_destination,
    shipment_destination,
)


class DeliveryDestinationPolicyTests(unittest.TestCase):
    def test_legacy_null_defaults_to_object_warehouse(self):
        self.assertEqual(effective_destination('Школа №1'), 'object')
        self.assertEqual(receipt_location('Школа №1'), 'Школа №1')
        self.assertEqual(destination_label('Школа №1'), 'Склад объекта «Школа №1»')

    def test_legacy_main_warehouse_request_stays_on_main(self):
        self.assertEqual(effective_destination('Основной склад'), 'main')
        self.assertEqual(receipt_location('Основной склад'), 'Основной склад')

    def test_authorized_role_can_choose_main_without_rewriting_project(self):
        self.assertEqual(requested_destination('Школа №1', 'main', 'снабженец'), 'main')
        self.assertEqual(requested_destination('Школа №1', 'object', 'директор'), None)
        self.assertEqual(receipt_location('Школа №1', 'main'), 'Основной склад')

    def test_master_and_foreman_cannot_choose_destination(self):
        for role in ('мастер', 'прораб', 'кладовщик', 'бухгалтер'):
            with self.subTest(role=role), self.assertRaises(DeliveryDestinationError) as caught:
                requested_destination('Школа №1', 'main', role)
            self.assertEqual(caught.exception.status_code, 403)

    def test_choice_stays_open_until_first_receipt(self):
        self.assertEqual(
            changed_destination('Школа №1', 'main', 'главный_инженер', 'В пути', has_receipts=False),
            'main',
        )
        with self.assertRaises(DeliveryDestinationError):
            changed_destination('Школа №1', 'main', 'директор', 'В пути', has_receipts=True)

    def test_shipment_must_match_request_destination(self):
        self.assertEqual(shipment_destination('Школа №1', 'main', 'main'), 'main')
        self.assertEqual(shipment_destination('Школа №1', None, None), 'object')
        with self.assertRaises(DeliveryDestinationError):
            shipment_destination('Школа №1', 'main', 'object')

    def test_physical_location_keeps_main_warehouse_when_project_is_saved(self):
        self.assertEqual(physical_invoice_location('Школа №1', 'Основной склад', 'main'), 'Основной склад')
        self.assertEqual(physical_invoice_location('Школа №1', 'Школа №1', 'object'), 'Школа №1')


if __name__ == '__main__':
    unittest.main()
