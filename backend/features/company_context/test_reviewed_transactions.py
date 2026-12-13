"""Recheck the 81 entries in PR 509 (dispatch_pending appears twice).

Three readers have no writes. Two wrappers delegate to transaction owners.
The PostgreSQL rollback case for company requisites exercises an actual failed
second write. This structural inventory is not a substitute for route tests.
"""
import ast
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
READS = {"subscription_read_only_middleware", "system_client_contracts", "system_client_contract_preview"}
DELEGATES = {"update_estimate": "_update_estimate_with_connection",
             "update_work_journal": "_update_work_journal_with_connection"}
REVIEWED = {
    "agent_jobs/routes.py": (
        "cancel_job_route",
    ),
    "ai_findings/routes.py": (
        "create_ai_finding",
        "update_ai_finding",
    ),
    "ai_summary/routes.py": (
        "save_project_ai_summary",
    ),
    "client_account/subscription_access.py": (
        "subscription_read_only_middleware",
    ),
    "clients/routes.py": (
        "create_client",
        "update_client",
        "delete_client",
    ),
    "company_documents/routes.py": (
        "create_company_document",
        "delete_company_document",
    ),
    "company_requisites/routes.py": (
        "save_company_requisites",
    ),
    "crm/lead_routes.py": (
        "create_crm_lead",
    ),
    "crm/routes.py": (
        "crm_create_lead",
        "crm_update_lead",
        "crm_delete_lead",
        "crm_create_document",
        "crm_update_document",
        "crm_delete_document",
        "crm_update_task",
        "crm_delete_task",
        "crm_approve_supplier",
        "crm_approve_worker",
        "crm_create_invite",
        "crm_transfer_documents_to_project",
    ),
    "estimate_changes/routes.py": (
        "reconcile_estimate_changes",
    ),
    "estimate_chat/routes.py": (
        "estimate_chat",
        "clear_estimate_chat",
    ),
    "estimate_reconciliations/routes.py": (
        "create_reconciliation",
        "update_reconciliation",
        "update_reconciliation_item",
    ),
    "estimates/routes.py": (
        "update_estimate",
    ),
    "expense_reports/routes.py": (
        "create_expense_report",
        "update_expense_report",
        "delete_expense_report",
    ),
    "expenses/routes.py": (
        "create_expense",
    ),
    "inventory/routes.py": (
        "create_inventory",
        "update_inventory",
        "delete_inventory",
        "create_inventory_item",
        "create_inventory_item_for_inventory",
    ),
    "job_candidates/routes.py": (
        "ingest_job_candidate",
        "import_job_candidate_report",
        "ingest_jev_report",
        "review_job_candidate",
    ),
    "marketing/routes.py": (
        "create_marketing_publication",
        "update_marketing_publication",
        "publish_marketing_publication",
    ),
    "material_packaging/routes.py": (
        "confirm_material_packaging_review",
    ),
    "messenger/routes.py": (
        "persist_max_file_item",
        "handle_max_webhook_update",
        "upsert_messenger_channel",
        "update_messenger_channel",
        "upsert_messenger_account",
        "create_max_miniapp_session",
        "create_max_marketing_lead",
        "dispatch_max_outbox",
        "update_max_outbox_status",
        "upload_max_file",
        "preview_max_warehouse_invoice",
        "reject_max_warehouse_invoice",
    ),
    "own_expenses/routes.py": (
        "create_telegram_own_expense",
    ),
    "platform_admin/client_contract_routes.py": (
        "system_client_contracts",
        "system_client_contract_preview",
    ),
    "platform_admin/company_features.py": (
        "update_jev_company_feature",
    ),
    "platform_admin/payment_access.py": (
        "payment_access_middleware",
    ),
    "public_site/email_notifications.py": (
        "dispatch_pending",
    ),
    "public_site/routes.py": (
        "_cleanup_expired_public_lead_uploads",
        "create_site_lead_file",
        "create_site_lead",
        "update_project_site_publication",
    ),
    "staff/routes.py": (
        "link_current_user_to_staff",
        "delete_staff",
        "add_staff_document",
        "delete_staff_document",
    ),
    "supplier_invoice_templates/routes.py": (
        "learn_supplier_invoice_template",
    ),
    "supply_history/routes.py": (
        "create_supply_history",
    ),
    "supply_requests/estimate_control.py": (
        "_refresh_open_supply_controls_after_estimate_change",
    ),
    "warehouse_history/routes.py": (
        "create_warehouse_history",
    ),
    "warehouse_main/routes.py": (
        "create_warehouse_main",
    ),
    "work_journal/routes.py": (
        "update_work_journal",
    ),
}


class ReviewedTransactions(unittest.TestCase):
    def test_writes_use_a_transaction_before_the_first_query(self):
        self.assertEqual(sum(map(len, REVIEWED.values())), 80)
        for path, names in REVIEWED.items():
            tree = ast.parse((ROOT / path).read_text(encoding="utf-8"))
            functions = {fn.name: fn for fn in ast.walk(tree)
                         if isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef))}
            for name in names:
                with self.subTest(path=path, name=name):
                    fn = functions[name]
                    body = ast.unparse(fn)
                    if name in READS:
                        self.assertNotIn(".commit()", body)
                        self.assertNotRegex(body.upper(), r"\b(INSERT INTO|DELETE FROM|UPDATE [A-Z_]+ SET)\b")
                        continue
                    self.assertIn("conn.rollback()", body)
                    if name in DELEGATES:
                        helper = DELEGATES[name]
                        self.assertIn(helper + "(conn,", body)
                        body = ast.unparse(functions[helper])
                        self.assertLess(body.index("conn.autocommit = False"), body.index("conn.cursor("))
                    else:
                        connections = [stmt for stmt in ast.walk(fn) if isinstance(stmt, ast.Assign)
                                       and ast.unparse(stmt.value) in ("get_db()", "self.get_db()")]
                        self.assertTrue(connections)
                        lines = [line.strip() for line in body.splitlines()]
                        for stmt in connections:
                            variable = ast.unparse(stmt.targets[0])
                            for index, line in enumerate(lines):
                                if line == ast.unparse(stmt):
                                    self.assertEqual(lines[index+1], variable + ".autocommit = False")
                            self.assertIn(variable + ".rollback()", body)
                    self.assertIn("conn.commit()", body)
