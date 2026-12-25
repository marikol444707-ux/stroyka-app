"""PostgreSQL checks for assignment source reuse, isolation and repeated confirmation."""
from concurrent.futures import ThreadPoolExecutor
import json
import os
import unittest

from fastapi.testclient import TestClient

from backend.features.assignments.schema import ensure_assignments_schema, list_open_assignment_duplicates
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

    def test_repeat_old_report_key_returns_that_report_not_the_latest(self):
        project = self.fixture["project"]
        director = self.fixture["users"]["director"]
        foreman = self.fixture["users"]["foreman"]
        task = self.api("director", "POST", "/ai-tasks", dict(
            title="Два отчёта",
            projectName=project,
            assignedRole="прораб",
            assignedTo=foreman["name"],
            dueDate="2026-12-31",
            actionPayload=json.dumps({"type": "manual_assignment"}),
        ))
        path = f"/ai-tasks/{task['id']}"
        self.api("foreman", "POST", path + "/accept", {"status": "Принято к исполнению"})
        accepted = self.api("foreman", "POST", path + "/accept", {"status": "В работе"})
        self.assertEqual(accepted["status"], "В работе")
        first = self.api("foreman", "POST", path + "/reports", dict(
            text="Первый отчёт", requestKey="report-30",
            attachments=[{"url": "/files/30.jpg", "type": "photo", "name": "30.jpg"}],
        ))
        second = self.api("foreman", "POST", path + "/reports", dict(text="Второй отчёт", requestKey="report-31"))
        self.assertNotEqual(first["report"]["id"], second["report"]["id"])
        retry = self.api("foreman", "POST", path + "/reports", dict(
            text="Первый отчёт", requestKey="report-30",
            attachments=[{"url": "/files/30.jpg", "type": "photo", "name": "30.jpg"}],
        ))
        self.assertEqual(retry["report"]["id"], first["report"]["id"])
        self.assertEqual(retry["report"]["attachments"][0]["url"], "/files/30.jpg")

    def test_schema_retry_keeps_older_in_progress_finding_duplicate_open(self):
        project = self.fixture["project"]
        project_id = self.fixture["projectId"]
        self.sql("DROP INDEX IF EXISTS uq_ai_tasks_open_finding")
        self.sql("DROP INDEX IF EXISTS uq_ai_tasks_open_source")
        self.sql(
            """
            INSERT INTO ai_tasks (
                owner_scope, company_id, project_id, finding_id, project_name, title,
                assigned_role, status, source_type, source_id, created_at, updated_at
            ) VALUES
                ('company', 2, %s, 88001, %s, 'Старое в работе', 'прораб', 'В работе',
                 'finding', '88001', NOW() - INTERVAL '1 day', NOW() - INTERVAL '1 day'),
                ('company', 2, %s, 88001, %s, 'Новое открытое', 'прораб', 'Новое',
                 'finding', '88001', NOW(), NOW())
            """,
            (project_id, project, project_id, project),
        )
        ensure_assignments_schema(self.main.get_db)
        ensure_assignments_schema(self.main.get_db)
        rows = self.sql(
            "SELECT status, closed_by FROM ai_tasks WHERE company_id=2 AND finding_id=88001 ORDER BY id"
        )
        self.assertEqual([row[0] for row in rows], ["В работе", "Новое"])
        self.assertTrue(all(not row[1] for row in rows))
        conn = self.main.get_db()
        try:
            with conn.cursor() as cur:
                duplicates = list_open_assignment_duplicates(cur)
        finally:
            conn.close()
        self.assertTrue(any(row[3] == 88001 for row in duplicates))
        self.sql("DELETE FROM ai_tasks WHERE company_id=2 AND finding_id=88001")
        ensure_assignments_schema(self.main.get_db)

    def test_startup_keeps_open_tasks_across_companies_with_same_project_and_key(self):
        project = self.fixture["project"]
        project_id = self.fixture["projectId"]
        dedupe = "SHARED-DEDUPE-STARTUP"
        other = self.sql(
            """
            INSERT INTO projects(name, company_id, status, budget, archived)
            VALUES(%s, 3, 'В работе', 100000, FALSE)
            RETURNING id
            """,
            (project,),
        )[0][0]
        self.sql(
            """
            INSERT INTO ai_tasks (
                owner_scope, company_id, project_id, project_name, title,
                assigned_role, status, dedupe_key, created_at, updated_at
            ) VALUES
                ('company', 2, %s, %s, 'Компания 2 в работе', 'прораб', 'В работе',
                 %s, NOW() - INTERVAL '1 day', NOW() - INTERVAL '1 day'),
                ('company', 3, %s, %s, 'Компания 3 в работе', 'прораб', 'В работе',
                 %s, NOW(), NOW())
            """,
            (project_id, project, dedupe, other, project, dedupe),
        )
        self.main.init_db()
        self.main.init_db()
        ensure_assignments_schema(self.main.get_db)
        ensure_assignments_schema(self.main.get_db)
        rows = self.sql(
            """
            SELECT company_id, status, closed_by
              FROM ai_tasks
             WHERE project_name=%s AND dedupe_key=%s
             ORDER BY company_id
            """,
            (project, dedupe),
        )
        self.assertEqual([(row[0], row[1]) for row in rows], [(2, "В работе"), (3, "В работе")])
        self.assertTrue(all(not row[2] for row in rows))
        self.sql("DELETE FROM ai_tasks WHERE dedupe_key=%s", (dedupe,))
        self.sql("DELETE FROM projects WHERE id=%s AND company_id=3", (other,))


if __name__ == "__main__":
    unittest.main()
