import json
import unittest

from fastapi import HTTPException

from backend.features.brigade_lineage.snapshot_service import EstimateSnapshotLineage
from backend.features.work_assignment.routes import register_work_assignment_module


class FakeApp:
    def __init__(self):
        self.routes = {}

    def post(self, path):
        def decorator(handler):
            self.routes[path] = handler
            return handler

        return decorator


class FakeCursor:
    def __init__(self, existing_contract_id=None, existing_item=None):
        self.calls = []
        self.result = None
        self.rows = []
        self.closed = False
        self.existing_contract_id = existing_contract_id
        self.existing_item = existing_item

    def execute(self, sql, params=()):
        self.calls.append((sql, params))
        normalized = " ".join(sql.split())
        self.rows = []
        if "FROM estimates WHERE id=%s AND company_id=%s" in normalized:
            sections = [{
                "name": "Отделка",
                "items": [{
                    "name": "Штукатурка",
                    "unit": "м2",
                    "quantity": 12,
                    "priceWork": 1000,
                    "estimateItemKey": "work-1",
                }, {
                    "name": "Грунтовка",
                    "unit": "м2",
                    "quantity": 12,
                    "priceWork": 200,
                    "estimateItemKey": "work-2",
                }],
            }]
            self.result = (9, "Смета", 19, "Лицей", "Отделка", json.dumps(sections), "Активная")
        elif normalized.startswith("SELECT id FROM brigade_contracts"):
            self.result = None
            self.rows = [(self.existing_contract_id,)] if self.existing_contract_id else []
        elif normalized.startswith("UPDATE brigade_contracts SET brigade_name"):
            self.result = (self.existing_contract_id,) if self.existing_contract_id else None
        elif "INSERT INTO brigade_contracts" in normalized:
            self.result = (77,)
        elif "source_estimate_version_id=ANY(%s)" in normalized:
            self.rows = [self.existing_item + (71, 0, 0, "work-1")] if self.existing_item else []
        elif normalized.startswith("SELECT id") and "FROM brigade_contract_items" in normalized:
            self.result = self.existing_item
        elif "INSERT INTO brigade_contract_items" in normalized:
            self.result = (88,)
        else:
            self.result = None

    def fetchone(self):
        return self.result

    def fetchall(self):
        return list(self.rows)

    def close(self):
        self.closed = True


class FakeConnection:
    def __init__(self, existing_contract_id=None, existing_item=None):
        self.autocommit = True
        self.cursor_value = FakeCursor(
            existing_contract_id=existing_contract_id,
            existing_item=existing_item,
        )
        self.committed = False
        self.rolled_back = False
        self.closed = False

    def cursor(self):
        return self.cursor_value

    def commit(self):
        self.committed = True

    def rollback(self):
        self.rolled_back = True

    def close(self):
        self.closed = True


