"""Delivery facts a buyer may show to the supplier addressed by one request.

The flag defaults off. A supplier sees the facts only for a request that names
that supplier. The document is limited to the delivery address, the person who
accepts the goods, the time window and desired date, and the contract between
this company and that supplier.
"""

from datetime import date, datetime

DISCLOSURE_FIELDS = (
    "deliveryAddress",
    "receiverName",
    "receiverPhone",
    "acceptanceWindow",
    "desiredDeliveryDate",
    "contractNumber",
    "contractDate",
)

LEAKED_REQUEST_FIELDS = (
    "deliveryAddress",
    "contactName",
    "contactEmail",
    "contactPhone",
)

DELIVERY_TOGGLE_ROLES = frozenset(("директор", "зам_директора", "снабженец"))


def can_toggle_supplier_delivery(role):
    return str(role or "").strip() in DELIVERY_TOGGLE_ROLES


def empty_disclosure():
    return {field: "" for field in DISCLOSURE_FIELDS}


def build_disclosure(
    *,
    delivery_address="",
    project_address="",
    receiver_name="",
    receiver_phone="",
    acceptance_window="",
    desired_delivery_date="",
    contract_number="",
    contract_date="",
):
    address = _text(delivery_address) or _text(project_address)
    return {
        "deliveryAddress": address,
        "receiverName": _text(receiver_name),
        "receiverPhone": _text(receiver_phone),
        "acceptanceWindow": _text(acceptance_window),
        "desiredDeliveryDate": _text(desired_delivery_date),
        "contractNumber": _text(contract_number),
        "contractDate": _text(contract_date),
    }


def present_supplier_request(row, disclosure=None):
    """Drop delivery facts unless this viewer is allowed to see this request's copy."""
    result = dict(row or {})
    for field in LEAKED_REQUEST_FIELDS:
        result.pop(field, None)
    result.pop("showSupplierDelivery", None)
    result.pop("supplierDeliveryVisibility", None)
    if disclosure is None:
        result.pop("supplierDelivery", None)
        return result
    result["supplierDelivery"] = {
        field: _text((disclosure or {}).get(field))
        for field in DISCLOSURE_FIELDS
    }
    return result


def ensure_delivery_visibility_columns(cur):
    from ..supply_runtime_schema import DELIVERY_FIELDS, schema_ready
    if schema_ready(cur, {"supply_requests": DELIVERY_FIELDS}):
        return
    cur.execute(
        "ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS show_supplier_delivery BOOLEAN NOT NULL DEFAULT FALSE"
    )
    cur.execute(
        "ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS delivery_window TEXT NOT NULL DEFAULT ''"
    )
    cur.execute(
        "ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS supplier_delivery_visibility_actor_name TEXT NOT NULL DEFAULT ''"
    )
    cur.execute(
        "ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS supplier_delivery_visibility_actor_role TEXT NOT NULL DEFAULT ''"
    )
    cur.execute(
        "ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS supplier_delivery_visibility_changed_at TIMESTAMP"
    )


