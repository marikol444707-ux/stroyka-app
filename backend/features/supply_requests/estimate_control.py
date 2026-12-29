"""Supply estimate control and supplier-offer event helpers.

Moved verbatim from backend/main.py. main.py re-exports these names so existing
callers, registrations and tests keep working. Names that still live in main.py
are installed by bind_main_dependencies before any call. Those call wrappers
read main.py's current function, so a test that replaces a helper on main.py is
still the one that runs. This module does not import backend.main.
"""

from fastapi import HTTPException
import json
import psycopg2.extras


# Filled by bind_main_dependencies. The names stay so the moved bodies are unchanged.
WORKER_EXECUTION_ROLES = None
_cursor_rows_as_dicts = None
_ensure_supply_request_recipients_table = None
_estimate_import_line_total_backend = None
_estimate_imported_quantity = None
_estimate_item_key_candidates = None
_estimate_item_sum_backend = None
_estimate_item_type_backend = None
_estimate_material_plan_issue_backend = None
_estimate_material_sum_backend = None
_estimate_sections = None
_float_or_zero = None
_is_invoice_consumable_material = None
_json_list_or_empty = None
_material_control_key = None
_material_match_tokens = None
_material_name_match_score = None
_norm_base_unit = None
_norm_key_text = None
_payment_ledger_available = None
_positive_int_or_none = None
_require_unmanaged_payment_document = None
_row_get = None
current_supplier_access_ids = None
get_db = None
has_package_access = None
sanitize_supplier_request_response = None
supplier_offer_targets_for_groups = None
supplier_offer_visibility_filter = None
supplier_recipient_identity_filter = None


def bind_main_dependencies(**deps):
    globals().update(deps)


def _sanitize_estimate_control_money(value):
    if isinstance(value, dict):
        return {
            key: _sanitize_estimate_control_money(val)
            for key, val in value.items()
            if key not in ("plannedSum", "plannedWorkSum", "supplierPrice", "pricePerUnit", "totalPrice", "price", "amount", "total")
        }
    if isinstance(value, list):
        return [_sanitize_estimate_control_money(item) for item in value]
    return value


def _supply_project_has_active_reviewer(
    cur,
    company_id,
    project_name,
):
    """Return whether the company has an active reviewer assigned here."""

    try:
        normalized_company_id = int(company_id or 0)
    except (TypeError, ValueError):
        return True

    normalized_project_name = str(
        project_name or ""
    ).strip()

    # Warehouse and project-less requests have no project foreman.
    if (
        normalized_company_id <= 0
        or not normalized_project_name
    ):
        return normalized_company_id <= 0

    if normalized_project_name == "Основной склад":
        return False

    cur.execute(
        """
        SELECT EXISTS (
            SELECT 1
              FROM user_company_roles AS membership
              JOIN users
                ON users.id=membership.user_id
               AND COALESCE(users.active,TRUE)=TRUE
              LEFT JOIN projects AS target_project
                ON target_project.company_id=
                   membership.company_id
               AND LOWER(BTRIM(target_project.name))=
                   LOWER(BTRIM(%s))
               AND COALESCE(
                       target_project.archived,
                       FALSE
                   )=FALSE
             WHERE membership.company_id=%s
               AND membership.role IN (
                   'прораб',
                   'главный_инженер'
               )
               AND COALESCE(
                       membership.active,
                       TRUE
                   )=TRUE
               AND (
                    users.project_id=target_project.id
                 OR LOWER(BTRIM(
                        COALESCE(users.project_name,'')
                    ))=LOWER(BTRIM(%s))
                 OR EXISTS (
                        SELECT 1
                          FROM jsonb_array_elements_text(
                              CASE
                                  WHEN jsonb_typeof(
                                      membership.assigned_projects
                                  )='array'
                                  THEN membership.assigned_projects
                                  ELSE '[]'::jsonb
                              END
                          ) AS assigned(project_name)
                         WHERE LOWER(BTRIM(
                                   assigned.project_name
                               ))=LOWER(BTRIM(%s))
                    )
                 OR EXISTS (
                        SELECT 1
                          FROM jsonb_array_elements_text(
                              CASE
                                  WHEN jsonb_typeof(
                                      users.assigned_projects
                                  )='array'
                                  THEN users.assigned_projects
                                  ELSE '[]'::jsonb
                              END
                          ) AS assigned(project_name)
                         WHERE LOWER(BTRIM(
                                   assigned.project_name
                               ))=LOWER(BTRIM(%s))
                    )
               )
        ) AS has_reviewer
        """,
        (
            normalized_project_name,
            normalized_company_id,
            normalized_project_name,
            normalized_project_name,
            normalized_project_name,
        ),
    )

    row = cur.fetchone()
    if not row:
        return False

    if hasattr(row, "get"):
        return bool(row.get("has_reviewer"))

    return bool(row[0])

def _supply_response_for_role(row, user: dict):
    data = dict(row) if row else {}
    role = (user.get("role") or "").strip().lower()
    if role == "поставщик":
        return sanitize_supplier_request_response(data)
    from .decisions import outside_line, dispatch_reason
    dispatch_reason(data)
    if any(outside_line(line) for line in _json_list_or_empty(data.get("itemsJson"))):
        data['outsideEstimate'] = True
    if role not in ("прораб","кладовщик","стройконтроль","технадзор") and role not in WORKER_EXECUTION_ROLES:
        return data
    items = _json_list_or_empty(data.get("itemsJson"))
    if items or data.get("itemsJson"):
        data["itemsJson"] = json.dumps(
            _sanitize_estimate_control_money(items),
            ensure_ascii=False,
        )
    return data

