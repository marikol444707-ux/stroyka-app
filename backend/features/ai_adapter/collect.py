"""Read tenant-scoped source rows for the AI adapter.

Queries always filter by the authorized company_id. A fetched row is not
treated as confirmation: required fields and an explicit readiness marker
are still checked by the contract classifier. Missing tables stay
unconfirmed.
"""
import json
from datetime import date, datetime
from decimal import Decimal

from .contract import SOURCE_GROUPS

CASH_OPERATION_KINDS = frozenset({"payment", "refund", "reversal"})
CORRECTION_OPERATION_KINDS = frozenset({"credit", "reversal"})
SELECTED_OFFER_STATUSES = frozenset({"Утверждено", "Выбрано", "Принято", "selected"})
RECEIVED_DELIVERY_STATUSES = frozenset({"Принято", "Принята", "received"})


def _row_get(row, key, default=None):
    if row is None:
        return default
    if isinstance(row, dict):
        return row.get(key, default)
    return default


def _as_text(value):
    if value is None:
        return None
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return str(value)
    text = str(value).strip()
    return text or None


def _as_int(value):
    if isinstance(value, bool) or value in (None, ""):
        return None
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None
    return number


def _table_ready(cur, name):
    cur.execute("SELECT to_regclass(%s) IS NOT NULL AS ready", ("public." + name,))
    row = cur.fetchone()
    if isinstance(row, dict):
        return bool(row.get("ready"))
    return bool(row and row[0])


def _column_ready(cur, table, column):
    cur.execute(
        """SELECT 1 AS ready
             FROM information_schema.columns
            WHERE table_schema='public' AND table_name=%s AND column_name=%s""",
        (table, column),
    )
    row = cur.fetchone()
    if isinstance(row, dict):
        return bool(row.get("ready"))
    return bool(row)


def _parse_json_list(value):
    if isinstance(value, list):
        return value
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        parsed = json.loads(value)
    except (TypeError, ValueError):
        return None
    return parsed if isinstance(parsed, list) else None


def _line_item_and_unit(line):
    if not isinstance(line, dict):
        return None, None
    item = _as_text(
        line.get("name")
        or line.get("item")
        or line.get("material_name")
        or line.get("materialName")
        or line.get("title")
    )
    unit = _as_text(line.get("unit") or line.get("ед"))
    return item, unit


def _fetch(cur, sql, params):
    cur.execute(sql, params)
    rows = cur.fetchall() or []
    result = []
    for row in rows:
        if isinstance(row, dict):
            result.append(dict(row))
        else:
            result.append(row)
    return result


def _metadata(company_id, project_id, role, source, version, as_of):
    return {
        "present": True,
        "company_id": company_id,
        "project_id": project_id,
        "version": version,
        "as_of": as_of,
        "allowed_role": role,
        "source": source,
    }


def _unconfirmed(company_id, project_id, role, source, as_of, records=None, reason=None):
    payload = _metadata(company_id, project_id, role, source, "unconfirmed", as_of)
    payload.update({
        "confirmed": False,
        "confirmed_empty": False,
        "records": records or [],
        "reason": reason,
    })
    return payload


def _confirmed(company_id, project_id, role, source, version, as_of, records, unlinked=None):
    payload = _metadata(company_id, project_id, role, source, version, as_of)
    payload.update({
        "confirmed": True,
        "confirmed_empty": not records and not unlinked,
        "records": records,
    })
    if unlinked is not None:
        payload["unlinked"] = unlinked
        payload["confirmed_empty"] = not records and not unlinked
    return payload


def _project_row(cur, company_id, project_id):
    if not _table_ready(cur, "projects"):
        return None
    rows = _fetch(
        cur,
        """SELECT id, company_id, name, budget, status
             FROM projects
            WHERE id=%s AND company_id=%s""",
        (project_id, company_id),
    )
    return rows[0] if rows else None


