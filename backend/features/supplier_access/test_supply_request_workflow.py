import ast
import json
import unittest
from pathlib import Path

from backend.features.supplier_access.supply_request_workflow import (
    SUPPLIER_REQUEST_VISIBILITY_SQL,
    SupplyRequestWorkflowViolation,
    sanitize_supplier_request_response,
    supplier_request_visibility_params,
    validate_rfq_dispatch_role,
    validate_supply_request_transition,
)


class SupplyRequestTransitionPolicyTests(unittest.TestCase):
    def test_foreman_keeps_quantities_without_customer_sums(self):
        from unittest.mock import patch
        from backend.features.supply_requests import estimate_control as control
        quantities = {"plannedQty": 9, "remainingQty": 4}
        items = [{"estimateControl": {**quantities, "plannedSum": 52, "plannedWorkSum": 91}}]
        row = {"itemsJson": json.dumps(items)}
        with patch.multiple(control, WORKER_EXECUTION_ROLES=("мастер",), _json_list_or_empty=json.loads):
            limited = control._supply_response_for_role(row, {"role": "прораб"})
            full = control._supply_response_for_role(row, {"role": "директор"})
        self.assertEqual(json.loads(limited["itemsJson"]), [{"estimateControl": quantities}])
        self.assertEqual(json.loads(full["itemsJson"]), items)

    def test_single_confirmation_for_each_authorized_role(self):
        for action in ("confirm_prorab","approve_director"):
            for role in ("директор","зам_директора","прораб","снабженец","главный_инженер"):
                for status in ("Новая","Подтверждена прорабом"):
                    with self.subTest(action=action,role=role,status=status):
                        validate_supply_request_transition(action=action,role=role,current_status=status)
                for status in ("Утверждена","Отклонена","КП запрошены","Отменена"):
                    with self.assertRaises(SupplyRequestWorkflowViolation) as err:
                        validate_supply_request_transition(action=action,role=role,current_status=status)
                    self.assertEqual(err.exception.status_code,409)
            for role in ("мастер","кладовщик","поставщик","бухгалтер","бригадир","заказчик"):
                with self.assertRaises(SupplyRequestWorkflowViolation) as err:
                    validate_supply_request_transition(action=action,role=role,current_status="Новая")
                self.assertEqual(err.exception.status_code,403)

    def test_only_leadership_or_supply_can_dispatch_rfq(self):
        for role in (
            "директор",
            "зам_директора",
            "снабженец",
        ):
            validate_rfq_dispatch_role(role)

        for role in (
            "прораб",
            "кладовщик",
            "бухгалтер",
            "мастер",
            "поставщик",
        ):
            with self.subTest(role=role):
                with self.assertRaises(
                    SupplyRequestWorkflowViolation
                ) as raised:
                    validate_rfq_dispatch_role(role)
                self.assertEqual(
                    raised.exception.status_code,
                    403,
                )


class SupplierRequestDisclosureTests(unittest.TestCase):
    def test_supplier_receives_only_safe_request_fields(self):
        row = {
            "id": 81,
            "materialName": "Труба PP-R PN20",
            "quantity": 100,
            "unit": "м",
            "project": "Объект №7",
            "deliveryWarehouseTarget": "main",
            "companyId": 17,
            "workPackage": "Водоснабжение",
            "date": "2026-09-03",
            "status": "КП запрошены",
            "urgency": "Обычная",
            "category": "Сантехника",
            "createdAt": "2026-09-03T10:00:00",
            "notes": "Внутренний комментарий",
            "createdBy": "Мастер Иванов",
            "selectedSuppliers": [4, 9],
            "requestedByRole": "мастер",
            "requestedById": 501,
            "prorabId": 601,
            "prorabName": "Прораб Петров",
            "prorabConfirmedAt": "2026-09-03T11:00:00",
            "directorId": 701,
            "directorName": "Директор Сидоров",
            "directorApprovedAt": "2026-09-03T12:00:00",
            "rejectReason": "Не показывать",
            "itemsJson": json.dumps(
                [{
                    "materialName": "Труба PP-R PN20",
                    "quantity": 100,
                    "unit": "м",
                    "workPackage": "Водоснабжение",
                    "characteristics": {
                        "diameter": "20 мм",
                        "pressureClass": "PN20",
                        "companyId": 17,
                    },
                    "estimateControl": {
                        "plannedSum": 120000,
                    },
                    "estimateLineage": {
                        "estimateId": 44,
                    },
                    "plannedSum": 120000,
                    "price": 1200,
                }],
                ensure_ascii=False,
            ),
        }

        result = sanitize_supplier_request_response(row)

        self.assertEqual(set(result), {
            "id",
            "materialName",
            "quantity",
            "unit",
            "project",
            "deliveryWarehouseTarget",
            "companyId",
            "workPackage",
            "date",
            "status",
            "urgency",
            "category",
            "itemsJson",
            "createdAt",
        })

        item = json.loads(result["itemsJson"])[0]
        self.assertEqual(item, {"materialName": "Труба PP-R PN20", "quantity": 100, "unit": "м"})
        self.assertNotIn("estimateControl", item)
        self.assertNotIn("estimateLineage", item)
        self.assertNotIn("plannedSum", item)
        self.assertNotIn("price", item)

    def test_malformed_items_fail_closed(self):
        result = sanitize_supplier_request_response({
            "id": 1,
            "itemsJson": "{broken",
        })
        self.assertEqual(result["itemsJson"], "[]")

    def test_visibility_is_recipient_first_and_company_scoped(self):
        sql = " ".join(
            SUPPLIER_REQUEST_VISIBILITY_SQL.split()
        )

        self.assertIn(
            "recipient.visible_to_supplier=TRUE",
            sql,
        )
        self.assertIn(
            "recipient.company_id="
            "supply_requests.company_id",
            sql,
        )
        self.assertIn(
            "supply_requests.prorab_confirmed_at "
            "IS NOT NULL",
            sql,
        )
        self.assertIn(
            "supply_requests.director_approved_at "
            "IS NOT NULL",
            sql,
        )
        self.assertIn(
            "NOT EXISTS",
            sql,
        )
        self.assertIn(
            "supply_requests.selected_suppliers",
            sql,
        )

        self.assertEqual(
            supplier_request_visibility_params(
                [9, 4, 9]
            ),
            [[4, 9], [4, 9], [4, 9], [4, 9]],
        )


class SupplyRequestRuntimeWiringTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.main_path = (
            Path(__file__).resolve().parents[2]
            / "main.py"
        )
        routes_path = (
            Path(__file__).resolve().parents[1]
            / "supply_requests"
            / "routes.py"
        )
        control_path = (
            Path(__file__).resolve().parents[1]
            / "supply_requests"
            / "estimate_control.py"
        )
        cls.sources = []
        for path in (routes_path, cls.main_path, control_path):
            source = path.read_text(encoding="utf-8")
            cls.sources.append((
                source.splitlines(),
                ast.parse(source, filename=str(path)),
            ))

    @classmethod
    def function_source(cls, *, name=None, contains=None):
        matches = []

        for source_lines, tree in cls.sources:
            for node in ast.walk(tree):
                if not isinstance(
                    node,
                    (ast.FunctionDef, ast.AsyncFunctionDef),
                ):
                    continue

                segment = "\n".join(
                    source_lines[
                        node.lineno - 1:node.end_lineno
                    ]
                )

                if name is not None and node.name != name:
                    continue
                if (
                    contains is not None
                    and contains not in segment
                ):
                    continue

                matches.append((
                    node.end_lineno - node.lineno,
                    segment,
                ))

        if not matches:
            raise AssertionError(
                f"Runtime function not found: "
                f"name={name!r}, contains={contains!r}"
            )

        return min(matches, key=lambda item: item[0])[1]

    def test_transition_policy_is_wired_into_update_route(self):
        function = self.function_source(
            contains="confirm_prorab",
        )
        self.assertIn(
            "validate_supply_request_transition(",
            function,
        )
        self.assertNotIn("reviewerAbsenceReason",function)
        self.assertIn("insert_audit_event(",function)
        self.assertIn("company_id=%s",function)

    def test_director_fallback_checks_exact_project_assignment(self):
        function = self.function_source(
            name="_supply_project_has_active_reviewer",
        )
        normalized = " ".join(function.split())

        self.assertIn(
            "user_company_roles AS membership",
            normalized,
        )
        self.assertIn(
            "membership.company_id=%s",
            normalized,
        )
        self.assertIn(
            "membership.assigned_projects",
            normalized,
        )
        self.assertIn(
            "users.assigned_projects",
            normalized,
        )
        self.assertIn(
            "COALESCE( membership.active, TRUE )=TRUE",
            normalized,
        )
        self.assertIn(
            "COALESCE(users.active,TRUE)=TRUE",
            normalized,
        )

    def test_dispatch_policy_is_wired_into_request_kp(self):
        function = self.function_source(
            name="request_kp_from_suppliers",
        )
        self.assertIn(
            "validate_rfq_dispatch_role(",
            function,
        )
        self.assertIn(
            'validate_rfq_dispatch_request(req)',
            function,
        )

    def test_supplier_visibility_policy_is_wired_into_list(self):
        function = self.function_source(
            name="get_supply_requests",
        )
        self.assertIn(
            "SUPPLIER_REQUEST_VISIBILITY_SQL",
            function,
        )
        self.assertIn(
            "supplier_request_visibility_params(",
            function,
        )

    def test_supplier_sanitizer_is_wired_into_response(self):
        function = self.function_source(
            name="_supply_response_for_role",
        )
        self.assertIn(
            'role == "поставщик"',
            function,
        )
        self.assertIn(
            "sanitize_supplier_request_response(data)",
            function,
        )


if __name__ == "__main__":
    unittest.main()