def _ensure_supply_runtime_columns(cur):
    """Поднимает колонки снабжения для старых баз, где миграция могла не пройти."""
    from ..supply_runtime_schema import SUPPLY_COLUMNS, schema_ready
    if schema_ready(cur, SUPPLY_COLUMNS):
        _ensure_supply_request_recipients_table(cur)
        return
    cur.execute("ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS company_id INT")
    cur.execute("ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS project_id INT")
    cur.execute("ALTER TABLE supplier_offers ADD COLUMN IF NOT EXISTS company_id INT")
    cur.execute("ALTER TABLE supplier_offers ADD COLUMN IF NOT EXISTS party_snapshot_json JSONB")
    cur.execute("ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS company_id INT")
    cur.execute("ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS work_package VARCHAR(100)")
    cur.execute("ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS delivery_address TEXT DEFAULT ''")
    cur.execute("ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS delivery_warehouse_target TEXT CHECK (delivery_warehouse_target IN ('object','main'))")
    cur.execute("ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS requester_snapshot_json JSONB")
    cur.execute("ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS show_supplier_delivery BOOLEAN NOT NULL DEFAULT FALSE")
    cur.execute("ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS delivery_window TEXT NOT NULL DEFAULT ''")
    cur.execute("ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS supplier_delivery_visibility_actor_name TEXT NOT NULL DEFAULT ''")
    cur.execute("ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS supplier_delivery_visibility_actor_role TEXT NOT NULL DEFAULT ''")
    cur.execute("ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS supplier_delivery_visibility_changed_at TIMESTAMP")
    cur.execute("ALTER TABLE supply_deliveries ADD COLUMN IF NOT EXISTS company_id INT")
    cur.execute("ALTER TABLE supply_deliveries ADD COLUMN IF NOT EXISTS work_package VARCHAR(100)")
    cur.execute("ALTER TABLE supply_deliveries ADD COLUMN IF NOT EXISTS delivery_warehouse_target TEXT CHECK (delivery_warehouse_target IN ('object','main'))")
    cur.execute("ALTER TABLE supply_claims ADD COLUMN IF NOT EXISTS work_package VARCHAR(100)")
    cur.execute("ALTER TABLE supply_history ADD COLUMN IF NOT EXISTS company_id INT")
    cur.execute("ALTER TABLE supply_history ADD COLUMN IF NOT EXISTS work_package VARCHAR(100) DEFAULT ''")
    cur.execute("ALTER TABLE supply_history ADD COLUMN IF NOT EXISTS request_id INT")
    cur.execute("ALTER TABLE supply_history ADD COLUMN IF NOT EXISTS delivery_id INT")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS company_id INT")
    cur.execute("ALTER TABLE warehouse_history ADD COLUMN IF NOT EXISTS company_id INT")
    _ensure_supply_request_recipients_table(cur)

def _normalize_supplier_ids(value) -> list:
    if value is None:
        return []
    raw = value if isinstance(value, (list, tuple, set)) else [value]
    ids = []
    for item in raw:
        try:
            supplier_id = int(item)
        except (TypeError, ValueError):
            continue
        if supplier_id > 0 and supplier_id not in ids:
            ids.append(supplier_id)
    return ids

def _create_supplier_offer_requests(cur, request_id: int, supplier_ids, ai_ids=None, company_id=None, *, targets=None) -> list:
    created = []
    ledger_present = _payment_ledger_available(cur)
    if company_id is None:
        cur.execute("SELECT company_id FROM supply_requests WHERE id=%s LIMIT 1", (request_id,))
        company_id = _row_get(cur.fetchone(), "company_id", 0, None)
    for target in targets if targets is not None else supplier_offer_targets_for_groups(cur, supplier_ids, ai_ids):
        supplier_id = target["target_id"]
        scope_ids = target["scope_ids"] or [supplier_id]
        ai_recommended = bool(target.get("ai_recommended"))
        cur.execute(
            "SELECT id, status, company_id FROM supplier_offers WHERE request_id=%s AND supplier_id = ANY(%s) ORDER BY id DESC LIMIT 1"
            + (" FOR UPDATE" if ledger_present else ""),
            (request_id, scope_ids))
        existing = cur.fetchone()
        if existing:
            if ledger_present and existing['company_id'] != company_id:
                raise HTTPException(409, 'Компания КП не совпадает с компанией заявки')
            if (existing.get("status") or "") in ("Отозвано", "Отклонено"):
                if ledger_present:
                    # The caller holds the company lock before request/offer
                    # locks. Check ALL bound invoices, including cancelled and
                    # zero-paid rows, and their forward/reverse warehouse links.
                    # A request-only invoice has no unambiguous offer attribution:
                    # its registered evidence must also prevent financial reset.
                    cur.execute('''SELECT id,company_id FROM supplier_invoices
                        WHERE offer_id=%s OR (request_id=%s AND offer_id IS NULL)
                        ORDER BY id FOR UPDATE''', (existing['id'], request_id))
                    for invoice in cur.fetchall():
                        if invoice['company_id'] != company_id:
                            raise HTTPException(409, 'Компания счёта КП требует сверки')
                        _require_unmanaged_payment_document(cur, 'invoice', invoice['id'])
                if target.get("guest_email"):
                    from ..supplier_access.email_attempts import prepare_guest_email_for_new_offer
                    try:
                        prepare_guest_email_for_new_offer(cur, request_id, company_id, supplier_id)
                    except ValueError as exc:
                        raise HTTPException(409, str(exc)) from exc
                cur.execute(
                    "UPDATE supplier_offers SET supplier_id=%s, company_id=%s, status=%s, price_per_unit=NULL, total_price=NULL, delivery_days=NULL, "
                    "notes=NULL, payment_terms=%s, vat_included=TRUE, pdf_url=NULL, valid_until=NULL, "
                    "supplier_message='', requested_at=NOW(), responded_at=NULL, ai_recommended=%s, "
                    "delivery_status=NULL, items_kp_json=NULL WHERE id=%s RETURNING id",
                    (supplier_id, company_id, 'Ожидает ответа', 'Постоплата', ai_recommended, existing.get("id")))
                created.append(cur.fetchone()['id'])
            continue
        cur.execute(
            "INSERT INTO supplier_offers (request_id, supplier_id, company_id, status, ai_recommended, requested_at) "
            "VALUES (%s, %s, %s, %s, %s, NOW()) RETURNING id",
            (request_id, supplier_id, company_id, 'Ожидает ответа', ai_recommended))
        created.append(cur.fetchone()['id'])
    return created

def _supply_item_quantity(item: dict) -> float:
    try:
        return float((item or {}).get("quantity") or 0)
    except (TypeError, ValueError):
        return 0.0