def collect_groups(cur, *, company_id, project_id, role, as_of=None, request_id=None):
    as_of = as_of or date.today().isoformat()
    project = _project_row(cur, company_id, project_id)
    project_name = _row_get(project, "name") if project else None
    groups = {}

    groups["supply_requests"] = _collect_supply_requests(
        cur, company_id, project_id, role, as_of, project_name, request_id
    )
    groups["estimates"] = _collect_estimates(cur, company_id, project_id, role, as_of)
    groups["audit_log"] = _collect_audit(cur, company_id, project_id, role, as_of)
    groups["project_documents"] = _collect_documents(
        cur, company_id, project_id, role, as_of, project_name
    )
    groups["project_contract_terms"] = _collect_contract_terms(
        cur, company_id, project_id, role, as_of
    )
    groups["supplier_offers"] = _collect_offers(
        cur, company_id, project_id, role, as_of, request_id
    )
    groups["supply_deliveries"] = _collect_deliveries(
        cur, company_id, project_id, role, as_of, project_name, request_id
    )
    groups["supplier_invoices"] = _collect_invoices(
        cur, company_id, project_id, role, as_of, project_name, request_id
    )
    groups["freight_receipts"] = _collect_freight(
        cur, company_id, project_id, role, as_of, request_id
    )
    groups["payments"] = _collect_payments(
        cur, company_id, project_id, role, as_of, project_name
    )
    groups["ai_tasks"] = _collect_ai_tasks(cur, company_id, project_id, role, as_of, request_id)
    groups["returns"] = _collect_returns(cur, company_id, project_id, role, as_of)
    groups["payment_corrections"] = _collect_corrections(
        cur, company_id, project_id, role, as_of, project_name
    )
    groups["projects"] = _collect_projects(
        cur, company_id, project_id, role, as_of, project, groups
    )

    missing = [name for name in SOURCE_GROUPS if name not in groups]
    for name in missing:
        groups[name] = {"present": False}
    return groups


def collect_ledger(groups):
    projects_group = groups.get("projects") or {}
    payments_group = groups.get("payments") or {}
    projects = projects_group.get("records") or []
    payments = payments_group.get("records") or []
    obligation = None
    remainder_date = None
    obligation_confirmed = bool(projects_group.get("confirmed")) and bool(projects)
    if projects:
        obligation = projects[0].get("obligations")
        remainder_date = projects[0].get("remainder_date")
        if obligation in (None, "") or remainder_date in (None, ""):
            obligation_confirmed = False
    cash_payments = []
    for row in payments:
        kind = str(row.get("kind") or "payment")
        if kind == "credit" or row.get("cash") is False:
            continue
        cash_payments.append({
            "id": row.get("id"),
            "amount": row.get("amount"),
            "posted": row.get("posted"),
            "kind": kind,
            "original_kind": row.get("original_kind"),
        })
    return {
        "obligation": obligation if obligation_confirmed else None,
        "obligationConfirmed": obligation_confirmed,
        "payments": cash_payments,
        "reserves": [],
        "reservesConfirmed": False,
        "remainder_date": remainder_date if obligation_confirmed else None,
    }


def current_decision_version(groups):
    requests = (groups.get("supply_requests") or {}).get("records") or []
    if not requests:
        return None
    parts = []
    for record in requests:
        parts.append(
            ":".join([
                str(record.get("id") or ""),
                _as_text(record.get("decision")) or "",
                _as_text(record.get("version")) or "",
            ])
        )
    return "|".join(parts)


def _invoice_obligation_total(groups):
    invoices = groups.get("supplier_invoices") or {}
    if not invoices.get("confirmed"):
        return None, None
    total = Decimal("0.00")
    rows = list(invoices.get("records") or []) + list(invoices.get("unlinked") or [])
    if not rows:
        return None, None
    for row in rows:
        try:
            total += Decimal(str(row.get("amount") or 0))
        except Exception:
            return None, None
    return str(total.quantize(Decimal("0.01"))), True


def _collect_projects(cur, company_id, project_id, role, as_of, project, groups=None):
    if project is None:
        if not _table_ready(cur, "projects"):
            return _unconfirmed(company_id, project_id, role, "projects", as_of, reason="table_missing")
        return {
            **_metadata(company_id, project_id, role, "projects", "missing", as_of),
            "present": False,
            "confirmed": False,
            "records": [],
        }
    groups = groups or {}
    obligations, obligations_ready = _invoice_obligation_total(groups)
    payments = groups.get("payments") or {}
    remainder_date = None
    if payments.get("confirmed"):
        dates = [row.get("date") for row in payments.get("records") or [] if row.get("date")]
        remainder_date = max(dates) if dates else None
    record = {
        "id": project.get("id"),
        "company_id": project.get("company_id"),
        "name": project.get("name"),
        "object": project.get("name"),
        "obligations": obligations,
        "remainder_date": remainder_date,
        "budget": _as_text(project.get("budget")),
    }
    version = "project-" + str(project.get("id"))
    # Project budget and today's date do not confirm obligations or remainder.
    if not record["name"] or not obligations_ready or not remainder_date:
        return _unconfirmed(
            company_id, project_id, role, "projects", as_of, [record], "obligations_unconfirmed"
        )
    return _confirmed(company_id, project_id, role, "projects", version, as_of, [record])


