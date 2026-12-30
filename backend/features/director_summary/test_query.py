"""Director summary totals must match primary records and stay company-scoped."""
import unittest
from datetime import date, datetime, timezone
from unittest.mock import patch
from decimal import Decimal

from backend.features.director_summary.query import build_summary, records_for_metric


class FakeCursor:
    def __init__(self, tables):
        self.tables = {}
        for name, rows in tables.items():
            if name.startswith("_"):
                self.tables[name] = rows
            else:
                self.tables[name] = [dict(row) for row in rows]
        self._result = []

    def execute(self, sql, params=()):
        text = " ".join(str(sql).split())
        lowered = text.lower()
        params = tuple(params or ())
        if "to_regprocedure" in lowered:
            names = []
            if params:
                names.append(str(params[0]))
            else:
                import re
                names.extend(re.findall(r"to_regprocedure\('([^']+)'\)", text))
            procedures = set(self.tables.get("_procedures") or ())
            ready = bool(names) and all(
                name in procedures or name.split("(")[0].split(".")[-1] in procedures
                for name in names
            )
            self._result = [{"ready": ready}]
            return
        if "to_regclass" in lowered:
            if params:
                name = str(params[0]).split(".")[-1]
                self._result = [{"rel": name if name in self.tables else None}]
                return
            import re
            names = [item.split(".")[-1] for item in re.findall(r"to_regclass\('([^']+)'\)", text)]
            ready = bool(names) and all(name in self.tables for name in names)
            self._result = [{"ready": ready, "rel": names[0] if ready and names else None}]
            return
        if "from supplier_payment_operations" in lowered and "kind='credit'" in lowered.replace(" ", ""):
            company_ids = set(params[0] or [])
            invoice_ids = set(params[1] or [])
            operations = self.tables.get("supplier_payment_operations") or []
            reversed_ids = {
                (row.get("company_id"), row.get("reverses_id"))
                for row in operations
                if row.get("kind") == "reversal" and row.get("reverses_id") is not None
            }
            totals = {}
            for row in operations:
                if row.get("company_id") not in company_ids or row.get("document_id") not in invoice_ids:
                    continue
                if row.get("document_kind") != "invoice" or row.get("kind") != "credit":
                    continue
                if (row.get("company_id"), row.get("id")) in reversed_ids:
                    continue
                key = (row.get("company_id"), row.get("document_id"))
                totals[key] = totals.get(key, Decimal("0")) + Decimal(str(row.get("amount") or 0))
            self._result = [
                {"company_id": company_id, "document_id": document_id, "amount": amount}
                for (company_id, document_id), amount in totals.items()
            ]
            return
        if "information_schema.columns" in lowered:
            table, column = params
            rows = self.tables.get(table) or []
            present = bool(rows) and column in rows[0] or any(column in row for row in rows)
            if table in self.tables and not rows:
                present = column in self.tables.get("_columns", {}).get(table, set())
            columns = set()
            for row in self.tables.get(table) or []:
                columns.update(row)
            columns.update(self.tables.get("_columns", {}).get(table, set()))
            self._result = [{"ok": 1}] if column in columns or (table in self.tables and column in {
                "company_id", "project_id", "deleted", "paid_amount", "archived",
            } and table in {"projects", "supplier_invoices", "interim_acts", "project_documents", "own_expenses", "brigade_contracts", "audit_log"}) else []
            if table in self.tables:
                sample_columns = set()
                for row in self.tables[table]:
                    sample_columns.update(row)
                sample_columns.update(self.tables.get("_columns", {}).get(table, ()))
                self._result = [{"ok": 1}] if column in sample_columns else []
            return
        if "from customer_act_payments" in lowered:
            company_id = params[0]
            paid = {}
            payments = {row["id"]: row for row in self.tables.get("project_payments") or []}
            for link in self.tables.get("customer_act_payments") or []:
                if link.get("company_id") != company_id:
                    continue
                payment = payments.get(link.get("payment_id")) or {}
                if payment.get("company_id") not in (None, company_id):
                    continue
                paid[link.get("document_id")] = paid.get(link.get("document_id"), Decimal("0")) + Decimal(str(payment.get("amount") or 0))
            self._result = [{"document_id": key, "paid": value} for key, value in paid.items()]
            return
        if "from brigade_payments" in lowered and "group by" in lowered:
            company_id = params[0]
            paid = {}
            for row in self.tables.get("brigade_payments") or []:
                if row.get("company_id") != company_id:
                    continue
                paid[row.get("contract_id")] = paid.get(row.get("contract_id"), Decimal("0")) + Decimal(str(row.get("amount") or 0))
            self._result = [{"contract_id": key, "paid": value} for key, value in paid.items()]
            return
        table = None
        for name in sorted(self.tables, key=len, reverse=True):
            if name.startswith("_"):
                continue
            if f"from {name}" in lowered:
                table = name
                break
        rows = [dict(row) for row in (self.tables.get(table) or [])]
        if params:
            company_id = params[0]
            if table and any("company_id" in row for row in rows):
                rows = [row for row in rows if row.get("company_id") == company_id]
            elif table == "companies" and "whereid=%s" in lowered.replace(" ", ""):
                rows = [row for row in rows if row.get("id") == company_id]
            if "project_id=%s" in lowered.replace(" ", "") or "project_id = %s" in lowered:
                if len(params) >= 2:
                    project_id, project_name = params[1], params[2] if len(params) > 2 else None
                    rows = [
                        row for row in rows
                        if row.get("project_id") == project_id
                        or (row.get("project_id") in (None, "") and row.get("project") == project_name)
                    ]
            if "project_name=%s" in lowered.replace(" ", "") and len(params) >= 2 and table == "project_payments":
                rows = [row for row in rows if row.get("project_name") == params[1]]
            if "project=%s" in lowered.replace(" ", "") and len(params) >= 2 and table in {"warehouse_invoices", "work_journal"}:
                rows = [row for row in rows if row.get("project") == params[-1]]
            if "name=%s" in lowered.replace(" ", "") and table == "projects" and len(params) >= 2:
                rows = [row for row in rows if row.get("name") == params[1]]
            if "kind <> 'cash'" in lowered or "kind<>'cash'" in lowered.replace(" ", ""):
                rows = [row for row in rows if row.get("kind") != "cash"]
            if "kind='cash'" in lowered.replace(" ", ""):
                rows = [row for row in rows if row.get("kind") == "cash"]
            if "status='ожидает'" in lowered.replace(" ", "").casefold() or "status='Ожидает'" in text:
                rows = [row for row in rows if row.get("status") == "Ожидает"]
        if "coalesce(archived, false) = false" in lowered:
            rows = [row for row in rows if not row.get("archived")]
        if "order by id desc" in lowered:
            rows = sorted(rows, key=lambda row: row.get("id") or 0, reverse=True)
        elif "order by id" in lowered:
            rows = sorted(rows, key=lambda row: row.get("id") or 0)
        if "limit 1" in lowered:
            rows = rows[:1]
        if "limit 20" in lowered:
            rows = rows[:20]
        self._result = rows

    def fetchone(self):
        return self._result[0] if self._result else None

    def fetchall(self):
        return list(self._result)


