"""PostgreSQL checks for assignment source reuse, isolation and repeated confirmation."""
from concurrent.futures import ThreadPoolExecutor
import json
import os
import unittest

from fastapi.testclient import TestClient

from backend.features.supplier_access.test_postgres_chain_support import build_fixture


@unittest.skipUnless(os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1", "requires disposable PostgreSQL")
class AssignmentIdempotencyPostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.main, cls.fixture, cls.cleanup = build_fixture()
        cls.addClassCleanup(cls.cleanup)
        cls.client = TestClient(cls.main.app)
        cls.addClassCleanup(cls.client.close)

    def api(self, actor, method, path, payload=None, expected=200):
        token = self.main.create_auth_token(self.fixture["users"][actor], two_factor_passed=True)
        response = self.client.request(method, path, json=payload, headers={"Authorization": "Bearer " + token})
        self.assertEqual(response.status_code, expected, (actor, method, path, response.status_code, response.text))
        return response.json()

    def sql(self, sql, params=()):
        conn = self.main.get_db()
        try:
            with conn.cursor() as cur:
                cur.execute(sql, params)
                return cur.fetchall() if cur.description else []
        finally:
            conn.close()

    def test_repeat_source_create_reuses_open_assignment_inside_company(self):
        project = self.fixture["project"]
        director = self.fixture["users"]["director"]
        payload = dict(
            title="Проверить крепление",
            projectName=project,
            assignedRole="директор",
            assignedTo=director["name"],
            dueDate="2026-12-31",
            sourceType="document",
            sourceId="501",
            actionPayload=json.dumps({"type": "source_assignment", "sourceType": "document", "sourceId": "501"}),
        )
        first = self.api("director", "POST", "/ai-tasks", payload)
        second = self.api("director", "POST", "/ai-tasks", payload)
        self.assertEqual(first["id"], second["id"])
        self.assertEqual(
            self.sql("SELECT count(*) FROM ai_tasks WHERE company_id=2 AND source_type='document' AND source_id='501'"),
            [(1,)],
        )
        self.api("stranger", "POST", "/ai-tasks", payload, expected=404)
        self.api("foreman", "GET", f"/ai-tasks/{first['id']}/reports", expected=403)

    def test_repeat_report_and_close_do_not_duplicate_confirmation(self):
        project = self.fixture["project"]
        director = self.fixture["users"]["director"]
        foreman = self.fixture["users"]["foreman"]
        task = self.api("director", "POST", "/ai-tasks", dict(
            title="Сдать отчёт один раз",
            projectName=project,
            assignedRole="прораб",
            assignedTo=foreman["name"],
            dueDate="2026-12-31",
            actionPayload=json.dumps({"type": "manual_assignment"}),
        ))
        path = f"/ai-tasks/{task['id']}"
        self.api("foreman", "POST", path + "/accept", {})
        self.api("foreman", "POST", path + "/accept", {})
        report = dict(text="Готово", requestKey="report-once-1")
        first = self.api("foreman", "POST", path + "/reports", report)
        second = self.api("foreman", "POST", path + "/reports", report)
        self.assertEqual(first["report"]["id"], second["report"]["id"])
        self.assertEqual(self.sql("SELECT count(*) FROM ai_task_reports WHERE task_id=%s", (task["id"],)), [(1,)])
        self.api("stranger", "POST", path + "/close", {}, expected=404)

        def close_once(_):
            token = self.main.create_auth_token(self.fixture["users"]["director"], two_factor_passed=True)
            return self.client.post(path + "/close", json={}, headers={"Authorization": "Bearer " + token})

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(close_once, range(2)))
        self.assertTrue(all(item.status_code == 200 for item in results), [item.status_code for item in results])
        self.assertEqual(self.sql("SELECT status FROM ai_tasks WHERE id=%s", (task["id"],)), [("Закрыто",)])
        self.assertEqual(self.sql("SELECT count(*) FROM ai_tasks WHERE id=%s AND status='Закрыто'", (task["id"],)), [(1,)])


if __name__ == "__main__":
    unittest.main()