def _collect_supply_requests(cur, company_id, project_id, role, as_of, project_name, request_id):
    source = "supply_requests"
    if not _table_ready(cur, "supply_requests"):
        return _unconfirmed(company_id, project_id, role, source, as_of, reason="table_missing")
    sql = """SELECT id, company_id, project, status, created_by, requested_by_role,
                    director_approved_at, reject_reason, items_json, created_at
               FROM supply_requests
              WHERE company_id=%s"""
    params = [company_id]
    if request_id:
        sql += " AND id=%s"
        params.append(request_id)
    elif project_name:
        sql += " AND project=%s"
        params.append(project_name)
    sql += " ORDER BY id"
    rows = _fetch(cur, sql, tuple(params))
    records = []
    ready = True
    for row in rows:
        decision = _as_text(row.get("status"))
        stamp = _as_text(row.get("director_approved_at")) or _as_text(row.get("created_at")) or str(row.get("id"))
        version = str(row.get("id")) + ":" + (decision or "") + ":" + stamp
        record = {
            "id": row.get("id"),
            "company_id": row.get("company_id"),
            "version": version,
            "decision": decision,
            "author": _as_text(row.get("created_by")),
            "authority": _as_text(row.get("requested_by_role")),
        }
        if not all(record[field] for field in ("version", "decision", "author", "authority")):
            ready = False
        records.append(record)
    version = "requests-" + str(len(records))
    if not records:
        return _unconfirmed(company_id, project_id, role, source, as_of, [], "empty_unconfirmed")
    if not ready:
        return _unconfirmed(company_id, project_id, role, source, as_of, records, "fields_missing")
    return _confirmed(company_id, project_id, role, source, version, as_of, records)


def _collect_estimates(cur, company_id, project_id, role, as_of):
    source = "estimates"
    if not _table_ready(cur, "estimates"):
        return _unconfirmed(company_id, project_id, role, source, as_of, reason="table_missing")
    rows = _fetch(
        cur,
        """SELECT id, company_id, project_id, version, status, sections_json
             FROM estimates
            WHERE company_id=%s AND project_id=%s
            ORDER BY id""",
        (company_id, project_id),
    )
    records = []
    ready = True
    for row in rows:
        parsed_lines = _parse_json_list(row.get("sections_json"))
        if parsed_lines is None:
            parsed_lines = []
            ready = False
        elif parsed_lines:
            usable = []
            for line in parsed_lines:
                item, unit = _line_item_and_unit(line) if isinstance(line, dict) else (None, None)
                if isinstance(line, dict) and (item or line.get("id") or line.get("name")):
                    usable.append(line)
                elif item:
                    usable.append({"item": item, "unit": unit})
            parsed_lines = usable
        status = _as_text(row.get("status"))
        record = {
            "id": row.get("id"),
            "company_id": row.get("company_id"),
            "version": _as_text(row.get("version")) or str(row.get("id")),
            "status": status,
            "lines": parsed_lines,
            "active_estimate": status in {"Активная", "active"},
            "needed_lines": bool(parsed_lines),
        }
        if status in {"Активная", "active"}:
            records.append(record)
            if not parsed_lines:
                ready = False
    if not records:
        return _unconfirmed(company_id, project_id, role, source, as_of, [], "no_active_estimate")
    version = records[0]["version"]
    if not ready:
        return _unconfirmed(company_id, project_id, role, source, as_of, records, "fields_missing")
    return _confirmed(company_id, project_id, role, source, version, as_of, records)


def _collect_audit(cur, company_id, project_id, role, as_of):
    source = "audit_log"
    if not _table_ready(cur, "audit_log"):
        return _unconfirmed(company_id, project_id, role, source, as_of, reason="table_missing")
    rows = _fetch(
        cur,
        """SELECT id, company_id, project_id, user_name, user_role, action, description, created_at
             FROM audit_log
            WHERE company_id=%s AND (project_id=%s OR project_id IS NULL)
            ORDER BY id DESC
            LIMIT 50""",
        (company_id, project_id),
    )
    records = []
    ready = True
    for row in rows:
        cancelled = _as_text(row.get("action")) in {"cancel", "decision_cancel", "отмена"}
        record = {
            "id": row.get("id"),
            "company_id": row.get("company_id"),
            "author": _as_text(row.get("user_name")),
            "basis": _as_text(row.get("description")),
            "cancelled": cancelled,
            "cancellation_basis": _as_text(row.get("description")) if cancelled else None,
            "authority": _as_text(row.get("user_role")),
        }
        if not record["author"] or not record["basis"]:
            ready = False
        records.append(record)
    if not records:
        return _unconfirmed(company_id, project_id, role, source, as_of, [], "empty_unconfirmed")
    if not ready:
        return _unconfirmed(company_id, project_id, role, source, as_of, records, "fields_missing")
    return _confirmed(company_id, project_id, role, source, "audit-" + str(records[0]["id"]), as_of, records)