def annotate_delivery_visibility(cur, rows, user, supplier_ids=None):
    """Attach the toggle for buyers, and the delivery copy only for an addressee."""
    rows = [dict(row) for row in rows or []]
    ids = sorted({int(row["id"]) for row in rows if row.get("id")})
    if not ids:
        return rows
    ensure_delivery_visibility_columns(cur)
    cur.execute(
        """SELECT id, COALESCE(show_supplier_delivery, FALSE) AS show_supplier_delivery,
                  COALESCE(delivery_window, '') AS delivery_window,
                  COALESCE(delivery_address, '') AS delivery_address,
                  date, project_id, project, company_id, requester_snapshot_json,
                  COALESCE(supplier_delivery_visibility_actor_name, '') AS actor_name,
                  COALESCE(supplier_delivery_visibility_actor_role, '') AS actor_role,
                  supplier_delivery_visibility_changed_at AS changed_at
             FROM supply_requests WHERE id = ANY(%s)""",
        (ids,),
    )
    stored = {int(row["id"]): row for row in cur.fetchall()}
    supplier = str((user or {}).get("role") or "") == "поставщик"
    viewer_ids = _ids(supplier_ids)
    recipients = _recipients(cur, ids) if supplier else {}
    for row in rows:
        meta = stored.get(int(row.get("id") or 0))
        if not meta:
            continue
        if not supplier:
            row["showSupplierDelivery"] = bool(meta["show_supplier_delivery"])
            row["deliveryWindow"] = meta["delivery_window"] or ""
            if not _text(row.get("deliveryAddress")):
                row["deliveryAddress"] = meta["delivery_address"] or ""
            row["supplierDeliveryVisibility"] = {
                "actorName": meta["actor_name"] or "",
                "actorRole": meta["actor_role"] or "",
                "changedAt": _stamp(meta["changed_at"]),
            }
            continue
        supplier_id = _addressed_supplier_id(viewer_ids, recipients.get(int(row["id"]), []), row.get("selectedSuppliers"))
        if not meta["show_supplier_delivery"] or not supplier_id:
            row["_supplierDelivery"] = None
            continue
        number, contract_date = _contract(cur, meta["company_id"], supplier_id)
        snapshot = meta["requester_snapshot_json"] if isinstance(meta["requester_snapshot_json"], dict) else {}
        if isinstance(meta["requester_snapshot_json"], str):
            import json
            try:
                snapshot = json.loads(meta["requester_snapshot_json"])
            except (TypeError, ValueError):
                snapshot = {}
        receiver_name = (snapshot or {}).get("contactName")
        row["_supplierDelivery"] = build_disclosure(
            delivery_address=meta["delivery_address"],
            project_address=_project_address(cur, meta["company_id"], meta["project_id"], meta["project"]),
            receiver_name=receiver_name,
            receiver_phone=choose_receiver_phone(
                (snapshot or {}).get("contactPhone"),
                _profile_phone(cur, meta["company_id"], receiver_name),
                (snapshot or {}).get("companyPhone"),
                _company_phone(cur, meta["company_id"]),
            ),
            acceptance_window=meta["delivery_window"],
            desired_delivery_date=meta["date"],
            contract_number=number,
            contract_date=contract_date,
        )
    return rows


def _ids(values):
    result = []
    for value in values or []:
        try:
            number = int(value)
        except (TypeError, ValueError):
            continue
        if number > 0 and number not in result:
            result.append(number)
    return result


def _recipients(cur, request_ids):
    cur.execute("SELECT to_regclass('public.supply_request_recipients') AS relation")
    if not _relation(cur.fetchone()):
        return {}
    cur.execute(
        """SELECT request_id, company_id, target_supplier_id, supplier_id,
                  COALESCE(supplier_group_ids, '{}'::int[]) AS supplier_group_ids,
                  COALESCE(visible_to_supplier, FALSE) AS visible_to_supplier
             FROM supply_request_recipients
            WHERE request_id = ANY(%s)""",
        (request_ids,),
    )
    grouped = {}
    for row in cur.fetchall():
        grouped.setdefault(int(row["request_id"]), []).append(row)
    return grouped


def _addressed_supplier_id(viewer_ids, recipients, selected_suppliers):
    viewer = set(viewer_ids)
    visible = [row for row in recipients if row.get("visible_to_supplier")]
    for row in visible:
        names = _ids([row.get("target_supplier_id"), row.get("supplier_id"), *(row.get("supplier_group_ids") or [])])
        if viewer.intersection(names):
            exact = int(row.get("target_supplier_id") or 0)
            if exact > 0:
                return exact
            return next(iter(viewer.intersection(names)))
    if recipients:
        return None
    for supplier_id in _ids(selected_suppliers):
        if supplier_id in viewer:
            return supplier_id
    return None


def _project_address(cur, company_id, project_id, project_name):
    cur.execute(
        """SELECT 1 FROM information_schema.columns
            WHERE table_schema='public' AND table_name='projects' AND column_name='address'"""
    )
    if not cur.fetchone():
        return ""
    if project_id:
        cur.execute(
            "SELECT COALESCE(address, '') AS address FROM projects WHERE company_id=%s AND id=%s",
            (company_id, project_id),
        )
    else:
        cur.execute(
            "SELECT COALESCE(address, '') AS address FROM projects WHERE company_id=%s AND BTRIM(name)=BTRIM(%s) ORDER BY id LIMIT 1",
            (company_id, project_name or ""),
        )
    row = cur.fetchone()
    if not row:
        return ""
    return row.get("address") if isinstance(row, dict) else row[0]


def _relation(row):
    if not row:
        return None
    return row.get("relation") if isinstance(row, dict) else row[0]