class WorkAssignmentTenantRouteTests(unittest.TestCase):
    def _register(self, connection, *, resolver=None, lineage_version_id=71):
        app = FakeApp()
        resolver_calls = []
        contractor_calls = []
        grant_calls = []
        lineage_calls = []

        def resolve_estimate_mutation_actor(conn, user, estimate_id, roles, **headers):
            resolver_calls.append((conn, user, estimate_id, roles, headers))
            if resolver:
                return resolver(conn, user, estimate_id, roles, **headers)
            return (
                {"id": user["id"], "role": "директор", "companyId": 4, "company_id": 4},
                {
                    "id": estimate_id,
                    "companyId": 4,
                    "projectId": 19,
                    "projectName": "Лицей",
                    "workPackage": "Отделка",
                },
            )

        def resolve_contractor(cur, company_id, contractor_id, contractor_name):
            contractor_calls.append((company_id, contractor_id, contractor_name))
            return 41

        def grant_scope(cur, company_id, user_id, project_name, work_package, **roles):
            grant_calls.append((company_id, user_id, project_name, work_package, roles))

        def resolve_lineages(cur, **kwargs):
            lineage_calls.append((cur, kwargs))
            sections = [{
                "name": "Отделка",
                "items": [{
                    "name": "Штукатурка",
                    "unit": "м2",
                    "quantity": 12,
                    "priceWork": 1000,
                    "estimateItemKey": "work-1",
                }, {
                    "name": "Грунтовка",
                    "unit": "м2",
                    "quantity": 12,
                    "priceWork": 200,
                    "estimateItemKey": "work-2",
                }],
            }]
            result = []
            for coordinate in kwargs["coordinates"]:
                item = sections[coordinate.section_index]["items"][coordinate.item_index]
                if coordinate.expected_item_key != item["estimateItemKey"]:
                    raise ValueError("source_item_key_mismatch")
                result.append(EstimateSnapshotLineage(
                    source_type="estimate",
                    source_estimate_version_id=lineage_version_id,
                    source_section_index=coordinate.section_index,
                    source_item_index=coordinate.item_index,
                    source_item_key=coordinate.expected_item_key,
                    sections_sha256="a" * 64,
                    section=sections[coordinate.section_index],
                    item=item,
                    snapshot_created=True,
                ))
            return result

        register_work_assignment_module(app, {
            "get_db": lambda: connection,
            "get_current_user": lambda: None,
            "resolve_estimate_mutation_actor": resolve_estimate_mutation_actor,
            "resolve_brigade_contractor_user": resolve_contractor,
            "grant_brigade_contractor_scope": grant_scope,
            "ensure_estimate_snapshot_lineages": resolve_lineages,
            "assign_roles": ("директор", "зам_директора"),
            "project_scoped_roles": ("мастер", "бригадир"),
            "package_required_roles": ("мастер", "бригадир"),
            "log_audit": lambda *args: None,
        })
        return (
            app.routes["/estimates/{estimate_id}/work-assignment"],
            resolver_calls,
            contractor_calls,
            grant_calls,
            lineage_calls,
        )

    def test_foreman_cannot_probe_estimate_by_choosing_coefficient(self):
        def resolver(*args, **kwargs):
            return (dict(id=5, role='прораб',companyId=4),
                    dict(companyId=4,projectId=19,projectName='Лицей',workPackage='Отделка'))
        connection = FakeConnection()
        handler, *_ = self._register(connection, resolver=resolver)
        with self.assertRaises(HTTPException) as failed:
            handler(9, dict(assignee=dict(contractorId=41,brigadeName="Иван Иванов"),
                coefficient=1, items=[dict(sectionIndex=0,itemIndex=0,estimateItemKey="work-1")]),
                x_company_id="4",x_company_mode="company",current_user={"id":5,"role":"директор"})
        self.assertEqual(failed.exception.status_code,403)
        self.assertFalse(connection.committed)

    def test_assignment_uses_estimate_company_for_contract_and_contractor(self):
        connection = FakeConnection()
        handler, resolver_calls, contractor_calls, grant_calls, lineage_calls = self._register(connection)
        payload = {
            "assignee": {
                "contractorId": 41,
                "brigadeName": "Иван Иванов",
                "contractorType": "Мастер",
            },
            "priceMode": "coefficient",
            "coefficient": 0.6,
            "items": [{"sectionIndex": 0, "itemIndex": 0, "estimateItemKey": "work-1"}],
        }

        response = handler(
            9,
            payload,
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 5, "role": "account_owner"},
        )

        self.assertTrue(connection.committed)
        self.assertTrue(connection.closed)
        self.assertEqual(response["companyId"], 4)
        self.assertEqual(response["projectId"], 19)
        self.assertEqual(resolver_calls[0][4], {"x_company_id": "4", "x_company_mode": "company"})
        self.assertEqual(contractor_calls, [(4, 41, "Иван Иванов")])
        self.assertEqual(grant_calls[0][:4], (4, 41, "Лицей", "Отделка"))
        self.assertEqual(lineage_calls[0][1]["estimate_id"], 9)
        self.assertEqual(lineage_calls[0][1]["company_id"], 4)
        self.assertEqual(lineage_calls[0][1]["project_id"], 19)

        lookup_sql, lookup_params = next(
            call for call in connection.cursor_value.calls
            if "SELECT id FROM brigade_contracts" in call[0]
        )
        self.assertIn("company_id=%s", lookup_sql)
        self.assertIn("project_id=%s", lookup_sql)
        self.assertEqual(lookup_params[:2], (4, 19))
        self.assertIn(
            ("SELECT pg_advisory_xact_lock(%s,%s)", (4, 19)),
            connection.cursor_value.calls,
        )

        insert_sql, insert_params = next(
            call for call in connection.cursor_value.calls
            if "INSERT INTO brigade_contracts" in call[0]
        )
        self.assertIn("company_id, project_id", insert_sql)
        self.assertEqual(insert_params[:3], (4, 19, "Лицей"))

        item_sql, item_params = next(
            call for call in connection.cursor_value.calls
            if "INSERT INTO brigade_contract_items" in call[0]
        )
        self.assertIn("source_type", item_sql)
        self.assertEqual(item_params[10:], ("estimate", 71, 0, 0, "work-1"))

    def test_unresolved_executor_is_not_saved(self):
        connection = FakeConnection()
        app = FakeApp()

        def resolve_estimate_mutation_actor(conn, user, estimate_id, roles, **headers):
            return (
                {"id": user["id"], "role": "директор", "companyId": 4, "company_id": 4},
                {"id": estimate_id, "companyId": 4, "projectId": 19, "projectName": "Лицей", "workPackage": "Отделка"},
            )

        register_work_assignment_module(app, {
            "get_db": lambda: connection,
            "get_current_user": lambda: None,
            "resolve_estimate_mutation_actor": resolve_estimate_mutation_actor,
            "resolve_brigade_contractor_user": lambda *args, **kwargs: None,
            "grant_brigade_contractor_scope": lambda *args, **kwargs: None,
            "ensure_estimate_snapshot_lineages": lambda *args, **kwargs: [],
            "assign_roles": ("директор",),
            "project_scoped_roles": ("мастер",),
            "package_required_roles": ("мастер",),
        })
        handler = app.routes["/estimates/{estimate_id}/work-assignment"]
        with self.assertRaises(HTTPException) as raised:
            handler(9, {
                "assignee": {"contractorId": 41, "brigadeName": "Иван Иванов", "contractorRef": {"type": "user", "id": 41}},
                "items": [{"sectionIndex": 0, "itemIndex": 0, "estimateItemKey": "work-1"}],
            }, x_company_id="4", x_company_mode="company", current_user={"id": 5, "role": "директор"})
        self.assertEqual(raised.exception.status_code, 400)
        self.assertIn("не увидит задание", raised.exception.detail)
        self.assertFalse(connection.committed)
        self.assertTrue(connection.rolled_back)
        self.assertFalse(any("INSERT INTO brigade_contracts" in call[0] for call in connection.cursor_value.calls))

    def test_resolver_rejection_rolls_back_and_closes_connection(self):
        connection = FakeConnection()

        def reject(*_args, **_kwargs):
            raise HTTPException(status_code=400, detail="Для изменения данных выберите конкретную компанию")

        handler, _resolver_calls, _contractor_calls, _grant_calls, _lineage_calls = self._register(
            connection,
            resolver=reject,
        )

        with self.assertRaises(HTTPException) as raised:
            handler(
                9,
                {"assignee": {"brigadeName": "Бригада"}, "items": [{"sectionIndex": 0, "itemIndex": 0}]},
                x_company_mode="all_companies",
                current_user={"id": 5, "role": "account_owner"},
            )

        self.assertEqual(raised.exception.status_code, 400)
        self.assertTrue(connection.rolled_back)
        self.assertTrue(connection.closed)

    def test_existing_contract_update_keeps_company_and_project_guards(self):
        connection = FakeConnection(existing_contract_id=77)
        handler, _resolver_calls, _contractor_calls, _grant_calls, _lineage_calls = self._register(connection)

        response = handler(
            9,
            {
                "assignee": {"contractorId": 41, "brigadeName": "Иван Иванов"},
                "items": [{"sectionIndex": 0, "itemIndex": 0, "estimateItemKey": "work-1"}],
            },
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 5, "role": "директор"},
        )

        self.assertFalse(response["createdContract"])
        update_sql, update_params = next(
            call for call in connection.cursor_value.calls
            if "UPDATE brigade_contracts" in call[0] and "SET brigade_name" in call[0]
        )
        self.assertIn("id=%s AND company_id=%s AND project_id=%s", update_sql)
        self.assertEqual(update_params[-3:], (77, 4, 19))
        self.assertFalse(any("INSERT INTO brigade_contracts" in call[0] for call in connection.cursor_value.calls))

    def test_assignment_accepts_manual_override_for_one_coefficient_row(self):
        connection = FakeConnection()
        handler, _resolver_calls, _contractor_calls, _grant_calls, _lineage_calls = self._register(connection)

        response = handler(
            9,
            {
                "assignee": {"contractorId": 41, "brigadeName": "Иван Иванов"},
                "priceMode": "coefficient",
                "coefficient": 0.4,
                "items": [
                    {
                        "sectionIndex": 0,
                        "itemIndex": 0,
                        "estimateItemKey": "work-1",
                        "priceMode": "manual",
                        "manualPrice": 700,
                    },
                    {
                        "sectionIndex": 0,
                        "itemIndex": 1,
                        "estimateItemKey": "work-2",
                        "priceMode": "coefficient",
                    },
                ],
            },
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 5, "role": "директор"},
        )

        inserted_items = [
            params for sql, params in connection.cursor_value.calls
            if "INSERT INTO brigade_contract_items" in sql
        ]
        self.assertEqual(response["inserted"], 2)
        self.assertEqual([params[8] for params in inserted_items], [700, 80.0])

    def test_exact_repeat_reuses_row_without_overwriting_issued_values(self):
        existing = (88, "Отделка", "Штукатурка", "м2", 7.5, 1000, 777, "work-1")
        connection = FakeConnection(existing_contract_id=77, existing_item=existing)
        handler, *_ = self._register(connection)

        response = handler(
            9,
            {
                "assignee": {"contractorId": 41, "brigadeName": "Иван Иванов"},
                "priceMode": "coefficient",
                "coefficient": 0.1,
                "items": [{"sectionIndex": 0, "itemIndex": 0, "estimateItemKey": "work-1"}],
            },
            x_company_id="4",
            x_company_mode="company",
            current_user={"id": 5, "role": "директор"},
        )

        self.assertEqual(response["inserted"], 0)
        self.assertEqual(response["updated"], 0)
        self.assertEqual(response["reused"], 1)
        self.assertEqual(response["items"][0]["quantity"], 7.5)
        self.assertEqual(response["items"][0]["priceBrigade"], 777)
        self.assertFalse(any(
            "UPDATE brigade_contract_items" in sql
            for sql, _params in connection.cursor_value.calls
        ))

    def test_mismatched_exact_key_stops_before_contract_write(self):
        connection = FakeConnection()
        handler, *_ = self._register(connection)

        with self.assertRaises(HTTPException) as raised:
            handler(
                9,
                {
                    "assignee": {"brigadeName": "Бригада"},
                    "items": [{"sectionIndex": 0, "itemIndex": 0, "estimateItemKey": "wrong"}],
                },
                x_company_id="4",
                x_company_mode="company",
                current_user={"id": 5, "role": "директор"},
            )

        self.assertEqual(raised.exception.status_code, 400)
        self.assertTrue(connection.rolled_back)
        self.assertFalse(any(
            "INSERT INTO brigade_contracts" in sql
            for sql, _params in connection.cursor_value.calls
        ))

    def test_non_finite_coefficient_is_rejected_before_database_write(self):
        connection = FakeConnection()
        handler, _resolver_calls, _contractor_calls, _grant_calls, _lineage_calls = self._register(connection)

        with self.assertRaises(HTTPException) as raised:
            handler(
                9,
                {
                    "assignee": {"brigadeName": "Бригада"},
                    "priceMode": "coefficient",
                    "coefficient": "NaN",
                    "items": [{"sectionIndex": 0, "itemIndex": 0}],
                },
                x_company_id="4",
                x_company_mode="company",
                current_user={"id": 5, "role": "директор"},
            )

        self.assertEqual(raised.exception.status_code, 400)
        self.assertFalse(connection.committed)

    def test_zero_coefficient_is_rejected_instead_of_using_default(self):
        connection = FakeConnection()
        handler, _resolver_calls, _contractor_calls, _grant_calls, _lineage_calls = self._register(connection)

        with self.assertRaises(HTTPException) as raised:
            handler(
                9,
                {
                    "assignee": {"brigadeName": "Бригада"},
                    "priceMode": "coefficient",
                    "coefficient": 0,
                    "items": [{"sectionIndex": 0, "itemIndex": 0}],
                },
                x_company_id="4",
                x_company_mode="company",
                current_user={"id": 5, "role": "директор"},
            )

        self.assertEqual(raised.exception.status_code, 400)
        self.assertFalse(connection.committed)

    def test_zero_item_coefficient_does_not_fall_back_to_request_coefficient(self):
        connection = FakeConnection()
        handler, _resolver_calls, _contractor_calls, _grant_calls, _lineage_calls = self._register(connection)

        with self.assertRaises(HTTPException) as raised:
            handler(
                9,
                {
                    "assignee": {"brigadeName": "Бригада"},
                    "priceMode": "coefficient",
                    "coefficient": 0.6,
                    "items": [{"sectionIndex": 0, "itemIndex": 0, "estimateItemKey": "work-1", "coefficient": 0}],
                },
                x_company_id="4",
                x_company_mode="company",
                current_user={"id": 5, "role": "директор"},
            )

        self.assertEqual(raised.exception.status_code, 400)
        self.assertTrue(connection.rolled_back)

    def test_text_brigade_returns_the_request_receipt_and_a_retry_does_not_write(self):
        from uuid import uuid4
        from backend.features.contractor_identity.manual import command_evidence

        request_id = str(uuid4())
        payload = {
            "assignee": {"contractorId": None, "brigadeName": "Иван Иванов",
                "contractorRef": {"type": "manual", "requestId": request_id}},
            "priceMode": "coefficient", "coefficient": 0.6,
            "items": [{"sectionIndex": 0, "itemIndex": 0, "estimateItemKey": "work-1"}],
        }
        evidence = command_evidence(payload["assignee"]["contractorRef"], company_id=4, project_id=19,
            actor_id=5, command="estimate_assignment:9", payload=payload)

        class PerformerCursor(FakeCursor):
            def __init__(self, matches, receipt=None):
                super().__init__()
                self.matches = matches
                self.receipt = receipt

            def execute(self, sql, params=()):
                super().execute(sql, params)
                normalized = " ".join(sql.split())
                if "FROM linked_assignment_commands" in normalized and "INSERT" not in normalized:
                    self.result = self.receipt
                elif normalized.startswith("SELECT brigade_name FROM brigade_contracts"):
                    self.result = ("Иван Иванов",)
                elif "SELECT COUNT(*) FROM brigade_contract_items" in normalized:
                    self.result = (1,)
                elif "LOWER(TRIM(COALESCE(u.name" in normalized:
                    self.rows = list(self.matches)
                elif "FOR UPDATE OF m" in normalized:
                    self.rows = list(self.matches)

        def lineage_result(kwargs):
            sections = [{"name": "Отделка", "items": [{
                "name": "Штукатурка", "unit": "м2", "quantity": 12, "priceWork": 1000, "estimateItemKey": "work-1",
            }]}]
            result = []
            for coordinate in kwargs["coordinates"]:
                item = sections[coordinate.section_index]["items"][coordinate.item_index]
                result.append(EstimateSnapshotLineage(
                    source_type="estimate", source_estimate_version_id=71,
                    source_section_index=coordinate.section_index, source_item_index=coordinate.item_index,
                    source_item_key=coordinate.expected_item_key, sections_sha256="a" * 64,
                    section=sections[coordinate.section_index], item=item, snapshot_created=True,
                ))
            return result

        def register(cursor):
            app = FakeApp()
            connection = FakeConnection()
            connection.cursor_value = cursor
            lineage_calls = []

            def resolve_actor(conn, user, estimate_id, roles, **headers):
                return (
                    {"id": user["id"], "role": "директор", "companyId": 4, "company_id": 4},
                    {"id": estimate_id, "companyId": 4, "projectId": 19, "projectName": "Лицей", "workPackage": "Отделка"},
                )

            register_work_assignment_module(app, {
                "get_db": lambda: connection,
                "get_current_user": lambda: None,
                "resolve_estimate_mutation_actor": resolve_actor,
                "resolve_brigade_contractor_user": lambda *args, **kwargs: 41,
                "grant_brigade_contractor_scope": lambda *args, **kwargs: None,
                "ensure_estimate_snapshot_lineages": lambda cur, **kwargs: lineage_calls.append(kwargs) or lineage_result(kwargs),
                "assign_roles": ("директор",),
                "project_scoped_roles": ("мастер",),
                "package_required_roles": ("мастер",),
            })
            return app.routes["/estimates/{estimate_id}/work-assignment"], connection, lineage_calls

        handler, connection, _lineage_calls = register(PerformerCursor([(41,)]))
        response = handler(9, payload, x_company_id="4", x_company_mode="company",
            current_user={"id": 5, "role": "директор"})
        self.assertEqual(response["manualRequestId"], request_id)
        self.assertEqual(response["contractorId"], 41)
        self.assertTrue(connection.committed)
        self.assertTrue(any("INSERT INTO linked_assignment_commands" in sql for sql, _params in connection.cursor_value.calls))
        self.assertFalse(any("INSERT" in sql and "manual_brigade_contract_origins" in sql
            for sql, _params in connection.cursor_value.calls))

        retry_cursor = PerformerCursor([], (77, evidence[1], 19, "Отделка", 41, "Черновик", 41))
        retry, retry_connection, retry_lineages = register(retry_cursor)
        retried = retry(9, payload, x_company_id="4", x_company_mode="company",
            current_user={"id": 5, "role": "директор"})
        self.assertEqual((retried["contractId"], retried["manualRequestId"], retried["reused"], retried["inserted"]),
            (77, request_id, 1, 0))
        self.assertFalse(retry_connection.committed)
        self.assertEqual(retry_lineages, [])
        self.assertFalse(any("INSERT INTO" in sql for sql, _params in retry_connection.cursor_value.calls))


if __name__ == "__main__":
    unittest.main()