def _collect_documents(cur, company_id, project_id, role, as_of, project_name):
    source = "project_documents"
    if not _table_ready(cur, "project_documents"):
        return _unconfirmed(company_id, project_id, role, source, as_of, reason="table_missing")
    if not _column_ready(cur, "project_documents", "company_id") or not _column_ready(
        cur, "project_documents", "project_id"
    ):
        return _unconfirmed(
            company_id, project_id, role, source, as_of, reason="legacy_unassigned"
        )
    rows = _fetch(
        cur,
        """SELECT id, company_id, project_id, project_name, side, doc_type, number
             FROM project_documents
            WHERE company_id=%s AND project_id=%s
            ORDER BY id""",
        (company_id, project_id),
    )
    records = []
    ready = True
    for row in rows:
        record = {
            "id": row.get("id"),
            "company_id": company_id,
            "project_id": project_id,
            "object": _as_text(row.get("project_name")),
            "side": _as_text(row.get("side")),
        }
        if not record["object"] or not record["side"]:
            ready = False
        records.append(record)
    if not records:
        return _unconfirmed(company_id, project_id, role, source, as_of, [], "empty_unconfirmed")
    if not ready:
        return _unconfirmed(company_id, project_id, role, source, as_of, records, "fields_missing")
    return _confirmed(company_id, project_id, role, source, "docs-" + str(len(records)), as_of, records)


def _collect_contract_terms(cur, company_id, project_id, role, as_of):
    source = "project_contract_terms"
    if not _table_ready(cur, "project_contract_terms"):
        return _unconfirmed(company_id, project_id, role, source, as_of, reason="table_missing")
    rows = _fetch(
        cur,
        """SELECT id, company_id, project_id, document_id, contract_sum,
                    work_end_date, contract_number, updated_at
             FROM project_contract_terms
            WHERE company_id=%s AND project_id=%s
            ORDER BY id""",
        (company_id, project_id),
    )
    records = []
    ready = True
    for row in rows:
        record = {
            "id": row.get("id"),
            "company_id": row.get("company_id"),
            "amount": _as_text(row.get("contract_sum")),
            "term": _as_text(row.get("work_end_date")),
            "revision": _as_text(row.get("updated_at")) or _as_text(row.get("contract_number")),
            "document_id": row.get("document_id"),
        }
        if not all(record[field] not in (None, "") for field in ("amount", "term", "revision", "document_id")):
            ready = False
        records.append(record)
    if not records:
        return _unconfirmed(company_id, project_id, role, source, as_of, [], "empty_unconfirmed")
    if not ready:
        return _unconfirmed(company_id, project_id, role, source, as_of, records, "fields_missing")
    return _confirmed(company_id, project_id, role, source, records[0]["revision"], as_of, records)


def _collect_offers(cur, company_id, project_id, role, as_of, request_id):
    source = "supplier_offers"
    if not _table_ready(cur, "supplier_offers"):
        return _unconfirmed(company_id, project_id, role, source, as_of, reason="table_missing")
    sql = """SELECT id, company_id, request_id, supplier_id, price_per_unit, status, items_kp_json
               FROM supplier_offers
              WHERE company_id=%s"""
    params = [company_id]
    if request_id:
        sql += " AND request_id=%s"
        params.append(request_id)
    sql += " ORDER BY id"
    rows = _fetch(cur, sql, tuple(params))
    records = []
    ready = True
    selected_count = 0
    for row in rows:
        item = None
        unit = None
        parsed_items = _parse_json_list(row.get("items_kp_json"))
        if parsed_items:
            item, unit = _line_item_and_unit(parsed_items[0])
        status = _as_text(row.get("status"))
        selected = status in SELECTED_OFFER_STATUSES
        if selected:
            selected_count += 1
        record = {
            "id": row.get("id"),
            "company_id": row.get("company_id"),
            "supplier_id": row.get("supplier_id"),
            "item": item,
            "unit": unit,
            "price": _as_text(row.get("price_per_unit")),
            "selected": selected,
        }
        if not all(record[field] not in (None, "") for field in ("supplier_id", "item", "unit", "price")):
            ready = False
        records.append(record)
    if selected_count > 1:
        ready = False
    if not records:
        return _unconfirmed(company_id, project_id, role, source, as_of, [], "empty_unconfirmed")
    if not ready:
        return _unconfirmed(company_id, project_id, role, source, as_of, records, "fields_missing")
    return _confirmed(company_id, project_id, role, source, "offers-" + str(len(records)), as_of, records)


