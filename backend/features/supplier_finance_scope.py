"""Company-level finance scope for supplier invoices without a construction object.

Main-warehouse receipts and the штатный manual invoice form store an empty
project_name. Finance roles of the owning company may approve and pay those
documents. Object invoices keep the existing project guard.
"""

FINANCE_ROLES = frozenset({"директор", "зам_директора", "бухгалтер"})
MAIN_WAREHOUSE_LOCATION = "Основной склад"
APPROVAL_KEYS = frozenset({"status", "approvedBy", "approvedAt"})
APPROVED_STATUSES = frozenset({"Утверждён", "Утвержден"})


def _value(row, key, default=None):
    if isinstance(row, dict):
        return row.get(key, default)
    return default


def actor_is_finance(actor):
    return str((actor or {}).get("role") or "").strip() in FINANCE_ROLES


def invoice_project_name(invoice):
    return str(_value(invoice, "project_name", "") or "").strip()


def is_company_scope_project(project_name):
    """True when payment access is company-level rather than a named object."""
    scope = str(project_name or "").strip()
    return scope == "" or scope == MAIN_WAREHOUSE_LOCATION


def is_main_warehouse_receipt(warehouse):
    if not isinstance(warehouse, dict):
        return False
    if str(_value(warehouse, "project", "") or "").strip():
        return False
    if str(_value(warehouse, "location", "") or "").strip() != MAIN_WAREHOUSE_LOCATION:
        return False
    if str(_value(warehouse, "warehouse_target", "") or "").strip() not in ("", "main"):
        return False
    if str(_value(warehouse, "status", "") or "").strip() == "Аннулирована":
        return False
    if str(_value(warehouse, "selected_action", "") or "").strip() == "supply_receipt_partial":
        return False
    return True


def main_warehouse_pair(invoice, warehouse):
    """Exact reciprocal invoice + Main Warehouse receipt of the same company."""
    if not isinstance(invoice, dict) or not is_main_warehouse_receipt(warehouse):
        return False
    if invoice_project_name(invoice):
        return False
    if _value(invoice, "company_id") != _value(warehouse, "company_id"):
        return False
    invoice_supplier = _value(invoice, "supplier_id")
    warehouse_supplier = _value(warehouse, "supplier_id")
    if invoice_supplier and warehouse_supplier and invoice_supplier != warehouse_supplier:
        return False
    invoice_id = _value(invoice, "id")
    warehouse_id = _value(warehouse, "id")
    linked_warehouse = _value(invoice, "warehouse_invoice_id")
    linked_invoice = _value(warehouse, "supplier_invoice_id")
    if linked_warehouse not in (None, warehouse_id) and warehouse_id is not None:
        return False
    if linked_invoice not in (None, invoice_id) and invoice_id is not None:
        return False
    if linked_warehouse not in (None, warehouse_id):
        return False
    return True


def company_invoice_scope_allowed(invoice, warehouse, actor):
    """Finance of the owning company may act on an invoice that has no object."""
    if not actor_is_finance(actor) or not isinstance(invoice, dict):
        return False
    if invoice_project_name(invoice):
        return False
    warehouse_id = _value(invoice, "warehouse_invoice_id")
    if warehouse_id:
        return main_warehouse_pair(invoice, warehouse)
    return warehouse in (None, {})


def approval_payload_allowed(payload):
    if not isinstance(payload, dict):
        return False
    if set(payload) - APPROVAL_KEYS:
        return False
    if payload.get("status") not in APPROVED_STATUSES:
        return False
    if not str(payload.get("approvedBy") or "").strip():
        return False
    if not str(payload.get("approvedAt") or "").strip():
        return False
    return True


def company_invoice_approval_allowed(invoice, warehouse, payload, actor):
    return company_invoice_scope_allowed(invoice, warehouse, actor) and approval_payload_allowed(payload)


def company_invoice_mutation_allowed(invoice, warehouse, actor):
    """Delete/annul of a no-object invoice uses the same company finance scope."""
    return company_invoice_scope_allowed(invoice, warehouse, actor)
