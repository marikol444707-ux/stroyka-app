import unittest

from backend.features.supplier_access.supplier_delivery_disclosure import (
    DISCLOSURE_FIELDS,
    build_disclosure,
    can_toggle_supplier_delivery,
    choose_receiver_phone,
    present_supplier_request,
)


class SupplierDeliveryDisclosureTests(unittest.TestCase):
    def test_only_supply_leadership_can_toggle(self):
        for role in ("директор", "зам_директора", "снабженец"):
            self.assertTrue(can_toggle_supplier_delivery(role))
        for role in ("прораб", "кладовщик", "мастер", "бухгалтер", "поставщик", ""):
            self.assertFalse(can_toggle_supplier_delivery(role))

    def test_flag_off_removes_delivery_fields(self):
        shown = present_supplier_request({
            "id": 5,
            "project": "Учебный объект",
            "deliveryAddress": "ул. Школьная, 4",
            "contactName": "Иван",
            "contactEmail": "ivan@example.test",
            "contactPhone": "+7 900",
            "itemsJson": "[]",
        })
        self.assertNotIn("supplierDelivery", shown)
        for field in ("deliveryAddress", "contactName", "contactEmail", "contactPhone"):
            self.assertNotIn(field, shown)
        self.assertEqual(shown["project"], "Учебный объект")

    def test_flag_on_shows_only_the_addressed_delivery_copy(self):
        shown = present_supplier_request(
            {"id": 5, "project": "Учебный объект", "deliveryAddress": "скрытый адрес", "contactEmail": "secret@example.test"},
            build_disclosure(
                delivery_address="ул. Школьная, 4",
                receiver_name="Иван Петров",
                receiver_phone="+7 900",
                acceptance_window="9:00–17:00",
                desired_delivery_date="2026-12-20",
                contract_number="Д-14",
                contract_date="2026-01-15",
            ),
        )
        self.assertEqual(set(shown["supplierDelivery"]), set(DISCLOSURE_FIELDS))
        self.assertEqual(shown["supplierDelivery"]["deliveryAddress"], "ул. Школьная, 4")
        self.assertEqual(shown["supplierDelivery"]["contractNumber"], "Д-14")
        self.assertNotIn("contactEmail", shown)
        self.assertNotIn("deliveryAddress", shown)
        self.assertNotIn("secret@example.test", str(shown))

    def test_receiver_phone_falls_back_to_the_profile_when_the_snapshot_is_empty(self):
        self.assertEqual(choose_receiver_phone("", "+7 900 000-00-02"), "+7 900 000-00-02")
        self.assertEqual(choose_receiver_phone("+7 900 000-00-01", "+7 900 000-00-02"), "+7 900 000-00-01")
        self.assertEqual(choose_receiver_phone("", "", None), "")

    def test_disclosure_uses_the_project_address_only_as_fallback(self):
        own = build_disclosure(delivery_address="Адрес заявки", project_address="Адрес объекта")
        fallback = build_disclosure(project_address="Адрес объекта")
        self.assertEqual(own["deliveryAddress"], "Адрес заявки")
        self.assertEqual(fallback["deliveryAddress"], "Адрес объекта")
