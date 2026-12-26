import unittest

from fastapi import HTTPException

from backend.features.estimate_changes.routes import register_estimate_changes_module
from backend.features.estimate_changes.service import estimate_change_visibility_filter


class FakeApp:
    def __init__(self):
        self.routes = {}

    def get(self, path):
        return self._route("GET", path)

    def post(self, path):
        return self._route("POST", path)

    def put(self, path):
        return self._route("PUT", path)

    def delete(self, path):
        return self._route("DELETE", path)

    def _route(self, method, path):
        def decorator(handler):
            self.routes[(method, path)] = handler
            return handler

        return decorator


class FakeCursor:
    def __init__(self, rows=()):
        self.rows = list(rows)
        self.calls = []
        self.closed = False

    def execute(self, sql, params=()):
        self.calls.append((" ".join(sql.split()), tuple(params)))

    def fetchall(self):
        return list(self.rows)

    def fetchone(self):
        return {"id": 77}

    def close(self):
        self.closed = True


class FakeConnection:
    def __init__(self, cursor):
        self.cursor_value = cursor
        self.closed = False

    def cursor(self, cursor_factory=None):
        return self.cursor_value

    def commit(self):
        pass

    def rollback(self):
        pass

    def close(self):
        self.closed = True


class EstimateChangeReadRouteTests(unittest.TestCase):
    def _register(self, connection, actors, *, context_error=None):
        app = FakeApp()
        calls = {"context": []}

        def resolve_context(cur, user, requested_company_id, action_mode, **kwargs):
            calls["context"].append((cur, user, requested_company_id, action_mode, kwargs))
            if context_error:
                raise context_error
            return {"mode": kwargs.get("x_company_mode") or "company"}

        register_estimate_changes_module(app, {
            "get_db": lambda: connection,
            "get_current_user": lambda: None,
            "resolve_work_company_context": resolve_context,
            "effective_company_actors": lambda _user, _context: list(actors),
            "require_project_write_actor": lambda company_actors, _roles: list(company_actors)[0],
            "require_project_row_company": lambda _actor, company_id: company_id,
            "resolve_project_parent": lambda _cur, _actor, **_kwargs: {
                "id": 14,
                "companyId": 4,
                "name": "Лицей",
            },
            "require_project_parent_access": lambda _cur, _actor, project, _roles: project,
            "resolve_estimate_parent": lambda _cur, _actor, estimate_id: {
                "id": estimate_id,
                "companyId": 4,
                "projectId": 14,
            },
            "has_package_access": lambda _actor, _package: True,
            "visibility_filter": estimate_change_visibility_filter,
            "project_document_roles": (
                "директор",
                "зам_директора",
                "бухгалтер",
                "прораб",
                "главный_инженер",
                "сметчик",
                "мастер",
                "субподрядчик",
                "бригадир",
                "кладовщик",
                "снабженец",
                "технадзор",
                "заказчик",
                "стройконтроль",
            ),
            "journal_write_roles": ("директор", "прораб", "мастер"),
            "project_write_roles": ("директор", "зам_директора", "прораб", "главный_инженер", "сметчик"),
            "full_view_roles": ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик"),
            "package_limit_roles": ("прораб", "мастер", "субподрядчик", "бригадир"),
            "package_unrestricted_roles": ("прораб",),
            "customer_roles": ("заказчик",),
            "customer_statuses": (
                "Ожидает согласования",
                "Утверждено",
                "Утверждено отдельной допработой",
                "Включено в новую смету",
            ),
            "worker_execution_roles": ("мастер", "субподрядчик", "бригадир"),
            "approved_statuses": ("Утверждено", "Утверждено отдельной допработой"),
            "leadership_roles": ("директор", "зам_директора"),
            "estimate_write_roles": ("директор", "зам_директора", "прораб", "главный_инженер", "сметчик"),
            "ensure_active_estimate_snapshot": lambda *_args, **_kwargs: None,
            "log_audit": lambda **_kwargs: None,
        })
        calls["ai_handler"] = app.routes[("POST", "/unexpected-works/{id}/ai-estimate")]
        calls["limit_handler"] = app.routes[("GET", "/unexpected-works/limit-check")]
        return app.routes[("GET", "/unexpected-works")], calls

    @staticmethod
    def _row(company_id, row_id, price=250, total=500):
        return {
            "id": row_id,
            "project_name": "Лицей",
            "description": "Дополнительная работа",
            "unit": "шт",
            "quantity": 2,
            "price": price,
            "total": total,
            "added_by": "Иванов",
            "added_by_role": "мастер",
            "status": "Ожидает согласования",
            "approved_by": "",
            "approved_at": None,
            "notes": "",
            "photo_url": "",
            "change_type": "Работа вне сметы",
            "estimate_id": None,
            "section_name": "Основная",
            "estimate_item_name": "",
            "base_quantity": 0,
            "new_required_quantity": 2,
            "delta_quantity": 2,
            "included_in_estimate_id": None,
            "reason": "",
            "company_id": company_id,
        }

    def test_selected_company_read_uses_only_stored_owner_join(self):
        cursor = FakeCursor(rows=[self._row(4, 11)])
        connection = FakeConnection(cursor)
        handler, calls = self._register(connection, [{"companyId": 4, "role": "директор"}])

        response = handler(
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "role": "account_owner"},
        )

        self.assertEqual(calls["context"][0][3], "read")
        self.assertEqual(calls["context"][0][4], {
            "x_company_id": "4",
            "x_company_mode": "company",
        })
        sql, params = cursor.calls[0]
        self.assertIn("JOIN projects p ON p.id=uw.project_id AND p.company_id=uw.company_id", sql)
        self.assertNotIn("uw.project_name = ANY", sql)
        self.assertNotIn("uw.company_id IS NULL", sql)
        self.assertIn("ORDER BY uw.id DESC", sql)
        self.assertEqual(params, (4,))
        self.assertEqual(response[0]["id"], 11)
        self.assertEqual(response[0]["projectName"], "Лицей")
        self.assertEqual(response[0]["price"], 250.0)
        self.assertEqual(set(response[0]), {
            "id", "companyId", "projectId", "projectName", "description", "unit", "quantity", "price", "total",
            "addedBy", "addedByRole", "agreementNumber", "status", "approvedBy", "approvedAt", "siteConfirmed", "notes",
            "photoUrl", "changeType", "estimateId", "sectionName", "estimateItemName",
            "baseQuantity", "newRequiredQuantity", "deltaQuantity", "includedInEstimateId",
            "reason",
        })
        self.assertTrue(cursor.closed)
        self.assertTrue(connection.closed)

    def test_all_companies_masks_money_by_effective_row_role(self):
        cursor = FakeCursor(rows=[self._row(4, 11), self._row(8, 12)])
        connection = FakeConnection(cursor)
        handler, _calls = self._register(connection, [
            {"companyId": 4, "role": "директор"},
            {
                "companyId": 8,
                "role": "мастер",
                "assignedProjects": ["Лицей"],
                "assignedPackages": ["Основная"],
            },
        ])

        response = handler(
            x_company_id=None,
            x_company_mode="all_companies",
            current_user={"id": 9, "role": "директор"},
        )

        by_id = {row["id"]: row for row in response}
        self.assertEqual(by_id[11]["price"], 250.0)
        self.assertEqual(by_id[11]["total"], 500.0)
        self.assertEqual(by_id[12]["price"], 0)
        self.assertEqual(by_id[12]["total"], 0)
        self.assertEqual(cursor.calls[0][1], (4, 8, ["Лицей"], ["Лицей"], ["Основная"]))

    def test_row_without_effective_company_actor_is_not_returned(self):
        cursor = FakeCursor(rows=[self._row(99, 77)])
        connection = FakeConnection(cursor)
        handler, _calls = self._register(connection, [{"companyId": 4, "role": "директор"}])

        response = handler(
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "role": "директор"},
        )

        self.assertEqual(response, [])

    def test_mixed_director_customer_read_keeps_only_internal_company_rows(self):
        cursor = FakeCursor(rows=[self._row(4, 11), self._row(8, 12)])
        handler, _calls = self._register(FakeConnection(cursor), [
            {'companyId': 4, 'role': 'директор'},
            {'companyId': 8, 'role': 'заказчик', 'assignedProjects': ['Лицей']},
        ])
        response = handler(x_company_id=None, x_company_mode='all_companies',
                           current_user={'id': 9, 'role': 'account_owner'})
        self.assertEqual([row['id'] for row in response], [11])
        self.assertIn('uw.company_id=ANY(%s)', cursor.calls[0][0])
        self.assertEqual(cursor.calls[0][1][-1], [4])

    def test_non_document_membership_fails_closed(self):
        cursor = FakeCursor()
        connection = FakeConnection(cursor)
        handler, _calls = self._register(connection, [{
            "companyId": 4,
            "role": "поставщик",
            "assignedProjects": ["Лицей"],
        }])

        response = handler(
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 14, "role": "поставщик"},
        )

        self.assertEqual(response, [])
        self.assertIn("WHERE FALSE", cursor.calls[0][0])
        self.assertEqual(cursor.calls[0][1], ())

    def test_unavailable_company_rejection_closes_connection(self):
        cursor = FakeCursor()
        connection = FakeConnection(cursor)
        handler, _calls = self._register(
            connection,
            [],
            context_error=HTTPException(status_code=403, detail="Нет доступа к выбранной компании"),
        )

        with self.assertRaises(HTTPException) as raised:
            handler(
                x_company_id="99",
                x_company_mode="company",
                current_user={"id": 9, "role": "account_owner"},
            )

        self.assertEqual(raised.exception.status_code, 403)
        self.assertEqual(cursor.calls, [])
        self.assertTrue(cursor.closed)
        self.assertTrue(connection.closed)

    def test_ai_direct_id_uses_stored_owner_scope_before_ai_call(self):
        class MissingCursor(FakeCursor):
            def fetchone(self):
                return None

        cursor = MissingCursor()
        connection = FakeConnection(cursor)
        _list_handler, calls = self._register(
            connection,
            [{"companyId": 4, "role": "директор"}],
        )

        with self.assertRaises(HTTPException) as raised:
            calls["ai_handler"](
                id=901,
                x_company_id="4",
                x_company_mode="company",
                current_user={"id": 9, "role": "account_owner"},
            )

        self.assertEqual(raised.exception.status_code, 404)
        sql, params = cursor.calls[0]
        self.assertIn("uw.id=%s", sql)
        self.assertIn("JOIN projects p ON p.id=uw.project_id AND p.company_id=uw.company_id", sql)
        self.assertNotIn("project_name", sql)
        self.assertEqual(params, (901, 4))
        self.assertTrue(cursor.closed)
        self.assertTrue(connection.closed)

    def test_limit_check_rejects_all_companies_before_data_query(self):
        cursor = FakeCursor()
        connection = FakeConnection(cursor)
        _list_handler, calls = self._register(
            connection,
            [
                {"companyId": 4, "role": "директор"},
                {"companyId": 8, "role": "директор"},
            ],
        )

        with self.assertRaises(HTTPException) as raised:
            calls["limit_handler"](
                project_name="Лицей",
                x_company_id=None,
                x_company_mode="all_companies",
                current_user={"id": 9, "role": "account_owner"},
            )

        self.assertEqual(raised.exception.status_code, 409)
        self.assertEqual(cursor.calls, [])

    def test_limit_check_aggregates_only_verified_company_and_project(self):
        class SequenceCursor(FakeCursor):
            def __init__(self):
                super().__init__()
                self.responses = iter([
                    {"budget": 10000},
                    {"total": 1200},
                    {"total": 300},
                ])

            def fetchone(self):
                return next(self.responses)

        cursor = SequenceCursor()
        connection = FakeConnection(cursor)
        _list_handler, calls = self._register(
            connection,
            [{"companyId": 4, "role": "директор"}],
        )

        response = calls["limit_handler"](
            project_name="Лицей",
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 9, "role": "account_owner"},
        )

        self.assertEqual(response["projectName"], "Лицей")
        self.assertEqual(response["approvedSum"], 1200.0)
        self.assertEqual(response["pendingSum"], 300.0)
        self.assertEqual(response["percentOfBudget"], 12.0)
        self.assertTrue(response["overLimit"])
        budget_sql, budget_params = cursor.calls[0]
        approved_sql, approved_params = cursor.calls[1]
        pending_sql, pending_params = cursor.calls[2]
        self.assertIn("WHERE id=%s AND company_id=%s", budget_sql)
        self.assertEqual(budget_params, (14, 4))
        self.assertIn("company_id=%s AND project_id=%s", approved_sql)
        self.assertIn("company_id=%s AND project_id=%s", pending_sql)
        self.assertNotIn("project_name", approved_sql)
        self.assertNotIn("project_name", pending_sql)
        self.assertEqual(approved_params[:2], (4, 14))
        self.assertEqual(pending_params[:2], (4, 14))


if __name__ == "__main__":
    unittest.main()