def _supply_work_package(value: str = "") -> str:
    return (value or "Основная").strip() or "Основная"

def _normalize_supply_request_items(raw_items, material_name: str = "", quantity: float = 0, unit: str = "шт", work_package: str = ""):
    request_package = _supply_work_package(work_package)
    items = []
    for raw in raw_items or []:
        if not isinstance(raw, dict):
            continue
        name = (raw.get("materialName") or raw.get("material_name") or raw.get("name") or "").strip()
        if not name or _supply_item_quantity(raw) <= 0:
            continue
        item_package = _supply_work_package(raw.get("workPackage") or raw.get("work_package") or request_package)
        cleaned = dict(raw)
        cleaned["materialName"] = name
        cleaned["quantity"] = _supply_item_quantity(raw)
        cleaned["unit"] = _norm_base_unit(raw.get("unit") or unit or "шт") or "шт"
        cleaned["workPackage"] = item_package
        cleaned.pop("work_package", None)
        items.append(cleaned)
    if not items and material_name:
        items = [{
            "materialName": material_name,
            "quantity": _supply_item_quantity({"quantity": quantity}),
            "unit": _norm_base_unit(unit or "шт") or "шт",
            "workPackage": request_package,
        }]
    return items

def _resolve_supply_request_package(user: dict, items: list, header_package: str = "") -> str:
    header = _supply_work_package(header_package)
    packages = sorted(set([
        _supply_work_package(item.get("workPackage") or item.get("work_package") or header)
        for item in items
        if isinstance(item, dict)
    ] or [header]))
    if len(packages) > 1:
        raise HTTPException(
            status_code=400,
            detail="Одна заявка снабжения не может смешивать разные разделы сметы: "
            + ", ".join(packages)
            + ". Создайте отдельную заявку по каждому разделу.",
        )
    package_name = packages[0] if packages else header
    if not has_package_access(user, package_name or "Основная"):
        raise HTTPException(status_code=403, detail="Нет доступа к разделу сметы заявки: " + (package_name or "Основная"))
    for item in items:
        item["workPackage"] = package_name
        item.pop("work_package", None)
    return package_name

def _resolve_material_alias(cur, project: str, name: str, unit: str = "", *, company_id=None, project_id=None):
    try:
        from backend.features.material_aliases.runtime import owned_aliases_enabled, resolve_owned_alias
    except ModuleNotFoundError:
        from features.material_aliases.runtime import owned_aliases_enabled, resolve_owned_alias
    if owned_aliases_enabled():
        return resolve_owned_alias(cur, project, name, unit, company_id=company_id, project_id=project_id)
    raw_name = (name or "").strip()
    raw_unit = _norm_base_unit(unit or "")
    if not raw_name or not company_id:
        return None
    project_name = (project or "").strip()
    try:
        cur.execute("""SELECT id, project_name, alias_name, canonical_name, canonical_unit
                       FROM material_aliases
                       WHERE active=TRUE
                         AND company_id=%s
                         AND (project_name=%s OR COALESCE(project_name,'')='')
                         AND LOWER(TRIM(alias_name))=LOWER(TRIM(%s))
                       ORDER BY CASE WHEN project_name=%s THEN 0 ELSE 1 END, id DESC
                       LIMIT 1""", (company_id, project_name, raw_name, project_name))
        row = cur.fetchone()
        if row:
            return {
                "id": _row_get(row, "id", 0),
                "projectName": _row_get(row, "project_name", 1, ""),
                "aliasName": _row_get(row, "alias_name", 2, raw_name),
                "canonicalName": _row_get(row, "canonical_name", 3, raw_name),
                "canonicalUnit": _row_get(row, "canonical_unit", 4, raw_unit),
                "matchType": "exact",
            }
        raw_key = _norm_key_text(raw_name)
        cur.execute("""SELECT id, project_name, alias_name, canonical_name, canonical_unit
                       FROM material_aliases
                       WHERE active=TRUE
                         AND company_id=%s
                         AND (project_name=%s OR COALESCE(project_name,'')='')
                       ORDER BY CASE WHEN project_name=%s THEN 0 ELSE 1 END, id DESC""", (company_id, project_name, project_name))
        for alias_row in cur.fetchall() or []:
            alias_name = _row_get(alias_row, "alias_name", 2, "")
            if _norm_key_text(alias_name or "") != raw_key:
                continue
            return {
                "id": _row_get(alias_row, "id", 0),
                "projectName": _row_get(alias_row, "project_name", 1, ""),
                "aliasName": alias_name,
                "canonicalName": _row_get(alias_row, "canonical_name", 3, raw_name),
                "canonicalUnit": _row_get(alias_row, "canonical_unit", 4, raw_unit),
                "matchType": "normalized",
            }
    except Exception as e:
        print("MATERIAL ALIAS RESOLVE ERROR:", str(e))
    return None

def _material_control_key_resolved(cur, project: str, name: str, unit: str = "", *, company_id=None, project_id=None):
    raw_name = (name or "").strip()
    raw_unit = _norm_base_unit(unit or "")
    alias = _resolve_material_alias(cur, project, raw_name, raw_unit, company_id=company_id, project_id=project_id)
    if alias:
        return _material_control_key(alias.get("canonicalName") or raw_name, alias.get("canonicalUnit") or raw_unit)
    return _material_control_key(raw_name, raw_unit)

def _apply_material_alias_to_invoice_item(cur, project: str, item: dict, *, company_id=None, project_id=None):
    if not isinstance(item, dict):
        return item
    raw_name = (item.get("name") or item.get("materialName") or "").strip()
    raw_unit = item.get("unit") or ""
    alias = _resolve_material_alias(cur, project, raw_name, raw_unit, company_id=company_id, project_id=project_id)
    if not alias:
        return item
    canonical_name = (alias.get("canonicalName") or raw_name).strip()
    canonical_unit = _norm_base_unit(alias.get("canonicalUnit") or raw_unit) or raw_unit
    if canonical_name and _norm_key_text(canonical_name) != _norm_key_text(raw_name):
        item.setdefault("invoiceOriginalName", raw_name)
        item.setdefault("originalName", raw_name)
    item["name"] = canonical_name or raw_name
    item["materialName"] = canonical_name or raw_name
    if canonical_unit:
        item["unit"] = canonical_unit
    item["materialAlias"] = {
        "id": alias.get("id"),
        "projectName": alias.get("projectName") or "",
        "aliasName": alias.get("aliasName") or raw_name,
        "canonicalName": canonical_name or raw_name,
        "canonicalUnit": canonical_unit or "",
        "matchType": alias.get("matchType") or "exact",
    }
    if alias.get("matchType") == "company_owned":
        item["materialAlias"].update(companyId=alias["companyId"], projectId=alias["projectId"])
    return item

