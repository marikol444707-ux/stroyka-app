"""08.1 adapter matrix: complete, incomplete, empty, contradictory and stale sets."""
import unittest
from copy import deepcopy
from decimal import Decimal

from backend.features.ai_adapter.contract import (
    SOURCE_GROUPS,
    classify_dataset,
    role_may_read,
)
from backend.features.ai_adapter.invariants import (
    conclusion_is_current,
    obligation_balance,
    unique_reserves,
)


AS_OF = "2026-12-25"
COMPANY_ID = 21
PROJECT_ID = 8
ROLE = "директор"


def _meta(group, version="v1"):
    return {
        "present": True,
        "confirmed": True,
        "confirmed_empty": False,
        "company_id": COMPANY_ID,
        "project_id": PROJECT_ID,
        "version": version,
        "as_of": AS_OF,
        "allowed_role": ROLE,
        "source": group,
    }


def complete_groups():
    return {
        "projects": {
            **_meta("projects"),
            "records": [{
                "id": 8,
                "company_id": COMPANY_ID,
                "name": "Объект А",
                "obligations": "1000.00",
                "remainder_date": AS_OF,
                "paid": "400.00",
                "remainder": "600.00",
            }],
        },
        "supply_requests": {
            **_meta("supply_requests", "req-v2"),
            "records": [{
                "id": 12,
                "company_id": COMPANY_ID,
                "version": "req-v2",
                "decision": "Утверждена",
                "author": "master.one",
                "authority": "мастер",
            }],
        },
        "estimates": {
            **_meta("estimates", "est-3"),
            "records": [{
                "id": 3,
                "company_id": COMPANY_ID,
                "version": "est-3",
                "status": "Активная",
                "lines": [{"id": "l1", "name": "Кабель"}],
            }],
        },
        "audit_log": {
            **_meta("audit_log"),
            "records": [{
                "id": 44,
                "company_id": COMPANY_ID,
                "author": "director.one",
                "basis": "Утверждение заявки",
                "cancelled": False,
            }],
        },
        "project_documents": {
            **_meta("project_documents"),
            "records": [{
                "id": 5,
                "company_id": COMPANY_ID,
                "project_id": PROJECT_ID,
                "side": "customer",
            }],
        },
        "project_contract_terms": {
            **_meta("project_contract_terms", "rev-2"),
            "records": [{
                "id": 6,
                "company_id": COMPANY_ID,
                "amount": "1000.00",
                "term": "2026-12-31",
                "revision": "rev-2",
                "document_id": 5,
            }],
        },
        "supplier_offers": {
            **_meta("supplier_offers"),
            "records": [{
                "id": 9,
                "company_id": COMPANY_ID,
                "supplier_id": 4,
                "item": "Кабель",
                "unit": "м",
                "price": "10.00",
                "selected": True,
            }],
        },
        "supply_deliveries": {
            **_meta("supply_deliveries"),
            "records": [{
                "id": 15,
                "company_id": COMPANY_ID,
                "addressee": "Объект А",
                "lines": [{
                    "item": "Кабель",
                    "planned_quantity": "10",
                    "received_quantity": "10",
                }],
            }],
        },
        "supplier_invoices": {
            **_meta("supplier_invoices"),
            "records": [{
                "id": 18,
                "company_id": COMPANY_ID,
                "request_id": 12,
                "amount": "100.00",
                "corrections": [],
            }],
            "unlinked": [{
                "id": 19,
                "company_id": COMPANY_ID,
                "amount": "15.00",
                "unlinked": True,
                "corrections": [],
            }],
        },
        "freight_receipts": {
            **_meta("freight_receipts"),
            "records": [{
                "id": 2,
                "company_id": COMPANY_ID,
                "confirmation": "cost",
                "amount": "25.00",
            }],
        },
        "payments": {
            **_meta("payments"),
            "records": [{
                "id": 31,
                "company_id": COMPANY_ID,
                "posted": True,
                "allocated": True,
                "date": AS_OF,
                "amount": "400.00",
            }],
        },
        "ai_tasks": {
            **_meta("ai_tasks"),
            "records": [{
                "id": 7,
                "company_id": COMPANY_ID,
                "executor_id": "user-3",
                "request_id": 12,
            }],
        },
        "returns": {
            **_meta("returns"),
            "records": [{
                "id": 11,
                "company_id": COMPANY_ID,
                "batch": "lot-1",
                "order_id": 15,
                "quantity": "1.00",
                "status": "Принят",
                "date": AS_OF,
            }],
        },
        "payment_corrections": {
            **_meta("payment_corrections"),
            "records": [{
                "id": 41,
                "company_id": COMPANY_ID,
                "original_payment_id": 31,
                "cancel_amount": "50.00",
                "basis": "Отмена части оплаты",
            }],
        },
    }


