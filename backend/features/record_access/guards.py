"""Record-access guards and the warehouse movement applier.

Moved verbatim from backend/main.py. main.py re-exports these names so existing
callers, registrations and tests keep working. Names that still live in main.py
are installed by bind_main_dependencies before any call. Those call wrappers
read main.py's current function, so a test that replaces a helper on main.py is
still the one that runs. This module does not import backend.main.
"""

from ..warehouse_history.clock import movement_timestamp
from fastapi import HTTPException
import json
import psycopg2


# Filled by bind_main_dependencies. The names stay so the moved bodies are unchanged.
BRIGADE_FULL_VIEW_ROLES = None
CLIENT_ACCOUNT_ROLES = None
FINANCE_ROLES = None
PACKAGE_LIMIT_ROLES = None
PLATFORM_STAFF_ROLES = None
WORKER_EXECUTION_ROLES = None
_attach_supply_estimate_control = None
_json_list_or_empty = None
_norm_base_unit = None
_positive_int_or_none = None
_resolve_work_company_context = None
_row_get = None
_safe_project_list = None
_sql_norm_unit = None
_supply_work_package = None
brigade_contract_project_reference = None
brigade_contract_visibility_filter = None
build_movement_estimate_control = None
effective_company_actors = None
has_package_access = None
require_project_access = None
resolve_resource_company_actor = None


def bind_main_dependencies(**deps):
    globals().update(deps)


def _resolve_project_payment_actor(
    cur,
    user: dict,
    project_name: str,
    work_package: str = "",
    *,
    project_id=None,
    claimed_company_id=None,
    x_company_id=None,
    x_company_mode=None,
    require_unambiguous_project: bool = False,
):
    project_name = str(project_name or "").strip()
    if not project_name:
        raise HTTPException(status_code=400, detail="Не указан объект платежа")
    requested_company_id = None
    if claimed_company_id not in (None, ""):
        requested_company_id = _positive_int_or_none(claimed_company_id)
        if not requested_company_id:
            raise HTTPException(status_code=400, detail="companyId должен быть положительным целым числом")
    company_context = _resolve_work_company_context(
        cur,
        user,
        requested_company_id,
        "write",
        x_company_id=x_company_id,
        x_company_mode=x_company_mode,
    )
    actors = effective_company_actors(user, company_context)
    actor = actors[0] if len(actors) == 1 else {}
    company_id = _positive_int_or_none(company_context.get("companyId"))
    if not company_id or not actor:
        raise HTTPException(status_code=409, detail="Компания платежа не определена")
    if (actor.get("role") or "") not in FINANCE_ROLES:
        raise HTTPException(status_code=403, detail="Роль в выбранной компании не позволяет менять платежи")
    try:
        from backend.features.project_access.service import require_project_parent_access, resolve_project_parent
    except ModuleNotFoundError:
        from features.project_access.service import require_project_parent_access, resolve_project_parent
    normalized_project_id = None
    if project_id not in (None, ""):
        normalized_project_id = _positive_int_or_none(project_id)
        if not normalized_project_id:
            raise HTTPException(status_code=400, detail="projectId должен быть положительным целым числом")
    parent = resolve_project_parent(
        cur,
        actor,
        project_id=normalized_project_id,
        project_name=project_name,
    )
    stored_name = str(parent.get("storedName") or parent.get("name") or project_name)
    project_name = parent.get("name") or project_name
    if require_unambiguous_project:
        cur.execute(
            """SELECT COUNT(DISTINCT company_id) AS company_count,
                      COUNT(*) FILTER (WHERE company_id IS NULL) AS unowned_count
                 FROM projects WHERE BTRIM(name)=BTRIM(%s)""",
            (project_name,),
        )
        scope_row = cur.fetchone()
        company_count = int(_row_get(scope_row, "company_count", 0, 0) or 0)
        unowned_count = int(_row_get(scope_row, "unowned_count", 1, 0) or 0)
        if company_count > 1 or unowned_count:
            raise HTTPException(
                status_code=409,
                detail="Источник платежа не привязан к компании, а название объекта встречается в нескольких компаниях",
            )
    if normalized_project_id:
        # Authorize the exact parent read by ID in this transaction. A second
        # connection's name list may not include a newly created or renamed project.
        require_project_parent_access(cur, actor, parent, FINANCE_ROLES)
    else:
        require_project_access(actor, stored_name)
    if not has_package_access(actor, work_package or "Основная"):
        raise HTTPException(status_code=403, detail="Нет доступа к пакету платежа")
    actor = dict(actor)
    actor["resolvedProjectName"] = stored_name
    return company_id, actor

