import unittest
import unittest.mock
from pathlib import Path

import psycopg2.extras
from fastapi import HTTPException

from .routes import register_crm_module


class FakeApp:
    def __init__(self):
        self.routes = {}

    def _register(self, method, path):
        def decorator(handler):
            self.routes[(method, path)] = handler
            return handler
        return decorator

    def get(self, path):
        return self._register("GET", path)

    def post(self, path):
        return self._register("POST", path)

    def put(self, path):
        return self._register("PUT", path)

    def delete(self, path):
        return self._register("DELETE", path)


class FakeCursor:
    def __init__(self, fetchone_values=(), fetchall_values=()):
        self.fetchone_values = list(fetchone_values)
        self.fetchall_values = list(fetchall_values)
        self.calls = []
        self.rowcount = 1

    def execute(self, sql, params=()):
        self.calls.append((" ".join(str(sql).split()), tuple(params or ())))

    def fetchone(self):
        return self.fetchone_values.pop(0) if self.fetchone_values else None

    def fetchall(self):
        return self.fetchall_values.pop(0) if self.fetchall_values else []

    def close(self):
        pass


class FakeConnection:
    def __init__(self, cursor):
        self.cursor_value = cursor
        self.cursor_kwargs = []
        self.commits = 0
        self.rollbacks = 0
        self.closed = False

    def cursor(self, **kwargs):
        self.cursor_kwargs.append(kwargs)
        return self.cursor_value

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1

    def close(self):
        self.closed = True


def lead_row(company_id=4, project_id=21):
    return {
        "id": 10,
        "companyId": company_id,
        "projectId": project_id,
        "name": "Лид",
        "phone": "",
        "email": "",
        "notes": "",
        "leadType": "Клиент",
        "counterpartyType": "",
        "workType": "",
        "documentStatus": "Не собраны",
        "budget": 0,
        "area": 0,
        "documentsCount": 0,
        "openTasksCount": 0,
    }


def child_owner_row(record_id, company_id=4, project_id=21, lead_id=10):
    return {
        "id": record_id,
        "lead_id": lead_id,
        "company_id": company_id,
        "project_id": project_id,
    }