def _collect_deliveries(cur, company_id, project_id, role, as_of, project_name, request_id):
    source = "supply_deliveries"
    if not _table_ready(cur, "supply_deliveries"):
        return _unconfirmed(company_id, project_id, role, source, as_of, reason="table_missing")
    sql = """SELECT id, company_id, request_id, project, material_name, unit,
                    planned_quantity, received_quantity, received_at, status
               FROM supply_deliveries
              WHERE company_id=%s"""
    params = [company_id]
    if request_id:
        sql += " AND request_id=%s"
        params.append(request_id)
    elif project_name:
        sql += " AND project=%s"
        params.append(project_name)
    sql += " ORDER BY id"
    rows = _fetch(cur, sql, tuple(params))
    records = []
    ready = True
    for row in rows:
        addressee = _as_text(row.get("project"))
        lines = [{
            "item": _as_text(row.get("material_name")),
            "unit": _as_text(row.get("unit")),
            "planned_quantity": _as_text(row.get("planned_quantity")),
            "received_quantity": _as_text(row.get("received_quantity")),
        }]
        record = {
            "id": row.get("id"),
            "company_id": row.get("company_id"),
            "addressee": addressee,
            "lines": lines,
            "received_at": _as_text(row.get("received_at")),
        }
        received_qty = _as_text(row.get("received_quantity"))
        received_at = _as_text(row.get("received_at"))
        status = _as_text(row.get("status"))
        receipt_confirmed = bool(
            received_at
            and received_qty not in (None, "", "0", "0.0", "0.00")
            and (status in RECEIVED_DELIVERY_STATUSES or received_at)
        )
        if not addressee or not lines[0]["item"] or not receipt_confirmed:
            ready = False
        records.append(record)
    if not records:
        return _unconfirmed(company_id, project_id, role, source, as_of, [], "empty_unconfirmed")
    if not ready:
        return _unconfirmed(company_id, project_id, role, source, as_of, records, "fields_missing")
    return _confirmed(company_id, project_id, role, source, "deliveries-" + str(len(records)), as_of, records)


def _collect_invoices(cur, company_id, project_id, role, as_of, project_name, request_id):
    source = "supplier_invoices"
    if not _table_ready(cur, "supplier_invoices"):
        return _unconfirmed(company_id, project_id, role, source, as_of, reason="table_missing")
    sql = """SELECT id, company_id, request_id, offer_id, amount, status, project_name
               FROM supplier_invoices
              WHERE company_id=%s"""
    params = [company_id]
    if request_id:
        sql += " AND (request_id=%s OR request_id IS NULL)"
        params.append(request_id)
    elif project_name:
        projects = _company_projects(cur, company_id)
        if len(_project_ids_for_name(projects, project_name)) != 1:
            return _unconfirmed(
                company_id, project_id, role, source, as_of, reason="ambiguous_project_name"
            )
        sql += " AND (project_name=%s OR project_name IS NULL OR project_name='')"
        params.append(project_name)
    sql += " ORDER BY id"
    rows = _fetch(cur, sql, tuple(params))
    linked = []
    unlinked = []
    ready = True
    for row in rows:
        record = {
            "id": row.get("id"),
            "company_id": row.get("company_id"),
            "request_id": row.get("request_id"),
            "amount": _as_text(row.get("amount")),
            "corrections": [],
            "unlinked": row.get("request_id") in (None, ""),
        }
        if record["amount"] in (None, ""):
            ready = False
        if record["unlinked"]:
            unlinked.append(record)
        else:
            linked.append(record)
    records = linked
    if not records and not unlinked:
        return _unconfirmed(company_id, project_id, role, source, as_of, [], "empty_unconfirmed")
    if not ready:
        payload = _unconfirmed(company_id, project_id, role, source, as_of, records, "fields_missing")
        payload["unlinked"] = unlinked
        return payload
    payload = _confirmed(
        company_id, project_id, role, source, "invoices-" + str(len(records) + len(unlinked)), as_of, records, unlinked
    )
    return payload


def _collect_freight(cur, company_id, project_id, role, as_of, request_id):
    """Original plan: freight source is not confirmed. Keep reconciliation required."""
    source = "freight_receipts"
    records = []
    if _table_ready(cur, "supplier_offers"):
        sql = """SELECT id, company_id, request_id, delivery_days, total_price
                   FROM supplier_offers
                  WHERE company_id=%s"""
        params = [company_id]
        if request_id:
            sql += " AND request_id=%s"
            params.append(request_id)
        rows = _fetch(cur, sql, tuple(params))
        for row in rows:
            records.append({
                "id": row.get("id"),
                "company_id": row.get("company_id"),
                "confirmation": None,
                "amount": None,
                "delivery_days": row.get("delivery_days"),
            })
    return _unconfirmed(
        company_id,
        project_id,
        role,
        source,
        as_of,
        records,
        "freight_source_unconfirmed",
    )


