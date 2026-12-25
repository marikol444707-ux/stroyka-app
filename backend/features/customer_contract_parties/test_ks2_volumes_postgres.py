"""KS-2 volume occupancy, signed copies and KS-3 receipts on isolated PostgreSQL."""
from importlib import import_module
import os
import unittest
from unittest.mock import patch
from uuid import uuid4

@unittest.skipUnless(os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1", "isolated PostgreSQL required")
class CustomerKsVolumesPostgresTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from ..customer_cabinet.test_extra_works_postgres import CustomerExtraWorksTests
        CustomerExtraWorksTests.setUpClass.__func__(cls)

    def api(self, *args, **kwargs):
        from ..customer_cabinet.test_extra_works_postgres import CustomerExtraWorksTests
        return CustomerExtraWorksTests.api(self, *args, **kwargs)

    def sql(self, *args, **kwargs):
        from ..customer_cabinet.test_extra_works_postgres import CustomerExtraWorksTests
        return CustomerExtraWorksTests.sql(self, *args, **kwargs)

    def setUp(self):
        from ..customer_cabinet.test_extra_works_postgres import CustomerExtraWorksTests
        CustomerExtraWorksTests.prepare_customer_contracts(self)
        migration = import_module("migrations.versions.0178_customer_ks2_volumes")
        if not self.sql("SELECT to_regclass('public.customer_ks2_volumes')")[0][0]:
            with patch.object(migration.op, "execute", self.sql):
                migration.upgrade()
        self.director = self.fixture["users"]["director"]
        self.accountant = self.fixture["users"]["accountant"]
        self.project = self.fixture["projectId"]
        self.journal = self.sql("""INSERT INTO work_journal(company_id,project_id,project,status,description,
            quantity,unit,work_package,date) VALUES(2,%s,%s,'Подтверждено','Кладка',25,'м','Основная','2026-12-16')
            RETURNING id""", (self.project, self.fixture["project"]))[0][0]

    def scan(self, tag):
        from .test_customer_act_postgres import CustomerActPartiesPostgresTest
        file_id = CustomerActPartiesPostgresTest.file(self, tag + "-" + uuid4().hex[:8])
        return f"/tenant-files/{file_id}/content"

    def contract(self):
        return self.api(self.director, "POST", "/project-documents", dict(
            projectId=self.project, side="customer", docType="Договор", number="15",
            docDate="2026-12-16", counterparty="ООО Заказчик", signStatus="Подписан",
            scanUrl=self.scan("ks-volume-contract")))["id"]

    def draft_ks2(self, number, quantity, basis):
        url = self.scan("ks2-" + number)
        return self.api(self.director, "POST", "/project-documents", dict(
            projectId=self.project, side="customer", docType="Акт КС-2", number=number,
            docDate="2026-12-16", counterparty="ООО Заказчик", amount=100, signStatus="На подписи",
            scanUrl=url, basisContractDocumentId=basis,
            journalVolumes=[{"journalId": self.journal, "quantity": quantity}])), url

    def test_first_ks2_occupies_twenty_meters_and_cancel_releases_them(self):
        basis = self.contract()
        first, url = self.draft_ks2("2-A", "20", basis)
        saved = next(row for row in self.api(self.director, "GET", "/project-documents") if row["id"] == first["id"])
        self.assertEqual(saved["ks2Volumes"], [{"journalId": self.journal, "quantity": "20"}])
        self.api(self.director, "POST", "/project-documents", dict(
            projectId=self.project, side="customer", docType="Акт КС-2", number="2-B",
            docDate="2026-12-16", counterparty="ООО Заказчик", amount=50, signStatus="На подписи",
            scanUrl=self.scan("ks2-too-much"), basisContractDocumentId=basis,
            journalVolumes=[{"journalId": self.journal, "quantity": "6"}]), expected=409)
        second, second_url = self.draft_ks2("2-C", "5", basis)
        self.api(self.accountant, "PUT", f"/project-documents/{first['id']}", dict(
            signStatus="Подписан", bothSignaturesVerified=True, verifiedScanUrl=url), expected=403)
        self.api(self.director, "PUT", f"/project-documents/{first['id']}", dict(
            signStatus="Подписан", bothSignaturesVerified=True, verifiedScanUrl=url))
        self.api(self.director, "DELETE", f"/project-documents/{second['id']}")
        third, _ = self.draft_ks2("2-D", "5", basis)
        self.assertEqual(self.sql("SELECT quantity FROM customer_ks2_volumes WHERE ks2_id=%s",
                                  (third["id"],))[0][0], 5)
        customer = self.fixture["users"].get("foreman")
        rows = self.api(self.director, "GET", "/project-documents")
        self.assertTrue(any(row["id"] == first["id"] and row["signStatus"] == "Подписан" for row in rows))
        self.api(self.accountant, "POST", "/project-payments", dict(
            companyId=2, projectId=self.project, projectName=self.fixture["project"], amount=10,
            date="2026-12-16", customerActDocumentId=first["id"],
            customerActSnapshotHash="0" * 64, customerActPaymentKey=uuid4().hex), expected=409)
        foreign = self.api(self.fixture["users"]["stranger"], "GET", "/project-documents", company=3)
        self.assertEqual(foreign, [])
        self.assertFalse(any(row["id"] == first["id"] for row in foreign))

    def test_ks3_collects_confirmed_ks2_once_and_receipt_reversal_restores_balance(self):
        basis = self.contract()
        first, url = self.draft_ks2("2-E", "20", basis)
        proof = dict(signStatus="Подписан", bothSignaturesVerified=True, verifiedScanUrl=url)
        self.api(self.director, "PUT", f"/project-documents/{first['id']}", proof)
        first_doc = next(row for row in self.api(self.director, "GET", "/project-documents") if row["id"] == first["id"])
        ks3_url = self.scan("ks3-volume")
        ks3 = self.api(self.director, "POST", "/project-documents", dict(
            projectId=self.project, side="customer", docType="Акт КС-3", number="3-E",
            docDate="2026-12-16", counterparty="ООО Заказчик", amount=100, signStatus="На подписи",
            scanUrl=ks3_url, basisContractDocumentId=basis))
        self.api(self.director, "PUT", f"/project-documents/{ks3['id']}", dict(
            signStatus="Подписан", bothSignaturesVerified=True, verifiedScanUrl=ks3_url,
            ks2Documents=[{"documentId": first_doc["id"], "partySnapshotHash": first_doc["partySnapshotHash"]}]))
        cert = next(row for row in self.api(self.director, "GET", "/project-documents") if row["id"] == ks3["id"])
        payload = dict(companyId=2, projectId=self.project, projectName=self.fixture["project"],
                       amount=40, date="2026-12-16", customerActDocumentId=cert["id"],
                       customerActSnapshotHash=cert["partySnapshotHash"], customerActPaymentKey=uuid4().hex)
        paid = self.api(self.accountant, "POST", "/project-payments", payload)
        self.assertEqual(paid["remainingOnAct"], 60)
        self.api(self.director, "DELETE", f"/project-payments/{paid['id']}")
        again = self.api(self.accountant, "POST", "/project-payments", dict(payload, customerActPaymentKey=uuid4().hex))
        self.assertEqual(again["remainingOnAct"], 60)
        self.assertEqual(self.sql("SELECT count(*) FROM customer_act_payments WHERE document_id=%s",
                                  (first_doc["id"],)), [(0,)])

    def test_empty_journal_volumes_do_not_block_ks3_and_nonempty_rows_still_do(self):
        basis = self.contract()
        created = self.api(self.director, "POST", "/project-documents", dict(
            projectId=self.project, side="customer", docType="Акт КС-3", number="3-F",
            docDate="2026-12-16", counterparty="ООО Заказчик", amount=100, signStatus="На подписи",
            scanUrl=self.scan("ks3-empty-volumes"), basisContractDocumentId=basis,
            journalVolumes=[]))
        self.assertTrue(created["id"])
        self.api(self.director, "POST", "/project-documents", dict(
            projectId=self.project, side="customer", docType="Акт КС-3", number="3-G",
            docDate="2026-12-16", counterparty="ООО Заказчик", amount=100, signStatus="На подписи",
            scanUrl=self.scan("ks3-filled-volumes"), basisContractDocumentId=basis,
            journalVolumes=[{"journalId": self.journal, "quantity": "5"}]), expected=409)

    def test_type_change_and_explicit_clear_release_ks2_reservation(self):
        basis = self.contract()
        first, _ = self.draft_ks2("2-H", "20", basis)
        self.api(self.director, "POST", "/project-documents", dict(
            projectId=self.project, side="customer", docType="Акт КС-2", number="2-I",
            docDate="2026-12-16", counterparty="ООО Заказчик", amount=100, signStatus="На подписи",
            scanUrl=self.scan("ks2-full-blocked"), basisContractDocumentId=basis,
            journalVolumes=[{"journalId": self.journal, "quantity": "25"}]), expected=409)
        self.api(self.director, "PUT", f"/project-documents/{first['id']}", dict(notes="Частичная правка без объёмов"))
        self.assertEqual(self.sql("SELECT count(*) FROM customer_ks2_volumes WHERE ks2_id=%s",
                                  (first["id"],))[0][0], 1)
        self.api(self.director, "POST", "/project-documents", dict(
            projectId=self.project, side="customer", docType="Акт КС-2", number="2-J",
            docDate="2026-12-16", counterparty="ООО Заказчик", amount=100, signStatus="На подписи",
            scanUrl=self.scan("ks2-still-blocked"), basisContractDocumentId=basis,
            journalVolumes=[{"journalId": self.journal, "quantity": "25"}]), expected=409)
        self.api(self.director, "PUT", f"/project-documents/{first['id']}", dict(docType="Прочее"))
        self.assertEqual(self.sql("SELECT count(*) FROM customer_ks2_volumes WHERE ks2_id=%s",
                                  (first["id"],))[0][0], 0)
        full, _ = self.draft_ks2("2-K", "25", basis)
        self.assertEqual(self.sql("SELECT quantity FROM customer_ks2_volumes WHERE ks2_id=%s",
                                  (full["id"],))[0][0], 25)
        self.api(self.director, "DELETE", f"/project-documents/{full['id']}")
        held, _ = self.draft_ks2("2-L", "20", basis)
        self.api(self.director, "PUT", f"/project-documents/{held['id']}", dict(journalVolumes=[]))
        self.assertEqual(self.sql("SELECT count(*) FROM customer_ks2_volumes WHERE ks2_id=%s",
                                  (held["id"],))[0][0], 0)
        again, _ = self.draft_ks2("2-M", "25", basis)
        self.assertEqual(self.sql("SELECT quantity FROM customer_ks2_volumes WHERE ks2_id=%s",
                                  (again["id"],))[0][0], 25)
        self.api(self.director, "DELETE", f"/project-documents/{again['id']}")
        sided, _ = self.draft_ks2("2-N", "20", basis)
        self.api(self.director, "PUT", f"/project-documents/{sided['id']}", dict(side="contractor"))
        self.assertEqual(self.sql("SELECT count(*) FROM customer_ks2_volumes WHERE ks2_id=%s",
                                  (sided["id"],))[0][0], 0)
        last, _ = self.draft_ks2("2-O", "25", basis)
        self.assertEqual(self.sql("SELECT quantity FROM customer_ks2_volumes WHERE ks2_id=%s",
                                  (last["id"],))[0][0], 25)
