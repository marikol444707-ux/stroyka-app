import unittest
from unittest.mock import patch

from fastapi import HTTPException

from backend.features.assignments.routes import register_assignments_module


class FakeApp:
    def __init__(self):
        self.routes = {}

    def get(self, path):
        return self._register("GET", path)

    def post(self, path):
        return self._register("POST", path)

    def _register(self, method, path):
        def decorator(func):
            self.routes[(method, path)] = func
            return func
        return decorator


class FakeCursor:
    def __init__(self, responses=None):
        self.responses = list(responses or [])
        self.current = None
        self.calls = []
        self.closed = False

    def execute(self, sql, params=()):
        self.calls.append((" ".join(sql.split()), tuple(params)))
        self.current = self.responses.pop(0) if self.responses else None

    def fetchall(self):
        return list(self.current or [])

    def fetchone(self):
        if isinstance(self.current, list):
            return self.current[0] if self.current else None
        return self.current

    def close(self):
        self.closed = True


class FakeConnection:
    def __init__(self, cursor):
        self.cursor_value = cursor
        self.committed = False
        self.rolled_back = False
        self.closed = False

    def cursor(self, **_kwargs):
        return self.cursor_value

    def commit(self):
        self.committed = True

    def rollback(self):
        self.rolled_back = True

    def close(self):
        self.closed = True


def actor(company_id=4, role="директор", assigned=None):
    return {
        "companyId": company_id,
        "company_id": company_id,
        "role": role,
        "name": "Директор",
        "assignedProjects": assigned or [],
    }


