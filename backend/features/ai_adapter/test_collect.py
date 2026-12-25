"""Collector isolation: company filter, missing tables, unconfirmed freight."""
import unittest

from backend.features.ai_adapter.collect import collect_groups
from backend.features.ai_adapter.contract import classify_dataset


class FakeCursor:
    def __init__(self, tables):
        self.tables = tables
        self.sql = ""
        self.params = ()
        self.queries = []

    def execute(self, sql, params=()):
        self.sql = " ".join(str(sql).split())
        self.params = tuple(params or ())
        self.queries.append((self.sql, self.params))

    def fetchone(self):
        if "to_regclass" in self.sql:
            name = self.params[0].split(".")[-1]
            return {"ready": name in self.tables}
        if "information_schema.columns" in self.sql:
            table, column = self.params
            rows = self.tables.get(table) or []
            if table not in self.tables:
                return None
            if not rows:
                return {"ready": 1}
            return {"ready": 1} if any(column in row for row in rows) else None
        rows = self._select()
        return rows[0] if rows else None

    def fetchall(self):
        if "to_regclass" in self.sql or "information_schema.columns" in self.sql:
            row = self.fetchone()
            return [row] if row else []
        return self._select()

    def _select(self):
        sql = self.sql.lower()
        company_id = self.params[0] if self.params else None
        if "from projects" in sql:
            rows = self.tables.get("projects") or []
            if "id=%s and company_id=%s" in sql.replace(" ", "") or (
                "id=%s" in sql.replace(" ", "") and len(self.params) > 1
            ):
                project_id = self.params[0]
                company_id = self.params[1]
                return [row for row in rows if row["id"] == project_id and row["company_id"] == company_id]
            return [row for row in rows if row.get("company_id") == company_id]
        table = None
        for name in sorted(self.tables, key=len, reverse=True):
            if "from " + name in sql:
                table = name
                break
        rows = list(self.tables.get(table) or [])
        compact = sql.replace(" ", "")
        if "company_id=%s" in compact or "company_id=%s" in sql.replace(" ", ""):
            rows = [row for row in rows if row.get("company_id") == company_id]
        if "project_id=%s" in compact and len(self.params) > 1:
            rows = [row for row in rows if row.get("project_id") in (None, self.params[1])]
        if "project_name=%s" in compact and table == "project_payments":
            rows = [row for row in rows if row.get("project_name") == self.params[1]]
        if "and id=%s" in sql and table == "supply_requests":
            rows = [row for row in rows if row.get("id") == self.params[1]]
        return rows