def _company_projects(cur, company_id):
    if not _table_ready(cur, "projects"):
        return []
    return _fetch(
        cur,
        """SELECT id, company_id, name FROM projects WHERE company_id=%s ORDER BY id""",
        (company_id,),
    )


def _project_ids_for_name(projects, project_name):
    name = _as_text(project_name)
    if not name:
        return []
    return [row.get("id") for row in projects if _as_text(row.get("name")) == name]


def _cash_amount(kind, amount, original_kind=None):
    value = Decimal(str(amount or 0))
    if kind == "credit" or (kind == "reversal" and original_kind == "credit"):
        return Decimal("0.00")
    if kind == "refund" or (kind == "reversal" and original_kind == "payment"):
        return -value
    if kind == "payment" or (kind == "reversal" and original_kind == "refund"):
        return value
    return None


def _resolve_operation_project(operation, documents, project_payments, projects, allocations):
    candidates = set()
    allocated = allocations.get(operation.get("id")) or []
    for project in allocated:
        if project:
            candidates.add(project)
    document = documents.get((operation.get("document_kind"), operation.get("document_id")))
    if document:
        ids = _project_ids_for_name(projects, document.get("project_name"))
        if len(ids) == 1:
            candidates.add(ids[0])
        elif len(ids) > 1:
            return None, True
    payment_id = operation.get("project_payment_id")
    payment = project_payments.get(payment_id) if payment_id else None
    if payment:
        ids = _project_ids_for_name(projects, payment.get("project_name"))
        if len(ids) == 1:
            candidates.add(ids[0])
        elif len(ids) > 1:
            return None, True
    if len(candidates) == 1:
        return next(iter(candidates)), False
    if len(candidates) > 1:
        return None, True
    return None, True


def _allocation_projects(cur, company_id):
    mapping = {}
    if not (
        _table_ready(cur, "supplier_payment_allocation_rows")
        and _table_ready(cur, "supplier_payment_receipt_relations")
        and _table_ready(cur, "supply_deliveries")
    ):
        return mapping
    rows = _fetch(
        cur,
        """SELECT payment_operation_id, receipt_relation_id
             FROM supplier_payment_allocation_rows
            WHERE company_id=%s""",
        (company_id,),
    )
    relations = {
        row.get("id"): row
        for row in _fetch(
            cur,
            """SELECT id, source_delivery_id
                 FROM supplier_payment_receipt_relations
                WHERE company_id=%s""",
            (company_id,),
        )
    }
    deliveries = {
        row.get("id"): row
        for row in _fetch(
            cur,
            """SELECT id, company_id, project, request_id
                 FROM supply_deliveries
                WHERE company_id=%s""",
            (company_id,),
        )
    }
    projects = _company_projects(cur, company_id)
    for row in rows:
        relation = relations.get(row.get("receipt_relation_id")) or {}
        delivery = deliveries.get(relation.get("source_delivery_id")) or {}
        ids = _project_ids_for_name(projects, delivery.get("project"))
        project_id = ids[0] if len(ids) == 1 else None
        mapping.setdefault(row.get("payment_operation_id"), []).append(project_id)
    return mapping