def _material_units_compatible(unit_a: str = "", unit_b: str = "") -> bool:
    base_a = _norm_base_unit(unit_a or "")
    base_b = _norm_base_unit(unit_b or "")
    return not base_a or not base_b or base_a == base_b

def _supply_material_estimate_control(cur, project_owner: dict, material_name: str, unit: str = "", work_package: str = "", exclude_request_id=None, exclude_stock_qty: float = 0.0):
    try:
        from backend.features.estimate_material_plan.service import is_resource_adjustment, material_plan_contribution
    except ModuleNotFoundError:
        from features.estimate_material_plan.service import is_resource_adjustment, material_plan_contribution
    project = str((project_owner or {}).get("name") or "").strip()
    company_id = _positive_int_or_none((project_owner or {}).get("companyId"))
    project_id = _positive_int_or_none((project_owner or {}).get("id"))
    material_name = (material_name or "").strip()
    if not project or not company_id or not project_id or not material_name:
        return None
    package = _supply_work_package(work_package)
    target_key = _material_control_key_resolved(cur, project, material_name, unit, company_id=company_id, project_id=project_owner["id"])
    planned_qty = planned_sum = 0.0
    matched_rows = 0
    fuzzy_matched_rows = 0
    unit_mismatch_matched_rows = 0
    matched_package = package
    best_match = None
    params = [company_id, project_id]
    package_clause = ""
    # Если пользователь принял накладную/перемещение без явного пакета, не блокируем
    # сразу по "Основная": сначала пробуем найти материал во всех активных пакетах.
    if package and package != "Основная":
        package_clause = " AND COALESCE(NULLIF(work_package,''),'Основная')=%s"
        params.append(package)
    cur.execute("""SELECT id, name, sections_json, COALESCE(work_package,'Основная') AS work_package
                   FROM estimates
                   WHERE company_id=%s
                     AND project_id=%s
                     AND status='Активная'
                     AND COALESCE(smeta_type,'Заказчик') IN ('Заказчик','Материалы')""" + package_clause, tuple(params))
    estimates = _cursor_rows_as_dicts(cur, cur.fetchall())
    estimate_count = len(estimates)
    # The default package may search other packages for legacy receipts.
    # Prefer a match in the requested package irrespective of database order.
    for est in sorted(estimates, key=lambda row: _supply_work_package(row.get("work_package")) != package):
        candidate_package = _supply_work_package(est.get("work_package"))
        if matched_rows and matched_package == package and candidate_package != package:
            break
        for section in _estimate_sections(est.get("sections_json")):
            section_name = section.get("name") or ""
            for item in section.get("items") or []:
                is_material = _estimate_item_type_backend(item, section_name) == "material"
                imported_qty = _estimate_imported_quantity(item)
                is_adjustment = is_resource_adjustment(
                    item,
                    imported_quantity=imported_qty,
                    line_total=_estimate_import_line_total_backend(item),
                )
                material_sum = _estimate_material_sum_backend(item)
                contribution = material_plan_contribution(
                    is_material=is_material,
                    is_adjustment=is_adjustment,
                    imported_quantity=imported_qty,
                    material_sum=material_sum,
                    item_sum=_estimate_item_sum_backend(item),
                    plan_issue=_estimate_material_plan_issue_backend(item, section_name),
                )
                if contribution is None:
                    continue
                qty, plan_sum, _ = contribution
                item_name = (item.get("name") or "").strip()
                item_unit = item.get("unit") or ""
                item_key = _material_control_key_resolved(cur, project, item_name, item_unit, company_id=company_id, project_id=project_owner["id"])
                exact_match = item_key == target_key
                if not _material_units_compatible(unit, item_unit):
                    if item_key[0] == target_key[0]:
                        unit_mismatch_matched_rows += 1
                    continue
                if not exact_match:
                    continue
                match_score = 1.0
                units_compatible = True
                if matched_rows and candidate_package != matched_package:
                    raise HTTPException(409, "Материал есть в нескольких разделах. Укажите раздел сметы.")
                planned_qty += qty
                planned_sum += plan_sum
                matched_rows += 1
                matched_package = candidate_package
                candidate = {
                    "name": item_name,
                    "unit": _norm_base_unit(item_unit or "") or item_unit or "",
                    "workPackage": matched_package,
                    "score": match_score,
                    "exact": exact_match,
                    "unitsCompatible": units_compatible,
                }
                candidate_rank = (
                    1 if candidate["unitsCompatible"] else 0,
                    1 if candidate["exact"] else 0,
                    candidate["score"],
                    len(_material_match_tokens(item_name)),
                )
                best_rank = best_match.get("rank") if best_match else None
                if best_rank is None or candidate_rank > best_rank:
                    candidate["rank"] = candidate_rank
                    best_match = candidate

    stock_qty = 0.0
    stock_packages = [matched_package]
    if matched_package != "Основная":
        stock_packages.append("Основная")
    cur.execute("""SELECT name, unit, quantity FROM materials
                   WHERE company_id=%s AND project=%s
                     AND COALESCE(NULLIF(work_package,''),'Основная') = ANY(%s)""",
                (company_id, project, stock_packages))
    for row in _cursor_rows_as_dicts(cur, cur.fetchall()):
        if _material_control_key_resolved(cur, project, row.get("name"), row.get("unit"), company_id=company_id, project_id=project_owner["id"]) == target_key and _material_units_compatible(unit, row.get("unit")):
            stock_qty += _float_or_zero(row.get("quantity"))

    transferred_qty = 0.0
    transferred_signed_qty = 0.0
    transferred_pending_qty = 0.0
    cur.execute("""SELECT material_name, unit, quantity, COALESCE(signed,FALSE) AS signed
                   FROM material_transfers
                   WHERE company_id=%s
                     AND project_id=%s
                     AND COALESCE(NULLIF(work_package,''),'Основная')=%s
                     AND COALESCE(status,'Активна') <> 'Аннулирована'""",
                (company_id, project_id, matched_package))
    for row in _cursor_rows_as_dicts(cur, cur.fetchall()):
        if _material_control_key_resolved(cur, project, row.get("material_name"), row.get("unit"), company_id=company_id, project_id=project_owner["id"]) == target_key and _material_units_compatible(unit, row.get("unit")):
            qty = _float_or_zero(row.get("quantity"))
            transferred_qty += qty
            if row.get("signed"):
                transferred_signed_qty += qty
            else:
                transferred_pending_qty += qty

    returned_qty = 0.0
    cur.execute("""SELECT material, unit, quantity
                   FROM warehouse_history
                   WHERE company_id=%s AND project=%s
                     AND COALESCE(NULLIF(work_package,''),'Основная')=%s
                     AND LOWER(COALESCE(type,'')) LIKE %s""", (company_id, project, matched_package, "возврат от мастера%"))
    for row in _cursor_rows_as_dicts(cur, cur.fetchall()):
        if _material_control_key_resolved(cur, project, row.get("material"), row.get("unit"), company_id=company_id, project_id=project_owner["id"]) == target_key and _material_units_compatible(unit, row.get("unit")):
            returned_qty += _float_or_zero(row.get("quantity"))

    written_off_qty = 0.0
    cur.execute("""SELECT materials_used
                   FROM work_journal
                   WHERE company_id=%s AND project=%s
                     AND COALESCE(NULLIF(work_package,''),'Основная')=%s
                     AND (material_accounting_version=2 OR COALESCE(status,'') NOT IN ('Аннулировано','Отклонено'))
                     AND COALESCE(materials_used,'') <> ''""", (company_id, project, matched_package))
    for row in _cursor_rows_as_dicts(cur, cur.fetchall()):
        for item in _json_list_or_empty(row.get("materials_used")):
            if not isinstance(item, dict):
                continue
            item_name = item.get("name") or item.get("materialName") or ""
            item_unit = item.get("unit") or unit
            if _material_control_key_resolved(cur, project, item_name, item_unit, company_id=company_id, project_id=project_owner["id"]) == target_key and _material_units_compatible(unit, item_unit):
                written_off_qty += _float_or_zero(item.get("quantity"))

    requested_qty = 0.0
    request_params = [company_id, project, matched_package]
    request_exclude_clause = ""
    if exclude_request_id:
        request_exclude_clause = " AND id<>%s"
        request_params.append(int(exclude_request_id))
    cur.execute("""SELECT id, status, items_json, material_name, quantity, unit, COALESCE(work_package,'Основная') AS work_package
                   FROM supply_requests
                   WHERE company_id=%s AND project=%s
                     AND COALESCE(status,'') NOT IN ('Отклонена','Отменена','Отменена с откатом','Поставлено')
                     AND COALESCE(NULLIF(work_package,''),'Основная')=%s""" + request_exclude_clause,
                tuple(request_params))
    for row in _cursor_rows_as_dicts(cur, cur.fetchall()):
        raw_items = _json_list_or_empty(row.get("items_json"))
        if not raw_items:
            raw_items = [{
                "materialName": row.get("material_name") or "",
                "quantity": row.get("quantity") or 0,
                "unit": row.get("unit") or "",
                "workPackage": row.get("work_package") or matched_package,
            }]
        # Shipments group repeated lines in one request. Deduct the accepted
        # batches once from that request, never once per source line.
        order_qty = 0.0
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            item_name = item.get("materialName") or item.get("name") or ""
            item_unit = item.get("unit") or row.get("unit") or unit
            item_package = _supply_work_package(item.get("workPackage") or item.get("work_package") or row.get("work_package"))
            if item_package != matched_package:
                continue
            if _material_control_key_resolved(cur, project, item_name, item_unit, company_id=company_id, project_id=project_owner["id"]) == target_key and _material_units_compatible(unit, item_unit):
                order_qty += _float_or_zero(item.get("quantity"))
        if order_qty <= 0:
            continue
        delivered_qty = 0.0
        cur.execute("""SELECT material_name, unit, received_quantity, COALESCE(work_package,'Основная') AS work_package
                       FROM supply_deliveries
                       WHERE company_id=%s AND request_id=%s
                         AND COALESCE(status,'') NOT IN ('Отменена','Отклонена')""", (company_id, row.get("id")))
        for delivery_row in _cursor_rows_as_dicts(cur, cur.fetchall()):
            if _supply_work_package(delivery_row.get("work_package")) != matched_package:
                continue
            delivery_unit = delivery_row.get("unit")
            if not _material_units_compatible(unit, delivery_unit):
                continue
            if _material_control_key_resolved(
                cur, project, delivery_row.get("material_name"), delivery_unit,
                company_id=company_id, project_id=project_id,
            ) == target_key:
                delivered_qty += _float_or_zero(delivery_row.get("received_quantity"))
        requested_qty += max(0.0, order_qty - delivered_qty)

    stock_qty = max(0.0, stock_qty - max(0.0, _float_or_zero(exclude_stock_qty)))
    issued_or_consumed_qty = max(written_off_qty, max(0.0, transferred_qty - returned_qty))
    covered_qty = stock_qty + issued_or_consumed_qty
    remaining = planned_qty - covered_qty - requested_qty
    return {
        "status": "no_active_estimate" if estimate_count == 0 else ("no_estimate_material" if matched_rows == 0 else ("shortage_open" if remaining > 0 else "covered")),
        "estimateCount": estimate_count,
        "matchedRows": matched_rows,
        "plannedQty": round(planned_qty, 6),
        "plannedSum": round(planned_sum, 2),
        "stockQty": round(stock_qty, 6),
        "transferredQty": round(transferred_qty, 6),
        "transferredSignedQty": round(transferred_signed_qty, 6),
        "transferredPendingQty": round(transferred_pending_qty, 6),
        "returnedQty": round(returned_qty, 6),
        "writtenOffQty": round(written_off_qty, 6),
        "coveredQty": round(covered_qty, 6),
        "requestedQty": round(requested_qty, 6),
        "remainingQty": round(remaining, 6),
        "workPackage": matched_package,
        "requestedWorkPackage": package,
        "matchedByFuzzy": fuzzy_matched_rows,
        "matchedWithDifferentUnit": unit_mismatch_matched_rows,
        "canonicalName": (best_match or {}).get("name") or "",
        "canonicalUnit": (best_match or {}).get("unit") or "",
        "canonicalWorkPackage": (best_match or {}).get("workPackage") or matched_package,
        "canonicalMatchScore": round(_float_or_zero((best_match or {}).get("score")), 4),
        "canonicalMatchType": "exact" if (best_match or {}).get("exact") else ("fuzzy" if best_match else ""),
    }