def _brigade_contract_read_scope(
    conn,
    user: dict,
    allowed_roles,
    *,
    x_company_id=None,
    x_company_mode=None,
    item_alias="",
):
    scope_cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    try:
        company_context = _resolve_work_company_context(
            scope_cur,
            user,
            None,
            "read",
            x_company_id=x_company_id,
            x_company_mode=x_company_mode,
        )
        actors = effective_company_actors(user, company_context)
        visibility_sql, visibility_params = brigade_contract_visibility_filter(
            actors,
            allowed_roles=allowed_roles,
            full_view_roles=BRIGADE_FULL_VIEW_ROLES,
            worker_roles=WORKER_EXECUTION_ROLES,
            package_limit_roles=PACKAGE_LIMIT_ROLES,
            package_optional_roles=("прораб",),
            item_alias=item_alias,
        )
        return visibility_sql, visibility_params, actors
    finally:
        scope_cur.close()

def _resolve_brigade_contract_actor(
    cur,
    user: dict,
    contract_id,
    allowed_roles,
    *,
    claimed_company_id=None,
    x_company_id=None,
    x_company_mode=None,
    for_update: bool = False,
):
    normalized_contract_id = _positive_int_or_none(contract_id)
    if not normalized_contract_id:
        raise HTTPException(status_code=400, detail="contractId должен быть положительным целым числом")
    lock_sql = " FOR UPDATE" if for_update else ""
    cur.execute(
        """SELECT id,company_id,project_id,project_name,
                  COALESCE(NULLIF(work_package,''),'Основная') AS work_package,
                  brigade_name,COALESCE(act_scan_url,'') AS act_scan_url,
                  total_amount,status,contractor_id,settlement_version,contractor_type,
                  COALESCE(contract_scan_url,'') AS contract_scan_url,party_snapshot_json
             FROM brigade_contracts
            WHERE id=%s""" + lock_sql,
        (normalized_contract_id,),
    )
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Договор бригады не найден")
    contract = {
        "id": _row_get(row, "id", 0),
        "companyId": _row_get(row, "company_id", 1),
        "projectId": _row_get(row, "project_id", 2),
        "projectName": _row_get(row, "project_name", 3, "") or "",
        "workPackage": _row_get(row, "work_package", 4, "Основная") or "Основная",
        "brigadeName": _row_get(row, "brigade_name", 5, "") or "",
        "actScanUrl": _row_get(row, "act_scan_url", 6, "") or "",
        "totalAmount": _row_get(row, "total_amount", 7, 0) or 0,
        "status": _row_get(row, "status", 8, "") or "",
        "contractorId": _row_get(row, "contractor_id", 9),
        "settlementVersion": _row_get(row, "settlement_version", 10, 1),
        "contractorType": _row_get(row, "contractor_type", 11, "") or "",
        "contractScanUrl": _row_get(row, "contract_scan_url", 12, "") or "",
        "partySnapshot": _row_get(row, "party_snapshot_json", 13),
    }
    if not _positive_int_or_none(contract["projectId"]):
        cur.execute(
            "SELECT id,company_id FROM projects WHERE name=%s AND company_id IS NOT NULL ORDER BY id",
            (contract["projectName"],),
        )
        legacy_projects = cur.fetchall() or []
        if len(legacy_projects) != 1:
            raise HTTPException(
                status_code=409,
                detail="Название объекта договора неоднозначно. Сначала назначьте точный projectId.",
            )
        legacy_company_id = _row_get(legacy_projects[0], "company_id", 1)
        if _positive_int_or_none(legacy_company_id) != _positive_int_or_none(contract["companyId"]):
            raise HTTPException(
                status_code=409,
                detail="Компания договора не совпадает с компанией объекта",
            )
    access_cur = cur.connection.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    try:
        _context, actor = resolve_resource_company_actor(
            access_cur,
            user,
            contract["companyId"],
            "update",
            claimed_company_id=claimed_company_id,
            x_company_id=x_company_id,
            x_company_mode=x_company_mode,
            allowed_roles=allowed_roles,
            forbidden_detail="Роль в выбранной компании не позволяет изменять договоры бригад",
            platform_staff_roles=PLATFORM_STAFF_ROLES,
            client_account_roles=CLIENT_ACCOUNT_ROLES,
        )
    finally:
        access_cur.close()
    try:
        from backend.features.project_access.service import (
            require_child_project_identity,
            resolve_project_parent,
        )
    except ModuleNotFoundError:
        from features.project_access.service import (
            require_child_project_identity,
            resolve_project_parent,
        )
    project_id, legacy_project_name = brigade_contract_project_reference(
        contract["projectId"],
        contract["projectName"],
    )
    project = resolve_project_parent(
        cur,
        actor,
        project_id=project_id,
        project_name=legacy_project_name,
        for_update=for_update,
    )
    contract_identity = {
        **contract,
        "projectId": project_id,
        "projectName": legacy_project_name,
    }
    require_child_project_identity(contract_identity, project, child_label="Договор бригады")
    require_project_access(actor, project["name"])
    contract["companyId"] = project["companyId"]
    contract["projectId"] = project["id"]
    contract["projectName"] = project["name"]
    return contract, actor, project