def fixture_tables():
    return {
        "_columns": {
            "projects": {"deleted"},
            "supplier_invoices": {"project_id", "due_date"},
            "interim_acts": {"project_id"},
            "project_documents": {"company_id", "project_id"},
            "own_expenses": {"company_id"},
            "brigade_contracts": {"paid_amount"},
            "audit_log": {"user_name", "description", "action", "created_at", "company_id"},
            "supplier_invoices": {"project_id", "due_date"},
        },
        "companies": [
            {"id": 2, "is_demo": False, "active": True},
            {"id": 9, "is_demo": True, "active": True},
        ],
        "projects": [
            {"id": 11, "name": "Школа", "client": "Заказчик", "status": "В работе",
             "budget": Decimal("1000.00"), "deadline": "2026-12-01", "archived": False,
             "deleted": False, "company_id": 2},
            {"id": 12, "name": "Архив", "client": "Заказчик", "status": "В работе",
             "budget": Decimal("150.03"), "deadline": "2026-11-01", "archived": True,
             "deleted": False, "company_id": 2},
            {"id": 21, "name": "Чужой", "client": "Другой", "status": "В работе",
             "budget": Decimal("5000.00"), "deadline": "2026-12-01", "archived": False,
             "deleted": False, "company_id": 3},
        ],
        "company_cash_events": [
            {"id": 1, "company_id": 2, "kind": "open", "amount": Decimal("20.00"),
             "balance": Decimal("20.00"), "note": "Открытие", "actor_name": "Кассир",
             "occurred_at": "2026-12-01", "payment_id": None},
            {"id": 2, "company_id": 2, "kind": "deposit", "amount": Decimal("50.00"),
             "balance": Decimal("70.00"), "note": "Снятие в кассу", "actor_name": "Кассир",
             "occurred_at": "2026-12-02", "payment_id": None},
            {"id": 3, "company_id": 2, "kind": "transfer_out", "amount": Decimal("10.00"),
             "balance": Decimal("60.00"), "note": "В банк", "actor_name": "Кассир",
             "occurred_at": "2026-12-03", "payment_id": None},
            {"id": 9, "company_id": 3, "kind": "open", "amount": Decimal("999.00"),
             "balance": Decimal("999.00"), "note": "Чужая касса", "actor_name": "Чужой",
             "occurred_at": "2026-12-01", "payment_id": None},
        ],
        "company_money_accounts": [
            {"id": 1, "company_id": 2, "code": "cash", "name": "Касса", "kind": "cash",
             "balance": Decimal("60.00"), "opened": True},
            {"id": 2, "company_id": 2, "code": "bank", "name": "Расчётный счёт", "kind": "bank",
             "balance": Decimal("280.00"), "opened": True},
            {"id": 8, "company_id": 3, "code": "bank", "name": "Чужой счёт", "kind": "bank",
             "balance": Decimal("777.00"), "opened": True},
        ],
        "company_money_transfers": [
            {"id": 1, "company_id": 2, "amount": Decimal("10.00"), "note": "Касса в банк",
             "actor_name": "Кассир", "occurred_at": "2026-12-03", "company_total": Decimal("340.00"),
             "reverses_id": None, "from_account_id": 1, "to_account_id": 2},
            {"id": 4, "company_id": 3, "amount": Decimal("5.00"), "note": "Чужой перевод",
             "actor_name": "Чужой", "occurred_at": "2026-12-03", "company_total": Decimal("1.00"),
             "reverses_id": None, "from_account_id": 8, "to_account_id": 8},
        ],
        "supplier_invoices": [
            {"id": 31, "company_id": 2, "supplier_name": "Поставщик", "project_name": "Школа",
             "invoice_number": "С-1", "invoice_date": "2026-12-01", "amount": Decimal("200.00"),
             "paid_amount": Decimal("50.00"), "status": "Частично оплачен", "paid_at": None,
             "project_id": 11, "due_date": "2026-12-10"},
            {"id": 32, "company_id": 2, "supplier_name": "Поставщик", "project_name": "Архив",
             "invoice_number": "С-2", "invoice_date": "2026-10-01", "amount": Decimal("150.03"),
             "paid_amount": Decimal("0.00"), "status": "Утверждён", "paid_at": None,
             "project_id": 12},
            {"id": 41, "company_id": 3, "supplier_name": "Чужой", "project_name": "Чужой",
             "invoice_number": "С-9", "invoice_date": "2026-12-01", "amount": Decimal("800.00"),
             "paid_amount": Decimal("0.00"), "status": "Утверждён", "paid_at": None,
             "project_id": 21},
        ],
        "project_documents": [
            {"id": 51, "company_id": 2, "doc_type": "КС-3", "number": "3", "doc_date": "2026-12-10",
             "sign_status": "Подписан", "amount": Decimal("400.00"), "project_id": 11,
             "project_name": "Школа", "counterparty": "Заказчик"},
            {"id": 52, "company_id": 2, "doc_type": "КС-3", "number": "черновик", "doc_date": "2026-12-11",
             "sign_status": "Черновик", "amount": Decimal("80.00"), "project_id": 11,
             "project_name": "Школа", "counterparty": "Заказчик"},
            {"id": 53, "company_id": 2, "doc_type": "КС-2", "number": "2", "doc_date": "2026-12-09",
             "sign_status": "Подписан", "amount": Decimal("400.00"), "project_id": 11,
             "project_name": "Школа", "counterparty": "Заказчик"},
            {"id": 61, "company_id": 3, "doc_type": "КС-3", "number": "9", "doc_date": "2026-12-10",
             "sign_status": "Подписан", "amount": Decimal("900.00"), "project_id": 21,
             "project_name": "Чужой", "counterparty": "Чужой"},
        ],
        "customer_act_payments": [
            {"payment_id": 71, "company_id": 2, "project_id": 11, "document_id": 51},
        ],
        "project_payments": [
            {"id": 71, "company_id": 2, "project_name": "Школа", "amount": Decimal("100.00"),
             "note": "Оплата КС-3", "date": "2026-12-12", "added_by": "Бухгалтер"},
            {"id": 72, "company_id": 2, "project_name": "Школа", "amount": Decimal("-70.00"),
             "note": "Оплата счёта", "date": "2026-12-13", "added_by": "Бухгалтер"},
            {"id": 81, "company_id": 3, "project_name": "Чужой", "amount": Decimal("-10.00"),
             "note": "Оплата счёта", "date": "2026-12-13", "added_by": "Чужой"},
        ],
        "interim_acts": [
            {"id": 91, "company_id": 2, "master_name": "Бригада", "project": "Школа",
             "work_package": "", "period_end": "2026-12-01", "total_amount": Decimal("120.00"),
             "paid_amount": Decimal("20.00"), "status": "Подписан", "project_id": 11},
            {"id": 92, "company_id": 2, "master_name": "Бригада", "project": "Школа",
             "work_package": "", "period_end": "2026-12-01", "total_amount": Decimal("30.00"),
             "paid_amount": Decimal("0.00"), "status": "Новый", "project_id": 11},
        ],
        "brigade_contracts": [
            {"id": 101, "company_id": 2, "project_id": 11, "project_name": "Школа",
             "brigade_name": "Бригада", "total_amount": Decimal("120.00"), "status": "Подписан",
             "signed_at": "2026-12-01", "paid_amount": Decimal("20.00")},
        ],
        "brigade_payments": [
            {"id": 1, "company_id": 2, "contract_id": 101, "amount": Decimal("20.00")},
        ],
        "expenses": [
            {"id": 111, "company_id": 2, "amount": Decimal("40.00"), "date": "2026-12-05",
             "note": "Материалы", "category": "Материалы", "added_by": "Прораб",
             "project": "Школа", "project_id": 11, "source": "manual", "own_expense_id": None},
            {"id": 112, "company_id": 2, "amount": Decimal("15.00"), "date": "2026-12-05",
             "note": "Связанный чек", "category": "Материалы", "added_by": "Прораб",
             "project": "Школа", "project_id": 11, "source": "own_expense", "own_expense_id": 5},
        ],
        "estimates": [
            {"id": 121, "company_id": 2, "project_id": 11, "project_name": "Школа",
             "name": "Смета", "version": "2", "status": "Активная",
             "sections_json": '[{"items":[{"quantity":1,"priceWork":900,"priceMaterial":0}]}]',
             "created_at": "2026-12-01"},
        ],
        "audit_log": [
            {"id": 131, "company_id": 2, "action": "invoice.approved", "created_at": "2026-12-04",
             "user_name": "Директор", "description": "Счёт С-1"},
            {"id": 141, "company_id": 3, "action": "secret", "created_at": "2026-12-04",
             "user_name": "Чужой", "description": "не показывать"},
        ],
        "own_expenses": [],
    }