def _canonicalize_invoice_items_from_estimate_control(items: list):
    for item in items or []:
        if not isinstance(item, dict):
            continue
        control = item.get("estimateControl") or {}
        if not isinstance(control, dict):
            continue
        if _float_or_zero(control.get("matchedRows")) <= 0:
            continue
        if _float_or_zero(control.get("matchedWithDifferentUnit")) > 0:
            continue
        canonical_name = str(control.get("canonicalName") or "").strip()
        if not canonical_name:
            continue
        raw_name = str(item.get("name") or item.get("materialName") or "").strip()
        if raw_name and _norm_key_text(raw_name) != _norm_key_text(canonical_name):
            item.setdefault("invoiceOriginalName", raw_name)
            item.setdefault("originalName", raw_name)
            control["invoiceOriginalName"] = raw_name
            control["canonicalizedForStock"] = True
        item["name"] = canonical_name
        item["materialName"] = canonical_name
        canonical_unit = _norm_base_unit(control.get("canonicalUnit") or item.get("unit") or "") or item.get("unit") or ""
        if canonical_unit:
            item["unit"] = canonical_unit
        canonical_package = _supply_work_package(control.get("canonicalWorkPackage") or control.get("workPackage") or item.get("workPackage") or item.get("work_package"))
        item["workPackage"] = canonical_package
        control["workPackage"] = canonical_package
        item["estimateControl"] = control
    return items