def require_checklist_access(cur, checklist_id: int, user: dict):
    cur.execute("SELECT project_name FROM project_checklists WHERE id=%s", (checklist_id,))
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Чек-лист не найден")
    project_name = row[0] if not isinstance(row, dict) else row.get("project_name")
    require_project_access(user, project_name or "")

def require_checklist_item_access(cur, item_id: int, user: dict):
    cur.execute("""SELECT pc.project_name
                   FROM checklist_items ci
                   JOIN project_checklists pc ON pc.id = ci.checklist_id
                   WHERE ci.id=%s""", (item_id,))
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Пункт чек-листа не найден")
    project_name = row[0] if not isinstance(row, dict) else row.get("project_name")
    require_project_access(user, project_name or "")

def _room_owner_ids(row, company_index, project_index, company_key="company_id", project_key="project_id"):
    if isinstance(row, dict):
        return _positive_int_or_none(row.get(company_key)), _positive_int_or_none(row.get(project_key))
    company_id = _positive_int_or_none(row[company_index] if len(row) > company_index else None)
    project_id = _positive_int_or_none(row[project_index] if len(row) > project_index else None)
    return company_id, project_id

def _require_stored_room_company(user: dict, company_id, project_id):
    if not company_id or not project_id:
        if user.get("role") in PLATFORM_STAFF_ROLES:
            return
        raise HTTPException(status_code=404, detail="Запись не найдена")
    if user.get("role") in PLATFORM_STAFF_ROLES:
        return
    user_company = _positive_int_or_none(user.get("companyId") or user.get("company_id"))
    if not user_company or user_company != company_id:
        raise HTTPException(status_code=404, detail="Запись не найдена")

def require_room_access(cur, room_id: int, user: dict):
    cur.execute("SELECT project, company_id, project_id FROM rooms WHERE id=%s", (room_id,))
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Помещение не найдено")
    project_name = row.get("project") if isinstance(row, dict) else row[0]
    company_id, project_id = _room_owner_ids(row, 1, 2)
    _require_stored_room_company(user, company_id, project_id)
    if user.get("role") not in PLATFORM_STAFF_ROLES:
        require_project_access(user, project_name or "")

def require_room_child_access(cur, table: str, row_id: int, user: dict):
    if table not in ("room_windows", "room_doors", "room_works"):
        raise HTTPException(status_code=404, detail="Запись не найдена")
    cur.execute(f"""SELECT child.company_id, child.project_id, r.project
                    FROM {table} child
                    LEFT JOIN rooms r ON r.id = child.room_id
                    WHERE child.id=%s""", (row_id,))
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Запись не найдена")
    company_id, project_id = _room_owner_ids(row, 0, 1)
    project_name = row.get("project") if isinstance(row, dict) else row[2]
    _require_stored_room_company(user, company_id, project_id)
    if user.get("role") not in PLATFORM_STAFF_ROLES:
        require_project_access(user, project_name or "")

def require_work_journal_actor_access(cur, journal_id: int, user: dict):
    cur.execute("""SELECT project, work_package, master_id, master_name
                   FROM work_journal WHERE id=%s""", (journal_id,))
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Запись ЖПР не найдена")
    project = (row[0] if not isinstance(row, dict) else row.get("project")) or ""
    work_package = (row[1] if not isinstance(row, dict) else row.get("work_package")) or "Основная"
    master_id = row[2] if not isinstance(row, dict) else row.get("master_id")
    master_name = (row[3] if not isinstance(row, dict) else row.get("master_name")) or ""
    require_project_access(user, project)
    if user.get("role") in PACKAGE_LIMIT_ROLES and not has_package_access(user, work_package or "Основная"):
        raise HTTPException(status_code=403, detail="Нет доступа к пакету работ")
    if user.get("role") in WORKER_EXECUTION_ROLES:
        if str(master_id or "") != str(user.get("id") or "") and (master_id or master_name.strip().lower() != (user.get("name") or "").strip().lower()):
            raise HTTPException(status_code=403, detail="Исполнитель может работать только со своей записью ЖПР")
    return {"project": project, "workPackage": work_package, "masterId": master_id, "masterName": master_name}

