"""Routes moved verbatim from backend/main.py."""

from ..warehouse_history.clock import movement_timestamp
from ..warehouse_history.movements import insert_movement
from .performer import journal_staff_id_sql
from .assigned_estimate import assigned_estimate
from .manual_assignment import is_manual_assignment, manual_assignment, require_manual_capacity
from ..money import amount_column, cents
from .service import mask_journal_submission
from decimal import Decimal
from typing import Optional

import psycopg2
import psycopg2.extras
from ..input_validation import internal_error
from fastapi import APIRouter, Depends, Header, HTTPException


def _work_amount(quantity, price):
    return cents(Decimal(str(quantity or 0)) * cents(price or 0))


def register_work_journal_read_module(app, deps):
    BRIGADE_FULL_VIEW_ROLES = deps['BRIGADE_FULL_VIEW_ROLES']
    PACKAGE_LIMIT_ROLES = deps['PACKAGE_LIMIT_ROLES']
    WORKER_EXECUTION_ROLES = deps['WORKER_EXECUTION_ROLES']
    _resolve_work_company_context = deps['_resolve_work_company_context']
    effective_company_actors = deps['effective_company_actors']
    get_current_user = deps['get_current_user']
    get_db = deps['get_db']
    limit_offset_sql = deps['limit_offset_sql']
    router = APIRouter()

    @router.get("/work-journal")
    def get_work_journal(
        limit: Optional[int] = None,
        offset: int = 0,
        project_id: Optional[int] = None,
        project_name: str = "",
        status: str = "",
        search: str = "",
        date_from: str = "",
        date_to: str = "",
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            try:
                from backend.features.work_journal.service import (
                    mask_work_journal_money,
                    work_journal_project_conditions,
                    work_journal_project_join_sql,
                    work_journal_status_condition,
                    work_journal_visibility_filter,
                )
            except ModuleNotFoundError:
                from features.work_journal.service import (
                    mask_work_journal_money,
                    work_journal_project_conditions,
                    work_journal_project_join_sql,
                    work_journal_status_condition,
                    work_journal_visibility_filter,
                )
            context = _resolve_work_company_context(
                cur,
                current_user,
                None,
                "read",
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
            )
            actors = effective_company_actors(current_user, context)
            if (project_id or project_name) and any(a["role"] == "стройконтроль" for a in actors):
                from ..project_access.service import project_visibility_filter
                scope, args = project_visibility_filter(actors, BRIGADE_FULL_VIEW_ROLES, column_prefix="p")
                cur.execute(f"SELECT 1 FROM projects p WHERE ({scope}) AND "
                            + ("p.id=%s" if project_id else "p.name=%s") + " LIMIT 1",
                            (*args,project_id or project_name))
                if not cur.fetchone():
                    raise HTTPException(403, "Объект недоступен")
            visibility_sql, visibility_params, company_actors = work_journal_visibility_filter(
                actors,
                full_view_roles=BRIGADE_FULL_VIEW_ROLES,
                scoped_roles=("прораб", "стройконтроль", "технадзор"),
                worker_roles=WORKER_EXECUTION_ROLES,
                customer_roles=("заказчик",),
                package_limit_roles=PACKAGE_LIMIT_ROLES,
            )
            # Mixed-company responses are filtered again using each row's own actor.
            customer_fields = ''
            if any(actor.get('role') != 'прораб' for actor in company_actors):
                customer_fields = f'''{amount_column('wj', 'customer_price_per_unit', cur)} as "customerPricePerUnit",{amount_column('wj', 'customer_total', cur)} as "customerTotal",'''
            select_sql = f"""SELECT wj.id,wj.master_id as "masterId",wj.master_name as "masterName",
                                  {journal_staff_id_sql("wj")} AS "masterStaffId",
                                  (SELECT m.role FROM user_company_roles m
                                    WHERE m.company_id=wj.company_id AND m.user_id=wj.master_id AND m.active
                                    ORDER BY m.is_default DESC, m.role LIMIT 1) AS "masterRole",
                                  p.name as project,wj.description,wj.unit,wj.quantity,
                                  {amount_column('wj', 'price_per_unit', cur)} as "pricePerUnit",{amount_column('wj', 'total', cur)} AS total,wj.date,wj.status,wj.comment,
                                  {customer_fields}
                                  {amount_column('wj', 'execution_price_per_unit', cur)} as "executionPricePerUnit",{amount_column('wj', 'execution_total', cur)} as "executionTotal",
                                  wj.execution_price_mode as "executionPriceMode",wj.photo_url as "photoUrl",
                                  wj.confirmed_by as "confirmedBy",wj.confirmed_at as "confirmedAt",
                                  wj.materials_used as "materialsUsed",wj.material_accounting_version as "materialAccountingVersion",
                                  COALESCE(wj.estimate_id, (
                                    SELECT ev.estimate_id
                                    FROM brigade_contract_items bci
                                    JOIN estimate_versions ev ON ev.id=bci.source_estimate_version_id
                                    JOIN estimates e ON e.id=ev.estimate_id
                                    JOIN brigade_contracts bc ON bc.id=bci.contract_id
                                    WHERE bci.id=wj.contract_item_id AND bci.source_type='estimate'
                                      AND e.company_id=wj.company_id AND e.project_id=p.id
                                      AND bc.company_id=wj.company_id AND bc.project_id=p.id
                                  )) as "estimateId",
                                  (SELECT c.settlement_version FROM brigade_contract_items i JOIN brigade_contracts c ON c.id=i.contract_id WHERE i.id=wj.contract_item_id AND c.company_id=wj.company_id) AS "settlementVersion",
                                  (SELECT c.id FROM brigade_contract_items i JOIN brigade_contracts c ON c.id=i.contract_id WHERE i.id=wj.contract_item_id AND c.company_id=wj.company_id) AS "settlementContractId",
                                  wj.section_name as "sectionName",wj.responsible_itr as "responsibleItr",wj.weather,
                                  wj.time_start as "timeStart",wj.time_end as "timeEnd",wj.hidden_work as "hiddenWork",
                                  wj.quality_status as "qualityStatus",wj.normatives,wj.project_docs as "projectDocs",
                                  wj.ai_filled as "aiFilled",wj.unexpected_work_id as "unexpectedWorkId",
                                  wj.work_package as "workPackage",wj.room_id as "roomId",wj.room_name as "roomName",
                                  wj.surface,wj.estimate_item_name as "estimateItemName",
                                  COALESCE(NULLIF(wj.estimate_item_key,''), (
                                    SELECT COALESCE(NULLIF(bci.source_item_key,''), NULLIF(bci.estimate_item_key,''))
                                    FROM brigade_contract_items bci
                                    JOIN brigade_contracts bc ON bc.id=bci.contract_id
                                    WHERE bci.id=wj.contract_item_id AND bci.source_type='estimate'
                                      AND bc.company_id=wj.company_id AND bc.project_id=p.id
                                  )) as "estimateItemKey",wj.contract_item_id as "contractItemId",wj.company_id as "_companyId",
                                  (SELECT to_jsonb(i)->>'source_type' FROM brigade_contract_items i WHERE i.id=wj.contract_item_id) AS "issuedSource",
                                  COALESCE((SELECT a.status
                                      FROM interim_acts a
                                     WHERE a.company_id=wj.company_id AND a.project=p.name
                                       AND COALESCE(a.source_type,'')<>'daily_work'
                                       AND COALESCE(a.status,'') IN ('Подписан','Оплачен','Частично оплачен','Оплачен частично')
                                       AND (COALESCE(NULLIF(a.work_journal_ids,''),'[]')::jsonb @> jsonb_build_array(wj.id)
                                            OR COALESCE(NULLIF(a.work_journal_ids,''),'[]')::jsonb ? wj.id::text)
                                     ORDER BY a.id DESC LIMIT 1), 'Не подписан') AS "settlementActStatus",
                                  p.id as "projectId"
                             FROM work_journal wj
                             """ + work_journal_project_join_sql()
            conditions = [visibility_sql]
            params = list(visibility_params)
            project_clauses, project_params = work_journal_project_conditions(project_id, project_name)
            conditions.extend(project_clauses)
            params.extend(project_params)
            status_clauses, status_params = work_journal_status_condition(status)
            conditions.extend(status_clauses)
            params.extend(status_params)
            search_filter = str(search or "").strip()
            if search_filter:
                conditions.append("""(
                    COALESCE(wj.description,'') ILIKE %s OR COALESCE(wj.master_name,'') ILIKE %s OR
                    COALESCE(p.name,'') ILIKE %s OR COALESCE(wj.project,'') ILIKE %s OR
                    COALESCE(wj.comment,'') ILIKE %s OR
                    COALESCE(wj.room_name,'') ILIKE %s OR COALESCE(wj.section_name,'') ILIKE %s OR
                    COALESCE(wj.work_package,'') ILIKE %s OR COALESCE(wj.status,'') ILIKE %s)""")
                params.extend(["%" + search_filter + "%"] * 9)
            if date_from:
                conditions.append("wj.date >= %s")
                params.append(date_from)
            if date_to:
                conditions.append("wj.date <= %s")
                params.append(date_to)
            page_sql, page_params = limit_offset_sql(limit, offset)
            cur.execute(
                select_sql + " WHERE " + " AND ".join(conditions) + " ORDER BY wj.id DESC" + page_sql,
                tuple(params + page_params),
            )
            actors_by_company = {
                int(actor["companyId"]): actor for actor in company_actors if actor.get("companyId")
            }
            result = []
            for source_row in cur.fetchall() or []:
                row = dict(source_row)
                company_id = int(row.pop("_companyId", 0) or 0)
                actor = actors_by_company.get(company_id)
                if actor:
                    row['companyId'] = company_id
                    if actor.get('role') not in ('директор', 'зам_директора', 'бухгалтер'):
                        row.pop("masterStaffId", None)
                    result.append(mask_work_journal_money(row, actor, WORKER_EXECUTION_ROLES))
            return result
        finally:
            cur.close()
            conn.close()

    app.include_router(router)

def register_work_journal_write_module(app, deps):
    BRIGADE_FULL_VIEW_ROLES = deps['BRIGADE_FULL_VIEW_ROLES']
    FINANCE_ROLES = deps['FINANCE_ROLES']
    HIDDEN_WORK_PHOTO_REQUIRED_DETAIL = deps['HIDDEN_WORK_PHOTO_REQUIRED_DETAIL']
    JOURNAL_REVIEW_ROLES = deps['JOURNAL_REVIEW_ROLES']
    JOURNAL_WRITE_ROLES = deps['JOURNAL_WRITE_ROLES']
    PACKAGE_LIMIT_ROLES = deps['PACKAGE_LIMIT_ROLES']
    WORKER_EXECUTION_ROLES = deps['WORKER_EXECUTION_ROLES']
    WorkJournalModel = deps['WorkJournalModel']
    YANDEX_API_KEY = deps['YANDEX_API_KEY']
    YANDEX_FOLDER_ID = deps['YANDEX_FOLDER_ID']
    _apply_material_work_writeoff = deps['_apply_material_work_writeoff']
    _apply_work_material_delta = deps['_apply_work_material_delta']
    _estimate_norm_materials_for_acceptance = deps['_estimate_norm_materials_for_acceptance']
    _float_or_zero = deps['_float_or_zero']
    _force_work_material_package = deps['_force_work_material_package']
    _load_estimate_work_item = deps['_load_estimate_work_item']
    _mark_room_work_rejected = deps['_mark_room_work_rejected']
    _material_control_key_resolved = deps['_material_control_key_resolved']
    _norm_base_unit = deps['_norm_base_unit']
    _personal_material_balance = deps['_personal_material_balance']
    _positive_int_or_none = deps['_positive_int_or_none']
    _project_access_helpers = deps['_project_access_helpers']
    _project_has_rooms = deps['_project_has_rooms']
    _raise_work_journal_duplicate = deps['_raise_work_journal_duplicate']
    _recalculate_contract_item_done_from_work_journal = deps['_recalculate_contract_item_done_from_work_journal']
    _recalculate_estimate_item_done_from_work_journal = deps['_recalculate_estimate_item_done_from_work_journal']
    _require_work_journal_stock_actor = deps['_require_work_journal_stock_actor']
    _resolve_work_company_context = deps['_resolve_work_company_context']
    _resolve_work_journal_mutation = deps['_resolve_work_journal_mutation']
    _run_project_ai_control_safely = deps['_run_project_ai_control_safely']
    _scale_work_materials = deps['_scale_work_materials']
    _sql_norm_unit = deps['_sql_norm_unit']
    _sync_daily_interim_act_from_work_journal = deps['_sync_daily_interim_act_from_work_journal']
    _sync_daily_interim_act_group = deps['_sync_daily_interim_act_group']
    _sync_hidden_work_act_from_journal = deps['_sync_hidden_work_act_from_journal']
    _sync_room_work_from_journal = deps['_sync_room_work_from_journal']
    _validate_contract_item_capacity = deps['_validate_contract_item_capacity']
    _validate_requested_work_material_quantities = deps['_validate_requested_work_material_quantities']
    _validate_work_material_norm_reasons = deps['_validate_work_material_norm_reasons']
    _work_journal_duplicate = deps['_work_journal_duplicate']
    _work_journal_sync_row = deps['_work_journal_sync_row']
    _work_material_items = deps['_work_material_items']
    _work_material_map = deps['_work_material_map']
    _worker_contract_item_for_work = deps['_worker_contract_item_for_work']
    effective_company_actors = deps['effective_company_actors']
    generate_work_journal_prefill = deps['generate_work_journal_prefill']
    get_current_user = deps['get_current_user']
    get_db = deps['get_db']
    has_package_access = deps['has_package_access']
    has_work_execution_package_access = deps['has_work_execution_package_access']
    hidden_work_photo_required = deps['hidden_work_photo_required']
    log_audit = deps['log_audit']
    work_acceptance_records = deps['work_acceptance_records']
    work_material_runtime = deps['work_material_runtime']
    work_material_service = deps['work_material_service']
    work_settlement_guards = deps['work_settlement_guards']
    router = APIRouter()

    @router.post("/work-journal")
    def create_work_journal(
        w: WorkJournalModel,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(get_current_user),
    ):
        _validate_requested_work_material_quantities(w.materialsUsed)
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            try:
                from backend.features.work_journal.service import (
                    require_work_journal_parent_owner,
                    resolve_work_journal_create_scope,
                )
            except ModuleNotFoundError:
                from features.work_journal.service import (
                    require_work_journal_parent_owner,
                    resolve_work_journal_create_scope,
                )
            _, _, require_project_write_actor = _project_access_helpers()
            try:
                from backend.features.project_access.service import (
                    require_project_parent_access,
                    resolve_project_parent,
                )
                from backend.features.estimate_access.service import resolve_estimate_parent
            except ModuleNotFoundError:
                from features.project_access.service import (
                    require_project_parent_access,
                    resolve_project_parent,
                )
                from features.estimate_access.service import resolve_estimate_parent
            _current_user, journal_project = resolve_work_journal_create_scope(
                cur,
                _current_user,
                w.project,
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
                project_id=w.projectId,
                deps={
                    "resolve_work_company_context": _resolve_work_company_context,
                    "effective_company_actors": effective_company_actors,
                    "require_project_write_actor": lambda actors, roles: _require_work_journal_stock_actor(cur, actors, roles),
                    "resolve_project_parent": resolve_project_parent,
                    "require_project_parent_access": require_project_parent_access,
                    "journal_write_roles": JOURNAL_WRITE_ROLES,
                    "full_view_roles": BRIGADE_FULL_VIEW_ROLES,
                },
            )
            w.project = journal_project["name"]
            journal_company_id = journal_project["companyId"]
            user_role = _current_user.get("role")
            use_material_v2 = w.materialAccountingVersion == 2
            material_operation_id = None
            if use_material_v2 and user_role not in WORKER_EXECUTION_ROLES:
                raise HTTPException(403, detail="Расход по работе отправляет назначенный исполнитель")
            if use_material_v2 and not work_material_runtime.enabled():
                raise HTTPException(404, detail="Новый учёт расхода пока недоступен")
            if work_material_runtime.enabled() and user_role in WORKER_EXECUTION_ROLES and not use_material_v2:
                raise HTTPException(409, detail="Обновите страницу и проверьте источники расхода материалов")
            if use_material_v2:
                material_operation_id, replay = work_material_runtime.begin_operation(
                    cur, _current_user, w.requestId, "work", w.model_dump())
                if replay is not None:
                    return mask_journal_submission(replay, user_role, WORKER_EXECUTION_ROLES)
            work_package = (w.workPackage or "Основная").strip() or "Основная"
            if (user_role in PACKAGE_LIMIT_ROLES and user_role not in WORKER_EXECUTION_ROLES
                    and not has_work_execution_package_access(_current_user, w.project, work_package)):
                raise HTTPException(status_code=403, detail="Нет доступа к пакету работ")
            if user_role in WORKER_EXECUTION_ROLES:
                if (
                    (w.masterId and str(w.masterId) != str(_current_user.get("id") or ""))
                    or (not w.masterId and (w.masterName or "").strip().lower() != (_current_user.get("name") or "").strip().lower())
                ):
                    raise HTTPException(status_code=403, detail="Мастер может создавать ЖПР только от своего имени")
                w.masterId = _current_user["id"]
                w.masterName = _current_user.get("name") or ""
            if use_material_v2:
                work_material_service.validate_items(w.materialsUsed or [])
            used = list(w.materialsUsed or []) if use_material_v2 else [m for m in (w.materialsUsed or []) if m.get("name") and float(m.get("quantity") or 0) > 0]
            journal_room_id = w.roomId
            journal_room_name = (w.roomName or "").strip()
            if user_role in WORKER_EXECUTION_ROLES and not journal_room_id and not journal_room_name:
                if _project_has_rooms(cur, w.project, journal_company_id, journal_project["id"]):
                    raise HTTPException(status_code=400, detail="Для закрытия работ исполнителем укажите помещение. Это нужно для контроля обмеров и защиты от дублей.")
                journal_room_name = "Без помещения"
            estimate_work_item = None
            journal_estimate_id = w.estimateId
            journal_section_name = w.sectionName
            journal_description = w.description
            journal_unit = w.unit
            journal_work_package = work_package
            journal_estimate_item_key = w.estimateItemKey
            if str(journal_estimate_item_key or "").startswith("pricelist:"):
                journal_estimate_item_key = ""
            contract_item_id = w.contractItemId
            assigned_item = None
            if user_role in WORKER_EXECUTION_ROLES:
                assigned_item = _worker_contract_item_for_work(
                    cur, _current_user, w.project, journal_description, contract_item_id,
                    work_package, journal_estimate_item_key,
                )
                if is_manual_assignment(assigned_item, work_package):
                    assigned_item, journal_room_name = manual_assignment(
                        cur, journal_project, _current_user, assigned_item,
                        estimate_id=journal_estimate_id, line_key=w.estimateItemKey,
                        quantity=w.quantity, room_id=journal_room_id, room_name=journal_room_name,
                        amount_column=amount_column,
                    )
                    journal_description = assigned_item["description"]
                    journal_unit = assigned_item["unit"]
                    journal_work_package = assigned_item["work_package"]
                    journal_section_name = ""
                    journal_estimate_id, journal_estimate_item_key = None, ""
                else:
                    journal_estimate_id, journal_estimate_item_key = assigned_estimate(
                        cur, journal_project, assigned_item, journal_estimate_id, journal_estimate_item_key,
                    )
            if journal_estimate_id:
                journal_estimate = resolve_estimate_parent(cur, _current_user, journal_estimate_id)
                require_work_journal_parent_owner(journal_estimate, journal_project, "Смета")
                estimate_work_item = _load_estimate_work_item(
                    cur,
                    journal_estimate_id,
                    project_name=w.project,
                    work_package=work_package,
                    estimate_item_key=journal_estimate_item_key,
                    section_name=w.sectionName,
                    item_name="" if journal_estimate_item_key else w.description,
                )
                journal_section_name = estimate_work_item.get("sectionName") or journal_section_name
                journal_description = estimate_work_item.get("name") or journal_description
                journal_unit = estimate_work_item.get("unit") or journal_unit
                journal_work_package = estimate_work_item.get("workPackage") or journal_work_package
                journal_estimate_item_key = estimate_work_item.get("estimateItemKey") or journal_estimate_item_key
            elif journal_estimate_item_key:
                raise HTTPException(status_code=400, detail="Для сметной строки ЖПР нужен estimateId")

            journal_hidden_work = (
                bool(estimate_work_item.get("hiddenWork"))
                if estimate_work_item is not None
                else bool(w.hiddenWork)
            )

            _raise_work_journal_duplicate(_work_journal_duplicate(
                cur,
                w.project,
                room_id=journal_room_id,
                room_name=journal_room_name,
                estimate_item_key=journal_estimate_item_key,
                description=journal_description,
                work_package=journal_work_package,
                company_id=journal_company_id,
                on_date=str(w.date or "")[:10],
            ))
            used = _force_work_material_package(used, journal_work_package)
            if use_material_v2:
                used = work_material_service.prepare(cur, journal_project, _current_user, used,
                    material_key=_material_control_key_resolved, personal_balance=_personal_material_balance,
                    norm_unit=_norm_base_unit)
            _validate_work_material_norm_reasons(
                used,
                cur,
                company_id=journal_company_id,
                project=w.project,
                estimate_id=journal_estimate_id,
                project_id=journal_project["id"],
                estimate_item_key=journal_estimate_item_key,
                work_name=journal_description,
                section_name=journal_section_name,
                work_qty=w.quantity,
                work_unit=journal_unit,
                actor_role=user_role,
            )
            if not use_material_v2:
                normalized_used = []
                for material in _work_material_map(used, cur, w.project, company_id=journal_company_id).values():
                    split = _apply_material_work_writeoff(
                        cur, w.project, material, _current_user, w.date, w.masterName,
                        project_id=journal_project["id"],
                    )
                    normalized_used.append({**material, **(split or {})})
                used = normalized_used

            import json as _json
            materials_json = _json.dumps(work_material_service.public_items(used) if use_material_v2 else used, ensure_ascii=False) if used else None
            if user_role in WORKER_EXECUTION_ROLES:
                if not is_manual_assignment(assigned_item, journal_work_package):
                    _validate_contract_item_capacity(assigned_item, w.quantity)
                contract_item_id = assigned_item.get("id")
                execution_price = _float_or_zero(assigned_item.get("price_brigade"))
                if execution_price <= 0:
                    raise HTTPException(status_code=400, detail="Для работы не задана цена исполнителя в договорной позиции")
                execution_mode = "brigade_contract"
                # Preserve both rates from the assigned line, never the worker's request.
                execution_total = _work_amount(w.quantity, execution_price)
                customer_price = cents(assigned_item.get("price_smeta") or 0)
                customer_total = _work_amount(w.quantity, customer_price)
            else:
                if user_role in FINANCE_ROLES:
                    execution_price = float(w.executionPricePerUnit or 0)
                    execution_total = float(w.executionTotal or (float(w.quantity or 0) * execution_price))
                    customer_price = float(w.customerPricePerUnit or w.pricePerUnit or 0)
                    customer_total = float(w.customerTotal or w.total or (float(w.quantity or 0) * customer_price))
                    execution_mode = w.executionPriceMode or ("fixed" if w.executionPricePerUnit else "not_set")
                else:
                    execution_price = 0
                    execution_total = 0
                    customer_price = estimate_work_item.get("pricePerUnit") if estimate_work_item else 0
                    customer_total = float(w.quantity or 0) * float(customer_price or 0)
                    execution_mode = "not_set"
            if contract_item_id:
                cur.execute(
                    """SELECT bci.id
                         FROM brigade_contract_items bci
                         JOIN brigade_contracts bc ON bc.id=bci.contract_id
                        WHERE bci.id=%s AND bc.company_id=%s AND bc.project_id=%s""",
                    (contract_item_id, journal_company_id, journal_project["id"]),
                )
                if not cur.fetchone():
                    raise HTTPException(
                        status_code=409,
                        detail="Договорная позиция относится к другой компании или объекту",
                    )
            cur.execute("""INSERT INTO work_journal
                           (company_id,master_id,master_name,project,description,unit,quantity,price_per_unit,total,date,
                            comment,photo_url,materials_used,
                            estimate_id,section_name,responsible_itr,weather,time_start,time_end,
                            hidden_work,quality_status,normatives,project_docs,
                            work_package,room_id,room_name,surface,estimate_item_name,estimate_item_key,
                            contract_item_id,customer_price_per_unit,customer_total,execution_price_per_unit,execution_total,execution_price_mode,
                            project_id)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
                        (journal_company_id,w.masterId,w.masterName,w.project,journal_description,journal_unit,w.quantity,execution_price,execution_total,w.date,
                         w.comment,w.photoUrl,materials_json,
                         journal_estimate_id,journal_section_name,w.responsibleItr,w.weather,w.timeStart,w.timeEnd,
                         journal_hidden_work,w.qualityStatus,w.normatives,w.projectDocs,
                         journal_work_package,journal_room_id,journal_room_name,w.surface,
                         journal_description if assigned_item else (w.estimateItemName or journal_description),
                         journal_estimate_item_key,
                         contract_item_id,customer_price,customer_total,execution_price,execution_total,execution_mode,
                         journal_project["id"]))
            row = cur.fetchone()
            if use_material_v2:
                work_material_service.post(cur, journal_project, _current_user, row['id'], material_operation_id, used, w.date)
                row['material_accounting_version'] = 2
            response = mask_journal_submission(row, user_role, WORKER_EXECUTION_ROLES)
            if use_material_v2:
                work_material_runtime.finish_operation(cur, material_operation_id, response)
            _recalculate_contract_item_done_from_work_journal(cur, contract_item_id)
            _sync_room_work_from_journal(cur, row)
            _sync_hidden_work_act_from_journal(cur, row)
            conn.commit()
            log_audit(
                _current_user.get("name", ""),
                _current_user.get("role", ""),
                "create",
                "work_journal",
                row.get("id"),
                ("ЖПР: " + str(row.get("description") or journal_description or "") + "; объем " + str(row.get("quantity") or w.quantity or "") + " " + str(row.get("unit") or journal_unit or ""))[:250],
                w.project,
            )
            _run_project_ai_control_safely(w.project, "work_journal:create", journal_company_id, journal_project["id"])
            return response
        except HTTPException:
            conn.rollback()
            raise
        except Exception as e:
            conn.rollback()
            raise HTTPException(status_code=500, detail=internal_error(e))
        finally:
            cur.close()
            conn.close()

    @router.put("/work-journal/{id}")
    def update_work_journal(
        id: int,
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(get_current_user),
    ):
        import json as _json
        if "materialsUsed" in data:
            _validate_requested_work_material_quantities(data.get("materialsUsed"))
        conn = get_db()
        try:
            return _update_work_journal_with_connection(conn, id, data, x_company_id, x_company_mode, _current_user)
        except BaseException:
            if not conn.closed:
                conn.rollback()
            raise
        finally:
            if not conn.closed:
                conn.close()

    def _update_work_journal_with_connection(conn, id, data, x_company_id, x_company_mode, _current_user):
        import json as _json
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        request_user = _current_user
        try:
            _current_user, journal_project, owner_row = _resolve_work_journal_mutation(
                cur, request_user, id, "update", x_company_id, x_company_mode, JOURNAL_WRITE_ROLES,
            )
        except Exception:
            conn.rollback()
            cur.close()
            conn.close()
            raise
        cur.execute("""SELECT company_id,project, project_id, master_id, master_name, room_id, room_name, description,
                              estimate_item_key, work_package, status, comment, quantity, unit, date, materials_used, material_accounting_version,
                              contract_item_id, estimate_id, section_name, estimate_item_name,
                              hidden_work, photo_url, execution_price_per_unit, customer_price_per_unit
    				                   FROM work_journal WHERE id=%s AND company_id=%s FOR UPDATE""",
                    (id, owner_row.get("company_id")))
        project_row = cur.fetchone()
        try:
            from backend.features.work_acceptance.policy import guard_legacy_update
        except ModuleNotFoundError:
            from features.work_acceptance.policy import guard_legacy_update
        work_acceptance_records.guard_direct_mutation(cur, id, project_row, data)
        guard_legacy_update(project_row, _current_user, data)
        project_name = project_row.get("project") if project_row else ""
        work_settlement_guards.require_unacted_work(cur, id)
        role = _current_user.get("role")
        current_work_package = project_row.get("work_package") or "Основная" if project_row else "Основная"
        requested_work_package = (data.get("workPackage", current_work_package) or "Основная").strip() or "Основная"
        if role in PACKAGE_LIMIT_ROLES and (
            not has_work_execution_package_access(_current_user, project_name, current_work_package)
            or not has_work_execution_package_access(_current_user, project_name, requested_work_package)
        ):
            cur.close(); conn.close()
            raise HTTPException(status_code=403, detail="Нет доступа к пакету работ")
        if role in WORKER_EXECUTION_ROLES:
            master_id = project_row.get("master_id") if project_row else None
            master_name = project_row.get("master_name") if project_row else ""
            if (
                (master_id and str(master_id) != str(_current_user.get("id") or ""))
                or (not master_id and (master_name or "").strip().lower() != (_current_user.get("name") or "").strip().lower())
            ):
                cur.close(); conn.close()
                raise HTTPException(status_code=403, detail="Мастер может менять только свои записи ЖПР")
            allowed_worker_keys = {"quantity", "comment", "photoUrl", "timeStart", "timeEnd"}
            forbidden_worker_keys = set(data.keys()) - allowed_worker_keys
            if forbidden_worker_keys:
                cur.close(); conn.close()
                raise HTTPException(
                    status_code=403,
                    detail="Рабочая роль может менять только объем, комментарий, фото и время"
                )
        financial_keys = {
            "pricePerUnit", "total", "customerPricePerUnit", "customerTotal",
            "executionPricePerUnit", "executionTotal", "executionPriceMode",
        }
        if role not in FINANCE_ROLES and any(k in data for k in financial_keys):
            cur.close(); conn.close()
            raise HTTPException(status_code=403, detail="Денежные поля ЖПР меняет только директор, замдиректора или бухгалтер. Для исполнителей сумма берётся из договорной позиции.")
        target_status = str(data.get("status", project_row.get("status") if project_row else "") or "").strip()
        status_transition_to_confirmed = (
            target_status == "Подтверждено"
            and str(project_row.get("status") if project_row else "").strip() != "Подтверждено"
        )
        target_hidden_work = bool(project_row.get("hidden_work") if project_row else False)
        if not (project_row and project_row.get("estimate_id")) and "hiddenWork" in data:
            target_hidden_work = target_hidden_work or bool(data.get("hiddenWork"))
        target_photo_url = data.get("photoUrl", project_row.get("photo_url") if project_row else "")
        if hidden_work_photo_required(
            hidden_work=target_hidden_work,
            status=target_status,
            photo_url=target_photo_url,
        ):
            cur.close(); conn.close()
            raise HTTPException(status_code=409, detail=HIDDEN_WORK_PHOTO_REQUIRED_DETAIL)
        target_room_id = data.get("roomId", project_row.get("room_id") if project_row else None)
        target_room_name = data.get("roomName", project_row.get("room_name") if project_row else "")
        if (
            str(data.get("status") or "").strip() == "Подтверждено"
            or "confirmedBy" in data
            or "confirmedAt" in data
        ) and role not in JOURNAL_REVIEW_ROLES:
            cur.close(); conn.close()
            raise HTTPException(status_code=403, detail="Подтверждать ЖПР может директор, замдиректора, прораб или главный инженер")
        if target_status != "Отклонено" and (target_status == "Подтверждено" or (project_row and project_row.get("estimate_item_key"))) and not target_room_id and not str(target_room_name or "").strip():
            cur.close(); conn.close()
            raise HTTPException(status_code=400, detail="Нельзя подтвердить или сохранить сметную работу без помещения")
        if str(data.get("status") or "").strip() == "Отклонено" and project_row.get("material_accounting_version") != 2:
            current_status = str(project_row.get("status") or "").strip() if project_row else ""
            if current_status == "Отклонено":
                conn.rollback()
                cur.close(); conn.close()
                return {"ok": True, "alreadyRejected": True}
            if role not in JOURNAL_REVIEW_ROLES:
                conn.rollback()
                cur.close(); conn.close()
                raise HTTPException(status_code=403, detail="Отклонять ЖПР может директор, зам, прораб или главный инженер")
            conn.rollback()
            cur.close(); conn.close()
            return delete_work_journal(
                id,
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
                _current_user=request_user,
            )
        from .service import confirmation_fields
        data = confirmation_fields(data, project_row.get("status"), _current_user)
        fields_map = [
            ('status', 'status'),
            ('quantity', 'quantity'),
            ('pricePerUnit', 'price_per_unit'),
            ('total', 'total'),
            ('customerPricePerUnit', 'customer_price_per_unit'),
            ('customerTotal', 'customer_total'),
            ('executionPricePerUnit', 'execution_price_per_unit'),
            ('executionTotal', 'execution_total'),
            ('executionPriceMode', 'execution_price_mode'),
            ('confirmedBy', 'confirmed_by'),
            ('confirmedAt', 'confirmed_at'),
            ('comment', 'comment'),
            ('photoUrl', 'photo_url'),
            ('responsibleItr', 'responsible_itr'),
            ('weather', 'weather'),
            ('timeStart', 'time_start'),
            ('timeEnd', 'time_end'),
            ('qualityStatus', 'quality_status'),
            ('normatives', 'normatives'),
            ('projectDocs', 'project_docs'),
            ('sectionName', 'section_name'),
            ('hiddenWork', 'hidden_work'),
            ('workPackage', 'work_package'),
            ('roomId', 'room_id'),
            ('roomName', 'room_name'),
            ('surface', 'surface'),
            ('estimateItemName', 'estimate_item_name'),
            ('estimateItemKey', 'estimate_item_key'),
        ]
        sets, vals = [], []
        ai_resetting_fields = {'responsibleItr','weather','timeStart','timeEnd','qualityStatus','normatives','projectDocs'}
        reset_ai = False
        for js_key, db_col in fields_map:
            if js_key in data:
                if js_key == "hiddenWork" and project_row and project_row.get("estimate_id"):
                    continue
                sets.append(db_col + "=%s")
                vals.append(target_hidden_work if js_key == "hiddenWork" else data[js_key])
                if js_key in ai_resetting_fields:
                    reset_ai = True
        if reset_ai:
            sets.append("ai_filled=FALSE")
        old_materials = _work_material_items(project_row.get("materials_used"), project_row.get("work_package") or "") if project_row else []
        excluded_material_statuses = {"Отклонено", "Аннулировано"}
        reactivating_materials = (
            str(project_row.get("status") or "").strip() in excluded_material_statuses
            and target_status not in excluded_material_statuses
        )
        factual_materials = project_row.get("material_accounting_version") == 2
        if factual_materials:
            reactivating_materials = False
            if "materialsUsed" in data and _work_material_items(data['materialsUsed'], project_row.get('work_package')) != old_materials:
                conn.rollback(); cur.close(); conn.close()
                raise HTTPException(409, detail="Фактический расход исправляется отдельной корректировкой с причиной")
            if "workPackage" in data and data['workPackage'] != project_row.get('work_package'):
                conn.rollback(); cur.close(); conn.close()
                raise HTTPException(409, detail="Пакет работы с фактическим расходом нельзя менять")
        new_materials = None
        auto_norm_materials = False
        acceptance_writeoff_materials = False
        already_posted_materials = False
        material_warnings = []
        old_qty = _float_or_zero(project_row.get("quantity") if project_row else 0)
        new_qty = _float_or_zero(data.get("quantity")) if "quantity" in data else old_qty
        contract_item_id = project_row.get("contract_item_id") if project_row else None
        contract_item = None
        if contract_item_id and ("quantity" in data or reactivating_materials):
            cur.execute("""SELECT i.id, i.quantity, i.done_quantity, i.price_brigade,
                                  to_jsonb(i)->>'source_type' AS issued_source,
                                  COALESCE(NULLIF(i.work_package,''),'Основная') AS work_package,
                                  c.company_id, c.project_id
                           FROM brigade_contract_items i
                           LEFT JOIN brigade_contracts c ON c.id=i.contract_id
                           WHERE i.id=%s FOR UPDATE OF i""", (contract_item_id,))
            contract_item = cur.fetchone()
            if contract_item and is_manual_assignment(contract_item, contract_item.get("work_package")):
                if (contract_item["company_id"], contract_item["project_id"]) != (journal_project["companyId"], journal_project["id"]):
                    raise HTTPException(409, "Договорная позиция не относится к объекту работы")
                if target_status not in excluded_material_statuses:
                    require_manual_capacity(
                        cur, contract_item, journal_project["companyId"], journal_project["id"],
                        data.get("quantity", project_row["quantity"]), excluded_id=id,
                        excluded_confirmed=project_row["quantity"] if project_row["status"] == "Подтверждено" else 0,
                    )
            elif contract_item and "quantity" in data:
                _validate_contract_item_capacity(contract_item, new_qty, old_qty)
        package_changed = "workPackage" in data and (data.get("workPackage") or "") != (project_row.get("work_package") or "")
        if "materialsUsed" in data and not factual_materials:
            new_materials = _work_material_items(data.get("materialsUsed"), data.get("workPackage", project_row.get("work_package") if project_row else ""))
            auto_norm_materials = (
                target_status == "Подтверждено"
                and not old_materials
                and status_transition_to_confirmed
                and role not in WORKER_EXECUTION_ROLES
                and bool(new_materials)
                and all(material.get("autoNorm") is True for material in new_materials)
            )
            acceptance_writeoff_materials = (
                target_status == "Подтверждено"
                and status_transition_to_confirmed
                and role not in WORKER_EXECUTION_ROLES
                and bool(new_materials)
            )
        elif old_materials and not factual_materials and ("quantity" in data or package_changed):
            new_materials = _scale_work_materials(old_materials, max(0, new_qty) / old_qty) if "quantity" in data and old_qty > 0 else list(old_materials)
            if package_changed:
                target_package = data.get("workPackage") or ""
                new_materials = [{**m, "workPackage": target_package} for m in new_materials]
            acceptance_writeoff_materials = (
                target_status == "Подтверждено"
                and status_transition_to_confirmed
                and role not in WORKER_EXECUTION_ROLES
                and bool(new_materials)
            )
        elif status_transition_to_confirmed and not factual_materials and old_materials:
            # Legacy v1 records already carry the norm in materials_used.  The
            # reviewer transition is the first reachable physical write-off.
            new_materials = list(old_materials)
            acceptance_writeoff_materials = role not in WORKER_EXECUTION_ROLES
        elif status_transition_to_confirmed and not factual_materials and not old_materials:
            new_materials = _estimate_norm_materials_for_acceptance(cur, project_row, new_qty)
            acceptance_writeoff_materials = (
                role not in WORKER_EXECUTION_ROLES and bool(new_materials)
            )
            auto_norm_materials = bool(new_materials)
            if project_row.get("estimate_id") and not new_materials:
                material_warnings.append(
                    "Для позиции сметы не определена материальная норма; работа принята без списания."
                )
        already_posted_materials = bool(new_materials) and all(
            any(key in material for key in ("personalQuantity", "warehouseQuantity", "warehouseSources"))
            for material in new_materials
        )
        if reactivating_materials and new_materials is None:
            new_materials = list(old_materials)
            auto_norm_materials = bool(old_materials) and all(
                material.get("autoNorm") is True and (
                    material.get("autoNormSource") == "acceptance_estimate"
                    or material.get("normSource") == "Ресурс позиции активной сметы"
                )
                for material in old_materials
            )
        if new_materials is not None:
            target_material_package = data.get("workPackage", project_row.get("work_package") if project_row else "")
            new_materials = _force_work_material_package(new_materials, target_material_package or "")
        if contract_item_id and contract_item and "quantity" in data:
            # Editing a pending quantity must not reprice it after a contract amendment.
            current_rate = contract_item.get("price_brigade") if isinstance(contract_item, dict) else contract_item[3]
            saved_rate = project_row.get("execution_price_per_unit") or current_rate
            contract_price = cents(data.get("executionPricePerUnit", saved_rate) or 0)
            contract_total = _work_amount(new_qty, contract_price)
            customer_rate = data.get("customerPricePerUnit", project_row.get("customer_price_per_unit"))
            if "customerTotal" not in data and (customer_rate or "customerPricePerUnit" in data):
                sets.append("customer_total=%s")
                vals.append(_work_amount(new_qty, customer_rate))
            if "pricePerUnit" not in data:
                sets.append("price_per_unit=%s")
                vals.append(contract_price)
            if "total" not in data:
                sets.append("total=%s")
                vals.append(contract_total)
            if "executionPricePerUnit" not in data:
                sets.append("execution_price_per_unit=%s")
                vals.append(contract_price)
            if "executionTotal" not in data:
                sets.append("execution_total=%s")
                vals.append(contract_total)
            if "executionPriceMode" not in data:
                sets.append("execution_price_mode=%s")
                vals.append("brigade_contract")
        if any(k in data for k in ("roomId", "roomName", "estimateItemKey", "description")):
            _raise_work_journal_duplicate(_work_journal_duplicate(
                cur,
                project_name,
                room_id=data.get("roomId", project_row.get("room_id") if project_row else None),
                room_name=data.get("roomName", project_row.get("room_name") if project_row else ""),
                estimate_item_key=data.get("estimateItemKey", project_row.get("estimate_item_key") if project_row else ""),
                description=data.get("description", project_row.get("description") if project_row else ""),
                work_package=data.get("workPackage", project_row.get("work_package") if project_row else ""),
                exclude_id=id,
                company_id=owner_row.get("company_id"),
                on_date=str((project_row.get("date") if project_row else "") or "")[:10],
            ))
        try:
            if new_materials is not None:
                _validate_work_material_norm_reasons(
                    new_materials,
                    cur,
                    company_id=project_row.get("company_id"),
                    project=project_name,
                    estimate_id=data.get("estimateId") or project_row.get("estimate_id"),
                    project_id=project_row.get("project_id"),
                    estimate_item_key=data.get("estimateItemKey", project_row.get("estimate_item_key")),
                    work_name=data.get("description") or project_row.get("description") or "",
                    section_name=data.get("sectionName") or project_row.get("section_name") or "",
                    work_qty=new_qty,
                    work_unit=data.get("unit") or project_row.get("unit") or "",
                    actor_role=_current_user.get("role") or "",
                    # Only this server-derived reviewer transition may trust
                    # acceptance-estimate norm metadata.
                    allow_acceptance_estimate_norm=bool(locals().get("auto_norm_materials", False)),
                )
                if reactivating_materials and not auto_norm_materials:
                    # Excluded work contributes no consumption to the balance. On
                    # restoration validate the full target amount, not its delta.
                    old_map = _work_material_map(old_materials, cur, project_name, company_id=project_row.get("company_id"))
                    new_map = _work_material_map(new_materials, cur, project_name, company_id=project_row.get("company_id"))
                    if role not in WORKER_EXECUTION_ROLES and any(
                        item["quantity"] > (old_map.get(key) or {}).get("quantity", 0)
                        for key, item in new_map.items()
                    ):
                        raise HTTPException(status_code=403, detail="Увеличивать списание материалов в ЖПР может только исполнитель: мастер, субподрядчик или бригадир.")
                    if new_map and not _positive_int_or_none(project_row.get("master_id")):
                        raise HTTPException(status_code=409, detail="Для восстановления списания нужно уточнить исполнителя старой записи ЖПР")
                    # Leadership authorizes the status change; the material still
                    # belongs to the original journal's persisted recipient.
                    material_owner = {
                        "id": project_row.get("master_id"), "name": project_row.get("master_name"),
                        "companyId": project_row.get("company_id"), "role": "мастер",
                    }
                    for material in new_map.values():
                        _apply_material_work_writeoff(cur, project_name, material, material_owner, project_row.get("date") or "", project_id=journal_project["id"])
                elif target_status not in excluded_material_statuses:
                    if (auto_norm_materials or acceptance_writeoff_materials) and not already_posted_materials:
                        material_owner = {
                            "id": project_row.get("master_id"),
                            "name": project_row.get("master_name") or "",
                            "companyId": project_row.get("company_id"),
                            "role": "мастер",
                        }
                        material_map = _work_material_map(
                            new_materials, cur, project_name,
                            company_id=project_row.get("company_id"),
                        )
                        for material in material_map.values():
                            split = _apply_material_work_writeoff(
                                cur, project_name, material, material_owner,
                                project_row.get("date") or "",
                                project_row.get("master_name") or "",
                                project_id=journal_project["id"],
                                allow_object_fallback=True,
                            )
                            if split:
                                material.update(split)
                                if split.get("stockWarning"):
                                    material_warnings.append(split["stockWarning"])
                        new_materials = list(material_map.values())
                    else:
                        _apply_work_material_delta(cur, project_row, old_materials, new_materials, _current_user, project_row.get("date") or "")
                sets.append("materials_used=%s")
                vals.append(_json.dumps(new_materials, ensure_ascii=False) if new_materials else None)
            if material_warnings:
                warning_text = "Материалы: " + " ".join(dict.fromkeys(material_warnings))
                existing_comment = data.get("comment") if "comment" in data else project_row.get("comment")
                combined_comment = ((existing_comment or "").strip() + " " + warning_text).strip()
                comment_index = next((index for index, clause in enumerate(sets) if clause == "comment=%s"), None)
                if comment_index is None:
                    sets.append("comment=%s")
                    vals.append(combined_comment)
                else:
                    vals[comment_index] = combined_comment
            if not sets:
                conn.rollback()
                return {"ok": True}
            vals.extend([id, owner_row.get("company_id"), journal_project.get("name")])
            cur.execute(
                "UPDATE work_journal SET " + ", ".join(sets)
                + " WHERE id=%s AND company_id=%s AND project=%s RETURNING id",
                vals,
            )
            if not cur.fetchone():
                raise HTTPException(status_code=409, detail="Запись ЖПР изменилась во время проверки владельца")
            updated_row = _work_journal_sync_row(cur, id)
            if contract_item_id:
                _recalculate_contract_item_done_from_work_journal(cur, contract_item_id)
            _recalculate_estimate_item_done_from_work_journal(cur, updated_row)
            _sync_room_work_from_journal(
                cur,
                updated_row,
                allow_confirmed_same_day=(
                    not updated_row.get("room_id")
                    and str(updated_row.get("room_name") or "").strip() == "Без помещения"
                    and str(updated_row.get("status") or "").strip() in ("Подтверждено", "На проверке")
                ),
            )
            _sync_hidden_work_act_from_journal(cur, updated_row)
            daily_act_id = _sync_daily_interim_act_from_work_journal(cur, updated_row)
            conn.commit()
            audit_action = str(data.get("status") or "update").strip() or "update"
            log_audit(
                _current_user.get("name", ""),
                _current_user.get("role", ""),
                audit_action,
                "work_journal",
                id,
                ("ЖПР обновлен: " + str(updated_row.get("description") or "") + "; статус " + str(updated_row.get("status") or ""))[:250],
                project_name,
            )
            _run_project_ai_control_safely(project_name, "work_journal:update", owner_row["company_id"], journal_project["id"])
            return {"ok": True, "dailyActId": daily_act_id}
        except HTTPException:
            conn.rollback()
            raise
        except Exception as e:
            conn.rollback()
            raise HTTPException(status_code=500, detail=internal_error(e))
        finally:
            cur.close()
            conn.close()

    @router.delete("/work-journal/{id}")
    def delete_work_journal(
        id: int,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(get_current_user),
    ):
        import json as _json
        from datetime import datetime
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            _current_user, journal_project, owner_row = _resolve_work_journal_mutation(
                cur, _current_user, id, "delete", x_company_id, x_company_mode, JOURNAL_REVIEW_ROLES,
            )
            cur.execute("""SELECT company_id,project, master_id, master_name, date, status, comment, materials_used,
                                  work_package, quantity, contract_item_id, description, estimate_id, material_accounting_version,
                                  section_name, estimate_item_key, estimate_item_name
                           FROM work_journal WHERE id=%s AND company_id=%s FOR UPDATE""",
                        (id, owner_row.get("company_id")))
            work = cur.fetchone()
            if not work:
                conn.rollback()
                raise HTTPException(status_code=404, detail="Запись журнала не найдена")
            work_acceptance_records.guard_direct_mutation(cur, id, work)
            work_settlement_guards.require_unacted_work(cur, id)
            if _current_user.get("role") in PACKAGE_LIMIT_ROLES and not has_package_access(_current_user, work.get("work_package") or "Основная"):
                conn.rollback()
                raise HTTPException(status_code=403, detail="Нет доступа к пакету работ")
            cancellation_marker = "Аннулировано без физического удаления"
            if cancellation_marker in (work.get("comment") or "") and work.get("status") in ("Отклонено", "Аннулировано"):
                conn.rollback()
                return {"ok": True, "cancelled": True, "alreadyCancelled": True, "materialsRestored": 0}
            used = []
            raw_used = work.get("materials_used")
            if raw_used:
                try:
                    parsed = _json.loads(raw_used) if isinstance(raw_used, str) else raw_used
                    if isinstance(parsed, list):
                        used = [m for m in parsed if isinstance(m, dict) and m.get("name") and float(m.get("quantity") or 0) > 0]
                except Exception:
                    used = []
            if work.get("material_accounting_version") == 2:
                used = []  # Rejection is not a physical return or consumption correction.
            for m in used:
                name = m.get("name") or ""
                qty = float(m.get("quantity") or 0)
                unit = m.get("unit") or "шт"
                project_name = work.get("project") or ""
                master_name = work.get("master_name") or ""
                master_id = work.get("master_id")
                work_package = m.get("workPackage") or m.get("work_package") or work.get("work_package") or ""
                company_id = int(work.get("company_id") or 0)
                if not company_id:
                    raise HTTPException(status_code=409, detail="Компания ЖПР не определена")
                persisted_personal = _float_or_zero(m.get("personalQuantity")) if "personalQuantity" in m else None
                persisted_warehouse = _float_or_zero(m.get("warehouseQuantity")) if "warehouseQuantity" in m else None
                persisted_sources = m.get("warehouseSources")
                if isinstance(persisted_sources, list):
                    if persisted_personal is not None and persisted_personal > 0:
                        insert_movement(cur,
                            company_id=company_id, project_id=journal_project["id"], material=name,
                            movement_type="отмена списания мастера", quantity=persisted_personal, unit=unit,
                            date=str(work.get("date") or ""), project=project_name, issued_to=master_name,
                            issued_by=_current_user.get("name") or "", work_package=work_package,
                            date_time=movement_timestamp())
                    for source in persisted_sources:
                        if not isinstance(source, dict):
                            continue
                        source_qty = _float_or_zero(source.get("quantity"))
                        if source_qty <= 0:
                            continue
                        source_id = _positive_int_or_none(source.get("id"))
                        source_unit = source.get("unit") or unit
                        source_price = _float_or_zero(source.get("price"))
                        if source_id:
                            cur.execute(
                                """SELECT id FROM materials
                                   WHERE id=%s AND company_id=%s AND project=%s
                                     AND COALESCE(work_package,'')=%s
                                   FOR UPDATE""",
                                (source_id, company_id, project_name, work_package),
                            )
                            source_row = cur.fetchone()
                        else:
                            source_row = None
                        if source_row:
                            cur.execute(
                                "UPDATE materials SET quantity=COALESCE(quantity,0)+%s WHERE id=%s",
                                (source_qty, source_row["id"]),
                            )
                        else:
                            cur.execute(
                                """INSERT INTO materials
                                   (company_id,name,unit,quantity,price,min_quantity,project,category,work_package)
                                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                                (company_id, name, source_unit, source_qty, source_price, 0,
                                 project_name, "Возврат", work_package),
                            )
                        insert_movement(cur,
                            company_id=company_id, project_id=journal_project["id"], material=name,
                            movement_type="возврат (удаление работы)", quantity=source_qty, unit=source_unit,
                            date=str(work.get("date") or ""), project=project_name,
                            issued_by=master_name, work_package=work_package,
                            date_time=movement_timestamp())
                    continue
                if persisted_personal is not None or persisted_warehouse is not None:
                    if persisted_personal and persisted_personal > 0:
                        insert_movement(cur,
                            company_id=company_id, project_id=journal_project["id"], material=name,
                            movement_type="отмена списания мастера", quantity=persisted_personal, unit=unit,
                            date=str(work.get("date") or ""), project=project_name, issued_to=master_name,
                            issued_by=_current_user.get("name") or "", work_package=work_package,
                            date_time=movement_timestamp())
                    if persisted_warehouse and persisted_warehouse > 0:
                        cur.execute(f"""SELECT id FROM materials
                                       WHERE company_id=%s AND name=%s AND project=%s AND COALESCE(work_package,'')=%s
                                         AND {_sql_norm_unit('unit')}=%s
                                       ORDER BY id LIMIT 1 FOR UPDATE""", (company_id, name, project_name, work_package, unit))
                        mat = cur.fetchone()
                        if mat:
                            cur.execute("UPDATE materials SET quantity=COALESCE(quantity,0)+%s, unit=COALESCE(NULLIF(unit,''),%s) WHERE id=%s", (persisted_warehouse, unit, mat["id"]))
                        else:
                            cur.execute("INSERT INTO materials (company_id,name,unit,quantity,price,min_quantity,project,category,work_package) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                                        (company_id, name, unit, persisted_warehouse, 0, 0, project_name, "Возврат", work_package))
                        insert_movement(cur,
                            company_id=company_id, project_id=journal_project["id"], material=name,
                            movement_type="возврат (удаление работы)", quantity=persisted_warehouse, unit=unit,
                            date=str(work.get("date") or ""), project=project_name, issued_by=master_name,
                            work_package=work_package, date_time=movement_timestamp())
                    continue
                personal_balance = _personal_material_balance(
                    cur, project_name, master_id, master_name, name, work_package, unit, company_id=company_id
                )
                if personal_balance["issued"] > 0:
                    insert_movement(cur,
                        company_id=company_id, project_id=journal_project["id"], material=name,
                        movement_type="отмена списания мастера", quantity=qty, unit=unit,
                        date=str(work.get("date") or ""), project=project_name, issued_to=master_name,
                        issued_by=_current_user.get("name") or "", work_package=work_package,
                        date_time=movement_timestamp())
                    continue
                cur.execute(f"""SELECT id FROM materials
                               WHERE company_id=%s AND name=%s AND project=%s AND COALESCE(work_package,'')=%s
                                 AND {_sql_norm_unit('unit')}=%s
                               ORDER BY id LIMIT 1 FOR UPDATE""", (company_id, name, project_name, work_package, unit))
                mat = cur.fetchone()
                if mat:
                    cur.execute("UPDATE materials SET quantity=COALESCE(quantity,0)+%s, unit=COALESCE(NULLIF(unit,''),%s) WHERE id=%s", (qty, unit, mat["id"]))
                else:
                    cur.execute("INSERT INTO materials (company_id,name,unit,quantity,price,min_quantity,project,category,work_package) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                                (company_id, name, unit, qty, 0, 0, project_name, "Возврат", work_package))
                insert_movement(cur,
                    company_id=company_id, project_id=journal_project["id"], material=name,
                    movement_type="возврат (удаление работы)", quantity=qty, unit=unit,
                    date=str(work.get("date") or ""), project=project_name, issued_by=master_name,
                    work_package=work_package, date_time=movement_timestamp())
            cur.execute(
                "SELECT COUNT(*) AS cnt FROM piecework WHERE work_journal_id=%s AND company_id=%s",
                (id, work.get("company_id")),
            )
            piecework_row = cur.fetchone()
            piecework_count = int((piecework_row.get("cnt") if isinstance(piecework_row, dict) else piecework_row[0]) or 0)
            actor_name = _current_user.get("name") or ""
            cancelled_at = datetime.now().strftime("%d.%m.%Y, %H:%M")
            old_comment = work.get("comment") or ""
            cancel_note = cancellation_marker + " " + cancelled_at
            if actor_name:
                cancel_note += " (" + actor_name + ")"
            new_comment = (old_comment + "\n" + cancel_note).strip() if old_comment else cancel_note
            cur.execute(
                """UPDATE work_journal SET status=%s,comment=%s
                    WHERE id=%s AND company_id=%s AND project=%s RETURNING id""",
                ("Отклонено", new_comment, id, owner_row.get("company_id"), journal_project.get("name")),
            )
            if not cur.fetchone():
                raise HTTPException(status_code=409, detail="Запись ЖПР изменилась во время проверки владельца")
            _recalculate_contract_item_done_from_work_journal(cur, work.get("contract_item_id"))
            _recalculate_estimate_item_done_from_work_journal(cur, work)
            _mark_room_work_rejected(cur, id, actor_name)
            _sync_daily_interim_act_group(
                cur,
                project=work.get("project") or "",
                company_id=owner_row.get("company_id") or work.get("company_id"),
                master_id=work.get("master_id"),
                master_name=work.get("master_name") or "",
                work_package=work.get("work_package") or "Основная",
                work_date=work.get("date") or "",
            )
            conn.commit()
            log_audit(
                _current_user.get("name", ""),
                _current_user.get("role", ""),
                "cancel",
                "work_journal",
                id,
                ("ЖПР отменен: " + str(work.get("description") or "") + "; мастер " + str(work.get("master_name") or ""))[:250],
                work.get("project") or "",
            )
            return {"ok": True, "cancelled": True, "materialsRestored": len(used), "pieceworkPreserved": piecework_count}
        except HTTPException:
            conn.rollback()
            raise
        except Exception as e:
            conn.rollback()
            raise HTTPException(status_code=500, detail=internal_error(e))
        finally:
            cur.close()
            conn.close()

    @router.post("/work-journal/{id}/ai-prefill")
    def ai_prefill_work_journal(
        id: int,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(get_current_user),
        preview: bool = False,
    ):
        import json as j, re
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor, journal_project, owner_row = _resolve_work_journal_mutation(
                cur, _current_user, id, "read", x_company_id, x_company_mode, JOURNAL_WRITE_ROLES,
            )
            if actor.get("role") in PACKAGE_LIMIT_ROLES and not has_package_access(
                actor, owner_row.get("work_package") or "Основная"
            ):
                raise HTTPException(status_code=403, detail="Нет доступа к пакету работ")
            if actor.get("role") in WORKER_EXECUTION_ROLES:
                if (
                    str(owner_row.get("master_id") or "") != str(actor.get("id") or "")
                    and (
                        owner_row.get("master_id")
                        or str(owner_row.get("master_name") or "").strip().lower()
                        != str(actor.get("name") or "").strip().lower()
                    )
                ):
                    raise HTTPException(status_code=403, detail="Исполнитель может работать только со своей записью ЖПР")
            cur.execute(
                """SELECT description,section_name,unit,quantity,materials_used,project,hidden_work
                     FROM work_journal
                    WHERE id=%s AND company_id=%s AND project=%s""",
                (id, owner_row.get("company_id"), journal_project.get("name")),
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="запись не найдена")
            description = row.get("description")
            section_name = row.get("section_name")
            unit = row.get("unit")
            quantity = row.get("quantity")
            materials_used = row.get("materials_used")
            project = row.get("project")
            hidden_work = row.get("hidden_work")
            owner_company_id = owner_row.get("company_id")
            canonical_project_name = journal_project.get("name")
            conn.rollback()
        finally:
            cur.close()
            conn.close()

        user_text = (
            "Описание работы: " + (description or "—") + "\n"
            "Раздел сметы: " + (section_name or "—") + "\n"
            "Объект: " + (project or "—") + "\n"
            "Объём: " + str(quantity or 0) + " " + (unit or "") + "\n"
            "Скрытые работы: " + ("да" if hidden_work else "нет") + "\n"
            "Использованные материалы: " + (materials_used or "—") + "\n\n"
            "Верни СТРОГО JSON с тремя полями (без markdown, без тройных кавычек):\n"
            '{"normatives": "...", "projectDocs": "...", "qualityNote": "..."}\n'
            "Где:\n"
            "- normatives: перечень применимых СНиП/СП/ГОСТ через запятую (только реально применимые к виду работ)\n"
            "- projectDocs: типовые проектные документы (разделы рабочего проекта, листы)\n"
            "- qualityNote: краткая формулировка о соответствии работ нормативной/проектной документации, "
            "официальный канцелярский русский, 1-2 предложения."
        )
        instructions = "Ты отвечаешь СТРОГО валидным JSON. Никакого markdown, никаких тройных кавычек, никакого текста до или после JSON. Только сам JSON."
        answer, err = generate_work_journal_prefill(
            user_text,
            instructions,
            YANDEX_API_KEY,
            YANDEX_FOLDER_ID,
        )
        if not (answer or "").strip():
            raise HTTPException(status_code=502, detail="Не удалось получить ответ ИИ. Попробуйте ещё раз.")

        text = answer.strip()
        m = re.search(r"\{.*\}", text, re.DOTALL)
        if m:
            text = m.group(0)
        try:
            parsed = j.loads(text)
        except Exception as e:
            raise HTTPException(status_code=502, detail=internal_error(e))

        normatives = (parsed.get("normatives") or "").strip()
        project_docs = (parsed.get("projectDocs") or "").strip()
        quality_note = (parsed.get("qualityNote") or "").strip()

        save_conn = get_db()
        save_conn.autocommit = False
        save_cur = save_conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            _actor, save_project, save_owner = _resolve_work_journal_mutation(
                save_cur, _current_user, id, "update", x_company_id, x_company_mode, JOURNAL_WRITE_ROLES,
            )
            if (
                int(save_owner.get("company_id") or 0) != int(owner_company_id or 0)
                or save_project.get("name") != canonical_project_name
            ):
                raise HTTPException(status_code=409, detail="Владелец ЖПР изменился во время AI-запроса")
            if preview:
                # Match the source again after the network round trip, without committing edits.
                save_cur.execute(
                    """SELECT description, section_name, unit, quantity, materials_used, hidden_work
                       FROM work_journal WHERE id=%s AND company_id=%s AND project=%s""",
                    (id, owner_company_id, canonical_project_name),
                )
                current = save_cur.fetchone()
                if not current or any(current.get(key) != row.get(key) for key in
                                      ("description", "section_name", "unit", "quantity", "materials_used", "hidden_work")):
                    raise HTTPException(409, detail="ЖПР изменилась во время AI-запроса")
                save_conn.rollback()
                return {"ok": True, "normatives": normatives, "projectDocs": project_docs,
                        "qualityNote": quality_note, "aiFilled": True, "preview": True}
            save_cur.execute(
                """UPDATE work_journal
                    SET normatives=%s,project_docs=%s,
                          comment=CASE WHEN COALESCE(comment,'')='' THEN %s ELSE comment END,
                          ai_filled=TRUE
                    WHERE id=%s AND company_id=%s AND project=%s
                      AND description IS NOT DISTINCT FROM %s
                      AND section_name IS NOT DISTINCT FROM %s
                      AND unit IS NOT DISTINCT FROM %s
                      AND quantity IS NOT DISTINCT FROM %s
                      AND materials_used IS NOT DISTINCT FROM %s
                      AND hidden_work IS NOT DISTINCT FROM %s
                    RETURNING id""",
                (
                    normatives, project_docs, quality_note,
                    id, owner_company_id, canonical_project_name,
                    description, section_name, unit, quantity, materials_used, hidden_work,
                ),
            )
            if not save_cur.fetchone():
                raise HTTPException(status_code=409, detail="ЖПР изменилась во время AI-запроса")
            save_conn.commit()
        except Exception:
            save_conn.rollback()
            raise
        finally:
            save_cur.close()
            save_conn.close()
        return {"ok": True, "normatives": normatives, "projectDocs": project_docs, "qualityNote": quality_note, "aiFilled": True}

    app.include_router(router)