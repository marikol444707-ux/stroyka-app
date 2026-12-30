"""Contract tests for narrowly scoped approval of a main-warehouse invoice."""
import unittest

from .routes import main_warehouse_approval_allowed


class MainWarehouseApprovalTests(unittest.TestCase):
    def setUp(self):
        self.invoice = {
            "id": 7,
            "company_id": 4,
            "supplier_id": 12,
            "warehouse_invoice_id": 11,
            "project_name": "",
        }
        self.warehouse = {
            "id": 11,
            "company_id": 4,
            "supplier_id": 12,
            "supplier_invoice_id": None,
            "project": "",
            "location": "Основной склад",
            "status": "Принята",
            "warehouse_target": "main",
            "selected_action": "receive_to_warehouse",
        }
        self.actor = {"role": "бухгалтер"}

    def test_accountant_can_approve_exact_main_warehouse_invoice(self):
        self.assertTrue(main_warehouse_approval_allowed(
            self.invoice, self.warehouse,
            {"status": "Утверждён", "approvedBy": "Бухгалтер", "approvedAt": "2026-12-30"},
            self.actor,
        ))

    def test_project_invoice_stays_project_scoped(self):
        invoice = {**self.invoice, "project_name": "Объект 1"}
        self.assertFalse(main_warehouse_approval_allowed(
            invoice, self.warehouse,
            {"status": "Утверждён", "approvedBy": "Бухгалтер", "approvedAt": "2026-12-30"},
            self.actor,
        ))

    def test_mismatched_company_supplier_or_link_is_denied(self):
        for changes in (
            {"company_id": 5},
            {"supplier_id": 13},
            {"supplier_invoice_id": 99},
            {"location": "Склад объекта"},
            {"warehouse_target": "object"},
            {"selected_action": "supply_receipt_partial"},
            {"status": "Аннулирована"},
        ):
            with self.subTest(changes):
                self.assertFalse(main_warehouse_approval_allowed(
                    self.invoice, {**self.warehouse, **changes},
                    {"status": "Утверждён", "approvedBy": "Бухгалтер", "approvedAt": "2026-12-30"},
                    self.actor,
                ))

    def test_only_approval_payload_is_allowed(self):
        payload = {"status": "Утверждён", "approvedBy": "Бухгалтер", "approvedAt": "2026-12-30", "paidAmount": 1}
        self.assertFalse(main_warehouse_approval_allowed(self.invoice, self.warehouse, payload, self.actor))

    def test_non_finance_role_is_denied(self):
        self.assertFalse(main_warehouse_approval_allowed(self.invoice, self.warehouse, {
            "status": "Утверждён", "approvedBy": "Бухгалтер", "approvedAt": "2026-12-30"
        }, {"role": "прораб"}))

    def test_manual_invoice_without_warehouse_can_be_approved(self):
        invoice = {**self.invoice, "warehouse_invoice_id": None}
        self.assertTrue(main_warehouse_approval_allowed(
            invoice, None,
            {"status": "Утверждён", "approvedBy": "Бухгалтер", "approvedAt": "2026-12-30"},
            self.actor,
        ))


if __name__ == "__main__":
    unittest.main()
