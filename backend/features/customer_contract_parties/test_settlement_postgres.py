"""End-to-end customer contract settlement on an isolated database."""
from decimal import Decimal
import os
import unittest
from uuid import uuid4

from ..customer_cabinet.test_advances_postgres import AdvanceTests


@unittest.skipUnless(os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1", "isolated PostgreSQL only")
class CustomerSettlementPostgresTests(unittest.TestCase):
    api = AdvanceTests.api
    sql = AdvanceTests.sql
    setUpClass = classmethod(AdvanceTests.setUpClass.__func__)
    path = AdvanceTests.path
    doc = AdvanceTests.doc
    statement = AdvanceTests.statement
    receive = AdvanceTests.receive
    intent = AdvanceTests.intent
    post = AdvanceTests.post
    confirm = AdvanceTests.confirm

    def setUp(self):
        AdvanceTests.setUp(self)
        self.foreman = self.fixture["users"].get("foreman") or self.fixture["users"].get("prorab")

    def settlement(self, user=None, company=2, expected=200, project=None):
        return self.api(user or self.director, "GET",
                        f"/projects/{project or self.project}/customer-settlement",
                        expected=expected, company=company)

    def contract_row(self, data=None):
        payload = data or self.settlement()
        return next(row for row in payload["contracts"] if row["contractId"] == self.contract["id"])

    def independent(self, contract_id):
        accepted = self.sql("""SELECT COALESCE(SUM(d.amount),0) FROM project_documents d
            JOIN customer_ks3_items i ON i.ks3_id=d.id AND i.company_id=d.company_id
            WHERE d.company_id=2 AND d.project_id=%s AND d.basis_contract_document_id=%s
              AND d.doc_type='Акт КС-3' AND d.sign_status='Подписан'""",
                            (self.project, contract_id))[0][0]
        paid = self.sql("""SELECT COALESCE(SUM(p.amount),0) FROM customer_act_payments k
            JOIN project_payments p ON p.id=k.payment_id AND p.company_id=k.company_id
            JOIN project_documents d ON d.id=k.document_id AND d.company_id=k.company_id
            WHERE k.company_id=2 AND k.project_id=%s AND d.basis_contract_document_id=%s""",
                        (self.project, contract_id))[0][0]
        credited = self.sql("""SELECT COALESCE(SUM(amount),0) FROM customer_advance_entries
            WHERE company_id=2 AND project_id=%s AND contract_id=%s""",
                            (self.project, contract_id))[0][0]
        return Decimal(str(accepted)), Decimal(str(paid)), Decimal(str(credited))

    def test_partial_receipts_reversal_and_replay_match_independent_remainder(self):
        cert = self.statement("300.00")
        key = uuid4().hex
        first = self.api(self.accountant, "POST", "/project-payments", dict(
            self.common, amount=100.05, date="2026-12-16", note="Часть 1",
            customerActDocumentId=cert["id"], customerActSnapshotHash=cert["partySnapshotHash"],
            customerActPaymentKey=key))
        second = self.receive("199.95", cert)
        paid = self.contract_row()
        self.assertEqual(paid["acceptedAmount"], "300.00")
        self.assertEqual(paid["paidAmount"], "300.00")
        self.assertEqual(paid["remainingDebt"], "0.00")
        self.assertTrue(self.settlement()["reconciled"])
        replay = self.api(self.accountant, "POST", "/project-payments", dict(
            self.common, amount=100.05, date="2026-12-16", note="Часть 1",
            customerActDocumentId=cert["id"], customerActSnapshotHash=cert["partySnapshotHash"],
            customerActPaymentKey=key))
        self.assertTrue(replay["duplicate"])
        self.assertEqual(replay["id"], first["id"])
        self.assertEqual(self.contract_row()["remainingDebt"], "0.00")
        self.api(self.director, "DELETE", f"/project-payments/{first['id']}")
        after = self.contract_row()
        accepted, paid_sum, credited = self.independent(self.contract["id"])
        self.assertEqual(after["remainingDebt"], format(accepted - paid_sum - credited, ".2f"))
        self.assertEqual(after["remainingDebt"], "100.05")
        self.assertEqual(after["paidAmount"], "199.95")
        self.assertTrue(self.settlement()["reconciled"])
        again = self.api(self.director, "DELETE", f"/project-payments/{first['id']}")
        self.assertEqual(self.contract_row()["remainingDebt"], "100.05")
        self.assertEqual(again["reversalId"], self.sql(
            "SELECT payment_id FROM customer_act_payments WHERE reverses_id=%s AND company_id=2",
            (first["id"],))[0][0])
        self.assertEqual(second, self.sql(
            "SELECT id FROM project_payments WHERE id=%s AND company_id=2", (second,))[0][0])

    def test_advance_credit_reduces_debt_without_second_cash_receipt(self):
        cert = self.statement("500.00")
        advance = self.receive("100.00")
        self.confirm(self.intent(advance, cert, rate=2000))
        self.receive("250.00", cert)
        data = self.settlement()
        row = self.contract_row(data)
        self.assertEqual(row["acceptedAmount"], "500.00")
        self.assertEqual(row["advanceCredited"], "100.00")
        self.assertEqual(row["paidAmount"], "250.00")
        self.assertEqual(row["remainingDebt"], "150.00")
        self.assertGreaterEqual(Decimal(data["cashReceived"]), Decimal("350.00"))
        accepted, paid_sum, credited = self.independent(self.contract["id"])
        self.assertEqual(Decimal(row["remainingDebt"]), accepted - paid_sum - credited)
        self.assertTrue(data["reconciled"])

    def test_draft_ks3_and_ks2_are_not_customer_debt(self):
        draft = self.doc("Акт КС-2", "80.00")
        data = self.settlement()
        row = self.contract_row(data)
        self.assertEqual(row["acceptedAmount"], "0.00")
        self.assertEqual(row["remainingDebt"], "0.00")
        self.assertNotIn(draft["id"], [item["documentId"] for item in row["statements"]])

    def test_company_isolation_and_role_boundaries(self):
        self.statement("120.00")
        self.api(self.director, "GET", f"/projects/{self.project}/customer-settlement",
                 expected=403, company=3)
        stranger = self.fixture["users"]["stranger"]
        self.api(stranger, "GET", f"/projects/{self.project}/customer-settlement",
                 expected=403, company=3)
        customer = self.customer
        visible = self.api(customer, "GET", f"/projects/{self.project}/customer-settlement")
        self.assertEqual(visible["companyId"], 2)
        self.assertNotIn("independent", visible)
        for role in ("accountant", "зам_директора"):
            user = self.accountant if role == "accountant" else self.fixture["users"]["зам_директора"]
            row = self.contract_row(self.settlement(user))
            self.assertEqual(row["acceptedAmount"], "120.00")
        from ..company_context.test_december_boundaries_postgres import CompanyBoundaries
        for role in ("прораб", "снабженец", "наблюдатель"):
            if role not in self.fixture["users"]:
                CompanyBoundaries.add_role(self, role)
            self.api(self.fixture["users"][role], "GET",
                     f"/projects/{self.project}/customer-settlement", expected=403)