def _tables():
    return {
        "projects": [
            {"id": 8, "company_id": 21, "name": "Объект А", "budget": "1000.00", "status": "active"},
            {"id": 9, "company_id": 99, "name": "Чужой объект", "budget": "5000.00", "status": "active"},
        ],
        "supply_requests": [
            {
                "id": 12,
                "company_id": 21,
                "project": "Объект А",
                "status": "Утверждена",
                "created_by": "master.one",
                "requested_by_role": "мастер",
                "director_approved_at": "2026-12-20",
                "created_at": "2026-12-19",
            },
            {
                "id": 13,
                "company_id": 99,
                "project": "Чужой объект",
                "status": "Утверждена",
                "created_by": "other",
                "requested_by_role": "мастер",
                "director_approved_at": "2026-12-20",
                "created_at": "2026-12-19",
            },
        ],
        "estimates": [
            {
                "id": 3,
                "company_id": 21,
                "project_id": 8,
                "version": "est-3",
                "status": "Активная",
                "sections_json": '[{"id":"l1","name":"Кабель","unit":"м"}]',
            }
        ],
        "audit_log": [
            {
                "id": 44,
                "company_id": 21,
                "project_id": 8,
                "user_name": "director.one",
                "user_role": "директор",
                "action": "approve",
                "description": "Утверждение заявки",
            }
        ],
        "project_documents": [
            {
                "id": 5,
                "company_id": 21,
                "project_id": 8,
                "project_name": "Объект А",
                "side": "customer",
            },
            {
                "id": 6,
                "company_id": 99,
                "project_id": 9,
                "project_name": "Объект А",
                "side": "customer",
            },
        ],
        "project_contract_terms": [
            {
                "id": 6,
                "company_id": 21,
                "project_id": 8,
                "document_id": 5,
                "contract_sum": "1000.00",
                "work_end_date": "2026-12-31",
                "contract_number": "D-1",
                "updated_at": "2026-12-20",
            }
        ],
        "supplier_offers": [
            {
                "id": 9,
                "company_id": 21,
                "request_id": 12,
                "supplier_id": 4,
                "price_per_unit": "10.00",
                "status": "Выбрано",
                "items_kp_json": '[{"name":"Кабель","unit":"м"}]',
                "delivery_days": 3,
                "total_price": "100.00",
            }
        ],
        "supply_deliveries": [
            {
                "id": 15,
                "company_id": 21,
                "request_id": 12,
                "project": "Объект А",
                "material_name": "Кабель",
                "unit": "м",
                "planned_quantity": "10",
                "received_quantity": "10",
                "received_at": "2026-12-21",
                "status": "Принято",
            }
        ],
        "supplier_invoices": [
            {
                "id": 18,
                "company_id": 21,
                "request_id": 12,
                "amount": "100.00",
                "status": "Утверждён",
                "project_name": "Объект А",
            },
            {
                "id": 19,
                "company_id": 21,
                "request_id": None,
                "amount": "15.00",
                "status": "Черновик",
                "project_name": "Объект А",
            },
        ],
        "project_payments": [
            {
                "id": 31,
                "company_id": 21,
                "amount": "400.00",
                "date": "2026-12-22",
                "project_name": "Объект А",
            }
        ],
        "ai_tasks": [
            {
                "id": 7,
                "company_id": 21,
                "project_id": 8,
                "assigned_to": "user-3",
                "assigned_role": "снабженец",
                "finding_id": 4,
                "action_payload": '{"sourceType":"supply_request","sourceId":"12"}',
            }
        ],
        "supplier_goods_returns": [
            {
                "id": 11,
                "company_id": 21,
                "project_id": 8,
                "delivery_id": 15,
                "quantity": "1.00",
                "handed_on": "2026-12-23",
                "recorded_at": "2026-12-23",
            }
        ],
    }


