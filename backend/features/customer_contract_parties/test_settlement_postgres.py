"""End-to-end customer contract settlement on an isolated database."""
from decimal import Decimal
import json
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
        other = self.sql("INSERT INTO projects(name,company_id,status,budget,client_id) VALUES(%s,2,'В работе',1,%s) RETURNING id",
                         ("Другой объект заказчика", self.customer_client_id))[0][0]
        self.api(self.customer, "GET", f"/projects/{other}/customer-settlement", expected=403)

    def test_supplier_payment_is_not_customer_cash(self):
        from importlib import import_module
        from unittest.mock import patch
        if not self.sql("SELECT to_regclass('public.supplier_payment_operations')")[0][0]:
            migration = import_module("migrations.versions.0045_supplier_payment_ledger")
            with patch.object(migration.op, "execute", self.sql):
                migration.upgrade()
        before = Decimal(self.settlement()["cashReceived"])
        conn = self.main.get_db()
        try:
            with conn, conn.cursor() as cur:
                cur.execute("""INSERT INTO supplier_invoices(company_id,supplier_id,amount,paid_amount,project_name,status)
                    VALUES(2,%s,77.00,0,%s,'К оплате') RETURNING id""",
                            (self.fixture["supplierId"], self.name))
                invoice = cur.fetchone()[0]
                cur.execute("""INSERT INTO project_payments(company_id,project_name,amount,note,date,added_by,company_scope_verified)
                    VALUES(2,%s,77.00,'Оплата поставщику по счёту','2026-12-16','qa',TRUE) RETURNING id""",
                            (self.name,))
                payment = cur.fetchone()[0]
                cur.execute("""INSERT INTO supplier_payment_documents
                    (company_id,document_kind,document_id,payer_company_id,supplier_id,amount,opening_paid,project_name,work_package)
                    VALUES(2,'invoice',%s,2,%s,77.00,0,%s,'') RETURNING id""",
                            (invoice, self.fixture["supplierId"], self.name))
                record = cur.fetchone()[0]
                cur.execute("""INSERT INTO supplier_payment_operations
                    (company_id,request_id,fingerprint,document_kind,document_id,kind,amount,
                     payer_company_id,supplier_id,project_payment_id,actor_id,actor_name,reason,payment_date)
                    VALUES(2,%s,'qa-settlement','invoice',%s,'payment',77.00,2,%s,%s,%s,'qa','Оплата поставщику по счёту','2026-12-16')
                    RETURNING id""",
                            (str(uuid4()), invoice, self.fixture["supplierId"], payment, self.director["id"]))
                operation = cur.fetchone()[0]
                cur.execute("""INSERT INTO supplier_payment_impacts(operation_id,document_record_id,company_id,delta)
                    VALUES(%s,%s,2,77.00)""", (operation, record))
        finally:
            conn.close()
        self.assertEqual(Decimal(self.settlement()["cashReceived"]), before)

    def test_revised_contract_amount_is_counted_once(self):
        revised = self.doc("Договор", "600.00", revisesDocumentId=self.contract["id"])
        data = self.settlement()
        current = next(row for row in data["contracts"] if row["contractId"] == revised["id"])
        self.assertEqual(current["contractAmount"], "600.00")
        self.assertFalse(any(row["contractId"] == self.contract["id"] for row in data["contracts"]))
        self.assertEqual(data["contractAmount"], format(
            sum(Decimal(row["contractAmount"]) for row in data["contracts"]), ".2f"))

    def signed_on(self, kind, amount, basis, **extra):
        from io import BytesIO
        from reportlab.pdfgen.canvas import Canvas
        stream = BytesIO()
        number = "QA-" + uuid4().hex[:10]
        canvas = Canvas(stream)
        canvas.drawString(30, 750, "TRAINING " + number)
        canvas.save()
        token = self.main.create_auth_token(self.director, two_factor_passed=True)
        uploaded = self.client.post("/upload-photo", data=dict(
            projectId=self.project, projectName=self.name, context="project-documents"),
            headers={"Authorization": "Bearer " + token, "X-Company-Id": "2", "X-Company-Mode": "company"},
            files={"file": (number + ".pdf", stream.getvalue(), "application/pdf")})
        self.assertEqual(uploaded.status_code, 200, uploaded.text)
        url = uploaded.json()["contentUrl"]
        body = dict(side="customer", docDate="2026-12-16", projectId=self.project, number=number,
                    docType=kind, amount=amount, counterparty="ООО Заказчик", signStatus="Подписан",
                    scanUrl=url, bothSignaturesVerified=True, verifiedScanUrl=url, **extra)
        if basis:
            body["basisContractDocumentId"] = basis
        created = self.api(self.director, "POST", "/project-documents", body)["id"]
        return next(item for item in self.api(self.director, "GET", "/project-documents") if item["id"] == created)

    def test_ks3_based_on_supplementary_agreement_stays_in_debt(self):
        agreement = self.signed_on("Доп.соглашение", "80.00", None)
        act = self.signed_on("Акт КС-2", "80.00", agreement["id"])
        cert = self.signed_on("Акт КС-3", "80.00", agreement["id"], ks2Documents=[
            dict(documentId=act["id"], partySnapshotHash=act["partySnapshotHash"])])
        data = self.settlement()
        found = [item for row in data["contracts"] for item in row["statements"] if item["documentId"] == cert["id"]]
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0]["amount"], "80.00")
        self.assertEqual(found[0]["remainingDebt"], "80.00")
        self.assertTrue(found[0]["confirmed"])
        self.assertTrue(data["reconciled"])

    def rewrite_basis(self, document_id, basis_id):
        self.sql("ALTER TABLE project_documents DISABLE TRIGGER trg_customer_contract_party_snapshot_guard")
        try:
            self.sql("UPDATE project_documents SET basis_contract_document_id=%s WHERE id=%s AND company_id=2",
                     (basis_id, document_id))
        finally:
            self.sql("ALTER TABLE project_documents ENABLE TRIGGER trg_customer_contract_party_snapshot_guard")

    def test_mismatched_contract_basis_is_not_counted_twice(self):
        cert = self.statement("100.00")
        other = self.doc("Договор", "400.00")
        before = Decimal(self.settlement()["acceptedAmount"])
        self.rewrite_basis(cert["id"], other["id"])
        try:
            data = self.settlement()
            self.assertEqual(Decimal(data["acceptedAmount"]), before - Decimal("100.00"))
            self.assertFalse(data["reconciled"])
            self.assertIn("Основание КС-3 расходится со снимком договора", data["issues"])
            attached = [item for row in data["contracts"] for item in row["statements"] if item["documentId"] == cert["id"]]
            self.assertEqual(attached, [])
            for row in data["contracts"]:
                self.assertNotEqual(row["acceptedAmount"], "200.00")
        finally:
            self.rewrite_basis(cert["id"], self.contract["id"])

    def test_ks3_without_matching_contract_requires_reconciliation(self):
        cert = self.statement("100.00")
        stray = self.signed_on("Письмо", "1.00", None)
        before = Decimal(self.settlement()["acceptedAmount"])
        saved = self.sql("SELECT party_snapshot_json FROM project_documents WHERE id=%s", (cert["id"],))[0][0]
        self.rewrite_basis(cert["id"], stray["id"])
        self.sql("ALTER TABLE project_documents DISABLE TRIGGER trg_customer_contract_party_snapshot_guard")
        try:
            self.sql("""UPDATE project_documents
                        SET party_snapshot_json = jsonb_set(party_snapshot_json, '{contractBasis,documentId}', to_jsonb(%s::int))
                        WHERE id=%s AND company_id=2""", (stray["id"], cert["id"]))
            data = self.settlement()
            self.assertEqual(Decimal(data["acceptedAmount"]), before - Decimal("100.00"))
            self.assertFalse(data["reconciled"])
            self.assertIn("КС-3 не привязана к подписанному договору объекта", data["issues"])
        finally:
            self.sql("""UPDATE project_documents
                        SET basis_contract_document_id=%s, party_snapshot_json=%s
                        WHERE id=%s AND company_id=2""",
                     (self.contract["id"], json.dumps(saved) if not isinstance(saved, str) else saved, cert["id"]))
            self.sql("ALTER TABLE project_documents ENABLE TRIGGER trg_customer_contract_party_snapshot_guard")