def _supply_linked_work_estimate_control(cur, project_owner: dict, item: dict, work_package: str = ""):
    project = str((project_owner or {}).get("name") or "").strip()
    company_id = _positive_int_or_none((project_owner or {}).get("companyId"))
    project_id = _positive_int_or_none((project_owner or {}).get("id"))
    if not project or not company_id or not project_id or not isinstance(item, dict):
        return None
    package = _supply_work_package(work_package or item.get("workPackage") or item.get("work_package"))
    target_keys = {
        str(item.get("estimateItemKey") or item.get("estimate_item_key") or "").strip(),
        str(item.get("parentWorkKey") or item.get("parent_work_key") or "").strip(),
        str(item.get("workKey") or item.get("work_key") or "").strip(),
    }
    target_keys.discard("")
    target_name = _norm_key_text(
        item.get("parentWorkName")
        or item.get("parent_work_name")
        or item.get("estimateWorkName")
        or item.get("estimate_work_name")
        or item.get("workName")
        or item.get("work_name")
        or ""
    )
    if not target_keys and not target_name:
        return None

    params = [company_id, project_id]
    package_clause = ""
    if package:
        package_clause = " AND COALESCE(NULLIF(work_package,''),'Основная')=%s"
        params.append(package)
    cur.execute("""SELECT id, name, sections_json, COALESCE(NULLIF(work_package,''),'Основная') AS work_package
                   FROM estimates
                   WHERE company_id=%s
                     AND project_id=%s
                     AND status='Активная'
                     AND COALESCE(smeta_type,'Заказчик')='Заказчик'""" + package_clause, tuple(params))
    for est in _cursor_rows_as_dicts(cur, cur.fetchall()):
        est_id = est.get("id")
        for section_idx, section in enumerate(_estimate_sections(est.get("sections_json"))):
            section_name = section.get("name") or ""
            for item_idx, work in enumerate(section.get("items") or []):
                if not isinstance(work, dict) or _estimate_item_type_backend(work, section_name) != "work":
                    continue
                keys = set(_estimate_item_key_candidates(work, est_id, section_idx, item_idx))
                work_name = work.get("workName") or work.get("name") or ""
                work_name_key = _norm_key_text(work_name)
                if (target_keys and target_keys.intersection(keys)) or (target_name and work_name_key and (target_name == work_name_key or target_name in work_name_key or work_name_key in target_name)):
                    work_qty = _estimate_imported_quantity(work)
                    if work_qty <= 0:
                        work_qty = _float_or_zero(work.get("quantity"))
                    message = "Материал не найден отдельной ресурсной строкой сметы, но привязан к укрупненной работе"
                    if work_name:
                        message += f" «{work_name}»"
                    if section_name:
                        message += f" в разделе «{section_name}»"
                    return {
                        "status": "composite_work_material",
                        "controlLabel": "Комплектация укрупненной работы",
                        "controlMessage": message + ". Учитывать как фактическую комплектацию работы, не как отдельную сметную потребность.",
                        "isCompositeWorkMaterial": True,
                        "estimateId": est_id,
                        "estimateName": est.get("name") or "",
                        "estimateItemKey": next(iter(keys), ""),
                        "workName": work_name,
                        "workPackage": est.get("work_package") or package,
                        "sectionName": section_name,
                        "plannedWorkQty": round(work_qty, 6),
                        "plannedWorkSum": round(_estimate_item_sum_backend(work), 2),
                    }
    return None

