"""Flags-off manual work: same journal, acceptance and closing path as estimate work.

The live test copy runs with WORK_MATERIAL_ACCOUNTING_ENABLED=0 and
WORK_ACCEPTANCE_ENABLED=0. This fixture keeps those flags off and uses the
legacy POST /work-journal, PUT confirmation, daily act, monthly interim act
and payment endpoints.
"""
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from importlib import import_module
import json
import os
import unittest
from unittest.mock import patch
from uuid import uuid4

from backend.features.material_traceability import test_work_consumption_postgres as support


@unittest.skipUnless(os.environ.get("SUPPLY_CHAIN_RUN_POSTGRES") == "1",
                     "Requires fresh explicitly provisioned PostgreSQL database")
class ManualOffEstimateLegacyPostgresTests(unittest.TestCase):
    sql = support.WorkConsumptionPostgresTests.sql
    api = support.WorkConsumptionPostgresTests.api
    transfer_payload = support.WorkConsumptionPostgresTests.payload
    request = support.WorkConsumptionPostgresTests.request

    @classmethod
    def setUpClass(cls):
        support.WorkConsumptionPostgresTests.setUpClass.__func__(cls)
        flags = patch.dict(os.environ, {
            "WORK_MATERIAL_ACCOUNTING_ENABLED": "0",
            "WORK_ACCEPTANCE_ENABLED": "0",
        })
        flags.start()
        cls.addClassCleanup(flags.stop)
        cls.sql(cls, "ALTER TABLE staff ADD COLUMN IF NOT EXISTS company_scope_verified BOOLEAN NOT NULL DEFAULT FALSE")
        cls.sql(cls, "ALTER TABLE staff ADD COLUMN IF NOT EXISTS employment_type VARCHAR(50)")
        cls.sql(cls, "ALTER TABLE project_payments ADD COLUMN IF NOT EXISTS npd_receipt jsonb")
        for name in ("0114_performer_advances", "0115_performer_retention", "0116_tool_deductions"):
            cls.sql(cls, import_module("migrations.versions." + name).SCHEMA_SQL)

    def setUp(self):
        support.WorkConsumptionPostgresTests.setUp(self)
        self.contract_id = self.sql(
            "SELECT contract_id FROM brigade_contract_items WHERE id=%s",
            (self.contract_item,))[0][0]
        worker = self.f["users"]["worker"]
        self.staff_id = self.sql(
            """INSERT INTO staff(name,role,company_id,company_scope_verified)
               VALUES(%s,'мастер',2,TRUE) RETURNING id""",
            (worker["name"],))[0][0]
        self.sql("UPDATE user_company_roles SET staff_id=%s WHERE user_id=%s AND company_id=2",
                 (self.staff_id, worker["id"]))
        self.room_id = self.sql(
            """INSERT INTO rooms(company_id,project_id,project,name)
               VALUES(2,%s,%s,%s) RETURNING id""",
            (self.f["projectId"], self.f["project"], "Legacy manual room " + uuid4().hex))[0][0]

        def cleanup():
            self.sql("DELETE FROM room_works WHERE room_id=%s", (self.room_id,))
            self.sql("UPDATE work_journal SET room_id=NULL WHERE room_id=%s", (self.room_id,))
            self.sql("DELETE FROM rooms WHERE id=%s", (self.room_id,))
            self.sql("UPDATE user_company_roles SET staff_id=NULL WHERE user_id=%s AND company_id=2",
                     (worker["id"],))
            self.sql("DELETE FROM staff WHERE id=%s", (self.staff_id,))
        self.addCleanup(cleanup)

    def manual_item(self, quantity=5):
        created = self.api("director", "POST", "/brigade-contract-items", {
            "contractId": self.contract_id, "name": "Legacy manual work",
            "unit": "ч", "quantity": quantity, "priceBrigade": 350,
            "priceSmeta": 0, "workPackage": self.f["workPackage"],
        })
        visible = next(row for row in self.api("worker", "GET", "/brigade-contract-items-all")
                       if row["id"] == created["id"])
        self.assertEqual((visible["sourceType"], visible["projectId"], visible["companyId"]),
                         ("manual", self.f["projectId"], 2))
        self.assertFalse(visible["estimateItemKey"])
        return created["id"]

    def payload(self, quantity=2, **overrides):
        return self.transfer_payload(quantity, **overrides)

    def manual_payload(self, item, quantity=2, **changes):
        worker = self.f["users"]["worker"]
        body = {
            "masterId": worker["id"], "masterName": worker["name"],
            "project": self.f["project"], "projectId": self.f["projectId"],
            "workPackage": self.f["workPackage"], "contractItemId": item,
            "description": "Untrusted display name", "unit": "м",
            "quantity": quantity, "date": "2026-10-11", "roomId": self.room_id,
            "roomName": "Untrusted room label", "materialsUsed": [],
            "estimateId": None, "estimateItemKey": "",
            "executionPricePerUnit": 999,
        }
        body.update(changes)
        return body

    def confirm(self, journal_id, quantity):
        return self.api("director", "PUT", "/work-journal/" + str(journal_id), {
            "status": "Подтверждено", "quantity": quantity,
            "confirmedBy": self.f["users"]["director"]["name"],
            "confirmedAt": "2026-10-11",
        })

    def test_legacy_manual_work_reaches_acceptance_closing_and_payment(self):
        self.assertNotEqual(os.environ.get("WORK_MATERIAL_ACCOUNTING_ENABLED"), "1")
        self.assertNotEqual(os.environ.get("WORK_ACCEPTANCE_ENABLED"), "1")
        item = self.manual_item()
        before_estimate = self.sql("SELECT sections_json FROM estimates WHERE id=%s", (self.f["estimateId"],))
        submitted = self.api("worker", "POST", "/work-journal", self.manual_payload(item, 2))
        journal_id = submitted["id"]
        self.assertNotEqual(submitted.get("materialAccountingVersion"), 2)
        row = self.sql("""SELECT description,unit,estimate_id,estimate_item_key,contract_item_id,
            room_id,quantity,execution_price_per_unit,execution_total,status,
            COALESCE(material_accounting_version,1)
            FROM work_journal WHERE id=%s""", (journal_id,))[0]
        self.assertEqual(row[:3], ("Legacy manual work", "ч", None))
        self.assertFalse(row[3])
        self.assertEqual(row[4:10], (item, self.room_id, 2, 350, 700, "На проверке"))
        self.assertNotEqual(row[10], 2)
        listed = next(entry for entry in self.api("director", "GET", "/work-journal") if entry["id"] == journal_id)
        self.assertEqual(listed["issuedSource"], "manual")
        self.assertNotEqual(listed.get("settlementVersion"), 2)
        self.api("worker", "POST", "/work-journal", self.manual_payload(item, 2), expected=409)
        self.api("worker", "POST", "/work-journal", self.manual_payload(item, 4), expected=409)
        self.api("director", "PUT", f"/brigade-contract-items/{item}",
                 {"quantity": 1, "priceBrigade": 350, "priceSmeta": 0}, expected=409)
        self.api("worker", "POST", "/work-journal",
                 self.manual_payload(item, estimateId=self.f["estimateId"]), expected=409)
        self.api("worker", "POST", "/work-journal",
                 {**self.manual_payload(item), "materialAccountingVersion": 2, "requestId": str(uuid4())},
                 expected=404)
        self.confirm(journal_id, 2)
        current = next(row for row in self.api("worker", "GET", "/brigade-contract-items-all")
                       if row["id"] == item)
        self.assertEqual(current["doneQuantity"], 2)
        self.assertEqual(self.sql("SELECT sections_json FROM estimates WHERE id=%s", (self.f["estimateId"],)),
                         before_estimate)
        self.assertEqual(self.sql("SELECT settlement_version FROM brigade_contracts WHERE id=%s",
                                  (self.contract_id,)), [(1,)])
        daily = self.sql("""SELECT work_journal_ids,total_amount FROM interim_acts
            WHERE company_id=2 AND source_type='daily_work' AND period_start='2026-10-11'""")
        self.assertEqual(len(daily), 1)
        ids, amount = daily[0]
        self.assertEqual(json.loads(ids) if isinstance(ids, str) else ids, [journal_id])
        self.assertEqual(Decimal(str(amount)), Decimal("700"))
        act = self.api("accountant", "POST", "/interim-acts", {
            "masterId": self.staff_id, "masterName": self.f["users"]["worker"]["name"],
            "project": self.f["project"], "workPackage": self.f["workPackage"],
            "periodStart": "2026-10-01", "periodEnd": "2026-10-31",
            "totalAmount": 700, "paidAmount": 0, "contractId": self.contract_id,
            "workJournalIds": [journal_id],
        })
        paid = self.api("accountant", "POST", f"/interim-acts/{act['id']}/pay", {
            "amount": 700, "paidDate": "2026-10-11",
        })
        self.assertEqual(paid["status"], "Оплачен")
        self.api("accountant", "POST", f"/interim-acts/{act['id']}/pay",
                 {"amount": 700, "paidDate": "2026-10-11"}, expected=400)
        self.assertEqual(self.sql("SELECT COUNT(*) FROM work_journal WHERE contract_item_id=%s", (item,)), [(1,)])
        self.assertEqual(self.sql("SELECT COUNT(*) FROM project_payments WHERE company_id=2 AND amount=-700"), [(1,)])

    def test_legacy_fractional_remainder_can_be_submitted_and_confirmed(self):
        item = self.manual_item(quantity=0.3)
        first = self.api("worker", "POST", "/work-journal", self.manual_payload(item, 0.1, date="2026-10-10"))
        self.confirm(first["id"], 0.1)
        second = self.api("worker", "POST", "/work-journal", self.manual_payload(item, 0.2, date="2026-10-11"))
        self.confirm(second["id"], 0.2)
        self.api("worker", "POST", "/work-journal", self.manual_payload(item, 0.000001, date="2026-10-12"), expected=409)
        done = self.sql("SELECT done_quantity FROM brigade_contract_items WHERE id=%s", (item,))[0][0]
        self.assertEqual(Decimal(str(done)), Decimal("0.3"))
        confirmed = self.sql("""SELECT COALESCE(SUM(quantity::numeric(14,6)),0) FROM work_journal
            WHERE contract_item_id=%s AND status='Подтверждено'""", (item,))[0][0]
        self.assertEqual(Decimal(str(confirmed)), Decimal("0.3"))

    def test_legacy_parallel_submissions_reserve_volume(self):
        item = self.manual_item()
        first = self.manual_payload(item, 3)
        second = self.manual_payload(item, 3, date="2026-10-12")
        with ThreadPoolExecutor(max_workers=2) as pool:
            one = pool.submit(self.request, "POST", "/work-journal", first, "worker")
            two = pool.submit(self.request, "POST", "/work-journal", second, "worker")
            results = (one.result(timeout=15), two.result(timeout=15))
        self.assertEqual(sorted(r.status_code for r in results), [200, 409],
                         [r.text for r in results])
        self.assertEqual(self.sql("SELECT COUNT(*),SUM(quantity) FROM work_journal WHERE contract_item_id=%s",
                                  (item,)), [(1, 3)])

    def test_legacy_estimate_assignment_still_submits_without_flags(self):
        submitted = self.api("worker", "POST", "/work-journal", {
            "masterId": self.f["users"]["worker"]["id"],
            "masterName": self.f["users"]["worker"]["name"],
            "project": self.f["project"], "projectId": self.f["projectId"],
            "description": "Synthetic work", "unit": "шт", "quantity": 1,
            "date": "2026-09-18", "workPackage": self.f["workPackage"],
            "contractItemId": self.contract_item, "materialsUsed": [],
            "roomId": self.room_id,
        })
        self.assertGreater(submitted["id"], 0)
        self.confirm(submitted["id"], 1)
        self.assertEqual(self.sql("SELECT status FROM work_journal WHERE id=%s", (submitted["id"],)),
                         [("Подтверждено",)])
