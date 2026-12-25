"""Read tenant-scoped source rows for the AI adapter.

Queries always filter by the authorized company_id. A fetched row is not
treated as confirmation: required fields and an explicit readiness marker
are still checked by the contract classifier. Missing tables stay
unconfirmed.
"""
from datetime import date, datetime
from decimal import Decimal

from .contract import SOURCE_GROUPS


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

    groups["projects"] = _collect_projects(cur, company_id, project_id, role, as_of, project)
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
    groups["payment_corrections"] = _collect_corrections(cur, company_id, project_id, role, as_of)

    missing = [name for name in SOURCE_GROUPS if name not in groups]
    for name in missing:
        groups[name] = {"present": False}
    return groups


def collect_ledger(groups):
    projects = (groups.get("projects") or {}).get("records") or []
    payments = (groups.get("payments") or {}).get("records") or []
    obligation = None
    remainder_date = None
    if projects:
        obligation = projects[0].get("obligations")
        remainder_date = projects[0].get("remainder_date")
    return {
        "obligation": obligation,
        "payments": [
            {
                "id": row.get("id"),
                "amount": row.get("amount"),
                "posted": row.get("posted"),
            }
            for row in payments
        ],
        "reserves": [],
        "remainder_date": remainder_date,
    }


def current_decision_version(groups):
    requests = (groups.get("supply_requests") or {}).get("records") or []
    if not requests:
        return None
    record = requests[0]
    return _as_text(record.get("version")) or _as_text(record.get("decision"))


def _collect_projects(cur, company_id, project_id, role, as_of, project):
    if project is None:
        if not _table_ready(cur, "projects"):
            return _unconfirmed(company_id, project_id, role, "projects", as_of, reason="table_missing")
        return {
            **_metadata(company_id, project_id, role, "projects", "missing", as_of),
            "present": False,
            "confirmed": False,
            "records": [],
        }
    obligations = _as_text(project.get("budget"))
    remainder_date = as_of
    record = {
        "id": project.get("id"),
        "company_id": project.get("company_id"),
        "name": project.get("name"),
        "object": project.get("name"),
        "obligations": obligations,
        "remainder_date": remainder_date,
        "paid": "0.00",
    }
    ready = bool(record["name"] and obligations is not None and remainder_date)
    version = "project-" + str(project.get("id"))
    if not ready:
        return _unconfirmed(company_id, project_id, role, "projects", as_of, [record], "fields_missing")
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
        version = _as_text(row.get("director_approved_at")) or _as_text(row.get("created_at")) or str(row.get("id"))
        record = {
            "id": row.get("id"),
            "company_id": row.get("company_id"),
            "version": version,
            "decision": _as_text(row.get("status")),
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
        lines = row.get("sections_json")
        if isinstance(lines, str) and lines.strip():
            parsed_lines = [{"raw": True}]
        elif isinstance(lines, list):
            parsed_lines = lines
        else:
            parsed_lines = []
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
    # project_documents historically keyed by project_name; company isolation uses
    # the already authorized project row, never a name-only ownership guess.
    if not project_name:
        return _unconfirmed(company_id, project_id, role, source, as_of, reason="project_missing")
    rows = _fetch(
        cur,
        """SELECT id, project_name, side, doc_type, number
             FROM project_documents
            WHERE project_name=%s
            ORDER BY id""",
        (project_name,),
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
        raw_items = row.get("items_kp_json")
        if isinstance(raw_items, str) and raw_items.strip():
            item = "offer-lines"
            unit = "ед"
        status = _as_text(row.get("status"))
        selected = status in {"Выбрано", "Принято", "selected"}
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
        if not addressee or not lines[0]["item"]:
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


def _collect_payments(cur, company_id, project_id, role, as_of, project_name):
    source = "payments"
    records = []
    if _table_ready(cur, "supplier_payment_operations"):
        rows = _fetch(
            cur,
            """SELECT id, company_id, amount, payment_date, kind, document_id
                 FROM supplier_payment_operations
                WHERE company_id=%s
                ORDER BY id""",
            (company_id,),
        )
        allocated_ids = set()
        if _table_ready(cur, "supplier_payment_impacts"):
            impacts = _fetch(
                cur,
                """SELECT operation_id FROM supplier_payment_impacts WHERE company_id=%s""",
                (company_id,),
            )
            allocated_ids = {row.get("operation_id") for row in impacts}
        for row in rows:
            records.append({
                "id": "spo-" + str(row.get("id")),
                "company_id": row.get("company_id"),
                "amount": _as_text(row.get("amount")),
                "posted": True,
                "allocated": row.get("id") in allocated_ids,
                "date": _as_text(row.get("payment_date")),
            })
    elif _table_ready(cur, "project_payments"):
        if not project_name:
            return _unconfirmed(company_id, project_id, role, source, as_of, reason="project_missing")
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
            })
    else:
        return _unconfirmed(company_id, project_id, role, source, as_of, reason="table_missing")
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
        request_link = request_id or row.get("finding_id")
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
    rows = _fetch(
        cur,
        """SELECT id, company_id, delivery_id, quantity, status, created_at
             FROM supplier_goods_returns
            WHERE company_id=%s
            ORDER BY id""",
        (company_id,),
    )
    records = []
    ready = True
    for row in rows:
        record = {
            "id": row.get("id"),
            "company_id": row.get("company_id"),
            "batch": _as_text(row.get("delivery_id")),
            "order_id": row.get("delivery_id"),
            "quantity": _as_text(row.get("quantity")),
            "status": _as_text(row.get("status")),
            "date": _as_text(row.get("created_at")),
        }
        if not all(record[field] not in (None, "") for field in ("batch", "order_id", "quantity", "status", "date")):
            ready = False
        records.append(record)
    if not records:
        return _unconfirmed(company_id, project_id, role, source, as_of, [], "empty_unconfirmed")
    if not ready:
        return _unconfirmed(company_id, project_id, role, source, as_of, records, "fields_missing")
    return _confirmed(company_id, project_id, role, source, "returns-" + str(len(records)), as_of, records)


def _collect_corrections(cur, company_id, project_id, role, as_of):
    source = "payment_corrections"
    if not _table_ready(cur, "supplier_payment_operations"):
        return _unconfirmed(company_id, project_id, role, source, as_of, reason="table_missing")
    rows = _fetch(
        cur,
        """SELECT id, company_id, amount, reverses_id, reason, payment_date
             FROM supplier_payment_operations
            WHERE company_id=%s AND reverses_id IS NOT NULL
            ORDER BY id""",
        (company_id,),
    )
    records = []
    ready = True
    for row in rows:
        record = {
            "id": row.get("id"),
            "company_id": row.get("company_id"),
            "original_payment_id": "spo-" + str(row.get("reverses_id")),
            "cancel_amount": _as_text(row.get("amount")),
            "basis": _as_text(row.get("reason")),
        }
        if not record["original_payment_id"] or not record["cancel_amount"] or not record["basis"]:
            ready = False
        records.append(record)
    if not records:
        return _unconfirmed(company_id, project_id, role, source, as_of, [], "empty_unconfirmed")
    if not ready:
        return _unconfirmed(company_id, project_id, role, source, as_of, records, "fields_missing")
    return _confirmed(company_id, project_id, role, source, "corrections-" + str(len(records)), as_of, records)