class CrmRouteOwnershipTests(unittest.TestCase):
    def test_canonical_supplier_approval_has_no_legacy_duplicate(self):
        main_source = (Path(__file__).resolve().parents[2] / "main.py").read_text(encoding="utf-8")
        self.assertNotIn('@app.post("/crm/leads/{id}/approve-supplier")', main_source)

    def test_project_creation_has_no_legacy_implementation_in_main(self):
        main_source = (Path(__file__).resolve().parents[2] / "main.py").read_text(encoding="utf-8")
        self.assertNotIn('@app.post("/crm-leads/{id}/create-project")', main_source)

    def build_app(self, route_cursor, *, context=None, actors=None):
        schema_connection = FakeConnection(FakeCursor())
        route_connection = FakeConnection(route_cursor)
        connections = [schema_connection, route_connection]
        resolver_calls = []
        resource_calls = []
        selected_context = context or {"mode": "company", "companyId": 4}
        selected_actors = actors or [{"id": 9, "name": "Директор", "role": "директор", "companyId": 4}]

        def resolve_context(cur, user, requested_company_id, action_mode, **kwargs):
            resolver_calls.append((requested_company_id, action_mode, kwargs))
            return selected_context

        def resolve_resource(cur, user, company_id, action_mode, **kwargs):
            resource_calls.append((company_id, action_mode, kwargs))
            actor = next(
                (item for item in selected_actors if int(item.get("companyId") or 0) == int(company_id or 0)),
                None,
            )
            if not actor:
                raise HTTPException(status_code=404, detail="CRM-заявка не найдена")
            return selected_context, actor

        app = FakeApp()
        register_crm_module(app, {
            "get_db": lambda: connections.pop(0),
            "require_roles": lambda *_roles: lambda: {},
            "leadership_roles": ("директор", "зам_директора"),
            "resolve_work_company_context": resolve_context,
            "effective_company_actors": lambda _user, _context: selected_actors,
            "resolve_resource_company_actor": resolve_resource,
        })
        return app, route_connection, resolver_calls, resource_calls

    def test_notification_summaries_use_only_crm_companies_and_minimal_fields(self):
        row = dict(id=1, companyId=4, name="Входящая заявка", stage="Новый", createdBy="Сайт")
        cursor = FakeCursor(fetchall_values=[[row]])
        app, _, _, _ = self.build_app(cursor, context={"mode": "all_companies"}, actors=[
            {"id": 9, "role": "менеджер_crm", "companyId": 4},
            {"id": 9, "role": "прораб", "companyId": 8},
        ])
        result = app.routes[("GET", "/crm/lead-summaries")](
            notifications_only=True, x_company_id=None, x_company_mode="all_companies",
            current_user={"id": 9, "role": "менеджер_crm"})
        sql, params = next(call for call in cursor.calls if "FROM crm_leads" in call[0])
        self.assertEqual(params, ([4],))
        self.assertIn("company_id = ANY(%s)", sql)
        self.assertIn("BTRIM(stage)", sql)
        self.assertNotRegex(sql, r"phone|email|passport|notes|budget|bank|\*")
        self.assertEqual(result, [row])

    def test_summaries_only_query_companies_with_crm_role(self):
        cursor = FakeCursor(fetchall_values=[[lead_row(company_id=4)]])
        app, connection, resolver_calls, _ = self.build_app(
            cursor,
            context={"mode": "all_companies", "companyId": None},
            actors=[
                {"id": 9, "role": "директор", "companyId": 4},
                {"id": 9, "role": "рабочий", "companyId": 8},
            ],
        )

        response = app.routes[("GET", "/crm/lead-summaries")](
            x_company_id=None,
            x_company_mode="all_companies",
            current_user={"id": 9, "role": "директор"},
        )

        sql, params = next(call for call in cursor.calls if "FROM crm_leads" in call[0])
        self.assertIn("WHERE company_id = ANY(%s)", sql)
        self.assertIn("d.company_id=crm_leads.company_id", sql)
        self.assertIn("t.project_id IS NOT DISTINCT FROM crm_leads.project_id", sql)
        self.assertEqual(params, ([4],))
        self.assertEqual(response[0]["companyId"], 4)
        self.assertEqual(resolver_calls, [(None, "read", {"x_company_id": None, "x_company_mode": "all_companies"})])
        self.assertTrue(connection.closed)

    def test_details_hide_lead_from_another_company(self):
        cursor = FakeCursor(fetchone_values=[None])
        app, connection, _, _ = self.build_app(cursor)

        with self.assertRaises(HTTPException) as raised:
            app.routes[("GET", "/crm/leads/{lead_id}/details")](
                10,
                x_company_id="4",
                x_company_mode="company",
                current_user={"id": 9, "role": "директор"},
            )

        sql, params = next(call for call in cursor.calls if "FROM crm_leads" in call[0])
        self.assertIn("id=%s AND company_id = ANY(%s)", sql)
        self.assertEqual(params, (10, [4]))
        self.assertEqual(raised.exception.status_code, 404)
        self.assertTrue(connection.closed)

    def test_details_scope_children_to_exact_lead_owner(self):
        document = {"id": 31, "lead_id": 10, "company_id": 4, "project_id": 21}
        task = {"id": 41, "lead_id": 10, "company_id": 4, "project_id": 21}
        cursor = FakeCursor(
            fetchone_values=[lead_row()],
            fetchall_values=[[document], [task], []],
        )
        app, connection, _, _ = self.build_app(cursor)

        response = app.routes[("GET", "/crm/leads/{lead_id}/details")](
            10,
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "role": "директор"},
        )

        child_calls = [
            call for call in cursor.calls
            if call[0].startswith("SELECT * FROM crm_lead_documents")
            or call[0].startswith("SELECT * FROM crm_lead_tasks")
        ]
        self.assertEqual(len(child_calls), 2)
        for sql, params in child_calls:
            self.assertIn("company_id=%s", sql)
            self.assertIn("project_id IS NOT DISTINCT FROM %s", sql)
            self.assertEqual(params, (10, 4, 21))
        self.assertEqual(response["documents"][0]["leadId"], 10)
        self.assertEqual(response["tasks"][0]["leadId"], 10)
        self.assertTrue(connection.closed)

    def test_project_stage_requires_real_conversion(self):
        cursor = FakeCursor()
        app, *_ = self.build_app(cursor)
        with self.assertRaises(HTTPException) as err:
            app.routes[("POST", "/crm/leads")](
                {"name":"Лид", "stage":"Передан в объект"}, "4", "company", {"id":9, "role":"директор"})
        self.assertEqual(err.exception.status_code, 409)
        self.assertFalse(any("INSERT INTO crm_leads" in sql for sql, _ in cursor.calls))

    def test_create_stores_selected_company_and_server_actor(self):
        cursor = FakeCursor(fetchone_values=[{"id": 77}])
        app, connection, resolver_calls, _ = self.build_app(cursor)

        response = app.routes[("POST", "/crm/leads")](
            {"name": "Новый лид", "companyId": 999, "createdBy": "Подмена"},
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "name": "Директор", "role": "директор"},
        )

        sql, params = next(call for call in cursor.calls if call[0].startswith("INSERT INTO crm_leads"))
        self.assertIn("company_id,name", sql)
        self.assertEqual(sql.count("%s"), len(params))
        self.assertEqual(params[0], 4)
        self.assertEqual(params[8], "Директор")
        self.assertEqual(params[13], "Директор")
        self.assertEqual(resolver_calls, [(None, "create", {"x_company_id": "4", "x_company_mode": "company"})])
        self.assertEqual(response, {"ok": True, "id": 77})
        self.assertIs(connection.cursor_kwargs[0].get("cursor_factory"), psycopg2.extras.RealDictCursor)
        self.assertEqual(connection.commits, 1)
        self.assertFalse(any("messenger_outbox" in sql for sql, _params in cursor.calls))

    def test_external_manual_lead_queues_owner_notification_for_its_company(self):
        cursor = FakeCursor(fetchone_values=[{"id": 77}])
        app, connection, _resolver_calls, _resource_calls = self.build_app(cursor)
        with unittest.mock.patch.dict("os.environ", {
            "LEAD_NOTIFY_TELEGRAM_CHAT_ID": "1001",
            "LEAD_NOTIFY_MAX_CHAT_ID": "",
            "LEAD_NOTIFY_COMPANY_ID": "",
        }, clear=False):
            response = app.routes[("POST", "/crm/leads")](
                {
                    "name": "Иван",
                    "phone": "+79990000000",
                    "workType": "Дом",
                    "address": "Ставрополь",
                    "source": "Сайт / Блокнот",
                    "external": True,
                },
                x_company_id="4",
                x_company_mode="company",
                current_user={"id": 9, "name": "Директор", "role": "директор"},
            )
        self.assertEqual(response, {"ok": True, "id": 77})
        insert = next(params for sql, params in cursor.calls if sql.startswith("INSERT INTO messenger_outbox"))
        self.assertEqual(insert[0], 4)
        self.assertEqual(insert[1], "telegram")
        self.assertEqual(insert[5], "Новая заявка №77")
        self.assertEqual(insert[6], "https://stroyka26.pro/app?page=crm&lead=77")
        telegram_text = " ".join(str(part) for part in insert)
        self.assertNotIn("Иван", telegram_text)
        self.assertNotIn("+79990000000", telegram_text)
        self.assertNotIn("Ставрополь", telegram_text)
        self.assertNotIn("Дом", telegram_text)
        self.assertEqual(connection.commits, 1)
        self.assertEqual(connection.rollbacks, 0)

    def test_lead_update_uses_stored_owner_in_authorization_and_sql(self):
        cursor = FakeCursor(fetchone_values=[lead_row()])
        app, connection, _, resource_calls = self.build_app(cursor)

        response = app.routes[("PUT", "/crm/leads/{lead_id}")](
            10,
            {"name": "Обновлённый лид"},
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "role": "директор"},
        )

        sql, params = next(call for call in cursor.calls if call[0].startswith("UPDATE crm_leads SET"))
        self.assertTrue(cursor.calls[0][0].endswith("FOR UPDATE"))
        self.assertIn("WHERE id=%s AND company_id=%s AND project_id IS NOT DISTINCT FROM %s", sql)
        self.assertEqual(params[-3:], (10, 4, 21))
        self.assertEqual(resource_calls[0][:2], (4, "update"))
        self.assertEqual(response, {"ok": True})
        self.assertEqual(connection.commits, 1)
        self.assertTrue(connection.closed)

    def test_lead_update_rejects_foreign_company_before_update(self):
        cursor = FakeCursor(fetchone_values=[lead_row(company_id=8)])
        app, connection, _, resource_calls = self.build_app(cursor)

        with self.assertRaises(HTTPException) as raised:
            app.routes[("PUT", "/crm/leads/{lead_id}")](
                10,
                {"name": "Чужой лид"},
                x_company_id="4",
                x_company_mode="company",
                current_user={"id": 9, "role": "директор"},
            )

        self.assertEqual(raised.exception.status_code, 404)
        self.assertEqual(resource_calls[0][:2], (8, "update"))
        self.assertFalse(any(sql.startswith("UPDATE crm_leads SET") for sql, _ in cursor.calls))
        self.assertEqual(connection.rollbacks, 1)
        self.assertTrue(connection.closed)

    def test_object_stage_requires_a_linked_project(self):
        cursor = FakeCursor(fetchone_values=[lead_row(project_id=None)])
        app, connection, _, _resource_calls = self.build_app(cursor)

        with self.assertRaises(HTTPException) as raised:
            app.routes[("PUT", "/crm/leads/{lead_id}")](
                10,
                {"stage": "Передан в объект"},
                x_company_id="4",
                x_company_mode="company",
                current_user={"id": 9, "role": "директор"},
            )

        self.assertEqual(raised.exception.status_code, 409)
        self.assertIn("объект", raised.exception.detail.casefold())
        self.assertFalse(any(sql.startswith("UPDATE crm_leads SET") for sql, _ in cursor.calls))
        self.assertEqual(connection.rollbacks, 1)

    def test_lead_delete_scopes_parent_and_children_to_exact_owner(self):
        cursor = FakeCursor(fetchone_values=[lead_row()])
        app, connection, _, resource_calls = self.build_app(cursor)

        response = app.routes[("DELETE", "/crm/leads/{lead_id}")](
            10,
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "role": "директор"},
        )

        delete_calls = [call for call in cursor.calls if call[0].startswith("DELETE FROM crm_")]
        self.assertEqual(len(delete_calls), 4)
        unlink_call = next(call for call in cursor.calls if call[0].startswith("UPDATE crm_job_candidates"))
        self.assertEqual(unlink_call[1], (10, 4))
        history_delete = next(call for call in delete_calls if "crm_lead_stage_history" in call[0])
        self.assertEqual(history_delete[1], (10, 4))
        for sql, params in delete_calls:
            if "crm_lead_stage_history" in sql:
                continue
            self.assertIn("company_id=%s", sql)
            self.assertIn("project_id IS NOT DISTINCT FROM %s", sql)
            self.assertEqual(params, (10, 4, 21))
        self.assertEqual(resource_calls[0][:2], (4, "delete"))
        self.assertEqual(response, {"ok": True})
        self.assertEqual(connection.commits, 1)

    def test_lead_delete_stops_on_mismatched_child_owner(self):
        cursor = FakeCursor(fetchone_values=[lead_row(), {"exists": 1}])
        app, connection, _, _ = self.build_app(cursor)

        with self.assertRaises(HTTPException) as raised:
            app.routes[("DELETE", "/crm/leads/{lead_id}")](
                10,
                x_company_id="4",
                x_company_mode="company",
                current_user={"id": 9, "role": "директор"},
            )

        self.assertEqual(raised.exception.status_code, 409)
        self.assertFalse(any(sql.startswith("DELETE FROM crm_") for sql, _ in cursor.calls))
        self.assertEqual(connection.rollbacks, 1)
        self.assertTrue(connection.closed)

    def test_document_update_scopes_exact_stored_owner(self):
        updated = {**child_owner_row(31), "title": "Договор", "created_at": "2026-07-15"}
        cursor = FakeCursor(fetchone_values=[child_owner_row(31), updated])
        app, connection, _, resource_calls = self.build_app(cursor)

        response = app.routes[("PUT", "/crm/documents/{doc_id}")](
            31,
            {"title": "Договор"},
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "role": "директор"},
        )

        sql, params = next(call for call in cursor.calls if call[0].startswith("UPDATE crm_lead_documents SET"))
        self.assertIn("FOR UPDATE OF child,lead", cursor.calls[0][0])
        self.assertIn("WHERE id=%s AND lead_id=%s AND company_id=%s AND project_id IS NOT DISTINCT FROM %s", sql)
        self.assertEqual(params[-4:], (31, 10, 4, 21))
        self.assertEqual(resource_calls[0][:2], (4, "update"))
        self.assertEqual(response["leadId"], 10)
        self.assertEqual(connection.commits, 1)

    def test_document_delete_scopes_exact_stored_owner(self):
        cursor = FakeCursor(fetchone_values=[child_owner_row(31)])
        app, connection, _, resource_calls = self.build_app(cursor)

        response = app.routes[("DELETE", "/crm/documents/{doc_id}")](
            31,
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "role": "директор"},
        )

        sql, params = next(call for call in cursor.calls if call[0].startswith("DELETE FROM crm_lead_documents"))
        self.assertIn("id=%s AND lead_id=%s AND company_id=%s AND project_id IS NOT DISTINCT FROM %s", sql)
        self.assertEqual(params, (31, 10, 4, 21))
        self.assertEqual(resource_calls[0][:2], (4, "delete"))
        self.assertEqual(response, {"ok": True})

    def test_task_update_scopes_exact_stored_owner(self):
        updated = {**child_owner_row(41), "title": "Позвонить", "created_at": "2026-07-15"}
        cursor = FakeCursor(fetchone_values=[child_owner_row(41), updated])
        app, connection, _, resource_calls = self.build_app(cursor)

        response = app.routes[("PUT", "/crm/tasks/{task_id}")](
            41,
            {"title": "Позвонить", "status": "Закрыта"},
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "role": "директор"},
        )

        sql, params = next(call for call in cursor.calls if call[0].startswith("UPDATE crm_lead_tasks SET"))
        self.assertIn("FOR UPDATE OF child,lead", cursor.calls[0][0])
        self.assertIn("WHERE id=%s AND lead_id=%s AND company_id=%s AND project_id IS NOT DISTINCT FROM %s", sql)
        self.assertEqual(params[-4:], (41, 10, 4, 21))
        self.assertIn("completed_at=NOW()", sql)
        self.assertEqual(resource_calls[0][:2], (4, "update"))
        self.assertEqual(response["leadId"], 10)
        self.assertEqual(connection.commits, 1)

    def test_task_delete_rejects_foreign_company_before_delete(self):
        cursor = FakeCursor(fetchone_values=[child_owner_row(41, company_id=8)])
        app, connection, _, resource_calls = self.build_app(cursor)

        with self.assertRaises(HTTPException) as raised:
            app.routes[("DELETE", "/crm/tasks/{task_id}")](
                41,
                x_company_id="4",
                x_company_mode="company",
                current_user={"id": 9, "role": "директор"},
            )

        self.assertEqual(raised.exception.status_code, 404)
        self.assertEqual(resource_calls[0][:2], (8, "delete"))
        self.assertFalse(any(sql.startswith("DELETE FROM crm_lead_tasks") for sql, _ in cursor.calls))
        self.assertEqual(connection.rollbacks, 1)
        self.assertTrue(connection.closed)

    def test_supplier_approval_rejects_foreign_lead_before_supplier_lookup(self):
        cursor = FakeCursor(fetchone_values=[lead_row(company_id=8)])
        app, connection, _, resource_calls = self.build_app(cursor)

        with self.assertRaises(HTTPException) as raised:
            app.routes[("POST", "/crm/leads/{lead_id}/approve-supplier")](
                10,
                {},
                x_company_id="4",
                x_company_mode="company",
                current_user={"id": 9, "role": "директор"},
            )

        self.assertEqual(raised.exception.status_code, 404)
        self.assertEqual(resource_calls[0][:2], (8, "update"))
        self.assertFalse(any("FROM suppliers" in sql or "INTO suppliers" in sql for sql, _ in cursor.calls))
        self.assertEqual(connection.rollbacks, 1)

    def test_supplier_approval_scopes_lead_status_update(self):
        supplier = {"id": 71, "name": "Лид"}
        cursor = FakeCursor(fetchone_values=[lead_row(), None, supplier, {"platform_account_id": 7}])
        app, connection, _, resource_calls = self.build_app(cursor)

        response = app.routes[("POST", "/crm/leads/{lead_id}/approve-supplier")](
            10,
            {},
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "role": "директор"},
        )

        sql, params = next(call for call in cursor.calls if call[0].startswith("UPDATE crm_leads SET lead_type='Поставщик'"))
        self.assertIn("company_id=%s", sql)
        self.assertIn("project_id IS NOT DISTINCT FROM %s", sql)
        self.assertEqual(params, (10, 4, 21))
        self.assertEqual(resource_calls[0][:2], (4, "update"))
        self.assertEqual(response["supplier"]["id"], 71)
        self.assertEqual(connection.commits, 1)

    def test_worker_approval_creates_staff_inside_lead_company(self):
        staff = {"id": 81, "name": "Лид", "project": ""}
        cursor = FakeCursor(fetchone_values=[lead_row(), None, staff])
        app, connection, _, resource_calls = self.build_app(cursor)

        response = app.routes[("POST", "/crm/leads/{lead_id}/approve-worker")](
            10,
            {"role": "мастер"},
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "role": "директор"},
        )

        lookup_sql, lookup_params = next(call for call in cursor.calls if "SELECT * FROM staff" in call[0])
        self.assertIn("company_id=%s", lookup_sql)
        self.assertEqual(lookup_params[0], 4)
        insert_sql, insert_params = next(call for call in cursor.calls if call[0].startswith("INSERT INTO staff"))
        self.assertIn("company_id,company_scope_verified,name", insert_sql)
        self.assertIn("VALUES (%s,TRUE,", insert_sql)
        self.assertEqual(insert_params[0], 4)
        self.assertEqual(resource_calls[0][:2], (4, "update"))
        self.assertEqual(response["staff"]["id"], 81)
        self.assertEqual(connection.commits, 1)

    def test_worker_approval_rejects_project_outside_lead_company(self):
        cursor = FakeCursor(fetchone_values=[lead_row()], fetchall_values=[[]])
        app, connection, _, _ = self.build_app(cursor)

        with self.assertRaises(HTTPException) as raised:
            app.routes[("POST", "/crm/leads/{lead_id}/approve-worker")](
                10,
                {"role": "мастер", "projectName": "Чужой объект"},
                x_company_id="4",
                x_company_mode="company",
                current_user={"id": 9, "role": "директор"},
            )

        self.assertEqual(raised.exception.status_code, 404)
        self.assertFalse(any("INTO staff" in sql for sql, _ in cursor.calls))
        self.assertEqual(connection.rollbacks, 1)

    def test_invite_stores_server_resolved_company_and_account(self):
        invite = {"id": 91, "code": "ABC12345", "company_id": 4, "platform_account_id": 14}
        cursor = FakeCursor(fetchone_values=[lead_row(project_id=None), {"platform_account_id": 14}, invite])
        app, connection, _, resource_calls = self.build_app(cursor)

        response = app.routes[("POST", "/crm/leads/{lead_id}/create-invite")](
            10,
            {"role": "мастер", "companyId": 999},
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "name": "Директор", "role": "директор"},
        )

        sql, params = next(call for call in cursor.calls if call[0].startswith("INSERT INTO invite_codes"))
        self.assertIn("company_id,platform_account_id", sql)
        self.assertEqual(params[-2:], (4, 14))
        self.assertRegex(params[0], r"^[A-F0-9]{20}$")
        self.assertEqual(resource_calls[0][:2], (4, "update"))
        self.assertEqual(response["invite"]["company_id"], 4)
        self.assertEqual(connection.commits, 1)

    def test_invitation_requires_bounded_integer_lifetime(self):
        for days in (0, -1, 91, True, "999"):
            with self.subTest(days=days):
                cursor = FakeCursor(fetchone_values=[lead_row(project_id=None), {"platform_account_id": 14}])
                app, _, _, _ = self.build_app(cursor)
                with self.assertRaises(HTTPException) as error:
                    app.routes[("POST", "/crm/leads/{lead_id}/create-invite")](
                        10, {"role": "мастер", "expiresInDays": days}, x_company_id="4",
                        x_company_mode="company", current_user={"id": 9, "role": "директор"})
                self.assertEqual(error.exception.status_code, 422)
                self.assertFalse(any(sql.startswith("INSERT INTO invite_codes") for sql, _ in cursor.calls))

    def test_invite_rejects_project_outside_lead_company(self):
        cursor = FakeCursor(
            fetchone_values=[lead_row(project_id=None), {"platform_account_id": 14}],
            fetchall_values=[[]],
        )
        app, connection, _, _ = self.build_app(cursor)

        with self.assertRaises(HTTPException) as raised:
            app.routes[("POST", "/crm/leads/{lead_id}/create-invite")](
                10,
                {"role": "мастер", "projectName": "Чужой объект"},
                x_company_id="4",
                x_company_mode="company",
                current_user={"id": 9, "role": "директор"},
            )

        self.assertEqual(raised.exception.status_code, 404)
        self.assertFalse(any(sql.startswith("INSERT INTO invite_codes") for sql, _ in cursor.calls))
        self.assertEqual(connection.rollbacks, 1)

    def test_document_transfer_requires_same_company_project_and_documents(self):
        document = {
            **child_owner_row(31),
            "file_url": "/uploads/contract.pdf",
            "doc_type": "Договор",
            "number": "1",
            "doc_date": None,
            "status": "Загружен",
            "notes": "",
        }
        cursor = FakeCursor(
            fetchone_values=[lead_row(project_id=None), None, {"id": 101}],
            fetchall_values=[[{"id": 21, "name": "Объект", "company_id": 4}], [document]],
        )
        app, connection, _, resource_calls = self.build_app(cursor)

        response = app.routes[("POST", "/crm/leads/{lead_id}/transfer-documents-to-project")](
            10,
            {"projectName": "Объект", "documentIds": [31]},
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "name": "Директор", "role": "директор"},
        )

        project_sql, project_params = next(call for call in cursor.calls if "FROM projects" in call[0])
        self.assertIn("company_id=%s", project_sql)
        self.assertEqual(project_params, (4, "Объект"))
        insert_sql, insert_params = next(call for call in cursor.calls if call[0].startswith("INSERT INTO project_documents"))
        self.assertIn("company_id,project_id,created_by_user_id", insert_sql)
        self.assertEqual(insert_params[-3:], (4,21,9))
        dedup_sql, dedup_params = next(call for call in cursor.calls if call[0].startswith("SELECT id FROM project_documents"))
        self.assertIn("company_id=%s AND project_id=%s", dedup_sql)
        self.assertEqual(dedup_params[:2], (4,21))
        docs_sql, docs_params = next(call for call in cursor.calls if call[0].startswith("SELECT * FROM crm_lead_documents"))
        self.assertIn("company_id=%s", docs_sql)
        self.assertIn("project_id IS NOT DISTINCT FROM %s", docs_sql)
        self.assertEqual(docs_params, (10, 4, None, [31]))
        source_update_sql, source_update_params = next(
            call for call in cursor.calls if call[0].startswith("UPDATE crm_lead_documents SET status='Передан в объект'")
        )
        self.assertIn("company_id=%s", source_update_sql)
        self.assertEqual(source_update_params, (31, 10, 4, None))
        self.assertEqual(resource_calls[0][:2], (4, "update"))
        self.assertEqual(response["created"], [101])
        self.assertEqual(connection.commits, 1)

    def test_document_transfer_rejects_document_outside_exact_lead_owner(self):
        cursor = FakeCursor(
            fetchone_values=[lead_row(project_id=None), {"id": 21, "name": "Объект", "company_id": 4}],
            fetchall_values=[[]],
        )
        app, connection, _, _ = self.build_app(cursor)

        with self.assertRaises(HTTPException) as raised:
            app.routes[("POST", "/crm/leads/{lead_id}/transfer-documents-to-project")](
                10,
                {"projectName": "Объект", "documentIds": [999]},
                x_company_id="4",
                x_company_mode="company",
                current_user={"id": 9, "role": "директор"},
            )

        self.assertEqual(raised.exception.status_code, 404)
        self.assertFalse(any(sql.startswith("INSERT INTO project_documents") for sql, _ in cursor.calls))
        self.assertEqual(connection.rollbacks, 1)

    def test_project_creation_routes_share_one_tenant_safe_handler(self):
        app, _, _, _ = self.build_app(FakeCursor())

        self.assertIs(
            app.routes[("POST", "/crm/leads/{lead_id}/create-project")],
            app.routes[("POST", "/crm-leads/{lead_id}/create-project")],
        )

    def test_refused_lead_cannot_be_converted_even_from_a_stale_board(self):
        lead = dict(lead_row(project_id=None), stage="Отказ")
        cursor = FakeCursor(fetchone_values=[lead])
        app, connection, _, _ = self.build_app(cursor)
        with self.assertRaises(HTTPException) as error:
            app.routes[("POST", "/crm/leads/{lead_id}/create-project")](
                10, {"projectName": "Тест"}, x_company_id="4", x_company_mode="company",
                current_user={"id": 9, "role": "директор"})
        self.assertEqual(error.exception.status_code, 409)
        self.assertIn("отказа", error.exception.detail)
        self.assertFalse(any("INSERT INTO projects" in sql for sql, _ in cursor.calls))
        self.assertEqual(connection.rollbacks, 1)

    def test_project_creation_rejects_foreign_lead_before_insert(self):
        cursor = FakeCursor(fetchone_values=[lead_row(company_id=8, project_id=None)])
        app, connection, _, resource_calls = self.build_app(cursor)

        with self.assertRaises(HTTPException) as raised:
            app.routes[("POST", "/crm/leads/{lead_id}/create-project")](
                10,
                {"projectName": "Чужой объект"},
                x_company_id="4",
                x_company_mode="company",
                current_user={"id": 9, "role": "директор"},
            )

        self.assertEqual(raised.exception.status_code, 404)
        self.assertEqual(resource_calls[0][:2], (8, "create"))
        self.assertFalse(any(sql.startswith("INSERT INTO projects") for sql, _ in cursor.calls))
        self.assertEqual(connection.rollbacks, 1)

    def test_project_creation_reuses_only_project_from_lead_company(self):
        project = {
            "id": 21,
            "company_id": 4,
            "name": "Связанный объект",
            "budget": 0,
            "tasks": [],
        }
        cursor = FakeCursor(fetchone_values=[lead_row(), project])
        app, connection, _, resource_calls = self.build_app(cursor)

        response = app.routes[("POST", "/crm/leads/{lead_id}/create-project")](
            10,
            {},
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "role": "директор"},
        )

        sql, params = next(call for call in cursor.calls if "FROM projects" in call[0])
        self.assertIn("id=%s AND company_id=%s", sql)
        self.assertEqual(params, (21, 4))
        self.assertEqual(resource_calls[0][:2], (4, "create"))
        self.assertTrue(response["alreadyExists"])
        self.assertEqual(response["project"]["id"], 21)
        self.assertFalse(any(call[0].startswith("INSERT INTO projects") for call in cursor.calls))
        self.assertTrue(connection.closed)

    def test_project_creation_persists_lead_company_and_moves_exact_children(self):
        project = {
            "id": 101,
            "company_id": 4,
            "name": "Новый объект",
            "client": "Лид",
            "status": "Планирование",
            "budget": 250000,
            "deadline": "",
            "progress": 0,
            "tasks": [],
            "pricelist_id": None,
            "archived": False,
            "archived_at": None,
        }
        cursor = FakeCursor(
            fetchone_values=[lead_row(project_id=None), None, None, {"max_projects":None,"max_users":None}, None, project],
        )
        app, connection, _, resource_calls = self.build_app(cursor)

        response = app.routes[("POST", "/crm-leads/{lead_id}/create-project")](
            10,
            {"projectName": "Новый объект", "budget": 250000, "companyId": 999},
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "name": "Директор", "role": "директор"},
        )

        insert_sql, insert_params = next(call for call in cursor.calls if call[0].startswith("INSERT INTO projects"))
        self.assertIn("company_id,name", insert_sql)
        self.assertEqual(insert_params[0], 4)
        self.assertNotIn(999, insert_params)
        for table in ("crm_lead_documents", "crm_lead_tasks"):
            sql, params = next(
                call for call in cursor.calls
                if call[0].startswith(f"UPDATE {table} SET project_id=%s")
            )
            self.assertIn("lead_id=%s AND company_id=%s AND project_id IS NOT DISTINCT FROM %s", sql)
            self.assertEqual(params, (101, 10, 4, None))
        lead_sql, lead_params = next(
            call for call in cursor.calls if call[0].startswith("UPDATE crm_leads SET project_id=%s")
        )
        self.assertIn("id=%s AND company_id=%s AND project_id IS NOT DISTINCT FROM %s", lead_sql)
        self.assertEqual(lead_params[-3:], (10, 4, None))
        self.assertEqual(resource_calls[0][:2], (4, "create"))
        self.assertEqual(response["project"]["id"], 101)
        self.assertEqual(connection.commits, 1)

    def test_create_rejects_all_companies_before_insert(self):
        cursor = FakeCursor()
        app, connection, _, _ = self.build_app(
            cursor,
            context={"mode": "all_companies", "companyId": None},
            actors=[
                {"role": "директор", "companyId": 4},
                {"role": "директор", "companyId": 8},
            ],
        )

        with self.assertRaises(HTTPException) as raised:
            app.routes[("POST", "/crm/leads")](
                {"name": "Новый лид"},
                x_company_id=None,
                x_company_mode="all_companies",
                current_user={"id": 9, "role": "директор"},
            )

        self.assertEqual(raised.exception.status_code, 409)
        self.assertFalse(any(sql.startswith("INSERT INTO crm_leads") for sql, _ in cursor.calls))
        self.assertEqual(connection.rollbacks, 1)

    def test_document_inherits_exact_parent_owner(self):
        inserted = {
            "id": 31,
            "company_id": 4,
            "project_id": 21,
            "lead_id": 10,
            "created_at": "2026-07-15",
        }
        cursor = FakeCursor(fetchone_values=[lead_row(), inserted])
        app, connection, _, resource_calls = self.build_app(cursor)

        response = app.routes[("POST", "/crm/leads/{lead_id}/documents")](
            10,
            {"title": "Договор", "companyId": 999},
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "role": "директор"},
        )

        sql, params = next(call for call in cursor.calls if call[0].startswith("INSERT INTO crm_lead_documents"))
        self.assertIn("company_id,project_id,lead_id", sql)
        self.assertEqual(sql.count("%s"), len(params))
        self.assertEqual(params[:3], (4, 21, 10))
        lead_update_sql, lead_update_params = next(
            call for call in cursor.calls if call[0].startswith("UPDATE crm_leads SET document_status")
        )
        self.assertIn("company_id=%s", lead_update_sql)
        self.assertIn("project_id IS NOT DISTINCT FROM %s", lead_update_sql)
        self.assertEqual(lead_update_params, (10, 4, 21))
        self.assertEqual(resource_calls[0][:2], (4, "create"))
        self.assertEqual(response["leadId"], 10)
        self.assertEqual(connection.commits, 1)

    def test_task_inherits_exact_parent_owner(self):
        inserted = {
            "id": 41,
            "company_id": 4,
            "project_id": 21,
            "lead_id": 10,
            "created_at": "2026-07-15",
        }
        cursor = FakeCursor(fetchone_values=[lead_row(), inserted, {"id": 42}])
        app, connection, _, resource_calls = self.build_app(cursor)

        response = app.routes[("POST", "/crm/leads/{lead_id}/tasks")](
            10,
            {"title": "Позвонить", "companyId": 999},
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "role": "директор"},
        )

        sql, params = next(call for call in cursor.calls if call[0].startswith("INSERT INTO crm_lead_tasks"))
        self.assertIn("company_id,project_id,lead_id", sql)
        self.assertEqual(sql.count("%s"), len(params))
        self.assertEqual(params[:3], (4, 21, 10))
        self.assertEqual(resource_calls[0][:2], (4, "create"))
        self.assertEqual(response["leadId"], 10)
        self.assertEqual(connection.commits, 1)

    def test_child_write_rejects_unowned_legacy_lead_and_closes_connection(self):
        cursor = FakeCursor(fetchone_values=[lead_row(company_id=None, project_id=None)])
        app, connection, _, resource_calls = self.build_app(cursor)

        with self.assertRaises(HTTPException) as raised:
            app.routes[("POST", "/crm/leads/{lead_id}/tasks")](
                10,
                {"title": "Позвонить"},
                x_company_id="4",
                x_company_mode="company",
                current_user={"id": 9, "role": "директор"},
            )

        self.assertEqual(raised.exception.status_code, 409)
        self.assertEqual(resource_calls, [])
        self.assertEqual(connection.rollbacks, 1)
        self.assertTrue(connection.closed)

    def test_stage_change_is_written_to_history(self):
        cursor = FakeCursor(fetchone_values=[dict(lead_row(), stage="Квалификация")])
        app, connection, _, _ = self.build_app(cursor)
        app.routes[("PUT", "/crm/leads/{lead_id}")](
            10,
            {"name": "Лид", "stage": "Договор", "responsibleName": "Анна", "nextContactAt": "2026-12-25"},
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "name": "Анна", "role": "менеджер_crm"},
        )
        history_sql, history_params = next(
            call for call in cursor.calls if call[0].startswith("INSERT INTO crm_lead_stage_history")
        )
        self.assertEqual(history_params, (4, 10, "Квалификация", "Договор", "Анна"))
        self.assertEqual(connection.commits, 1)

    def test_repeat_project_handoff_returns_the_same_object(self):
        project = {
            "id": 21, "company_id": 4, "name": "Связанный объект", "budget": 0, "tasks": [],
        }
        cursor = FakeCursor(fetchone_values=[lead_row(), project])
        app, _, _, _ = self.build_app(cursor)
        first = app.routes[("POST", "/crm/leads/{lead_id}/create-project")](
            10, {}, x_company_id="4", x_company_mode="company",
            current_user={"id": 9, "role": "директор"},
        )
        retry_cursor = FakeCursor(fetchone_values=[lead_row(), project])
        retry_app, _, _, _ = self.build_app(retry_cursor)
        second = retry_app.routes[("POST", "/crm/leads/{lead_id}/create-project")](
            10, {}, x_company_id="4", x_company_mode="company",
            current_user={"id": 9, "role": "директор"},
        )
        self.assertTrue(first["alreadyExists"])
        self.assertTrue(second["alreadyExists"])
        self.assertEqual(first["project"]["id"], second["project"]["id"])
        self.assertFalse(any(call[0].startswith("INSERT INTO projects") for call in cursor.calls))
        self.assertFalse(any(call[0].startswith("INSERT INTO projects") for call in retry_cursor.calls))


if __name__ == "__main__":
    unittest.main()
