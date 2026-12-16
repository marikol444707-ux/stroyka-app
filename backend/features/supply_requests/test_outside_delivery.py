"""Receipt exception must fail closed if decision, position or quantity do not match."""
import unittest
from decimal import Decimal
from unittest.mock import Mock

from fastapi import HTTPException

from .outside_delivery import apply_receipt_decision, allow_invoice_issue, return_source


class OutsideDeliveryTests(unittest.TestCase):
    def setUp(self):
        self.line = dict(materialName="Вставка", unit="шт", workPackage="Стены", quantity=2)
        self.order = dict(project_id=20, items_json=[dict(self.line, outsideEstimate=True)])
        self.delivery = dict(id=14, company_id=2, project_id=20, project="Объект", supplier_id=7,
                             request_id=55, offer_id=32, material_name="Вставка", unit="шт",
                             work_package="Стены", received_quantity=2)
        self.item = dict(self.line, deliveryId=14, estimateControl=dict(status="no_estimate_material"))
        self.cur = Mock()
        self.cur.fetchone.return_value = self.order
        self.cur.fetchall.return_value = [self.delivery]

    def apply(self):
        return apply_receipt_decision(self.cur, self.delivery, self.item)

    def test_exact_line_and_aggregate_cap(self):
        self.order["items_json"] = [dict(self.line, quantity=1, outsideEstimate=True)] * 2
        self.assertTrue(self.apply())
        self.assertEqual(self.item["estimateControl"]["receiptLockedByRequest"], 55)
        self.cur.fetchall.return_value.append(dict(self.delivery, id=13, received_quantity=0.0001))
        self.assertFalse(self.apply())

    def test_no_history_or_wrong_project(self):
        self.cur.fetchone.return_value = None
        self.assertFalse(self.apply())
        self.cur.fetchone.return_value = dict(self.order, project_id=21)
        self.assertFalse(self.apply())

    def test_approval_is_specific_to_one_position(self):
        for changes in (dict(outsideEstimate=False), dict(unit="кг"), dict(materialName="Иная"),
                        dict(workPackage="Пол"), dict(quantity=1.9999)):
            with self.subTest(changes=changes):
                self.order["items_json"] = [{**self.line, "outsideEstimate": True, **changes}]
                self.assertFalse(self.apply())
        self.assertNotIn("outsideEstimate", self.item)

    def test_no_waiver_for_missing_estimate_or_overrun(self):
        for status in ("no_active_estimate", "over_estimate_need", "covered"):
            self.item["estimateControl"]["status"] = status
            self.assertFalse(self.apply())
        self.cur.execute.assert_not_called()

    def test_issue_proof_bound_to_posted_line_and_remaining_quantity(self):
        self.assertTrue(self.apply())
        source = dict(self.delivery, items=[self.item])
        def issue(line, issued=0, **changes):
            self.cur.fetchone.side_effect = [source, dict(issued=Decimal(str(issued)))]
            return allow_invoice_issue(self.cur, line=line, **{
                "company_id": 2, "project_id": 20, "invoice_id": 5, "line_index": 0, **changes})
        self.assertTrue(issue(self.item))
        self.assertFalse(issue(self.item, invoice_id=None))
        self.assertFalse(issue(self.item, line_index=1))
        self.assertFalse(issue(self.item, project_id=30))
        self.assertFalse(issue(dict(self.item, materialName="Другая")))
        with self.assertRaises(HTTPException) as error:
            issue(self.item, issued=0.0001)
        self.assertEqual(error.exception.status_code, 409)

    def test_return_never_guesses_between_sources_or_overrides_a_missing_issue(self):
        def source(rows):
            self.cur.fetchall.return_value = rows
            return return_source(self.cur, company_id=2, project_id=20, project="Объект",
                                 person_id=12, name="Вставка", unit="шт", package="Стены", issued=2)
        row = dict(invoice_id=5, invoice_line_index=0, total=Decimal(2))
        self.assertTrue(self.apply())
        self.cur.fetchone.return_value = dict(items=[self.item], supply_request_id=55, supply_delivery_id=14)
        self.assertEqual(source([row]), 5)
        for rows in ([], [dict(row, total=1)], [dict(row, invoice_id=None)],
                     [dict(row, invoice_line_index=1)],
                     [dict(row, total=1), dict(row, invoice_id=7, total=1)]):
            self.assertIsNone(source(rows))
        self.item["estimateControl"]["outsideProjectId"] = 99
        self.assertIsNone(source([row]))