class AdapterCollectTests(unittest.TestCase):
    def test_collect_filters_company_and_does_not_treat_rows_as_freight_confirmation(self):
        cur = FakeCursor(_tables())
        groups = collect_groups(
            cur, company_id=21, project_id=8, role="директор", as_of="2026-12-25", request_id=12
        )
        request_ids = [row["id"] for row in groups["supply_requests"]["records"]]
        self.assertEqual(request_ids, [12])
        self.assertTrue(all(row["company_id"] == 21 for row in groups["supply_requests"]["records"]))
        self.assertFalse(groups["freight_receipts"]["confirmed"])
        self.assertEqual(groups["freight_receipts"]["reason"], "freight_source_unconfirmed")
        self.assertTrue(groups["supplier_invoices"]["unlinked"])
        self.assertEqual(groups["supplier_invoices"]["unlinked"][0]["id"], 19)

        classified = classify_dataset(
            {"company_id": 21, "project_id": 8, "groups": groups},
            company_id=21,
            project_id=8,
            role="директор",
        )
        freight = next(item for item in classified["groups"] if item["group"] == "freight_receipts")
        self.assertEqual(freight["status"], "reconciliation_required")
        self.assertIn(classified["status"], {"reconciliation_required", "contradictory"})
        self.assertEqual(classified["status"], "reconciliation_required")
        self.assertFalse(classified["rowPresenceConfirmsReadiness"])

    def test_missing_project_in_another_company_is_not_returned(self):
        cur = FakeCursor(_tables())
        groups = collect_groups(
            cur, company_id=21, project_id=9, role="директор", as_of="2026-12-25"
        )
        self.assertFalse(groups["projects"].get("records"))
        self.assertFalse(groups["projects"].get("confirmed"))

    def test_missing_table_is_unconfirmed_not_confirmed_empty(self):
        tables = _tables()
        del tables["supplier_goods_returns"]
        cur = FakeCursor(tables)
        groups = collect_groups(
            cur, company_id=21, project_id=8, role="директор", as_of="2026-12-25"
        )
        self.assertFalse(groups["returns"]["confirmed"])
        self.assertFalse(groups["returns"]["confirmed_empty"])
        classified = classify_dataset(
            {"company_id": 21, "project_id": 8, "groups": groups},
            company_id=21,
            project_id=8,
            role="директор",
        )
        returns = next(item for item in classified["groups"] if item["group"] == "returns")
        self.assertEqual(returns["status"], "reconciliation_required")
        self.assertNotEqual(returns["status"], "confirmed_empty")
        self.assertNotEqual(returns["status"], "incomplete")

    def test_queries_bind_authorized_company_id(self):
        cur = FakeCursor(_tables())
        collect_groups(cur, company_id=21, project_id=8, role="директор", as_of="2026-12-25")
        company_queries = [
            params for sql, params in cur.queries
            if params and "from projects" not in sql.lower() and "to_regclass" not in sql.lower()
            and "information_schema.columns" not in sql.lower()
        ]
        self.assertTrue(company_queries)
        for params in company_queries:
            self.assertEqual(params[0], 21)
            self.assertNotEqual(params[0], 1)

    def test_two_projects_keep_payments_and_credit_apart(self):
        tables = _tables()
        tables["projects"].append(
            {"id": 10, "company_id": 21, "name": "Объект Б", "budget": "2000.00", "status": "active"}
        )
        tables["supplier_payment_documents"] = [
            {
                "id": 1,
                "company_id": 21,
                "document_kind": "invoice",
                "document_id": 18,
                "project_name": "Объект А",
            },
            {
                "id": 2,
                "company_id": 21,
                "document_kind": "invoice",
                "document_id": 28,
                "project_name": "Объект Б",
            },
        ]
        tables["supplier_payment_operations"] = [
            {
                "id": 1,
                "company_id": 21,
                "amount": "30.00",
                "payment_date": "2026-12-22",
                "kind": "payment",
                "document_kind": "invoice",
                "document_id": 18,
                "reverses_id": None,
                "project_payment_id": 31,
                "reason": "Оплата объекта А",
            },
            {
                "id": 2,
                "company_id": 21,
                "amount": "10.00",
                "payment_date": "2026-12-23",
                "kind": "credit",
                "document_kind": "invoice",
                "document_id": 18,
                "reverses_id": None,
                "project_payment_id": None,
                "reason": "Кредит по возврату",
            },
            {
                "id": 3,
                "company_id": 21,
                "amount": "90.00",
                "payment_date": "2026-12-22",
                "kind": "payment",
                "document_kind": "invoice",
                "document_id": 28,
                "reverses_id": None,
                "project_payment_id": 32,
                "reason": "Оплата объекта Б",
            },
        ]
        tables["project_payments"] = [
            {"id": 31, "company_id": 21, "amount": "30.00", "date": "2026-12-22", "project_name": "Объект А"},
            {"id": 32, "company_id": 21, "amount": "90.00", "date": "2026-12-22", "project_name": "Объект Б"},
        ]
        tables["supplier_invoices"].append({
            "id": 28,
            "company_id": 21,
            "request_id": 22,
            "amount": "90.00",
            "status": "Утверждён",
            "project_name": "Объект Б",
        })

        from backend.features.ai_adapter.collect import collect_ledger

        groups_a = collect_groups(
            FakeCursor(tables), company_id=21, project_id=8, role="директор", as_of="2026-12-25"
        )
        groups_b = collect_groups(
            FakeCursor(tables), company_id=21, project_id=10, role="директор", as_of="2026-12-25"
        )
        amounts_a = [row["amount"] for row in groups_a["payments"]["records"]]
        amounts_b = [row["amount"] for row in groups_b["payments"]["records"]]
        self.assertEqual(amounts_a, ["30.00"])
        self.assertEqual(amounts_b, ["90.00"])
        self.assertTrue(all(row.get("kind") != "credit" for row in groups_a["payments"]["records"]))
        self.assertEqual(groups_a["payment_corrections"]["records"][0]["cancel_amount"], "10.00")
        self.assertEqual(groups_a["payment_corrections"]["records"][0]["kind"], "credit")
        self.assertFalse(groups_b["payment_corrections"]["records"])

        ledger_a = collect_ledger(groups_a)
        ledger_b = collect_ledger(groups_b)
        self.assertEqual([row["amount"] for row in ledger_a["payments"]], ["30.00"])
        self.assertEqual([row["amount"] for row in ledger_b["payments"]], ["90.00"])
        self.assertFalse(ledger_a["reservesConfirmed"])
        self.assertNotEqual(ledger_a["payments"], ledger_b["payments"])

    def test_ambiguous_payment_link_requires_reconciliation(self):
        tables = _tables()
        tables["projects"].append(
            {"id": 10, "company_id": 21, "name": "Объект А", "budget": "1.00", "status": "active"}
        )
        tables["supplier_payment_documents"] = [{
            "id": 1,
            "company_id": 21,
            "document_kind": "invoice",
            "document_id": 18,
            "project_name": "Объект А",
        }]
        tables["supplier_payment_operations"] = [{
            "id": 1,
            "company_id": 21,
            "amount": "30.00",
            "payment_date": "2026-12-22",
            "kind": "payment",
            "document_kind": "invoice",
            "document_id": 18,
            "reverses_id": None,
            "project_payment_id": None,
            "reason": "Оплата",
        }]
        groups = collect_groups(
            FakeCursor(tables), company_id=21, project_id=8, role="директор", as_of="2026-12-25"
        )
        self.assertFalse(groups["payments"]["confirmed"])
        self.assertEqual(groups["payments"]["reason"], "ambiguous_project_link")
        classified = classify_dataset(
            {"company_id": 21, "project_id": 8, "groups": groups},
            company_id=21,
            project_id=8,
            role="директор",
        )
        payments = next(item for item in classified["groups"] if item["group"] == "payments")
        self.assertEqual(payments["status"], "reconciliation_required")
        self.assertEqual(classified["statusLabel"], "Требуется сверка")

    def test_budget_and_empty_reserves_do_not_confirm_obligations(self):
        from backend.features.ai_adapter.collect import collect_ledger

        tables = _tables()
        tables["supplier_invoices"] = []
        tables["project_payments"] = []
        groups = collect_groups(
            FakeCursor(tables), company_id=21, project_id=8, role="директор", as_of="2026-12-25"
        )
        project = groups["projects"]["records"][0]
        self.assertEqual(project["budget"], "1000.00")
        self.assertIsNone(project["obligations"])
        self.assertFalse(groups["projects"]["confirmed"])
        self.assertEqual(groups["projects"]["reason"], "obligations_unconfirmed")
        ledger = collect_ledger(groups)
        self.assertFalse(ledger["obligationConfirmed"])
        self.assertIsNone(ledger["obligation"])
        self.assertEqual(ledger["reserves"], [])
        self.assertFalse(ledger["reservesConfirmed"])
        classified = classify_dataset(
            {
                "company_id": 21,
                "project_id": 8,
                "groups": groups,
                "ledger": ledger,
            },
            company_id=21,
            project_id=8,
            role="директор",
        )
        self.assertEqual(classified["status"], "reconciliation_required")
        projects = next(item for item in classified["groups"] if item["group"] == "projects")
        self.assertEqual(projects["status"], "reconciliation_required")
        self.assertNotEqual(projects["status"], "complete")
        self.assertNotEqual(projects["status"], "confirmed_empty")

    def _project_a_payment_tables(self, operations):
        tables = _tables()
        tables["supplier_payment_documents"] = [{
            "id": 1,
            "company_id": 21,
            "document_kind": "invoice",
            "document_id": 18,
            "project_name": "Объект А",
        }]
        tables["supplier_payment_operations"] = operations
        tables["project_payments"] = [{
            "id": 31,
            "company_id": 21,
            "amount": "30.00",
            "date": "2026-12-22",
            "project_name": "Объект А",
        }]
        return tables

    def _operation(self, identity, kind, amount, reverses_id=None):
        return {
            "id": identity,
            "company_id": 21,
            "amount": amount,
            "payment_date": "2026-12-22",
            "kind": kind,
            "document_kind": "invoice",
            "document_id": 18,
            "reverses_id": reverses_id,
            "project_payment_id": 31 if kind == "payment" else None,
            "reason": "Операция объекта А",
        }

    def test_collect_keeps_signed_cash_for_payment_refund_and_reversals(self):
        from backend.features.ai_adapter.collect import collect_ledger
        from backend.features.ai_adapter.invariants import obligation_balance

        payment_groups = collect_groups(
            FakeCursor(self._project_a_payment_tables([
                self._operation(1, "payment", "30.00"),
            ])),
            company_id=21, project_id=8, role="директор", as_of="2026-12-25",
        )
        self.assertEqual([row["amount"] for row in payment_groups["payments"]["records"]], ["30.00"])
        paid = obligation_balance("100.00", collect_ledger(payment_groups)["payments"])
        self.assertEqual(str(paid["paid"]), "30.00")

        refund_groups = collect_groups(
            FakeCursor(self._project_a_payment_tables([
                self._operation(1, "payment", "30.00"),
                self._operation(2, "refund", "10.00"),
            ])),
            company_id=21, project_id=8, role="директор", as_of="2026-12-25",
        )
        self.assertEqual(
            [row["amount"] for row in refund_groups["payments"]["records"]],
            ["30.00", "-10.00"],
        )
        paid = obligation_balance("100.00", collect_ledger(refund_groups)["payments"])
        self.assertEqual(str(paid["paid"]), "20.00")

        reversed_payment = collect_groups(
            FakeCursor(self._project_a_payment_tables([
                self._operation(1, "payment", "30.00"),
                self._operation(2, "reversal", "30.00", reverses_id=1),
            ])),
            company_id=21, project_id=8, role="директор", as_of="2026-12-25",
        )
        self.assertEqual(
            [row["amount"] for row in reversed_payment["payments"]["records"]],
            ["30.00", "-30.00"],
        )
        paid = obligation_balance("100.00", collect_ledger(reversed_payment)["payments"])
        self.assertEqual(str(paid["paid"]), "0.00")

        reversed_refund = collect_groups(
            FakeCursor(self._project_a_payment_tables([
                self._operation(1, "payment", "30.00"),
                self._operation(2, "refund", "10.00"),
                self._operation(3, "reversal", "10.00", reverses_id=2),
            ])),
            company_id=21, project_id=8, role="директор", as_of="2026-12-25",
        )
        self.assertEqual(
            [row["amount"] for row in reversed_refund["payments"]["records"]],
            ["30.00", "-10.00", "10.00"],
        )
        paid = obligation_balance("100.00", collect_ledger(reversed_refund)["payments"])
        self.assertEqual(str(paid["paid"]), "30.00")

    def test_documents_do_not_cross_companies_with_the_same_project_name(self):
        groups = collect_groups(
            FakeCursor(_tables()), company_id=21, project_id=8, role="директор", as_of="2026-12-25"
        )
        document_ids = [row["id"] for row in groups["project_documents"]["records"]]
        self.assertEqual(document_ids, [5])
        self.assertTrue(all(row["company_id"] == 21 for row in groups["project_documents"]["records"]))


if __name__ == "__main__":
    unittest.main()