def _attach_supply_estimate_control(
    cur,
    project: str,
    items: list,
    exclude_request_id=None,
    exclude_stock_by_key=None,
    *,
    company_id=None,
    project_id=None,
):
    from datetime import datetime, timezone
    if not project:
        return items
    if project == "Основной склад":
        return items
    if not _positive_int_or_none(company_id):
        raise HTTPException(status_code=409, detail="Компания сметного контроля не определена")
    try:
        from backend.features.ai_findings.service import resolve_project_owner
    except ModuleNotFoundError:
        from features.ai_findings.service import resolve_project_owner
    project_owner = resolve_project_owner(
        cur,
        project,
        company_id=company_id,
        project_id=project_id,
        for_update=not getattr(getattr(cur, "connection", None), "autocommit", True),
    )
    project = project_owner["name"]
    exclude_stock_by_key = exclude_stock_by_key or {}
    calculated_at = datetime.now(timezone.utc).isoformat()
    matching_lines = {}
    for item in items or []:
        if not isinstance(item, dict):
            continue
        control = _supply_material_estimate_control(
            cur,
            project_owner,
            item.get("materialName") or item.get("name") or "",
            item.get("unit") or "",
            item.get("workPackage") or item.get("work_package") or "",
            exclude_request_id=exclude_request_id,
            exclude_stock_qty=exclude_stock_by_key.get(_material_control_key_resolved(cur, project, item.get("materialName") or item.get("name") or "", item.get("unit") or "", company_id=company_id, project_id=project_owner["id"]), 0),
        )
        if not control:
            continue
        if control.get("status") == "no_estimate_material":
            linked_work = _supply_linked_work_estimate_control(
                cur,
                project_owner,
                item,
                item.get("workPackage") or item.get("work_package") or "",
            )
            if linked_work:
                control.update(linked_work)
                control["matchedRows"] = control.get("matchedRows") or 0
            elif _is_invoice_consumable_material(item.get("materialName") or item.get("name") or ""):
                control["status"] = "consumable_outside_estimate"
                control["controlLabel"] = "Расходник вне сметы"
                control["controlMessage"] = "Позиция похожа на расходный инструмент/расходник. Приход разрешен, но она остается видимой в контроле как закупка вне сметной ресурсной строки."
                control["isConsumableOutsideEstimate"] = True
        control_package = _supply_work_package(control.get("workPackage") or item.get("workPackage") or item.get("work_package"))
        item_package = _supply_work_package(item.get("workPackage") or item.get("work_package"))
        if control_package and item_package == "Основная" and control_package != item_package:
            item["workPackage"] = control_package
        qty = _float_or_zero(item.get("quantity"))
        remaining_after = control["remainingQty"] - qty
        control["requestQty"] = round(qty, 6)
        control["remainingAfterRequest"] = round(remaining_after, 6)
        control["calculatedAt"] = calculated_at
        item["estimateControl"] = control
        if control["matchedRows"] > 0:
            identity = _material_control_key(
                control.get("canonicalName") or item.get("materialName") or item.get("name") or "",
                control.get("canonicalUnit") or item.get("unit") or "",
            )
            matching_lines.setdefault((control_package, identity), []).append((control, qty))

    # Keep line quantities intact for the supplier. Compare their combined
    # demand with the same available balance and the existing tolerance.
    for group in matching_lines.values():
        group_qty = sum(qty for _, qty in group)
        for control, _ in group:
            remaining_after = control["remainingQty"] - group_qty
            if len(group) > 1:
                control["requestGroupQty"] = round(group_qty, 6)
                control["remainingAfterRequest"] = round(remaining_after, 6)
            if remaining_after < -max(0.01, control["plannedQty"] * 0.05):
                control["status"] = "over_estimate_need"
    return items

def _refresh_open_supply_controls_for_estimate(
    cur,
    project_name: str,
    company_id,
    project_id=None,
):
    try:
        from backend.features.supply_estimate_refresh.service import refresh_open_supply_request_controls
    except ModuleNotFoundError:
        from features.supply_estimate_refresh.service import refresh_open_supply_request_controls
    return refresh_open_supply_request_controls(
        cur,
        project_name=project_name,
        company_id=company_id,
        project_id=project_id,
        attach_control=_attach_supply_estimate_control,
    )

def _refresh_open_supply_controls_after_estimate_change(
    project_name: str,
    company_id,
    project_id=None,
):
    conn = None
    cur = None
    try:
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        result = _refresh_open_supply_controls_for_estimate(
            cur,
            project_name,
            company_id,
            project_id,
        )
        conn.commit()
        return result
    except Exception as exc:
        if conn:
            try:
                conn.rollback()
            except Exception:
                pass
        print("SUPPLY CONTROL BACKGROUND REFRESH ERROR:", project_name, str(exc))
        return {"scanned": 0, "updated": 0, "error": str(exc)}
    finally:
        if cur:
            cur.close()
        if conn:
            conn.close()

def _enforce_supply_estimate_control(
    items: list,
    *,
    source: str = "заявка",
    allow_manual_project_override: bool = False,
    override_by: str = "",
):
    blockers = []
    for item in items or []:
        if not isinstance(item, dict):
            continue
        control = item.get("estimateControl") or {}
        status = control.get("status")
        if status not in ("no_active_estimate", "no_estimate_material", "over_estimate_need"):
            continue
        name = item.get("materialName") or item.get("name") or ""
        unit = item.get("unit") or ""
        qty = _float_or_zero(item.get("quantity"))
        package = control.get("workPackage") or item.get("workPackage") or item.get("work_package") or "Основная"
        if status == "no_active_estimate":
            blockers.append(f"{name} ({package}) — по объекту нет активной заказной или нормативной сметы материалов")
        elif status == "no_estimate_material":
            blockers.append(f"{name} ({package}) — материала нет в активной смете")
        else:
            remaining = _float_or_zero(control.get("remainingQty"))
            combined = _float_or_zero(control.get("requestGroupQty")) or qty
            message = f"{name} ({package}) — запрошено {combined:g} {unit}, по смете осталось {remaining:g} {unit}"
            if message not in blockers:
                blockers.append(message)
    if blockers:
        if allow_manual_project_override:
            for item in items or []:
                if not isinstance(item, dict):
                    continue
                control = item.get("estimateControl") or {}
                if control.get("status") in ("no_active_estimate", "no_estimate_material", "over_estimate_need"):
                    control["manualProjectInvoiceOverride"] = True
                    control["manualProjectInvoiceOverrideBy"] = override_by or "Система"
                    control["manualProjectInvoiceWarning"] = "Ручной приход на объект принят как прямой заказ/вне цепочки снабжения. Позиция остается под контролем сметы."
                    item["estimateControl"] = control
            return
        prefix = "Заявка" if source == "заявка" else ("Перемещение" if source == "перемещение" else ("Выдача исполнителю" if source == "выдача исполнителю" else "Накладная"))
        raise HTTPException(
            status_code=400,
            detail=prefix + " не проходит сметный контроль. " + "; ".join(blockers[:5]) + ". Сначала добавьте материал в активную/доп. смету или исправьте раздел сметы."
        )