class AssignmentTenantRouteTests(unittest.TestCase):
    def build_app(self, cursor, *, actors=None, mode="company"):
        app = FakeApp()
        conn = FakeConnection(cursor)
        selected = list(actors or [actor()])

        def resolve_context(_cur, _user, _requested, action_mode, **_kwargs):
            return {
                "mode": mode,
                "companyId": selected[0]["companyId"] if selected else None,
                "actionMode": action_mode,
            }

        with patch("backend.features.assignments.routes.ensure_assignments_schema"):
            register_assignments_module(app, {
                "get_db": lambda: conn,
                "get_current_user": lambda: {},
                "resolve_work_company_context": resolve_context,
                "effective_company_actors": lambda _user, _context: selected,
                "require_project_access": lambda _user, _project: None,
                "leadership_roles": ("директор", "зам_директора"),
                "full_view_roles": ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик"),
                "platform_task_roles": ("system_owner", "platform_admin", "platform_support"),
                "assignment_roles": ("директор", "мастер"),
            })
        return app, conn

    def test_list_filters_by_stored_company_owner(self):
        cursor = FakeCursor([[{"id": 20, "projectName": "Объект A"}], []])
        app, _conn = self.build_app(cursor)
        rows = app.routes[("GET", "/assignments")](
            None, None, False, False, "4", "company", {"role": "директор"},
        )
        self.assertEqual(rows[0]["id"], 20)
        self.assertIn("owner_scope='company'", cursor.calls[0][0])
        self.assertIn("company_id=%s", cursor.calls[0][0])
        self.assertNotIn("owner_scope='platform'", cursor.calls[0][0])
        self.assertEqual(cursor.calls[0][1], (4,))

    def test_list_rejects_all_companies_before_query(self):
        cursor = FakeCursor()
        app, _conn = self.build_app(cursor, actors=[actor(4), actor(8)], mode="all_companies")
        with self.assertRaises(HTTPException) as caught:
            app.routes[("GET", "/assignments")](
                None, None, False, False, None, "all_companies", {"role": "директор"},
            )
        self.assertEqual(caught.exception.status_code, 409)
        self.assertEqual(cursor.calls, [])

    def test_worker_list_uses_project_and_assignment_scope(self):
        cursor = FakeCursor([
            [{"id": 10, "company_id": 4, "name": "Объект A"}],
            [{"id": 20, "projectName": "Объект A", "assignedRole": "мастер"}],
            [],
        ])
        app, _conn = self.build_app(cursor, actors=[actor(4, "мастер", ["Объект A"])])
        rows = app.routes[("GET", "/assignments")](
            None, None, False, False, "4", "company", {"role": "директор"},
        )
        self.assertEqual(rows[0]["id"], 20)
        self.assertIn("project_id=ANY(%s)", cursor.calls[1][0])
        self.assertIn("assigned_role = %s", cursor.calls[1][0])
        self.assertIn("мастер", cursor.calls[1][1])
        self.assertIn("finding_id IS NOT NULL", cursor.calls[1][0])

    def test_accept_hides_task_owned_by_another_company(self):
        cursor = FakeCursor([None])
        app, conn = self.build_app(cursor)
        with self.assertRaises(HTTPException) as caught:
            app.routes[("POST", "/ai-tasks/{task_id}/accept")](
                20, {"status": "В работе"}, "4", "company", {"role": "директор"},
            )
        self.assertEqual(caught.exception.status_code, 404)
        self.assertEqual(cursor.calls[0][1], (20, 4))
        self.assertTrue(conn.rolled_back)

    def test_accepted_assignment_can_move_into_work(self):
        task = {
            "id": 20, "ownerScope": "company", "companyId": 4, "projectId": 10,
            "projectName": "Объект A", "assignedRole": "мастер", "assignedTo": "",
            "createdBy": "Директор", "systemGenerated": False, "status": "Принято к исполнению",
        }
        updated = dict(task, status="В работе")
        cursor = FakeCursor([
            task,
            [{"id": 10, "company_id": 4, "name": "Объект A"}],
            task,
            None,
            updated,
        ])
        app, conn = self.build_app(cursor)
        result = app.routes[("POST", "/ai-tasks/{task_id}/accept")](
            20, {"status": "В работе"}, "4", "company", {"role": "директор", "name": "Директор"},
        )
        self.assertEqual(result["status"], "В работе")
        self.assertTrue(any(call[0].startswith("UPDATE ai_tasks") for call in cursor.calls))
        self.assertTrue(conn.committed)

    def test_repeat_report_key_returns_the_original_report_and_attachments(self):
        task = {
            "id": 20, "ownerScope": "company", "companyId": 4, "projectId": 10,
            "projectName": "Объект A", "assignedRole": "мастер", "assignedTo": "",
            "createdBy": "Директор", "systemGenerated": False, "status": "На проверке",
        }
        first = {"id": 30, "task_id": 20, "report_text": "Первый", "author_id": 1}
        second = {"id": 31, "task_id": 20, "report_text": "Второй", "author_id": 1}
        attachment = {
            "id": 7, "report_id": 30, "task_id": 20, "file_url": "/files/30.jpg",
            "file_type": "photo", "file_name": "30.jpg", "source": "assignments-page",
        }
        cursor = FakeCursor([
            task,
            [{"id": 10, "company_id": 4, "name": "Объект A"}],
            task,
            first,
            [second, first],
            [attachment],
        ])
        app, conn = self.build_app(cursor)
        result = app.routes[("POST", "/ai-tasks/{task_id}/reports")](
            20, {"text": "Первый", "requestKey": "report-30", "attachments": [{"url": "/files/30.jpg"}]},
            "4", "company", {"role": "директор", "name": "Директор"},
        )
        self.assertEqual(result["report"]["id"], 30)
        self.assertEqual(result["report"]["attachments"][0]["url"], "/files/30.jpg")
        self.assertFalse(any(call[0].startswith("INSERT INTO ai_task_reports") for call in cursor.calls))
        self.assertTrue(conn.committed)

    def test_accept_update_and_refetch_keep_complete_owner(self):
        task = {
            "id": 20, "ownerScope": "company", "companyId": 4, "projectId": 10,
            "projectName": "Объект A", "assignedRole": "мастер", "assignedTo": "",
            "createdBy": "Директор", "systemGenerated": False,
        }
        cursor = FakeCursor([
            task,
            [{"id": 10, "company_id": 4, "name": "Объект A"}],
            task,
            None,
            task,
        ])
        app, conn = self.build_app(cursor)
        result = app.routes[("POST", "/ai-tasks/{task_id}/accept")](
            20, {"status": "В работе"}, "4", "company", {"role": "директор", "name": "Директор"},
        )
        self.assertEqual(result["id"], 20)
        self.assertIn("FOR UPDATE", cursor.calls[2][0])
        self.assertIn("owner_scope='company'", cursor.calls[3][0])
        self.assertEqual(cursor.calls[3][1][-3:], (4, 10, 20))
        self.assertIn("owner_scope='company'", cursor.calls[4][0])
        self.assertTrue(conn.committed)

    def test_platform_accept_uses_only_platform_owner(self):
        task = {
            "id": 99, "ownerScope": "platform", "companyId": None, "projectId": None,
            "projectName": "Система", "assignedRole": "директор", "assignedTo": "",
            "createdBy": "system", "systemGenerated": False,
        }
        cursor = FakeCursor([task, task, None, task])
        app, conn = self.build_app(cursor)
        result = app.routes[("POST", "/ai-tasks/{task_id}/accept")](
            99, {"status": "В работе"}, None, None,
            {"role": "system_owner", "name": "Владелец платформы"},
        )
        self.assertEqual(result["id"], 99)
        self.assertEqual(cursor.calls[0][1], (99,))
        self.assertIn("owner_scope='platform'", cursor.calls[2][0])
        self.assertNotIn("company_id=%s", cursor.calls[2][0])
        self.assertTrue(conn.committed)

    def test_report_reads_require_matching_task_report_and_attachment_owner(self):
        task = {
            "id": 20, "ownerScope": "company", "companyId": 4, "projectId": 10,
            "projectName": "Объект A", "assignedRole": "мастер", "assignedTo": "",
            "createdBy": "Директор", "systemGenerated": False,
        }
        report = {"id": 30, "task_id": 20, "report_text": "Готово"}
        cursor = FakeCursor([
            task,
            [{"id": 10, "company_id": 4, "name": "Объект A"}],
            [report],
            [],
        ])
        app, _conn = self.build_app(cursor)

        rows = app.routes[("GET", "/ai-tasks/{task_id}/reports")](
            20, "4", "company", {"role": "директор"},
        )

        self.assertEqual(rows[0]["id"], 30)
        report_sql = cursor.calls[2][0]
        attachment_sql = cursor.calls[3][0]
        self.assertIn("JOIN ai_tasks", report_sql)
        self.assertIn("r.owner_scope=t.owner_scope", report_sql)
        self.assertIn("r.company_id IS NOT DISTINCT FROM t.company_id", report_sql)
        self.assertIn("JOIN ai_task_reports", attachment_sql)
        self.assertIn("a.task_id=r.task_id", attachment_sql)
        self.assertIn("a.owner_scope=r.owner_scope", attachment_sql)

    def test_closed_assignment_rejects_late_report(self):
        task = dict(id=20, ownerScope="company", companyId=4, projectId=10, projectName="Объект A",
                    assignedRole="мастер", assignedTo="", createdBy="Директор", systemGenerated=False, status="Закрыто")
        cursor = FakeCursor([task, [{"id":10, "company_id":4, "name":"Объект A"}], task])
        app, _ = self.build_app(cursor)
        with self.assertRaises(HTTPException) as err:
            app.routes[("POST", "/ai-tasks/{task_id}/reports")](
                20, {"text": "Повтор"}, "4", "company", {"role": "директор", "name":"Директор"})
        self.assertEqual(err.exception.status_code, 409)
        self.assertFalse(any("INSERT INTO ai_task_reports" in sql for sql, _ in cursor.calls))

    def test_report_and_attachment_writes_copy_verified_task_owner(self):
        task = {
            "id": 20, "ownerScope": "company", "companyId": 4, "projectId": 10,
            "projectName": "Объект A", "assignedRole": "мастер", "assignedTo": "",
            "createdBy": "Директор", "systemGenerated": False, "status": "В работе",
        }
        report = {"id": 30, "task_id": 20, "report_text": "Готово"}
        cursor = FakeCursor([
            task,
            [{"id": 10, "company_id": 4, "name": "Объект A"}],
            task,
            report,
            None,
            None,
            [report],
            [],
            task,
        ])
        app, conn = self.build_app(cursor)

        result = app.routes[("POST", "/ai-tasks/{task_id}/reports")](
            20,
            {"text": "Готово", "attachments": [{"url": "/files/30.jpg", "type": "photo"}]},
            "4",
            "company",
            {"role": "директор", "name": "Директор"},
        )

        self.assertTrue(result["ok"])
        report_insert = next(call for call in cursor.calls if call[0].startswith("INSERT INTO ai_task_reports"))
        attachment_insert = next(call for call in cursor.calls if call[0].startswith("INSERT INTO ai_task_attachments"))
        self.assertIn("owner_scope,company_id,project_id", report_insert[0])
        self.assertEqual(report_insert[1][-4:-1], ("company", 4, 10))
        self.assertIn("owner_scope,company_id,project_id", attachment_insert[0])
        self.assertEqual(attachment_insert[1][-3:], ("company", 4, 10))
        self.assertTrue(conn.committed)

    def test_close_comment_copies_verified_task_owner(self):
        task = {
            "id": 20, "ownerScope": "company", "companyId": 4, "projectId": 10,
            "projectName": "Объект A", "assignedRole": "мастер", "assignedTo": "",
            "createdBy": "Директор", "systemGenerated": False,
        }
        cursor = FakeCursor([
            task,
            [{"id": 10, "company_id": 4, "name": "Объект A"}],
            task,
            None,
            None,
            [],
            task,
        ])
        app, conn = self.build_app(cursor)

        result = app.routes[("POST", "/ai-tasks/{task_id}/close")](
            20,
            {"status": "Закрыто", "comment": "Принято"},
            "4",
            "company",
            {"role": "директор", "name": "Директор"},
        )

        self.assertTrue(result["ok"])
        report_insert = next(call for call in cursor.calls if call[0].startswith("INSERT INTO ai_task_reports"))
        self.assertIn("owner_scope,company_id,project_id", report_insert[0])
        self.assertEqual(report_insert[1][-3:], ("company", 4, 10))
        self.assertTrue(conn.committed)


    def test_archiving_does_not_change_the_close_decision(self):
        task = dict(id=20, ownerScope="company", companyId=4, projectId=10,
                    projectName="Контур", assignedRole="мастер", createdBy="Автор",
                    systemGenerated=False, status="Отклонено")
        projects = [{"id":10,"company_id":4,"name":"Контур"}]
        for role, status, denied in [("директор","Отклонено",None), ("мастер","Закрыто",403),
                                     ("директор","Новое",409)]:
            with self.subTest(role=role, status=status):
                row = dict(task, status=status)
                cursor = FakeCursor([row, projects, row, None, [], dict(row, archivedAt="2026-12-13")])
                app, conn = self.build_app(cursor, actors=[dict(actor(role=role, assigned=["Контур"]), id=7)])
                close = app.routes[("POST","/ai-tasks/{task_id}/close")]
                args = (20, {"archive":True}, "4", "company", {"role":role,"id":7})
                if denied:
                    with self.assertRaises(HTTPException) as caught:
                        close(*args)
                    self.assertEqual(caught.exception.status_code, denied)
                    self.assertFalse(conn.committed)
                    continue
                result = close(*args)
                update, params = next(call for call in cursor.calls if call[0].startswith("UPDATE ai_tasks"))
                self.assertIn("archived_at",update)
                self.assertNotIn("closed_by",update)
                self.assertNotIn("status=",update)
                self.assertIn("company_id",update)
                self.assertIn("project_id",update)
                self.assertEqual(params[0],7)
                self.assertEqual(result["task"]["status"],"Отклонено")
                self.assertTrue(conn.committed)


if __name__ == "__main__":
    unittest.main()
