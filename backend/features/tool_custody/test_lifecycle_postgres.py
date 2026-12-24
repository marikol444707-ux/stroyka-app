"""Issue, transfer, repair and return with history, roles and company isolation."""
import os
import unittest
from uuid import uuid4

from psycopg2.extras import Json, RealDictCursor

from backend.features.tool_custody.test_support import ToolCustodyPostgresSupport


@unittest.skipUnless(os.environ.get("SUPPLY_CHAIN_RUN_POSTGRES") == "1",
                     "Requires fresh explicitly provisioned PostgreSQL database")
class ToolCustodyLifecyclePostgresTests(ToolCustodyPostgresSupport, unittest.TestCase):
    def storekeeper(self):
        if "storekeeper" in self.f["users"]:
            return self.f["users"]["storekeeper"]
        uid = self.sql("""INSERT INTO users(name,email,password,role,active,company_id,
                       assigned_projects,assigned_packages)
                       VALUES(%s,%s,%s,'кладовщик',TRUE,2,%s,%s) RETURNING id""",
                       ("Кладовщик склада", "storekeeper-" + uuid4().hex + "@supply-chain.invalid",
                        self.f["users"]["director"]["password"], Json([]), Json([])))[0][0]
        self.sql("""INSERT INTO user_company_roles(user_id,company_id,platform_account_id,
                    role,assigned_projects,assigned_packages,active,is_default)
                    VALUES(%s,2,1,'кладовщик',%s,%s,TRUE,TRUE)""",
                 (uid, Json([]), Json([])))
        conn = self.main.get_db()
        try:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SELECT * FROM users WHERE id=%s", (uid,))
                self.f["users"]["storekeeper"] = dict(cur.fetchone())
        finally:
            conn.close()
        return self.f["users"]["storekeeper"]

    def test_issue_transfer_repair_and_return_keep_full_history(self):
        self.storekeeper()
        issued = self.issue_tool(actor="storekeeper", date="2026-12-20", reason="Выдача на объект")
        self.assertEqual(self.custody_view()["history"][0]["operationDate"], "2026-12-20")
        other = self.f["users"]["other_worker"]
        transferred = self.tool_command(
            "transfer", actor="storekeeper", recipientId=other["id"], projectId=self.f["projectId"],
            contractId=None, reason="Передача другому исполнителю", date="2026-12-21")
        view = self.custody_view()
        self.assertEqual(view["tool"]["masterId"], other["id"])
        self.assertEqual(view["tool"]["status"], "У мастера")
        self.assertEqual([row["action"] for row in view["history"]], ["transfer", "issue"])
        self.assertEqual(view["history"][0]["id"], transferred["eventId"])
        repaired = self.tool_command("send_repair", actor="storekeeper",
                                     reason="Направлен в сервис", date="2026-12-22")
        self.assertEqual(self.custody_view()["tool"]["status"], "На ремонте")
        self.assertIsNone(self.custody_view()["tool"]["masterId"])
        self.tool_command("repair", actor="storekeeper", reason="Ремонт завершён, инструмент исправен")
        self.assertEqual(self.custody_view()["tool"]["status"], "На складе")
        self.issue_tool(actor="storekeeper")
        returned = self.tool_command("return", actor="storekeeper", condition="good",
                                     reason="Возврат после работ", date="2026-12-24")
        view = self.custody_view()
        self.assertEqual(view["tool"]["status"], "На складе")
        self.assertIsNone(view["tool"]["masterId"])
        actions = [row["action"] for row in reversed(view["history"])]
        self.assertEqual(actions, ["issue", "transfer", "send_repair", "repair", "issue", "return"])
        self.assertEqual(view["history"][0]["id"], returned["id"] if "id" in returned else returned["eventId"])
        self.assertEqual(issued["toolId"], self.tool_id)
        self.assertTrue(repaired["eventId"])

    def test_issued_or_repairing_tool_cannot_be_issued_again(self):
        self.issue_tool()
        payload = self.tool_command_payload(
            "issue", recipientId=self.f["users"]["other_worker"]["id"],
            projectId=self.f["projectId"], contractId=None, reason="Повторная выдача")
        self.assert_rejected_unchanged("director", "POST", self.custody_path, payload)
        self.tool_command("send_repair", reason="Передан в ремонт с объекта")
        self.assertEqual(self.custody_view()["tool"]["status"], "На ремонте")
        self.assert_rejected_unchanged("director", "POST", self.custody_path, payload)

    def test_storekeeper_manages_custody_worker_cannot_issue_or_write_off(self):
        self.storekeeper()
        self.issue_tool(actor="storekeeper")
        worker_view = self.custody_view(actor="worker")
        self.assertFalse(worker_view["canManage"])
        self.assertTrue(worker_view["canDispute"] or worker_view["tool"]["masterId"] == self.f["users"]["worker"]["id"])
        self.assert_rejected_unchanged("worker", "POST", self.custody_path, self.tool_command_payload(
            "issue", recipientId=self.f["users"]["worker"]["id"], projectId=self.f["projectId"],
            reason="Самовольная выдача"), expected=403)
        self.tool_command("return", actor="storekeeper", condition="good")
        self.assert_rejected_unchanged("worker", "POST", self.custody_path, self.tool_command_payload(
            "write_off", reason="Списать самостоятельно"), expected=403)
        self.assert_rejected_unchanged("storekeeper", "POST", self.custody_path, self.tool_command_payload(
            "write_off", reason="Кладовщик не списывает"), expected=403)

    def test_foreign_company_cannot_read_or_transfer_owned_tool(self):
        self.issue_tool()
        self.assert_rejected_unchanged("stranger", "GET", self.custody_path, expected=404)
        self.assert_rejected_unchanged("stranger", "POST", self.custody_path, self.tool_command_payload(
            "transfer", recipientId=self.f["users"]["other_worker"]["id"],
            projectId=self.f["projectId"], reason="Чужая компания"), expected=404)

    def test_issue_without_basis_is_rejected(self):
        self.assert_rejected_unchanged("director", "POST", self.custody_path, self.tool_command_payload(
            "issue", recipientId=self.f["users"]["worker"]["id"], projectId=self.f["projectId"],
            contractId=self.contract_id, reason=""), expected=400)


if __name__ == "__main__":
    unittest.main()