def require_hidden_work_actor_access(cur, act_id: int, user: dict):
    cur.execute("""SELECT project_name, COALESCE(NULLIF(work_package,''),'Основная') AS work_package,
                          brigade, signed_contractor, signed_subcontractor
                   FROM hidden_works_acts WHERE id=%s""", (act_id,))
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="АОСР не найден")
    project = (row[0] if not isinstance(row, dict) else row.get("project_name")) or ""
    work_package = (row[1] if not isinstance(row, dict) else row.get("work_package")) or "Основная"
    brigade = (row[2] if not isinstance(row, dict) else row.get("brigade")) or ""
    signed_contractor = (row[3] if not isinstance(row, dict) else row.get("signed_contractor")) or ""
    signed_subcontractor = (row[4] if not isinstance(row, dict) else row.get("signed_subcontractor")) or ""
    require_project_access(user, project)
    if user.get("role") in PACKAGE_LIMIT_ROLES and not has_package_access(user, work_package or "Основная"):
        raise HTTPException(status_code=403, detail="Нет доступа к пакету АОСР")
    if user.get("role") in WORKER_EXECUTION_ROLES:
        actor_key = (user.get("name") or "").strip().lower()
        own_names = {brigade.strip().lower(), signed_contractor.strip().lower(), signed_subcontractor.strip().lower()}
        if actor_key not in own_names:
            raise HTTPException(status_code=403, detail="Исполнитель может работать только со своим АОСР")
    return {"project": project, "workPackage": work_package}

def require_brigade_item_access(cur, item_id: int, user: dict):
    cur.execute("""SELECT bc.project_name, COALESCE(bci.work_package,'')
                   FROM brigade_contract_items bci
                   JOIN brigade_contracts bc ON bc.id = bci.contract_id
                   WHERE bci.id=%s""", (item_id,))
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Запись не найдена")
    project_name = row[0] if not isinstance(row, dict) else row.get("project_name")
    work_package = row[1] if not isinstance(row, dict) else row.get("work_package")
    require_project_access(user, project_name or "")
    if user.get("role") in PACKAGE_LIMIT_ROLES and not has_package_access(user, work_package or "Основная"):
        raise HTTPException(status_code=403, detail="Нет доступа к пакету договорной позиции")

def require_worker_brigade_contract_access(cur, contract_id: int, user: dict):
    if user.get("role") not in WORKER_EXECUTION_ROLES:
        return
    cur.execute("SELECT contractor_id, brigade_name FROM brigade_contracts WHERE id=%s", (contract_id,))
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Запись не найдена")
    contractor_id = row[0] if not isinstance(row, dict) else row.get("contractor_id")
    user_id = user.get("id")
    if not contractor_id or str(contractor_id) != str(user_id or ""):
        raise HTTPException(status_code=403, detail="Нет доступа к наряду")