def _copy_approved_supply_request_control(cur, request_id, project: str, items: list, *, company_id=None) -> bool:
    if not request_id or not items:
        return False
    try:
        from backend.features.material_aliases.runtime import owned_aliases_enabled
    except ModuleNotFoundError:
        from features.material_aliases.runtime import owned_aliases_enabled
    if not company_id:
        raise HTTPException(409, 'Компания заявки не определена')
    cur.execute("SELECT status, items_json FROM supply_requests WHERE id=%s AND company_id=%s", (request_id, company_id))
    req = cur.fetchone()
    if not req:
        return False
    status = (req.get("status") if isinstance(req, dict) else req[0]) or ""
    if status not in ("Утверждена", "В пути", "Поставлено", "Частично поставлено", "Проблема поставки"):
        return False
    request_items = _json_list_or_empty(req.get("items_json") if isinstance(req, dict) else req[1])
    if not request_items:
        return True
    for item in items or []:
        if not isinstance(item, dict):
            continue
        item_package = _supply_work_package(item.get("workPackage") or item.get("work_package"))
        item_key = _material_control_key_resolved(
            cur,
            project,
            item.get("materialName") or item.get("name") or "",
            item.get("unit") or "",
            company_id=company_id,
        )
        for req_item in request_items:
            if not isinstance(req_item, dict):
                continue
            req_package = _supply_work_package(req_item.get("workPackage") or req_item.get("work_package"))
            if req_package != item_package:
                continue
            req_key = _material_control_key_resolved(
                cur,
                project,
                req_item.get("materialName") or req_item.get("name") or "",
                req_item.get("unit") or "",
                company_id=company_id,
            )
            if req_key != item_key:
                continue
            if isinstance(req_item.get("estimateControl"), dict):
                item["estimateControl"] = dict(req_item["estimateControl"])
                item["estimateControl"]["receiptLockedByRequest"] = request_id
            break
    return True

def _require_supplier_offer_visibility(cur, offer_id: int, user: dict, detail: str = "Нет доступа к КП", *, ensure_schema=True):
    if ensure_schema:
        _ensure_supply_request_recipients_table(cur)
    from backend.features.supplier_team.policy import enabled, lock_offer_access
    if enabled():
        lock_offer_access(cur, offer_id, user.get('id'))
    supplier_ids = current_supplier_access_ids(cur, user)
    visibility_sql, visibility_params = supplier_offer_visibility_filter(
        supplier_ids,
        user.get("id"),
    )
    cur.execute(
        "SELECT id FROM supplier_offers WHERE id=%s" + visibility_sql,
        [offer_id] + visibility_params,
    )
    if not cur.fetchone():
        raise HTTPException(status_code=403, detail=detail)

def _find_supply_request_recipient(cur, request_id: int, company_id: int, supplier_ids, supplier_user_id=None):
    identity_sql, identity_params = supplier_recipient_identity_filter(
        supplier_ids,
        supplier_user_id,
    )
    cur.execute(
        """
        SELECT recipient.id, recipient.supplier_id, recipient.target_supplier_id,
               recipient.supplier_user_id, recipient.supplier_group_ids
          FROM supply_request_recipients recipient
         WHERE recipient.request_id=%s
           AND recipient.company_id=%s
           AND """ + identity_sql + """
         ORDER BY
           CASE WHEN recipient.supplier_user_id=%s THEN 0 ELSE 1 END,
           recipient.id
         LIMIT 1
        """,
        [request_id, company_id] + identity_params + [int(supplier_user_id or 0)],
    )
    return cur.fetchone()

def _ensure_supplier_offer_events_table(cur):
    cur.execute("""
        CREATE TABLE IF NOT EXISTS supplier_offer_events (
            id SERIAL PRIMARY KEY,
            offer_id INT,
            event_type VARCHAR(100),
            status_from VARCHAR(100),
            status_to VARCHAR(100),
            actor_name VARCHAR(255),
            actor_role VARCHAR(100),
            payload_json TEXT,
            created_at TIMESTAMP DEFAULT NOW()
        )
    """)

def _supplier_offer_event_payload(data: dict) -> str:
    if not isinstance(data, dict):
        return "{}"
    allowed = {
        "action", "pricePerUnit", "totalPrice", "deliveryDays", "paymentTerms",
        "vatIncluded", "validUntil", "supplierMessage", "pdfUrl", "itemsKp",
        "status", "deliveryStatus", "invoiceId", "invoiceNumber", "amount",
        "vatAmount", "duplicateDocument", "itemPositions",
    }
    payload = {k: data.get(k) for k in allowed if k in data}
    return json.dumps(payload, ensure_ascii=False, default=str)

def _log_supplier_offer_event(cur, offer_id: int, event_type: str, status_from: str, status_to: str, actor: dict, data: dict = None):
    _ensure_supplier_offer_events_table(cur)
    cur.execute(
        """
        INSERT INTO supplier_offer_events
            (offer_id, event_type, status_from, status_to, actor_name, actor_role, payload_json)
        VALUES (%s,%s,%s,%s,%s,%s,%s)
        """,
        (
            offer_id,
            event_type,
            status_from or "",
            status_to or "",
            actor.get("name") or actor.get("email") or "",
            actor.get("role") or "",
            _supplier_offer_event_payload(data or {}),
        ),
    )
