"""Contract tests for company-level supplier invoice scope."""
import unittest

from backend.features.supplier_finance_scope import (
    company_invoice_approval_allowed,
    company_invoice_scope_allowed,
    is_company_scope_project,
    main_warehouse_pair,
)


class CompanyInvoiceScopeTests(unittest.TestCase):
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
            "supplier_invoice_id": 7,
            "project": "",
            "location": "Основной склад",
            "status": "Принята",
            "warehouse_target": "main",
            "selected_action": "receive_to_warehouse",
        }
        self.actor = {"role": "бухгалтер"}
        self.payload = {"status": "Утверждён", "approvedBy": "Бухгалтер", "approvedAt": "2026-12-30"}

    def test_linked_main_warehouse_invoice_is_company_scope(self):
        self.assertTrue(main_warehouse_pair(self.invoice, self.warehouse))
        self.assertTrue(company_invoice_approval_allowed(
            self.invoice, self.warehouse, self.payload, self.actor))

    def test_manual_invoice_without_warehouse_is_company_scope(self):
        invoice = {**self.invoice, "warehouse_invoice_id": None}
        self.assertTrue(company_invoice_scope_allowed(invoice, None, self.actor))
        self.assertTrue(company_invoice_approval_allowed(invoice, None, self.payload, self.actor))

    def test_object_invoice_stays_project_scoped(self):
        invoice = {**self.invoice, "project_name": "Объект 1"}
        self.assertFalse(company_invoice_approval_allowed(
            invoice, self.warehouse, self.payload, self.actor))

    def test_request_delivery_receipt_to_main_warehouse_is_allowed(self):
        warehouse = {**self.warehouse, "selected_action": "receive_supply_delivery"}
        self.assertTrue(company_invoice_approval_allowed(
            self.invoice, warehouse, self.payload, {"role": "директор"}))

    def test_mismatched_link_or_object_warehouse_is_denied(self):
        for changes in (
            {"company_id": 5},
            {"supplier_id": 13},
            {"supplier_invoice_id": 99},
            {"location": "Склад объекта"},
            {"project": "Объект 1"},
            {"warehouse_target": "object"},
            {"selected_action": "supply_receipt_partial"},
            {"status": "Аннулирована"},
        ):
            with self.subTest(changes):
                self.assertFalse(company_invoice_approval_allowed(
                    self.invoice, {**self.warehouse, **changes}, self.payload, self.actor))

    def test_approval_cannot_change_amount_or_payment_fields(self):
        payload = {**self.payload, "paidAmount": 1}
        self.assertFalse(company_invoice_approval_allowed(
            self.invoice, self.warehouse, payload, self.actor))

    def test_foreman_and_supply_are_denied(self):
        for role in ("прораб", "снабженец"):
            with self.subTest(role=role):
                self.assertFalse(company_invoice_approval_allowed(
                    self.invoice, self.warehouse, self.payload, {"role": role}))

    def test_empty_and_main_warehouse_labels_are_company_scope_projects(self):
        self.assertTrue(is_company_scope_project(""))
        self.assertTrue(is_company_scope_project("Основной склад"))
        self.assertFalse(is_company_scope_project("Объект 1"))


if __name__ == "__main__":
    unittest.main()