def _collect_payments(cur, company_id, project_id, role, as_of, project_name):
    source = "payments"
    records = []
    ambiguous = False
    if _table_ready(cur, "supplier_payment_operations"):
        operations = _fetch(
            cur,
            """SELECT id, company_id, amount, payment_date, kind, document_kind, document_id,
                      reverses_id, project_payment_id, reason
                 FROM supplier_payment_operations
                WHERE company_id=%s
                ORDER BY id""",
            (company_id,),
        )
        documents = {}
        if _table_ready(cur, "supplier_payment_documents"):
            for row in _fetch(
                cur,
                """SELECT id, company_id, document_kind, document_id, project_name
                     FROM supplier_payment_documents
                    WHERE company_id=%s""",
                (company_id,),
            ):
                documents[(row.get("document_kind"), row.get("document_id"))] = row
        project_payments = {}
        if _table_ready(cur, "project_payments"):
            for row in _fetch(
                cur,
                """SELECT id, company_id, amount, date, project_name
                     FROM project_payments
                    WHERE company_id=%s""",
                (company_id,),
            ):
                project_payments[row.get("id")] = row
        projects = _company_projects(cur, company_id)
        allocations = _allocation_projects(cur, company_id)
        by_id = {row.get("id"): row for row in operations}
        allocated_ids = set()
        if _table_ready(cur, "supplier_payment_impacts"):
            allocated_ids = {
                row.get("operation_id")
                for row in _fetch(
                    cur,
                    """SELECT operation_id FROM supplier_payment_impacts WHERE company_id=%s""",
                    (company_id,),
                )
            }
        for row in operations:
            kind = _as_text(row.get("kind")) or "payment"
            original_kind = None
            if kind == "reversal":
                original = by_id.get(row.get("reverses_id")) or {}
                original_kind = _as_text(original.get("kind"))
            cash = _cash_amount(kind, row.get("amount"), original_kind)
            if cash is None:
                ambiguous = True
                continue
            if cash == 0:
                continue
            resolved_project, is_ambiguous = _resolve_operation_project(
                row, documents, project_payments, projects, allocations
            )
            if is_ambiguous:
                ambiguous = True
                continue
            if resolved_project != project_id:
                continue
            records.append({
                "id": "spo-" + str(row.get("id")),
                "company_id": row.get("company_id"),
                "amount": str(cash.quantize(Decimal("0.01"))),
                "posted": True,
                "allocated": row.get("id") in allocated_ids or bool(row.get("document_id")),
                "date": _as_text(row.get("payment_date")),
                "kind": kind,
                "original_kind": original_kind,
                "cash": True,
                "project_id": resolved_project,
            })
    elif _table_ready(cur, "project_payments"):
        if not project_name:
            return _unconfirmed(company_id, project_id, role, source, as_of, reason="project_missing")
        projects = _company_projects(cur, company_id)
        if len(_project_ids_for_name(projects, project_name)) != 1:
            return _unconfirmed(
                company_id, project_id, role, source, as_of, reason="ambiguous_project_name"
            )
        rows = _fetch(
            cur,
            """SELECT id, company_id, amount, date, project_name
                 FROM project_payments
                WHERE company_id=%s AND project_name=%s
                ORDER BY id""",
            (company_id, project_name),
        )
        for row in rows:
            records.append({
                "id": row.get("id"),
                "company_id": row.get("company_id"),
                "amount": _as_text(row.get("amount")),
                "posted": True,
                "allocated": True,
                "date": _as_text(row.get("date")),
                "kind": "payment",
                "cash": True,
                "project_id": project_id,
            })
    else:
        return _unconfirmed(company_id, project_id, role, source, as_of, reason="table_missing")
    if ambiguous:
        return _unconfirmed(
            company_id, project_id, role, source, as_of, records, "ambiguous_project_link"
        )
    if not records:
        return _unconfirmed(company_id, project_id, role, source, as_of, [], "empty_unconfirmed")
    ready = all(row.get("date") and row.get("amount") not in (None, "") for row in records)
    if not ready:
        return _unconfirmed(company_id, project_id, role, source, as_of, records, "fields_missing")
    return _confirmed(company_id, project_id, role, source, "payments-" + str(len(records)), as_of, records)


def _collect_ai_tasks(cur, company_id, project_id, role, as_of, request_id):
    source = "ai_tasks"
    if not _table_ready(cur, "ai_tasks"):
        return _unconfirmed(company_id, project_id, role, source, as_of, reason="table_missing")
    rows = _fetch(
        cur,
        """SELECT id, company_id, project_id, assigned_to, assigned_role, action_payload, finding_id
             FROM ai_tasks
            WHERE company_id=%s AND project_id=%s
            ORDER BY id""",
        (company_id, project_id),
    )
    records = []
    ready = True
    for row in rows:
        payload = row.get("action_payload")
        meta = {}
        if isinstance(payload, dict):
            meta = payload
        elif isinstance(payload, str) and payload.strip():
            try:
                parsed = json.loads(payload)
            except (TypeError, ValueError):
                parsed = {}
            meta = parsed if isinstance(parsed, dict) else {}
        source_type = _as_text(row.get("source_type") or meta.get("sourceType") or meta.get("source_type"))
        source_id = _as_int(row.get("source_id") or meta.get("sourceId") or meta.get("source_id") or meta.get("requestId"))
        request_link = source_id if source_type in {"supply_request", "request"} else None
        if request_id and request_link not in (None, request_id):
            continue
        record = {
            "id": row.get("id"),
            "company_id": row.get("company_id"),
            "executor_id": _as_text(row.get("assigned_to")) or _as_text(row.get("assigned_role")),
            "request_id": request_link,
        }
        if not record["executor_id"] or record["request_id"] in (None, ""):
            ready = False
        records.append(record)
    if not records:
        return _unconfirmed(company_id, project_id, role, source, as_of, [], "empty_unconfirmed")
    if not ready:
        return _unconfirmed(company_id, project_id, role, source, as_of, records, "fields_missing")
    return _confirmed(company_id, project_id, role, source, "tasks-" + str(len(records)), as_of, records)