def warehouse_movement_responsible(user):
    """The authenticated actor is the only trusted responsible person."""
    name = str((user or {}).get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Не удалось определить ответственного за перемещение")
    return name


def _apply_warehouse_movement(cur, m, company_id, _current_user):
    """Apply one movement inside the caller's transaction; never commit here."""
    responsible = warehouse_movement_responsible(_current_user)
    material_name = (m.materialName or "").strip()
    from_location = (m.fromLocation or "").strip()
    to_location = (m.toLocation or "").strip()
    work_package = (m.workPackage or "Основная").strip() or "Основная"
    qty = float(m.quantity or 0)
    movement_estimate_control = build_movement_estimate_control([])
    source_invoice_id = m.invoiceId
    source_invoice_line_index = m.invoiceLineIndex
    selected_receipt_lot = None
    record_source_only = getattr(m, 'recordSourceOnly', False) is True
    if record_source_only and (source_invoice_id is not None or source_invoice_line_index is not None):
        cur.execute("""SELECT id FROM warehouse_invoices
                       WHERE id=%s AND company_id=%s
                         AND COALESCE(status,'Принята') <> 'Аннулирована'""", (source_invoice_id, company_id))
        if not cur.fetchone():
            raise HTTPException(status_code=400, detail='Исходная накладная партии недоступна')
        try:
            from backend.features.supplier_payments.receipt_exceptions import assert_stock_source
        except ModuleNotFoundError:
            from features.supplier_payments.receipt_exceptions import assert_stock_source
        assert_stock_source(cur, company_id=company_id, warehouse_id=source_invoice_id)
    elif source_invoice_id is not None or source_invoice_line_index is not None:
        cur.execute("""SELECT id,number,project,location,
                              to_jsonb(warehouse_invoices)->>'warehouse_target' AS warehouse_target,items
                       FROM warehouse_invoices
                       WHERE id=%s AND company_id=%s
                         AND COALESCE(status,'Принята') <> 'Аннулирована' FOR UPDATE""", (source_invoice_id, company_id))
        invoice_row = cur.fetchone()
        try:
            from backend.features.material_traceability.service import ensure_source_quantity_available, resolve_invoice_line_source
        except ModuleNotFoundError:
            from features.material_traceability.service import ensure_source_quantity_available, resolve_invoice_line_source
        try:
            source_reference = resolve_invoice_line_source(source_invoice_id, source_invoice_line_index, invoice_row)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        try:
            from backend.features.supplier_payments.receipt_exceptions import assert_stock_source
        except ModuleNotFoundError:
            from features.supplier_payments.receipt_exceptions import assert_stock_source
        assert_stock_source(cur, company_id=company_id, warehouse_id=source_invoice_id)
        try:
            from backend.features.supply_requests.delivery_destination import physical_invoice_location
        except ModuleNotFoundError:
            from features.supply_requests.delivery_destination import physical_invoice_location
        invoice_location = physical_invoice_location(
            invoice_row.get("project"), invoice_row.get("location"), invoice_row.get("warehouse_target"))
        if invoice_location != from_location:
            raise HTTPException(status_code=400, detail="Выбранная строка накладной относится к другому складу или объекту")
        invoice_items = _json_list_or_empty(invoice_row.get("items"))
        source_item = invoice_items[source_reference["invoiceLineIndex"]]
        source_item_name = str(
            (source_item or {}).get("name")
            or (source_item or {}).get("materialName")
            or (source_item or {}).get("title")
            or ""
        ).strip().lower()
        source_item_unit = _norm_base_unit((source_item or {}).get("unit") or "шт") or "шт"
        requested_unit = _norm_base_unit(m.unit or "") if (m.unit or "").strip() else source_item_unit
        if source_item_name != material_name.lower() or source_item_unit != requested_unit:
            raise HTTPException(status_code=400, detail="Выбранная строка накладной не совпадает с перемещаемым материалом")
        source_invoice_id = source_reference["invoiceId"]
        source_invoice_line_index = source_reference["invoiceLineIndex"]
        try:
            from backend.features.material_traceability.receipt_lots import (
                ensure_receipt_lot_schema,
                lock_receipt_lot_for_movement,
            )
        except ModuleNotFoundError:
            from features.material_traceability.receipt_lots import (
                ensure_receipt_lot_schema,
                lock_receipt_lot_for_movement,
            )
        ensure_receipt_lot_schema(cur)
        try:
            selected_receipt_lot = lock_receipt_lot_for_movement(
                cur,
                company_id=company_id,
                warehouse_invoice_id=source_invoice_id,
                invoice_line_index=source_invoice_line_index,
                warehouse_location=from_location,
                material_name=material_name,
                unit=requested_unit,
                requested_quantity=qty,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        if not selected_receipt_lot:
            from ..material_traceability.guards import require_remaining_after_return
            require_remaining_after_return(cur, company_id, source_invoice_id, qty)
            cur.execute("""SELECT COALESCE(SUM(quantity),0) AS allocated_quantity
                           FROM warehouse_movements
                           WHERE company_id=%s AND source_invoice_id=%s AND source_invoice_line_index=%s""",
                        (company_id, source_reference["invoiceId"], source_reference["invoiceLineIndex"]))
            allocated_quantity = float((cur.fetchone() or {}).get("allocated_quantity") or 0)
            try:
                ensure_source_quantity_available(source_item, allocated_quantity, qty)
            except ValueError as exc:
                raise HTTPException(
                    status_code=400,
                    detail="По выбранной строке накладной доступно " + str(exc) + " " + source_item_unit,
                )
    source_price = 0
    source_category = ""
    source_unit = _norm_base_unit(m.unit or "") if (m.unit or "").strip() else ""
    if from_location == "Основной склад":
        cur.execute(f"""SELECT id,quantity,unit,price,category FROM warehouse_main
                       WHERE LOWER(name)=LOWER(%s)
                         AND company_id=%s
                         AND (%s='' OR {_sql_norm_unit('unit')}=%s)
                       ORDER BY id LIMIT 1 FOR UPDATE""", (material_name, company_id, source_unit, source_unit))
        source = cur.fetchone()
        if not source:
            raise HTTPException(status_code=400, detail="Материал «"+material_name+"» не найден на основном складе")
        if float(source.get("quantity") or 0) < qty:
            raise HTTPException(status_code=400, detail="На основном складе недостаточно материала «"+material_name+"»")
        source_unit = source_unit or _norm_base_unit(source.get("unit") or "шт") or "шт"
        source_price = float(source.get("price") or 0)
        source_category = source.get("category") or ""
        cur.execute("UPDATE warehouse_main SET quantity=COALESCE(quantity,0)-%s WHERE id=%s", (qty, source["id"]))
    else:
        cur.execute(f"""SELECT id,quantity,unit,price,category FROM materials
                       WHERE LOWER(name)=LOWER(%s)
                         AND project=%s
                         AND company_id=%s
                         AND COALESCE(NULLIF(work_package,''),'Основная')=%s
                         AND (%s='' OR {_sql_norm_unit('unit')}=%s)
                       ORDER BY id LIMIT 1 FOR UPDATE""", (material_name, from_location, company_id, work_package, source_unit, source_unit))
        source = cur.fetchone()
        if not source:
            raise HTTPException(status_code=400, detail="Материал «"+material_name+"» не найден на складе объекта «"+from_location+"»" + (" по пакету «"+work_package+"»" if work_package else ""))
        if float(source.get("quantity") or 0) < qty:
            raise HTTPException(status_code=400, detail="На складе объекта недостаточно материала «"+material_name+"»")
        source_unit = source_unit or _norm_base_unit(source.get("unit") or "шт") or "шт"
        source_price = float(source.get("price") or 0)
        source_category = source.get("category") or ""
        cur.execute("UPDATE materials SET quantity=COALESCE(quantity,0)-%s WHERE id=%s", (qty, source["id"]))

    if to_location != "Основной склад":
        movement_control_items = [{
            "materialName": material_name,
            "quantity": qty,
            "unit": source_unit,
            "workPackage": work_package,
        }]
        _attach_supply_estimate_control(
            cur,
            to_location,
            movement_control_items,
            company_id=company_id,
        )
        movement_estimate_control = build_movement_estimate_control(movement_control_items)
        work_package = _supply_work_package(movement_control_items[0].get("workPackage") or work_package)

    if to_location == "Основной склад":
        cur.execute(f"""SELECT id FROM warehouse_main
                       WHERE LOWER(name)=LOWER(%s)
                         AND company_id=%s
                         AND {_sql_norm_unit('unit')}=%s
                       ORDER BY id LIMIT 1 FOR UPDATE""", (material_name, company_id, source_unit))
        target = cur.fetchone()
        if target:
            cur.execute("""UPDATE warehouse_main
                           SET quantity=COALESCE(quantity,0)+%s,
                               unit=COALESCE(NULLIF(%s,''), unit),
                               price=CASE WHEN %s > 0 THEN %s ELSE price END,
                               category=COALESCE(NULLIF(%s,''), category)
                           WHERE id=%s""", (qty, source_unit, source_price, source_price, source_category, target["id"]))
        else:
            cur.execute("""INSERT INTO warehouse_main (name,unit,quantity,price,min_quantity,category,company_id)
                           VALUES (%s,%s,%s,%s,%s,%s,%s)""",
                        (material_name, source_unit, qty, source_price, 0, source_category, company_id))
    else:
        cur.execute(f"""SELECT id FROM materials
                       WHERE LOWER(name)=LOWER(%s)
                         AND project=%s
                         AND company_id=%s
                         AND COALESCE(NULLIF(work_package,''),'Основная')=%s
                         AND {_sql_norm_unit('unit')}=%s
                       ORDER BY id LIMIT 1 FOR UPDATE""", (material_name, to_location, company_id, work_package, source_unit))
        target = cur.fetchone()
        if target:
            cur.execute("""UPDATE materials
                           SET quantity=COALESCE(quantity,0)+%s,
                               unit=COALESCE(NULLIF(%s,''), unit),
                               price=CASE WHEN %s > 0 THEN %s ELSE price END,
                               category=COALESCE(NULLIF(%s,''), category)
                           WHERE id=%s""", (qty, source_unit, source_price, source_price, source_category, target["id"]))
        else:
            cur.execute("""INSERT INTO materials (name,unit,quantity,price,min_quantity,project,category,work_package,company_id)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                        (material_name, source_unit, qty, source_price, 0, to_location, source_category, work_package, company_id))

    cur.execute("""INSERT INTO warehouse_movements
                      (material_name,from_location,to_location,quantity,unit,work_package,date,created_by,notes,company_id,
                       source_invoice_id,source_invoice_line_index,estimate_control_status,estimate_control,price_per_unit,total)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING
                      id,company_id as "companyId",material_name as "materialName",from_location as "fromLocation",
                      to_location as "toLocation",quantity,unit,work_package as "workPackage",
                      date,created_by as "createdBy",notes,source_invoice_id as "sourceInvoiceId",
                      source_invoice_line_index,price_per_unit as "pricePerUnit",total""",
                (material_name, from_location, to_location, qty, source_unit, work_package, m.date, responsible, m.notes, company_id,
                 source_invoice_id, source_invoice_line_index, movement_estimate_control["status"], psycopg2.extras.Json(movement_estimate_control),
                 source_price, round(source_price * qty, 2)))
    row = cur.fetchone()
    row["sourceInvoiceLineIndex"] = row.pop("source_invoice_line_index", None)
    row["estimateControlStatus"] = movement_estimate_control["status"]
    row["estimateControl"] = movement_estimate_control
    try:
        from backend.features.warehouse_movement_documents.storage import freeze_warehouse_movement
    except ModuleNotFoundError:
        from features.warehouse_movement_documents.storage import freeze_warehouse_movement
    row["documentSnapshot"] = freeze_warehouse_movement(cur, row["id"], _current_user)
    actor_name = responsible
    if selected_receipt_lot:
        try:
            from backend.features.material_traceability.receipt_lots import consume_receipt_lot
        except ModuleNotFoundError:
            from features.material_traceability.receipt_lots import consume_receipt_lot
        try:
            consume_receipt_lot(
                cur,
                lot=selected_receipt_lot,
                warehouse_movement_id=row["id"],
                quantity=qty,
                from_location=from_location,
                to_location=to_location,
                created_by=actor_name,
            )
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc))
    date_time = movement_timestamp()
    cur.execute("""INSERT INTO warehouse_history
                      (company_id,material,type,quantity,unit,date,project,issued_to,issued_by,work_package,date_time,
                       source_type,source_id,source_invoice_id,source_invoice_line_index,price_per_unit,total)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                (company_id, material_name, "перемещение: списание", qty, source_unit, m.date or None, from_location, to_location, actor_name, work_package, date_time,
                 "warehouse_movement", row["id"], source_invoice_id, source_invoice_line_index, source_price, round(source_price * qty, 2)))
    cur.execute("""INSERT INTO warehouse_history
                      (company_id,material,type,quantity,unit,date,project,issued_to,issued_by,work_package,date_time,
                       source_type,source_id,source_invoice_id,source_invoice_line_index,price_per_unit,total)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                (company_id, material_name, "перемещение: приход", qty, source_unit, m.date or None, to_location, from_location, actor_name, work_package, date_time,
                 "warehouse_movement", row["id"], source_invoice_id, source_invoice_line_index, source_price, round(source_price * qty, 2)))
    return dict(row)
PROJECT_SCOPED_ACCESS_ROLES = ("прораб", "главный_инженер", "технадзор", "стройконтроль", "мастер", "субподрядчик", "бригадир")
WORK_PACKAGE_REQUIRED_ACCESS_ROLES = ("мастер", "субподрядчик", "бригадир")

def _validate_user_access_scope(role: str, project_name: str = "", assigned_projects=None, assigned_packages=None):
    projects = _safe_project_list(assigned_projects or [])
    packages = _safe_project_list(assigned_packages or [])
    project = (project_name or "").strip()
    if role in PROJECT_SCOPED_ACCESS_ROLES and not project and not projects:
        raise HTTPException(status_code=400, detail="Для роли «"+role+"» нужно назначить хотя бы один объект")
    if role in WORK_PACKAGE_REQUIRED_ACCESS_ROLES and not packages:
        raise HTTPException(status_code=400, detail="Для роли «"+role+"» нужно назначить разделы сметы/виды работ")
    return projects, packages

def _prepare_user_access_scope(cur, role: str, project_name: str = "", assigned_projects=None, assigned_packages=None, *, company_id=None):
    projects = _safe_project_list(assigned_projects or [])
    packages = _safe_project_list(assigned_packages or [])
    project = (project_name or "").strip()
    if project and project not in projects and role in PROJECT_SCOPED_ACCESS_ROLES:
        projects.append(project)
    if role == "прораб" and projects and not packages:
        cur.execute("""SELECT DISTINCT COALESCE(NULLIF(work_package,''),'Основная') AS work_package
                       FROM estimates
                       WHERE project_name = ANY(%s) AND company_id=%s
                         AND COALESCE(status,'Активная')='Активная'
                       ORDER BY 1""", (projects, company_id))
        packages = [r.get("work_package") if isinstance(r, dict) else r[0] for r in cur.fetchall()]
    return _validate_user_access_scope(role, project, projects, packages)

def _grant_user_project_package_access(cur, user_id, project_name: str = "", work_package: str = ""):
    try:
        uid = int(user_id or 0)
    except Exception:
        uid = 0
    project = (project_name or "").strip()
    package = (work_package or "Основная").strip() or "Основная"
    if uid <= 0 or not project:
        return None
    cur.execute("""SELECT id, role, project_name, assigned_projects, assigned_packages
                   FROM users WHERE id=%s FOR UPDATE""", (uid,))
    row = cur.fetchone()
    if not row:
        return None
    role = (row.get("role") if isinstance(row, dict) else row[1]) or ""
    if role not in PROJECT_SCOPED_ACCESS_ROLES:
        return None
    current_project = (row.get("project_name") if isinstance(row, dict) else row[2]) or ""
    raw_projects = row.get("assigned_projects") if isinstance(row, dict) else row[3]
    raw_packages = row.get("assigned_packages") if isinstance(row, dict) else row[4]
    projects = _safe_project_list(raw_projects or [])
    packages = _safe_project_list(raw_packages or [])
    if project not in projects:
        projects.append(project)
    if role in WORK_PACKAGE_REQUIRED_ACCESS_ROLES and package not in packages:
        packages.append(package)
    next_project = current_project or project
    cur.execute("""UPDATE users
                      SET project_name=%s,
                          assigned_projects=%s::jsonb,
                          assigned_packages=%s::jsonb,
                          active=TRUE
                    WHERE id=%s""",
                (next_project, json.dumps(projects, ensure_ascii=False), json.dumps(packages, ensure_ascii=False), uid))
    return {"id": uid, "project": next_project, "assignedProjects": projects, "assignedPackages": packages}

def _resolve_staff_or_user_id(cur, actor_id, actor_name: str = ""):
    try:
        raw_id = int(actor_id or 0)
    except Exception:
        raw_id = 0
    actor = (actor_name or "").strip()
    if raw_id > 0:
        cur.execute("SELECT id FROM users WHERE id=%s LIMIT 1", (raw_id,))
        row = cur.fetchone()
        if row:
            return raw_id
        cur.execute("""SELECT name, email_work, email_personal
                       FROM staff WHERE id=%s LIMIT 1""", (raw_id,))
        staff_row = cur.fetchone()
        if staff_row:
            staff_name = (staff_row.get("name") if isinstance(staff_row, dict) else staff_row[0]) or actor
            email_work = (staff_row.get("email_work") if isinstance(staff_row, dict) else staff_row[1]) or ""
            email_personal = (staff_row.get("email_personal") if isinstance(staff_row, dict) else staff_row[2]) or ""
            emails = [x.strip().lower() for x in (email_work, email_personal) if x and x.strip()]
            if emails:
                cur.execute("SELECT id FROM users WHERE LOWER(COALESCE(email,'')) = ANY(%s) ORDER BY id LIMIT 1", (emails,))
                row = cur.fetchone()
                if row:
                    return row.get("id") if isinstance(row, dict) else row[0]
            actor = staff_name or actor
    if actor:
        cur.execute("SELECT id FROM users WHERE LOWER(COALESCE(name,''))=LOWER(%s) ORDER BY id LIMIT 1", (actor,))
        row = cur.fetchone()
        if row:
            return row.get("id") if isinstance(row, dict) else row[0]
    return raw_id or None