class DirectorSummaryQueryTests(unittest.TestCase):
    def setUp(self):
        self.cur = FakeCursor(fixture_tables())
        self.today = date(2026, 12, 25)

    def metric(self, payload, key):
        return next(item for item in payload["metrics"] if item["key"] == key)

    def test_midnight_applies_to_the_summary_and_its_deadline_records(self):
        class Clock(datetime):
            instant = datetime(2026, 12, 31, 20, 59, 59, tzinfo=timezone.utc)

            @classmethod
            def now(cls, tz=None):
                return cls.instant.astimezone(tz)

        self.cur.tables["projects"][0]["deadline"] = "2026-12-31"
        self.cur.tables["companies"][1]["display_timezone"] = "Asia/Yekaterinburg"
        with patch("backend.features.director_summary.query.datetime", Clock):
            for zone, expected, overdue in [
                (None, "2026-12-31", "0"),
                ("Asia/Yekaterinburg", "2027-01-01", "1"),
                ("Invalid/Zone", "2026-12-31", "0"),
            ]:
                with self.subTest(zone=zone):
                    self.cur.tables["companies"][0]["display_timezone"] = zone
                    summary = build_summary(self.cur, 2)
                    records = records_for_metric(self.cur, 2, "deadlineOverdue")
                    self.assertEqual(summary["generatedOn"], expected)
                    self.assertEqual(self.metric(summary, "deadlineOverdue")["amount"], overdue)
                    self.assertEqual(records["amount"], overdue)
                    self.assertTrue(records["matched"])
            self.cur.tables["companies"][0].pop("display_timezone")
            Clock.instant = datetime(2026, 12, 31, 21, tzinfo=timezone.utc)
            summary = build_summary(self.cur, 2)
            self.assertEqual(summary["generatedOn"], "2027-01-01")
            self.assertEqual(self.metric(summary, "deadlineOverdue")["amount"], "1")
            self.assertEqual(records_for_metric(self.cur, 2, "deadlineOverdue")["count"], 1)
            historical = build_summary(self.cur, 2, today=date(2026, 12, 30))
            self.assertEqual(historical["generatedOn"], "2026-12-30")
            self.assertEqual(self.metric(historical, "deadlineOverdue")["amount"], "0")

    def test_summary_fixes_one_date_even_if_the_clock_crosses_midnight(self):
        with patch("backend.features.director_summary.query._company_today",
                   side_effect=[date(2026, 12, 1), date(2026, 12, 2)]) as clock:
            summary = build_summary(self.cur, 2)
            clock.assert_called_once()
            self.assertEqual(summary["generatedOn"], "2026-12-01")
            self.assertEqual(self.metric(summary, "deadlineOverdue")["amount"], "0")

    def test_balances_match_cash_and_bank_without_transfer_distortion(self):
        summary = build_summary(self.cur, 2, today=self.today)
        self.assertEqual(self.metric(summary, "cash")["amount"], "60.00")
        self.assertEqual(self.metric(summary, "bank")["amount"], "280.00")
        self.assertEqual(self.metric(summary, "moneyTotal")["amount"], "340.00")
        self.assertEqual(self.metric(summary, "internalTransfers")["amount"], "0.00")
        cash = records_for_metric(self.cur, 2, "cash", today=self.today)
        self.assertTrue(cash["matched"])
        self.assertEqual(cash["recordSum"], "60.00")
        self.assertEqual({row["id"] for row in cash["records"]}, {1, 2, 3})
        total = records_for_metric(self.cur, 2, "moneyTotal", today=self.today)
        self.assertTrue(total["matched"])
        self.assertEqual(total["recordSum"], "340.00")
        transfers = records_for_metric(self.cur, 2, "internalTransfers", today=self.today)
        self.assertEqual(transfers["records"][0]["id"], 1)
        self.assertEqual(transfers["records"][0]["transferAmount"], "10.00")
        self.assertNotIn(4, {row["id"] for row in transfers["records"]})

    def test_obligations_and_deviations_open_primary_records(self):
        summary = build_summary(self.cur, 2, today=self.today)
        self.assertEqual(self.metric(summary, "payables")["amount"], "150.00")
        self.assertEqual(self.metric(summary, "receivables")["amount"], "300.00")
        payables = records_for_metric(self.cur, 2, "payables", today=self.today)
        self.assertTrue(payables["matched"])
        self.assertEqual(payables["records"][0]["id"], 31)
        self.assertEqual(payables["records"][0]["documentType"], "Счёт поставщика")
        self.assertEqual(payables["records"][0]["href"]["documentId"], 31)
        receivables = records_for_metric(self.cur, 2, "receivables", today=self.today)
        self.assertEqual([row["id"] for row in receivables["records"]], [51])
        overdue_acts = records_for_metric(self.cur, 2, "overdueActs", today=self.today)
        self.assertEqual({row["id"] for row in overdue_acts["records"]}, {51, 91})
        overdue_invoices = records_for_metric(self.cur, 2, "overdueInvoices", today=self.today)
        self.assertEqual([row["id"] for row in overdue_invoices["records"]], [31])
        budget = records_for_metric(self.cur, 2, "budgetDeviation", today=self.today)
        self.assertTrue(budget["matched"])
        self.assertEqual(budget["records"][0]["projectId"], 11)
        self.assertEqual(budget["amount"], "-960.00")
        deadlines = records_for_metric(self.cur, 2, "deadlineOverdue", today=self.today)
        self.assertEqual(deadlines["records"][0]["id"], 11)
        history = records_for_metric(self.cur, 2, "history", today=self.today)
        self.assertEqual(history["records"][0]["actor"], "Директор")
        self.assertEqual(history["records"][0]["basis"], "Счёт С-1")

    def test_foreign_archived_and_draft_rows_stay_out_of_totals(self):
        summary = build_summary(self.cur, 2, today=self.today)
        payables = records_for_metric(self.cur, 2, "payables", today=self.today)
        self.assertNotIn(32, {row["id"] for row in payables["records"]})
        self.assertNotIn(41, {row["id"] for row in payables["records"]})
        receivables = records_for_metric(self.cur, 2, "receivables", today=self.today)
        self.assertNotIn(52, {row["id"] for row in receivables["records"]})
        self.assertNotIn(53, {row["id"] for row in receivables["records"]})
        self.assertNotIn(61, {row["id"] for row in receivables["records"]})
        cash = records_for_metric(self.cur, 2, "cash", today=self.today)
        self.assertNotIn(9, {row["id"] for row in cash["records"]})
        archived = build_summary(self.cur, 2, include_archived=True, today=self.today)
        archived_payables = records_for_metric(self.cur, 2, "payables", include_archived=True, today=self.today)
        self.assertIn(32, {row["id"] for row in archived_payables["records"]})
        self.assertEqual(self.metric(archived, "payables")["amount"], "300.03")
        self.assertNotEqual(self.metric(summary, "payables")["amount"], "300.03")

    def test_reopened_cash_shift_does_not_double_the_carried_balance(self):
        tables = fixture_tables()
        tables["company_cash_events"].extend([
            {"id": 4, "company_id": 2, "kind": "close", "amount": Decimal("60.00"),
             "balance": Decimal("60.00"), "note": "Закрытие", "actor_name": "Кассир",
             "occurred_at": "2026-12-03", "payment_id": None},
            {"id": 5, "company_id": 2, "kind": "open", "amount": Decimal("60.00"),
             "balance": Decimal("60.00"), "note": "Повторное открытие", "actor_name": "Кассир",
             "occurred_at": "2026-12-04", "payment_id": None},
        ])
        cash = records_for_metric(FakeCursor(tables), 2, "cash", today=self.today)
        self.assertEqual(cash["amount"], "60.00")
        self.assertEqual(cash["recordSum"], "60.00")
        self.assertTrue(cash["matched"])

    def test_archived_only_company_keeps_archive_invoices_out_until_requested(self):
        tables = fixture_tables()
        for project in tables["projects"]:
            if project["company_id"] == 2:
                project["archived"] = True
        hidden = records_for_metric(FakeCursor(tables), 2, "payables", today=self.today)
        self.assertEqual(hidden["records"], [])
        shown = records_for_metric(FakeCursor(tables), 2, "payables", include_archived=True, today=self.today)
        self.assertEqual({row["id"] for row in shown["records"]}, {31, 32})

    def test_partially_paid_performer_act_stays_in_overdue_debt(self):
        tables = fixture_tables()
        tables["interim_acts"][0]["status"] = "Частично оплачен"
        overdue = records_for_metric(FakeCursor(tables), 2, "overdueActs", today=self.today)
        self.assertIn(91, {row["id"] for row in overdue["records"]})

    def test_estimate_quantity_keeps_fractional_precision(self):
        from backend.features.director_summary.query import _estimate_total
        total = _estimate_total('[{"items":[{"quantity":0.125,"priceWork":1000,"priceMaterial":0}]}]')
        self.assertEqual(str(total), "125.00")

    def test_demo_company_is_visible_only_when_selected(self):
        demo = build_summary(self.cur, 9, today=self.today)
        self.assertTrue(demo["isDemo"])
        selected = build_summary(self.cur, 2, today=self.today)
        self.assertFalse(selected["isDemo"])
        self.assertEqual(selected["companyId"], 2)

    def test_payables_use_shared_remainder_with_active_credit_and_storno(self):
        tables = fixture_tables()
        tables["_procedures"] = {"supplier_invoice_credits(integer,integer)"}
        tables["supplier_invoices"].append({
            "id": 33, "company_id": 2, "supplier_name": "Поставщик", "project_name": "Школа",
            "invoice_number": "С-3", "invoice_date": "2026-12-01", "amount": Decimal("100.00"),
            "paid_amount": Decimal("30.00"), "status": "Частично оплачен", "paid_at": None,
            "project_id": 11, "due_date": "2026-12-10",
        })
        tables["supplier_payment_operations"] = [
            {"id": 1, "company_id": 2, "document_kind": "invoice", "document_id": 33,
             "kind": "credit", "amount": Decimal("10.00"), "reverses_id": None},
            {"id": 9, "company_id": 3, "document_kind": "invoice", "document_id": 33,
             "kind": "credit", "amount": Decimal("40.00"), "reverses_id": None},
        ]
        credited_cur = FakeCursor(tables)
        credited = records_for_metric(credited_cur, 2, "payables", today=self.today)
        credited_row = next(item for item in credited["records"] if item["id"] == 33)
        self.assertEqual(credited_row["amount"], "60.00")
        self.assertEqual(credited["amount"], "210.00")
        self.assertTrue(credited["matched"])
        overdue = records_for_metric(credited_cur, 2, "overdueInvoices", today=self.today)
        overdue_row = next(item for item in overdue["records"] if item["id"] == 33)
        self.assertEqual(overdue_row["amount"], "60.00")
        summary = build_summary(credited_cur, 2, today=self.today)
        self.assertEqual(self.metric(summary, "payables")["amount"], "210.00")
        self.assertEqual(self.metric(summary, "overdueInvoices")["amount"], "210.00")

        tables["supplier_payment_operations"].append({
            "id": 2, "company_id": 2, "document_kind": "invoice", "document_id": 33,
            "kind": "reversal", "amount": Decimal("10.00"), "reverses_id": 1,
        })
        storno_cur = FakeCursor(tables)
        storno = records_for_metric(storno_cur, 2, "payables", today=self.today)
        storno_row = next(item for item in storno["records"] if item["id"] == 33)
        self.assertEqual(storno_row["amount"], "70.00")
        self.assertEqual(storno["amount"], "220.00")
        storno_overdue = records_for_metric(storno_cur, 2, "overdueInvoices", today=self.today)
        self.assertEqual(next(item for item in storno_overdue["records"] if item["id"] == 33)["amount"], "70.00")
        storno_summary = build_summary(storno_cur, 2, today=self.today)
        self.assertEqual(self.metric(storno_summary, "payables")["amount"], "220.00")


if __name__ == "__main__":
    unittest.main()