def complete_snapshot(**overrides):
    snapshot = {
        "company_id": COMPANY_ID,
        "project_id": PROJECT_ID,
        "decision_version": "req-v2",
        "groups": complete_groups(),
        "ledger": {
            "obligation": "1000.00",
            "stated_remainder": "600.00",
            "payments": [{"id": 31, "amount": "400.00", "posted": True}],
            "reserves": [{"id": "reserve-1", "amount": "100.00"}],
        },
    }
    snapshot.update(overrides)
    return snapshot


def classify(snapshot, role=ROLE, company_id=COMPANY_ID, project_id=PROJECT_ID):
    return classify_dataset(
        snapshot,
        company_id=company_id,
        project_id=project_id,
        role=role,
    )


class AdapterContractTests(unittest.TestCase):
    def test_matrix_lists_fourteen_source_groups(self):
        self.assertEqual(len(SOURCE_GROUPS), 14)
        self.assertEqual(SOURCE_GROUPS[0], "projects")
        self.assertEqual(SOURCE_GROUPS[-1], "payment_corrections")

    def test_complete_dataset_is_complete(self):
        result = classify(complete_snapshot())
        self.assertEqual(result["status"], "complete")
        self.assertEqual(result["statusLabel"], "Полный набор")
        self.assertEqual(result["companyId"], COMPANY_ID)
        self.assertEqual(result["projectId"], PROJECT_ID)
        self.assertFalse(result["rowPresenceConfirmsReadiness"])
        for group in result["groups"]:
            self.assertEqual(group["status"], "complete", group["group"])
            metadata = group["metadata"]
            self.assertEqual(metadata["company_id"], COMPANY_ID)
            self.assertEqual(metadata["project_id"], PROJECT_ID)
            self.assertTrue(metadata["version"])
            self.assertEqual(metadata["as_of"], AS_OF)
            self.assertEqual(metadata["allowed_role"], ROLE)
            self.assertEqual(metadata["source"], group["group"])
            self.assertFalse(group["rowPresenceConfirmsReadiness"])

    def test_missing_one_group_is_incomplete(self):
        snapshot = complete_snapshot()
        del snapshot["groups"]["returns"]
        result = classify(snapshot)
        self.assertEqual(result["status"], "incomplete")
        self.assertEqual(result["statusLabel"], "Неполный набор")
        returns = next(item for item in result["groups"] if item["group"] == "returns")
        self.assertEqual(returns["status"], "incomplete")

    def test_confirmed_empty_list_is_distinct_from_missing_group(self):
        snapshot = complete_snapshot()
        snapshot["groups"]["returns"] = {
            **_meta("returns"),
            "confirmed": True,
            "confirmed_empty": True,
            "records": [],
        }
        result = classify(snapshot)
        returns = next(item for item in result["groups"] if item["group"] == "returns")
        self.assertEqual(returns["status"], "confirmed_empty")
        self.assertEqual(returns["statusLabel"], "Подтверждённо пустой список")
        self.assertEqual(result["status"], "complete")

        missing = complete_snapshot()
        missing["groups"]["returns"] = {
            **_meta("returns"),
            "confirmed": False,
            "confirmed_empty": False,
            "records": [],
        }
        empty_unconfirmed = classify(missing)
        returns = next(item for item in empty_unconfirmed["groups"] if item["group"] == "returns")
        self.assertEqual(returns["status"], "reconciliation_required")
        self.assertNotEqual(returns["status"], "confirmed_empty")
        self.assertEqual(empty_unconfirmed["status"], "reconciliation_required")
        self.assertEqual(empty_unconfirmed["statusLabel"], "Требуется сверка")

    def test_all_groups_confirmed_empty(self):
        groups = {}
        for name in SOURCE_GROUPS:
            groups[name] = {
                **_meta(name),
                "confirmed": True,
                "confirmed_empty": True,
                "records": [],
            }
        result = classify({
            "company_id": COMPANY_ID,
            "project_id": PROJECT_ID,
            "groups": groups,
        })
        self.assertEqual(result["status"], "confirmed_empty")

    def test_row_presence_without_confirmation_requires_reconciliation(self):
        snapshot = complete_snapshot()
        snapshot["groups"]["freight_receipts"]["confirmed"] = False
        snapshot["groups"]["freight_receipts"]["records"][0]["confirmation"] = None
        result = classify(snapshot)
        freight = next(item for item in result["groups"] if item["group"] == "freight_receipts")
        self.assertEqual(freight["status"], "reconciliation_required")
        self.assertEqual(result["status"], "reconciliation_required")
        self.assertEqual(result["statusLabel"], "Требуется сверка")
        self.assertTrue(freight["records"])

    def test_contradictory_remainder_and_invoice_link(self):
        snapshot = complete_snapshot()
        snapshot["groups"]["projects"]["records"][0]["remainder"] = "500.00"
        snapshot["ledger"]["stated_remainder"] = "500.00"
        result = classify(snapshot)
        self.assertEqual(result["status"], "contradictory")
        self.assertEqual(result["statusLabel"], "Противоречивый набор")

        snapshot = complete_snapshot()
        snapshot["groups"]["supplier_invoices"]["records"][0]["request_id"] = 999
        result = classify(snapshot)
        invoices = next(item for item in result["groups"] if item["group"] == "supplier_invoices")
        self.assertEqual(invoices["status"], "contradictory")
        self.assertEqual(result["status"], "contradictory")

    def test_stale_version_and_decision_change(self):
        snapshot = complete_snapshot()
        snapshot["current_versions"] = {"estimates": "est-4"}
        result = classify(snapshot)
        estimates = next(item for item in result["groups"] if item["group"] == "estimates")
        self.assertEqual(estimates["status"], "stale")
        self.assertEqual(result["status"], "stale")
        self.assertEqual(result["statusLabel"], "Устаревший набор")

        snapshot = complete_snapshot()
        snapshot["previous_conclusion"] = {"decisionVersion": "req-v1", "text": "старый вывод"}
        result = classify(snapshot)
        self.assertEqual(result["status"], "stale")
        self.assertFalse(result["conclusion"]["current"])
        self.assertFalse(conclusion_is_current({"decisionVersion": "req-v1"}, "req-v2"))
        self.assertTrue(conclusion_is_current({"decisionVersion": "req-v2"}, "req-v2"))

    def test_obligation_payment_remainder_balance(self):
        balance = obligation_balance(
            "1000.00",
            [{"id": 31, "amount": "400.00", "posted": True}],
        )
        self.assertEqual(balance["obligation"], Decimal("1000.00"))
        self.assertEqual(balance["paid"], Decimal("400.00"))
        self.assertEqual(balance["remainder"], Decimal("600.00"))
        self.assertEqual(balance["paid"] + balance["remainder"], Decimal("1000.00"))
        self.assertTrue(balance["balanced"])

        result = classify(complete_snapshot())
        self.assertEqual(result["ledger"]["obligation"], "1000.00")
        self.assertEqual(result["ledger"]["paid"], "400.00")
        self.assertEqual(result["ledger"]["remainder"], "600.00")
        self.assertTrue(result["ledger"]["balanced"])

    def test_reserve_is_counted_once_on_repeat(self):
        reserves = [
            {"id": "reserve-1", "amount": "100.00"},
            {"id": "reserve-1", "amount": "100.00"},
        ]
        counted = unique_reserves(reserves)
        self.assertEqual(counted["total"], Decimal("100.00"))
        self.assertEqual(counted["duplicateIds"], ("reserve-1",))
        self.assertTrue(counted["countedOnce"])

        snapshot = complete_snapshot()
        snapshot["ledger"]["reserves"] = reserves
        result = classify(snapshot)
        self.assertEqual(result["ledger"]["reserved"], "100.00")
        self.assertEqual(result["ledger"]["free"], "500.00")
        self.assertEqual(result["ledger"]["reserveDuplicateIds"], ["reserve-1"])
        self.assertTrue(result["ledger"]["reserveCountedOnce"])
        self.assertEqual(result["status"], "complete")

        conflict = unique_reserves([
            {"id": "reserve-1", "amount": "100.00"},
            {"id": "reserve-1", "amount": "150.00"},
        ])
        self.assertFalse(conflict["countedOnce"])
        snapshot["ledger"]["reserves"] = [
            {"id": "reserve-1", "amount": "100.00"},
            {"id": "reserve-1", "amount": "150.00"},
        ]
        result = classify(snapshot)
        self.assertEqual(result["status"], "contradictory")

    def test_payment_refund_and_reversals_keep_cash_sign(self):
        payment = obligation_balance(
            "1000.00",
            [{"id": 1, "amount": "30.00", "posted": True, "kind": "payment"}],
        )
        self.assertEqual(payment["paid"], Decimal("30.00"))
        self.assertEqual(payment["remainder"], Decimal("970.00"))

        refund = obligation_balance(
            "1000.00",
            [
                {"id": 1, "amount": "30.00", "posted": True, "kind": "payment"},
                {"id": 2, "amount": "10.00", "posted": True, "kind": "refund"},
            ],
        )
        self.assertEqual(refund["paid"], Decimal("20.00"))
        self.assertEqual(refund["remainder"], Decimal("980.00"))

        payment_reversal = obligation_balance(
            "1000.00",
            [
                {"id": 1, "amount": "30.00", "posted": True, "kind": "payment"},
                {
                    "id": 2,
                    "amount": "30.00",
                    "posted": True,
                    "kind": "reversal",
                    "original_kind": "payment",
                },
            ],
        )
        self.assertEqual(payment_reversal["paid"], Decimal("0.00"))
        self.assertEqual(payment_reversal["remainder"], Decimal("1000.00"))

        refund_reversal = obligation_balance(
            "1000.00",
            [
                {"id": 1, "amount": "30.00", "posted": True, "kind": "payment"},
                {"id": 2, "amount": "10.00", "posted": True, "kind": "refund"},
                {
                    "id": 3,
                    "amount": "10.00",
                    "posted": True,
                    "kind": "reversal",
                    "original_kind": "refund",
                },
            ],
        )
        self.assertEqual(refund_reversal["paid"], Decimal("30.00"))
        self.assertEqual(refund_reversal["remainder"], Decimal("970.00"))

        signed_reversal = obligation_balance(
            "1000.00",
            [
                {"id": 1, "amount": "30.00", "posted": True, "kind": "payment"},
                {"id": 2, "amount": "-30.00", "posted": True, "kind": "reversal"},
            ],
        )
        self.assertEqual(signed_reversal["paid"], Decimal("0.00"))

    def test_credit_correction_is_not_counted_as_cash_payment(self):
        balance = obligation_balance(
            "1000.00",
            [
                {"id": 31, "amount": "400.00", "posted": True, "kind": "payment"},
                {"id": 32, "amount": "10.00", "posted": True, "kind": "credit"},
            ],
        )
        self.assertEqual(balance["paid"], Decimal("400.00"))
        self.assertEqual(balance["remainder"], Decimal("600.00"))

    def test_repeated_payment_is_counted_once(self):
        snapshot = complete_snapshot()
        snapshot["ledger"]["payments"] = [
            {"id": 31, "amount": "400.00", "posted": True},
            {"id": 31, "amount": "400.00", "posted": True},
        ]
        result = classify(snapshot)
        self.assertEqual(result["ledger"]["paid"], "400.00")
        self.assertEqual(result["ledger"]["remainder"], "600.00")
        self.assertEqual(result["ledger"]["paymentDuplicateIds"], [31])

    def test_company_isolation_rejects_foreign_snapshot_and_strips_rows(self):
        snapshot = complete_snapshot()
        with self.assertRaises(Exception):
            classify(snapshot, company_id=99)

        snapshot = complete_snapshot()
        snapshot["groups"]["payments"]["records"].append({
            "id": 77,
            "company_id": 99,
            "posted": True,
            "allocated": True,
            "date": AS_OF,
            "amount": "10.00",
        })
        result = classify(snapshot)
        payments = next(item for item in result["groups"] if item["group"] == "payments")
        self.assertEqual(payments["status"], "contradictory")
        self.assertTrue(all(row.get("company_id") != 99 for row in payments["records"]))
        self.assertEqual(result["status"], "contradictory")

    def test_role_filter_hides_finance_groups_from_master(self):
        self.assertFalse(role_may_read("payments", "мастер"))
        self.assertFalse(role_may_read("payment_corrections", "мастер"))
        self.assertTrue(role_may_read("supply_requests", "мастер"))
        result = classify(complete_snapshot(), role="мастер")
        payments = next(item for item in result["groups"] if item["group"] == "payments")
        self.assertEqual(payments["status"], "restricted")
        self.assertEqual(payments["records"], [])
        self.assertIn("payments", result["restrictedGroups"])
        self.assertNotIn("payments", result["visibleGroups"])
        self.assertIsNone(result["ledger"])
        requests = next(item for item in result["groups"] if item["group"] == "supply_requests")
        self.assertEqual(requests["status"], "complete")
        self.assertEqual(requests["records"][0]["id"], 12)

    def test_accountant_sees_payments_but_not_ai_tasks(self):
        result = classify(complete_snapshot(), role="бухгалтер")
        payments = next(item for item in result["groups"] if item["group"] == "payments")
        tasks = next(item for item in result["groups"] if item["group"] == "ai_tasks")
        self.assertEqual(payments["status"], "complete")
        self.assertEqual(tasks["status"], "restricted")
        self.assertEqual(result["ledger"]["remainder"], "600.00")

    def test_only_unlinked_invoices_can_still_be_complete(self):
        snapshot = complete_snapshot()
        snapshot["groups"]["supplier_invoices"]["records"] = []
        snapshot["groups"]["supplier_invoices"]["unlinked"] = [{
            "id": 19,
            "company_id": COMPANY_ID,
            "amount": "15.00",
            "unlinked": True,
            "corrections": [],
        }]
        result = classify(snapshot)
        invoices = next(item for item in result["groups"] if item["group"] == "supplier_invoices")
        self.assertEqual(invoices["status"], "complete")
        self.assertEqual(invoices["records"], [])
        self.assertEqual(invoices["unlinked"][0]["id"], 19)
        self.assertEqual(result["status"], "complete")

    def test_unlinked_invoices_stay_separate(self):
        result = classify(complete_snapshot())
        invoices = next(item for item in result["groups"] if item["group"] == "supplier_invoices")
        self.assertEqual(invoices["records"][0]["request_id"], 12)
        self.assertEqual(invoices["unlinked"][0]["id"], 19)
        self.assertTrue(invoices["unlinked"][0]["unlinked"])

    def test_freight_without_cost_or_absence_requires_reconciliation(self):
        snapshot = complete_snapshot()
        snapshot["groups"]["freight_receipts"]["records"][0] = {
            "id": 2,
            "company_id": COMPANY_ID,
            "confirmation": None,
        }
        result = classify(snapshot)
        freight = next(item for item in result["groups"] if item["group"] == "freight_receipts")
        self.assertEqual(freight["status"], "reconciliation_required")

    def test_snapshot_copy_does_not_mutate_input(self):
        snapshot = complete_snapshot()
        original = deepcopy(snapshot)
        classify(snapshot)
        self.assertEqual(snapshot, original)


if __name__ == "__main__":
    unittest.main()