def _contract(cur, company_id, supplier_id):
    cur.execute("SELECT to_regclass('public.supplier_contract_versions') AS relation")
    versions = _relation(cur.fetchone())
    cur.execute("SELECT to_regclass('public.supplier_contract_registry') AS relation")
    registry = _relation(cur.fetchone())
    if not versions or not registry:
        return "", ""
    transactional = not getattr(getattr(cur, "connection", None), "autocommit", True)
    if transactional:
        cur.execute("SAVEPOINT supplier_delivery_contract")
    try:
        cur.execute(
            """SELECT c.snapshot_json
                 FROM supplier_contract_versions c
                 JOIN supplier_contract_registry_versions m
                   ON m.contract_version_id=c.id AND m.company_id=c.company_id
                 JOIN supplier_contract_registry r
                   ON r.id=m.registry_id AND r.company_id=c.company_id
                WHERE c.company_id=%s AND r.supplier_id=%s AND COALESCE(r.archived, FALSE)=FALSE
                  AND c.reviewed_at IS NOT NULL
                ORDER BY c.reviewed_at DESC, c.id DESC
                LIMIT 1""",
            (company_id, supplier_id),
        )
        row = cur.fetchone()
        if transactional:
            cur.execute("RELEASE SAVEPOINT supplier_delivery_contract")
    except Exception:
        if transactional:
            cur.execute("ROLLBACK TO SAVEPOINT supplier_delivery_contract")
        return "", ""
    if not row:
        return "", ""
    snapshot = row.get("snapshot_json") if isinstance(row, dict) else row[0]
    if isinstance(snapshot, str):
        import json
        try:
            snapshot = json.loads(snapshot)
        except (TypeError, ValueError):
            snapshot = {}
    if not isinstance(snapshot, dict):
        return "", ""
    return _text(snapshot.get("number")), _text(snapshot.get("date"))


def choose_receiver_phone(*values):
    for value in values:
        phone = _text(value)
        if phone:
            return phone
    return ""


def _column(cur, table, column):
    cur.execute(
        """SELECT 1 FROM information_schema.columns
            WHERE table_schema='public' AND table_name=%s AND column_name=%s""",
        (table, column),
    )
    return bool(cur.fetchone())


def _company_phone(cur, company_id):
    if not company_id or not _column(cur, "company_requisites", "phone"):
        return ""
    cur.execute("SELECT phone FROM company_requisites WHERE company_id=%s", (company_id,))
    row = cur.fetchone()
    return _text(row.get("phone") if isinstance(row, dict) else row[0] if row else "")


def _profile_phone(cur, company_id, name):
    """Phone of the named receiver in this company, from staff or the master profile."""
    person = _text(name)
    if not person or not company_id:
        return ""
    if _column(cur, "staff", "phone") and _column(cur, "staff", "company_id"):
        cur.execute(
            """SELECT COALESCE(phone, '') AS phone FROM staff
                WHERE company_id=%s AND lower(btrim(name))=lower(%s)
                  AND btrim(COALESCE(phone, ''))<>''
                ORDER BY id LIMIT 1""",
            (company_id, person),
        )
        row = cur.fetchone()
        phone = (row.get("phone") if isinstance(row, dict) else (row[0] if row else "")) if row else ""
        if _text(phone):
            return _text(phone)
    if _column(cur, "master_profiles", "phone") and _column(cur, "users", "company_id"):
        cur.execute(
            """SELECT COALESCE(profile.phone, '') AS phone
                 FROM master_profiles profile
                 JOIN users account ON account.id=profile.user_id
                WHERE account.company_id=%s AND lower(btrim(account.name))=lower(%s)
                  AND btrim(COALESCE(profile.phone, ''))<>''
                ORDER BY profile.id LIMIT 1""",
            (company_id, person),
        )
        row = cur.fetchone()
        phone = (row.get("phone") if isinstance(row, dict) else (row[0] if row else "")) if row else ""
        if _text(phone):
            return _text(phone)
    return ""


def _text(value):
    if isinstance(value, (date, datetime)):
        return value.isoformat()[:10] if not isinstance(value, datetime) or value.hour == value.minute == value.second == 0 else value.isoformat()
    return " ".join(str(value or "").split()).strip()


def _stamp(value):
    if value is None:
        return ""
    return value.isoformat() if isinstance(value, datetime) else str(value)