def _collect_returns(cur, company_id, project_id, role, as_of):
    source = "returns"
    if not _table_ready(cur, "supplier_goods_returns"):
        return _unconfirmed(company_id, project_id, role, source, as_of, reason="table_missing")
    if _column_ready(cur, "supplier_goods_returns", "project_id"):
        rows = _fetch(
            cur,
            """SELECT id, company_id, project_id, delivery_id, quantity, handed_on, recorded_at
                 FROM supplier_goods_returns
                WHERE company_id=%s AND project_id=%s
                ORDER BY id""",
            (company_id, project_id),
        )
    else:
        return _unconfirmed(company_id, project_id, role, source, as_of, reason="schema_unconfirmed")
    records = []
    ready = True
    settlements = {}
    if _table_ready(cur, "supplier_goods_return_settlements"):
        for item in _fetch(
            cur,
            """SELECT return_id, status
                 FROM supplier_goods_return_settlements
                WHERE company_id=%s""",
            (company_id,),
        ):
            settlements[item.get("return_id")] = _as_text(item.get("status"))
    for row in rows:
        record = {
            "id": row.get("id"),
            "company_id": row.get("company_id"),
            "batch": _as_text(row.get("delivery_id")),
            "order_id": row.get("delivery_id"),
            "quantity": _as_text(row.get("quantity")),
            "status": settlements.get(row.get("id")) or "handed_over",
            "date": _as_text(row.get("handed_on")) or _as_text(row.get("recorded_at")),
        }
        if not all(record[field] not in (None, "") for field in ("batch", "order_id", "quantity", "status", "date")):
            ready = False
        records.append(record)
    if not records:
        return _unconfirmed(company_id, project_id, role, source, as_of, [], "empty_unconfirmed")
    if not ready:
        return _unconfirmed(company_id, project_id, role, source, as_of, records, "fields_missing")
    return _confirmed(company_id, project_id, role, source, "returns-" + str(len(records)), as_of, records)


def _collect_corrections(cur, company_id, project_id, role, as_of, project_name=None):
    source = "payment_corrections"
    if not _table_ready(cur, "supplier_payment_operations"):
        return _unconfirmed(company_id, project_id, role, source, as_of, reason="table_missing")
    operations = _fetch(
        cur,
        """SELECT id, company_id, amount, reverses_id, reason, payment_date, kind,
                  document_kind, document_id, project_payment_id
             FROM supplier_payment_operations
            WHERE company_id=%s
            ORDER BY id""",
        (company_id,),
    )
    documents = {}
    if _table_ready(cur, "supplier_payment_documents"):
        for row in _fetch(
            cur,
            """SELECT document_kind, document_id, project_name
                 FROM supplier_payment_documents
                WHERE company_id=%s""",
            (company_id,),
        ):
            documents[(row.get("document_kind"), row.get("document_id"))] = row
    project_payments = {}
    if _table_ready(cur, "project_payments"):
        for row in _fetch(
            cur,
            """SELECT id, project_name FROM project_payments WHERE company_id=%s""",
            (company_id,),
        ):
            project_payments[row.get("id")] = row
    projects = _company_projects(cur, company_id)
    allocations = _allocation_projects(cur, company_id)
    records = []
    ready = True
    ambiguous = False
    for row in operations:
        kind = _as_text(row.get("kind"))
        if kind not in CORRECTION_OPERATION_KINDS and not row.get("reverses_id"):
            continue
        if kind == "payment":
            continue
        resolved_project, is_ambiguous = _resolve_operation_project(
            row, documents, project_payments, projects, allocations
        )
        if is_ambiguous:
            ambiguous = True
            continue
        if resolved_project != project_id:
            continue
        original = row.get("reverses_id") or row.get("document_id")
        record = {
            "id": row.get("id"),
            "company_id": row.get("company_id"),
            "original_payment_id": ("spo-" + str(row.get("reverses_id"))) if row.get("reverses_id") else original,
            "cancel_amount": _as_text(row.get("amount")),
            "basis": _as_text(row.get("reason")),
            "kind": kind,
            "project_id": resolved_project,
        }
        if not record["original_payment_id"] or not record["cancel_amount"] or not record["basis"]:
            ready = False
        records.append(record)
    if ambiguous:
        return _unconfirmed(
            company_id, project_id, role, source, as_of, records, "ambiguous_project_link"
        )
    if not records:
        return _unconfirmed(company_id, project_id, role, source, as_of, [], "empty_unconfirmed")
    if not ready:
        return _unconfirmed(company_id, project_id, role, source, as_of, records, "fields_missing")
    return _confirmed(company_id, project_id, role, source, "corrections-" + str(len(records)), as_of, records)
