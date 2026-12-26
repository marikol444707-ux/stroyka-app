"""Supplier offer routes (KP).

Extracted verbatim from backend/main.py (Task 13.1, slice 44):
the six supplier-offer routes (list, history, create, update,
create-invoice, ship). Shared helpers stay in main.py and are
injected under their original names; visibility filters and company
scope come from the supplier_access and company_context features.
The model moved here — sole user.
"""

from ..document_access.supplier_files import validate_attachment
from ..request_capacity import stock_write_slot

import datetime as dt
import hashlib
import json
import math
import os
from typing import Optional

import psycopg2.extras
from ..input_validation import internal_error
from fastapi import Depends, Header, HTTPException
from pydantic import BaseModel

from ..supplier_deal_parties.document_bindings import contract_version_id, select_invoice_contract, select_shipment_contract
from ..supplier_deal_parties.payment_schedule import advance_amount
from decimal import Decimal, DecimalException
from ..supplier_payments.guards import ledger_available, lock_legacy_supply_writer, require_unmanaged_document
from ..supplier_payments.invoice_line_creation import (
    prepare_invoice_line_spec, require_invoice_line_schema, save_invoice_line_spec,
)

try:
    from backend.features.supplier_offers.response_submission import submission_identity, is_submission_replay, require_current_response, log_response
    from backend.features.supplier_access.service import (
        supplier_offer_visibility_filter,
    )
    from backend.features.supplier_access.offer_party_snapshot import (
        OfferPartySnapshotError,
        freeze_offer_party_snapshot,
    )
    from backend.features.company_context.service import (
        assert_rows_company_scope,
        resolve_resource_company_actor,
    )
    from backend.features.project_access.service import (
        require_assigned_supply_object,
    )
    from backend.features.supplier_offers.approval import OFFER_CHOICE_DENIED, can_choose_supplier_offer
except ModuleNotFoundError:
    from features.supplier_offers.response_submission import submission_identity, is_submission_replay, require_current_response, log_response
    from features.supplier_access.service import (
        supplier_offer_visibility_filter,
    )
    from features.supplier_access.offer_party_snapshot import (
        OfferPartySnapshotError,
        freeze_offer_party_snapshot,
    )
    from features.company_context.service import (
        assert_rows_company_scope,
        resolve_resource_company_actor,
    )
    from features.project_access.service import (
        require_assigned_supply_object,
    )
    from features.supplier_offers.approval import OFFER_CHOICE_DENIED, can_choose_supplier_offer


class SupplierOfferModel(BaseModel):
    requestId: int
    supplierId: int
    pricePerUnit: float
    totalPrice: float
    deliveryDays: int = 0
    notes: str = ""


def _invoice_event(cur, offer_id, event_type, status_from, status_to, actor, data, *, ledger_present, legacy_logger,
                   schema_prepared=False):
    # The legacy logger prepares its table. Migrated writers must not acquire
    # runtime DDL locks after company/document locks. Data here is server-built.
    if not ledger_present and not schema_prepared:
        return legacy_logger(cur, offer_id, event_type, status_from, status_to, actor, data)
    cur.execute('''INSERT INTO supplier_offer_events
        (offer_id,event_type,status_from,status_to,actor_name,actor_role,payload_json)
        VALUES (%s,%s,%s,%s,%s,%s,%s)''',
        (offer_id, event_type, status_from, status_to,
         actor.get('name') or actor.get('email') or '', actor.get('role') or '',
         json.dumps(data, ensure_ascii=False, default=str)))


def register_supplier_offers_module(app, deps):
    bindings_enabled = bool(deps.get("contract_bindings_enabled", False))
    get_db = deps["get_db"]
    get_current_user = deps["get_current_user"]
    require_roles = deps["require_roles"]
    SUPPLY_ROLES = deps["SUPPLY_ROLES"]
    SUPPLY_INTERNAL_ROLES = deps["SUPPLY_INTERNAL_ROLES"]
    try:
        from backend.features.supplier_access.supply_read_roles import with_supply_view_role
    except ModuleNotFoundError:
        from features.supplier_access.supply_read_roles import with_supply_view_role
    SUPPLY_VIEW_ROLES = with_supply_view_role(SUPPLY_INTERNAL_ROLES)
    LEADERSHIP_ROLES = deps["LEADERSHIP_ROLES"]
    WORKER_EXECUTION_ROLES = deps["WORKER_EXECUTION_ROLES"]
    PACKAGE_LIMIT_ROLES = deps["PACKAGE_LIMIT_ROLES"]
    PLATFORM_STAFF_ROLES = deps["PLATFORM_STAFF_ROLES"]
    CLIENT_ACCOUNT_ROLES = deps["CLIENT_ACCOUNT_ROLES"]
    OFFERS_SELECT = deps["OFFERS_SELECT"]
    DELIVERY_SELECT = deps["DELIVERY_SELECT"]
    enrich_delivery_documents = deps.get("enrich_delivery_documents", lambda cursor, rows, **_options: rows)
    supplier_group_scope_ids = deps["supplier_group_scope_ids"]
    _require_supplier_offer_visibility = deps["_require_supplier_offer_visibility"]
    _log_supplier_offer_event = deps["_log_supplier_offer_event"]
    _ensure_supplier_offer_events_table = deps["_ensure_supplier_offer_events_table"]
    _ensure_supply_request_recipients_table = deps["_ensure_supply_request_recipients_table"]
    _ensure_supply_runtime_columns = deps["_ensure_supply_runtime_columns"]
    _find_existing_supplier_invoice_duplicate = deps["_find_existing_supplier_invoice_duplicate"]
    _find_supply_request_recipient = deps["_find_supply_request_recipient"]
    _float_or_zero = deps["_float_or_zero"]
    _json_list_or_empty = deps["_json_list_or_empty"]
    _norm_base_unit = deps["_norm_base_unit"]
    _norm_key_text = deps["_norm_key_text"]
    _normalize_supplier_ids = deps["_normalize_supplier_ids"]
    _positive_int_or_none = deps["_positive_int_or_none"]
    _resolve_work_company_context = deps["_resolve_work_company_context"]
    _supply_work_package = deps["_supply_work_package"]
    current_supplier_ids = deps["current_supplier_ids"]
    supplier_owner_ids = deps.get("supplier_owner_ids", current_supplier_ids)
    has_package_access = deps["has_package_access"]
    package_access_filter = deps["package_access_filter"]
    require_project_or_warehouse_access = deps["require_project_or_warehouse_access"]
    user_project_names = deps["user_project_names"]
    # Allow tests / injection to override company context helpers; fall back to imported names.
    resolve_resource_company_actor = deps.get("resolve_resource_company_actor") or globals().get("resolve_resource_company_actor")
    assert_rows_company_scope = deps.get("assert_rows_company_scope") or globals().get("assert_rows_company_scope")


    @app.get("/supplier-offers")
    def get_supplier_offers(
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        _ensure_supply_runtime_columns(cur)
        role = current_user.get("role")
        from ..money import amount_column
        from ..company_context.service import effective_company_actors
        offer_roles = {}
        select_offers = OFFERS_SELECT
        for field in ('price_per_unit', 'total_price'):
            select_offers = select_offers.replace(field+' as ', amount_column('supplier_offers', field, cur)+' as ')
        if role in SUPPLY_VIEW_ROLES:
            try:
                company_context = _resolve_work_company_context(
                    cur,
                    current_user,
                    None,
                    "read",
                    x_company_id=x_company_id,
                    x_company_mode=x_company_mode,
                )
                # Project scope and commercial fields must use the same membership,
                # including when a single response spans multiple companies.
                scopes, params = [], []
                for actor in effective_company_actors(current_user, company_context):
                    company_id, company_role = actor["companyId"], actor["role"]
                    if company_role not in SUPPLY_VIEW_ROLES:
                        continue
                    scope = "supplier_offers.company_id=%s"
                    if company_role in ("прораб", "снабженец", "кладовщик"):
                        projects = user_project_names(actor)
                        if not projects:
                            continue
                        try:
                            from backend.features.project_access.service import assigned_supply_request_filter
                        except ModuleNotFoundError:
                            from features.project_access.service import assigned_supply_request_filter
                        project_sql, project_params = assigned_supply_request_filter(cur, actor)
                        if project_sql == "FALSE":
                            continue
                        package_sql, package_params = package_access_filter(actor) if company_role == "прораб" else ("", [])
                        scope += (" AND request_id IN (SELECT id FROM supply_requests"
                                  " WHERE company_id=supplier_offers.company_id AND " + project_sql
                                  + package_sql + ")")
                        params.extend([company_id, *project_params, *package_params])
                    else:
                        params.append(company_id)
                    scopes.append("(" + scope + ")")
                    offer_roles[company_id] = company_role
                if not scopes:
                    cur.close(); conn.close()
                    return []
                cur.execute(select_offers + " WHERE " + " OR ".join(scopes) + " ORDER BY id DESC", params)
            except Exception:
                cur.close(); conn.close()
                raise
        elif role == "поставщик":
            _ensure_supply_request_recipients_table(cur)
            supplier_ids = current_supplier_ids(cur, current_user)
            visibility_sql, visibility_params = supplier_offer_visibility_filter(
                supplier_ids,
                current_user.get("id"),
            )
            cur.execute(
                select_offers + " WHERE TRUE" + visibility_sql + " ORDER BY id DESC",
                visibility_params,
            )
        elif role in WORKER_EXECUTION_ROLES:
            cur.close(); conn.close()
            return []
        else:
            cur.close(); conn.close()
            return []
        rows = cur.fetchall()
        conn.close()
        if offer_roles:
            visible = {"id", "requestId", "supplierId", "companyId", "status", "deliveryStatus",
                       "deliveryDays", "requestedAt", "respondedAt", "validUntil"}
            return [{key: value for key, value in r.items() if key in visible}
                    if offer_roles[r["companyId"]] in ("прораб", "кладовщик") else dict(r)
                    for r in rows if r.get("companyId") in offer_roles]
        return [dict(r) for r in rows]

    @app.get("/supplier-offers/{id}/history")
    def get_supplier_offer_history(
        id: int,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        _ensure_supply_runtime_columns(cur)
        _ensure_supplier_offer_events_table(cur)
        cur.execute("""
            SELECT o.id, o.supplier_id, o.company_id, o.request_id,
                   r.company_id AS request_company_id, r.project
              FROM supplier_offers o
              LEFT JOIN supply_requests r ON r.id=o.request_id
             WHERE o.id=%s
        """, (id,))
        offer = cur.fetchone()
        if not offer:
            cur.close(); conn.close()
            raise HTTPException(status_code=404, detail="КП не найдено")
        role = current_user.get("role")
        if role == "поставщик":
            try:
                _require_supplier_offer_visibility(cur, id, current_user, "Нет доступа к истории КП")
            except Exception:
                cur.close(); conn.close()
                raise
        elif role in SUPPLY_VIEW_ROLES:
            try:
                company_context, effective_user = resolve_resource_company_actor(
                    cur,
                    current_user,
                    offer.get("company_id"),
                    "read",
                    x_company_id=x_company_id,
                    x_company_mode=x_company_mode,
                    allowed_roles=SUPPLY_VIEW_ROLES,
                    forbidden_detail="Роль в выбранной компании не позволяет смотреть историю КП",
                    platform_staff_roles=PLATFORM_STAFF_ROLES,
                    client_account_roles=CLIENT_ACCOUNT_ROLES,
                )
                company_id = int(company_context.get("companyId"))
                assert_rows_company_scope(
                    [{"company_id": offer.get("request_company_id")}],
                    company_id,
                    "Заявка КП",
                )
                if offer.get("project"):
                    require_project_or_warehouse_access(effective_user, offer.get("project") or "")
                    try:
                        from backend.features.project_access.service import supply_request_project_id
                    except ModuleNotFoundError:
                        from features.project_access.service import supply_request_project_id
                    require_assigned_supply_object(
                        effective_user, offer.get("project") or "", user_project_names,
                        supply_request_project_id(cur, offer.get("request_id")),
                    )
            except Exception:
                cur.close(); conn.close()
                raise
        else:
            cur.close(); conn.close()
            raise HTTPException(status_code=403, detail="Недостаточно прав")
        cur.execute("""
            SELECT id, offer_id as "offerId", event_type as "eventType",
                   status_from as "statusFrom", status_to as "statusTo",
                   actor_name as "actorName", actor_role as "actorRole",
                   payload_json as "payloadJson", created_at as "createdAt"
              FROM supplier_offer_events
             WHERE offer_id=%s
             ORDER BY id
        """, (id,))
        rows = [dict(r) for r in cur.fetchall()]
        cur.close(); conn.close()
        if role != "поставщик" and (role=="прораб" or effective_user.get("role") in ("прораб","кладовщик","стройконтроль","технадзор")):
            for event in rows:
                event.pop("payloadJson", None)
        return rows

    @app.post("/supplier-offers")
    def create_supplier_offer(
        o: SupplierOfferModel,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(require_roles(*SUPPLY_ROLES)),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            _ensure_supply_request_recipients_table(cur)
            cur.execute(
                """
                SELECT id, project, selected_suppliers, status, company_id
                  FROM supply_requests
                 WHERE id=%s
                 FOR UPDATE
                """,
                (o.requestId,),
            )
            req = cur.fetchone()
            if not req:
                raise HTTPException(status_code=404, detail="Заявка не найдена")
            if (req.get("status") or "Новая") not in ("Утверждена", "КП запрошены"):
                raise HTTPException(status_code=400, detail="КП можно создать только после утверждения заявки директором")

            company_id = int(req.get("company_id") or 0)
            if company_id <= 0:
                raise HTTPException(status_code=409, detail="Заявка не привязана к компании")
            role = _current_user.get("role") or ""
            actor_user = _current_user
            supplier_user_id = None
            if role == "поставщик":
                supplier_scope_ids = supplier_owner_ids(cur, _current_user)
                if not supplier_scope_ids:
                    raise HTTPException(403, 'Менеджер отвечает только на назначенное ему КП')
                supplier_user_id = _current_user.get("id")
            else:
                company_context, actor_user = resolve_resource_company_actor(
                    cur,
                    _current_user,
                    company_id,
                    "update",
                    x_company_id=x_company_id,
                    x_company_mode=x_company_mode,
                    allowed_roles=SUPPLY_INTERNAL_ROLES,
                    forbidden_detail="Роль в выбранной компании не позволяет создавать КП",
                    platform_staff_roles=PLATFORM_STAFF_ROLES,
                    client_account_roles=CLIENT_ACCOUNT_ROLES,
                )
                company_id = int(company_context.get("companyId"))
                supplier_scope_ids = supplier_group_scope_ids(cur, [o.supplierId])
                if req.get("project"):
                    require_project_or_warehouse_access(actor_user, req.get("project") or "")
            if not supplier_scope_ids and not supplier_user_id:
                raise HTTPException(status_code=403, detail="Поставщик не найден")

            cur.execute(
                "SELECT company_id FROM supply_request_recipients WHERE request_id=%s ORDER BY id FOR UPDATE",
                (o.requestId,),
            )
            recipient_company_rows = cur.fetchall()
            assert_rows_company_scope(recipient_company_rows, company_id, "Получатели КП")
            cur.execute(
                "SELECT company_id FROM supplier_offers WHERE request_id=%s ORDER BY id FOR UPDATE",
                (o.requestId,),
            )
            assert_rows_company_scope(cur.fetchall(), company_id, "Коммерческие предложения заявки")

            recipient = _find_supply_request_recipient(
                cur,
                o.requestId,
                company_id,
                supplier_scope_ids,
                supplier_user_id,
            )
            selected_supplier_ids = _normalize_supplier_ids(req.get("selected_suppliers") or [])
            if recipient:
                supplier_id = int(recipient.get("target_supplier_id") or recipient.get("supplier_id") or 0)
                recipient_scope_ids = _normalize_supplier_ids(recipient.get("supplier_group_ids") or [])
                supplier_scope_ids = sorted(set(supplier_scope_ids + recipient_scope_ids + [supplier_id]))
            else:
                if recipient_company_rows:
                    raise HTTPException(status_code=403, detail="Поставщик не является получателем этой заявки")
                legacy_matches = [sid for sid in supplier_scope_ids if sid in selected_supplier_ids]
                if not legacy_matches:
                    raise HTTPException(status_code=403, detail="Поставщик не выбран в заявке")
                supplier_id = int(legacy_matches[0])
            if supplier_id <= 0:
                raise HTTPException(status_code=403, detail="Поставщик для КП не определен")

            cur.execute(
                """
                SELECT id, status
                  FROM supplier_offers
                 WHERE request_id=%s
                   AND company_id=%s
                   AND supplier_id = ANY(%s::int[])
                 ORDER BY id DESC
                 LIMIT 1
                """,
                (o.requestId, company_id, supplier_scope_ids),
            )
            existing_offer = cur.fetchone()
            if existing_offer:
                existing_status = (existing_offer.get("status") or "").strip()
                if existing_status not in ("", "Ожидает", "Ожидает ответа"):
                    raise HTTPException(status_code=409, detail="КП уже существует. Измените существующее предложение вместо создания дубля")
                offer_id = int(existing_offer.get("id"))
                cur.execute(
                    """
                    UPDATE supplier_offers
                       SET supplier_id=%s,
                           price_per_unit=%s,
                           total_price=%s,
                           delivery_days=%s,
                           notes=%s
                     WHERE id=%s
                       AND company_id=%s
                    """,
                    (supplier_id, o.pricePerUnit, o.totalPrice, o.deliveryDays, o.notes, offer_id, company_id),
                )
                _log_supplier_offer_event(
                    cur,
                    offer_id,
                    "draft_updated",
                    existing_status or "Ожидает",
                    existing_status or "Ожидает",
                    actor_user,
                    {
                        "action": "draft_updated",
                        "pricePerUnit": o.pricePerUnit,
                        "totalPrice": o.totalPrice,
                        "deliveryDays": o.deliveryDays,
                    },
                )
            else:
                cur.execute(
                    """
                    INSERT INTO supplier_offers
                        (request_id, supplier_id, company_id, price_per_unit, total_price, delivery_days, notes)
                    VALUES (%s,%s,%s,%s,%s,%s,%s)
                    RETURNING id
                    """,
                    (o.requestId, supplier_id, company_id, o.pricePerUnit, o.totalPrice, o.deliveryDays, o.notes),
                )
                offer_id = int(cur.fetchone()["id"])
                _log_supplier_offer_event(cur, offer_id, "created", "", "Ожидает", actor_user, {"action": "created"})
            cur.execute(OFFERS_SELECT + " WHERE id=%s AND company_id=%s", (offer_id, company_id))
            row = cur.fetchone()
            conn.commit()
            return dict(row)
        except HTTPException:
            conn.rollback()
            raise
        except Exception as exc:
            conn.rollback()
            raise HTTPException(status_code=400, detail=internal_error(exc))
        finally:
            cur.close()
            conn.close()

    @app.put("/supplier-offers/{id}")
    def update_supplier_offer(
        id: int,
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(require_roles(*SUPPLY_ROLES)),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            ledger_present = ledger_available(cur)
            if not ledger_present:
                lock_legacy_supply_writer(cur)
                _ensure_supply_request_recipients_table(cur)
                _ensure_supplier_offer_events_table(cur)
            cur.execute('SELECT company_id FROM supplier_offers WHERE id=%s', (id,))
            initial = cur.fetchone()
            if not initial:
                raise HTTPException(404, 'КП не найдено')
            locked_company = _positive_int_or_none(initial['company_id'])
            if not locked_company:
                raise HTTPException(409, 'Компания КП требует сверки')
            cur.execute('SELECT pg_advisory_xact_lock(%s,%s)', (1735289201, locked_company))
            if ledger_present:
                cur.execute('SHOW transaction_isolation')
                if cur.fetchone()['transaction_isolation'] != 'read committed':
                    raise HTTPException(409, 'Изменение КП требует новой транзакции')
                cur.execute('''SELECT id,name,email,role,company_id,platform_account_id,
                    project_name,assigned_projects,assigned_packages,active
                    FROM users WHERE id=%s AND active=TRUE FOR SHARE''', (_current_user.get('id'),))
                fresh_user = cur.fetchone()
                if not fresh_user:
                    raise HTTPException(403, 'Пользователь отключён или не найден')
                _current_user = dict(fresh_user)
                cur.execute('SELECT id FROM companies WHERE id=%s FOR SHARE', (locked_company,))
                cur.fetchall()
                cur.execute('''SELECT id FROM user_company_roles WHERE user_id=%s AND company_id=%s
                    ORDER BY id FOR SHARE''', (_current_user['id'], locked_company))
                locked_memberships = {row['id'] for row in cur.fetchall()}
            action = data.get('action')
            cur.execute("""
                SELECT o.id, o.supplier_id, o.request_id, o.company_id, o.party_snapshot_json,
                       o.status, o.delivery_status, r.company_id AS request_company_id, r.project
                FROM supplier_offers o
                LEFT JOIN supply_requests r ON r.id=o.request_id
                WHERE o.id=%s FOR UPDATE OF o
            """, (id,))
            offer_access = cur.fetchone()
            if not offer_access:
                raise HTTPException(status_code=404, detail="КП не найдено")
            if offer_access.get('company_id') != locked_company:
                raise HTTPException(409, 'Компания КП изменилась. Повторите запрос')
            cur.execute('SELECT company_id,project FROM supply_requests WHERE id=%s FOR UPDATE',
                        (offer_access['request_id'],))
            request_scope = cur.fetchone()
            offer_access['request_company_id'] = request_scope['company_id'] if request_scope else None
            offer_access['project'] = request_scope['project'] if request_scope else None
            try:
                from backend.features.project_access.service import supply_request_project_id
            except ModuleNotFoundError:
                from features.project_access.service import supply_request_project_id
            offer_access['project_id'] = supply_request_project_id(cur, offer_access.get('request_id'))
            role = _current_user.get("role")
            actor_user = _current_user
            if role == "поставщик":
                _require_supplier_offer_visibility(cur, id, _current_user, ensure_schema=not ledger_present)
                if action not in ('respond', 'withdraw'):
                    raise HTTPException(status_code=403, detail="Поставщик может только ответить на своё КП или отозвать его")
            else:
                company_context, actor_user = resolve_resource_company_actor(
                    cur,
                    _current_user,
                    offer_access.get("company_id"),
                    "update",
                    x_company_id=x_company_id,
                    x_company_mode=x_company_mode,
                    allowed_roles=SUPPLY_INTERNAL_ROLES,
                    forbidden_detail="Роль в выбранной компании не позволяет изменять КП",
                    platform_staff_roles=PLATFORM_STAFF_ROLES,
                    client_account_roles=CLIENT_ACCOUNT_ROLES,
                )
                if ledger_present and (
                        company_context.get('source') != 'membership'
                        or company_context.get('membershipId') not in locked_memberships
                        or not company_context.get('active')
                        or not company_context.get('companyActive')
                        or company_context.get('readOnly')):
                    raise HTTPException(403, 'Требуется активное членство в компании')
                role = actor_user.get("role") or ""
                if offer_access.get("project"):
                    require_project_or_warehouse_access(actor_user, offer_access.get("project") or "")
                    require_assigned_supply_object(
                        actor_user, offer_access.get("project") or "", user_project_names,
                        offer_access.get("project_id"),
                    )

            def _require_offer_choice():
                if not can_choose_supplier_offer(
                    role, actor_user, offer_access.get("project"), LEADERSHIP_ROLES, user_project_names,
                ):
                    raise HTTPException(status_code=403, detail=OFFER_CHOICE_DENIED)

            company_id = int(offer_access.get("company_id") or 0)
            assert_rows_company_scope(
                [{"company_id": offer_access.get("request_company_id")}],
                company_id,
                "Заявка КП",
            )
            cur.execute(
                "SELECT company_id FROM supplier_offers WHERE request_id=%s ORDER BY id FOR UPDATE",
                (offer_access.get("request_id"),),
            )
            assert_rows_company_scope(cur.fetchall(), company_id, "Коммерческие предложения заявки")
            cur.execute(
                "SELECT company_id FROM supply_request_recipients WHERE request_id=%s ORDER BY id FOR UPDATE",
                (offer_access.get("request_id"),),
            )
            assert_rows_company_scope(cur.fetchall(), company_id, "Получатели КП")

            approval_requested = action == 'select' or (
                action not in ('respond', 'select', 'withdraw', 'reject')
                and str(data.get('status') or '').strip() in ('Утверждено', 'Выбрано', 'Принято'))
            from .item_scopes import offer_scope, validate_response_items, award
            from .selection import load_request_offers, selection_replay
            item_scope = offer_scope(cur, id)
            if approval_requested:
                _require_offer_choice()
                action = 'select'
                replay = selection_replay(
                    load_request_offers(cur, offer_access.get('request_id'), company_id),
                    id,
                    data.get('itemPositions'),
                )
                if replay == 'replay':
                    # Same authorized retry returns the existing order. It must
                    # not log a second choice or reject the remaining quotes again.
                    cur.execute(OFFERS_SELECT + " WHERE id=%s", (id,))
                    row = dict(cur.fetchone())
                    row['idempotent'] = True
                    row['selectionAccepted'] = True
                    conn.commit()
                    return row
            if item_scope.get('awarded') and action not in ('respond',):
                raise HTTPException(409, 'Состав утверждённого заказа зафиксирован. Изменения требуют отдельного заказа')
            if item_scope.get('requested') and 'status' in data and action not in ('respond', 'select', 'withdraw', 'reject'):
                raise HTTPException(409, 'Используйте выбор позиций или отклонение КП')

            if action == 'respond':
                try:
                    # The initial read precedes the locks: re-read both state and
                    # access after a concurrent selection/revocation has committed.
                    if role == 'поставщик':
                        _require_supplier_offer_visibility(cur, id, _current_user, ensure_schema=not ledger_present)
                        validate_attachment(cur, _current_user, id, data.get('pdfUrl'))
                    cur.execute('SELECT status, responded_at FROM supplier_offers WHERE id=%s', (id,))
                    current = cur.fetchone()
                    identity = submission_identity(data, actor_user)
                    if is_submission_replay(cur, id, identity):
                        cur.execute(OFFERS_SELECT + ' WHERE id=%s', (id,))
                        result = dict(cur.fetchone())
                        result['submissionAccepted'] = True
                        conn.commit()
                        return result
                except Exception:
                    raise
                current_status = current['status'] or ''

            if ledger_present and (action in ('respond', 'select', 'withdraw', 'reject')
                                   or 'status' in data or 'deliveryStatus' in data):
                # Selection can reject siblings, so protect the whole request's
                # financial basis, including request-only and reverse-linked bills.
                cur.execute('''SELECT id,company_id FROM supplier_invoices
                    WHERE offer_id=%s OR request_id=%s OR offer_id IN
                        (SELECT id FROM supplier_offers WHERE request_id=%s)
                    ORDER BY id FOR UPDATE''',
                    (id, offer_access['request_id'], offer_access['request_id']))
                for invoice in cur.fetchall():
                    if invoice['company_id'] != company_id:
                        raise HTTPException(409, 'Счета КП относятся к другой компании и требуют сверки')
                    require_unmanaged_document(cur, 'invoice', invoice['id'])

            def log_event(cur, offer_id, event_type, status_from, status_to, actor, payload):
                # Reuse the server allowlist; minimal test registrations without
                # the serializer must never fall back to persisting raw HTTP data.
                serialize = deps.get('_supplier_offer_event_payload', lambda data: '{}')
                filtered = json.loads(serialize(payload))
                return _invoice_event(cur, offer_id, event_type, status_from, status_to, actor, filtered,
                                      ledger_present=ledger_present, legacy_logger=_log_supplier_offer_event,
                                      schema_prepared=True)

            def _offer_line_key(item):
                return (
                    _norm_key_text((item or {}).get("materialName") or (item or {}).get("name") or ""),
                    _norm_base_unit((item or {}).get("unit") or ""),
                    _supply_work_package((item or {}).get("workPackage") or (item or {}).get("work_package") or ""),
                )

            def _require_valid_supplier_offer_for_approval():
                cur.execute("""SELECT o.status, o.total_price, o.price_per_unit, o.items_kp_json,
                                      COALESCE(to_jsonb(o)->>'requested_items_json',r.items_json) AS items_json, r.quantity
                               FROM supplier_offers o
                               LEFT JOIN supply_requests r ON r.id=o.request_id
                               WHERE o.id=%s""", (id,))
                guard = cur.fetchone()
                if not guard:
                    raise HTTPException(status_code=404, detail="КП не найдено")
                if (guard.get("status") or "") != "Получено":
                    raise HTTPException(status_code=400, detail="Нельзя утвердить КП, пока поставщик не прислал цены")
                request_items = _json_list_or_empty(guard.get("items_json"))
                kp_items = _json_list_or_empty(guard.get("items_kp_json"))
                total_price = _float_or_zero(guard.get("total_price"))
                price_per_unit = _float_or_zero(guard.get("price_per_unit"))
                if request_items:
                    if not kp_items:
                        raise HTTPException(status_code=400, detail="В КП нет постатейных цен по материалам заявки")
                    request_by_key = {}
                    for req_item in request_items:
                        if not isinstance(req_item, dict):
                            continue
                        request_by_key[_offer_line_key(req_item)] = req_item
                    priced_keys = set()
                    kp_total = 0.0
                    for kp_item in kp_items:
                        if not isinstance(kp_item, dict):
                            continue
                        key = _offer_line_key(kp_item)
                        req_item = request_by_key.get(key)
                        if not req_item:
                            continue
                        kp_qty = _float_or_zero(kp_item.get("quantity"))
                        req_qty = _float_or_zero(req_item.get("quantity"))
                        price = _float_or_zero(kp_item.get("pricePerUnit"))
                        line_total = _float_or_zero(kp_item.get("totalPrice"))
                        if price <= 0 or line_total <= 0:
                            continue
                        if abs(kp_qty - req_qty) > 0.000001:
                            raise HTTPException(
                                status_code=400,
                                detail="Количество в КП не совпадает с заявкой: " + str(req_item.get("materialName") or req_item.get("name") or "позиция")
                            )
                        expected_line_total = round(price * req_qty, 2)
                        if abs(line_total - expected_line_total) > 0.05:
                            raise HTTPException(
                                status_code=400,
                                detail="Сумма строки КП не сходится с ценой и количеством: " + str(req_item.get("materialName") or req_item.get("name") or "позиция")
                            )
                        kp_total += line_total
                        priced_keys.add(key)
                    missing = []
                    for req_item in request_items:
                        if not isinstance(req_item, dict):
                            continue
                        if _offer_line_key(req_item) not in priced_keys:
                            missing.append(req_item.get("materialName") or req_item.get("name") or "позиция")
                    if missing:
                        raise HTTPException(status_code=400, detail="В КП нет цены по позициям: " + ", ".join(missing[:5]))
                    if abs(total_price - round(kp_total, 2)) > 0.05:
                        raise HTTPException(status_code=400, detail="Итог КП не совпадает с суммой строк заявки")
                else:
                    request_qty = _float_or_zero(guard.get("quantity"))
                    if request_qty > 0 and price_per_unit <= 0:
                        raise HTTPException(status_code=400, detail="В КП не указана цена за единицу")
                if total_price <= 0:
                    raise HTTPException(status_code=400, detail="Нельзя утвердить КП с нулевой суммой")

            if action == 'respond':
                # Поставщик отвечает на КП: цена, срок, условия, НДС, PDF, комментарий
                import json as _json
                require_current_response(data, current)
                current_status = current['status'] or ''
                try:
                    freeze_offer_party_snapshot(cur, offer_access, actor_user)
                except OfferPartySnapshotError as exc:
                    raise HTTPException(
                        status_code=409,
                        detail="Не удалось зафиксировать стороны КП. Проверьте реквизиты покупателя и поставщика.",
                    ) from exc
                items_kp = data.get('itemsKp') or []
                if item_scope.get('requested'):
                    items_kp = validate_response_items(item_scope['requested'], items_kp)
                # Если пришёл массив постатейного КП — считаем итог автоматически
                items_kp_json = None
                if items_kp and isinstance(items_kp, list):
                    # Нормализация: каждый item должен иметь pricePerUnit и quantity
                    normalized = []
                    calc_total = 0.0
                    for quote_position, it in enumerate(items_kp):
                        if not isinstance(it, dict): continue
                        p = float(it.get('pricePerUnit') or 0)
                        q = float(it.get('quantity') or 0)
                        line_total = round(p * q, 2) if item_scope.get('requested') else p * q
                        normalized.append({
                            **({'quotePosition': quote_position} if item_scope.get('requested') else {}),
                            'materialName': it.get('materialName',''),
                            'quantity': q,
                            'unit': it.get('unit','шт'),
                            'workPackage': (it.get('workPackage') or it.get('work_package') or '').strip(),
                            'pricePerUnit': p,
                            'totalPrice': line_total,
                            'deliveryDays': int(it.get('deliveryDays') or 0) if it.get('deliveryDays') else None,
                            'notes': it.get('notes','')
                        })
                        calc_total += line_total
                    items_kp_json = _json.dumps(normalized, ensure_ascii=False)
                    # Для совместимости: pricePerUnit = средневзвешенная, totalPrice = сумма
                    total = float(calc_total if item_scope.get('requested') else (data.get('totalPrice') or calc_total))
                    ppu = float(data.get('pricePerUnit') or (calc_total / max(1, len(normalized))))
                else:
                    # Старый путь — одна цена за единицу
                    ppu = float(data.get('pricePerUnit') or 0)
                    qty_for_total = float(data.get('quantity') or 0)
                    total = float(data.get('totalPrice') or (ppu * qty_for_total))
                    cur.execute("""SELECT items_json, material_name, quantity, unit, COALESCE(work_package,'Основная') AS work_package
                                   FROM supply_requests WHERE id=%s""", (offer_access.get("request_id"),))
                    req_line = cur.fetchone()
                    req_items = _json_list_or_empty(req_line.get("items_json") if req_line else None)
                    if not req_items and req_line:
                        req_items = [{
                            "materialName": req_line.get("material_name") or "",
                            "quantity": req_line.get("quantity") or qty_for_total,
                            "unit": req_line.get("unit") or "",
                            "workPackage": req_line.get("work_package") or "Основная",
                        }]
                    if len(req_items) == 1:
                        req_item = req_items[0]
                        req_qty = _float_or_zero(req_item.get("quantity") or qty_for_total)
                        items_kp_json = _json.dumps([{
                            "materialName": req_item.get("materialName") or req_item.get("name") or "",
                            "quantity": req_qty,
                            "unit": req_item.get("unit") or "",
                            "workPackage": (req_item.get("workPackage") or req_item.get("work_package") or (req_line.get("work_package") if req_line else "") or "Основная").strip(),
                            "pricePerUnit": ppu,
                            "totalPrice": round(ppu * req_qty, 2),
                            "deliveryDays": int(data.get("deliveryDays") or 0) if data.get("deliveryDays") else None,
                            "notes": data.get("supplierMessage") or "",
                        }], ensure_ascii=False)
                cur.execute(
                    "UPDATE supplier_offers SET status=%s, price_per_unit=%s, total_price=%s, delivery_days=%s, "
                    "payment_terms=%s, vat_included=%s, pdf_url=%s, valid_until=%s, supplier_message=%s, "
                    "items_kp_json=COALESCE(%s, items_kp_json), responded_at=%s WHERE id=%s",
                    ('Получено', ppu, total, int(data.get('deliveryDays') or 0),
                     data.get('paymentTerms') or 'Постоплата',
                     bool(data.get('vatIncluded', True)),
                     data.get('pdfUrl') or None,
                     data.get('validUntil') or None,
                     data.get('supplierMessage') or '',
                     items_kp_json,
                     dt.datetime.now(dt.timezone.utc).replace(tzinfo=None), id))
                cur.execute("""
                    UPDATE supply_request_recipients
                       SET status=%s, responded_at=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
                     WHERE request_id=%s
                       AND company_id=%s
                       AND (
                            target_supplier_id=%s
                         OR supplier_id=%s
                         OR COALESCE(supplier_group_ids, '{}'::int[]) && %s::int[]
                       )
                """, (
                    "КП получено",
                    offer_access.get("request_id"),
                    company_id,
                    offer_access.get("supplier_id"),
                    offer_access.get("supplier_id"),
                    [offer_access.get("supplier_id")],
                ))
                log_response(cur, id, current_status, actor_user, data, identity)
            elif action == 'select':
                _require_offer_choice()
                _require_valid_supplier_offer_for_approval()
                scoped_award = award(cur, id, offer_access['request_id'], company_id, data.get('itemPositions'))
                if not scoped_award:
                    cur.execute("UPDATE supplier_offers SET status=%s WHERE id=%s", ('Утверждено', id))
                cur.execute("""
                    UPDATE supply_request_recipients
                       SET status=%s
                     WHERE request_id=%s
                       AND company_id=%s
                       AND (
                            target_supplier_id=%s
                         OR supplier_id=%s
                         OR COALESCE(supplier_group_ids, '{}'::int[]) && %s::int[]
                       )
                """, (
                    "КП выбрано",
                    offer_access.get("request_id"),
                    company_id,
                    offer_access.get("supplier_id"),
                    offer_access.get("supplier_id"),
                    [offer_access.get("supplier_id")],
                ))
                log_event(cur, id, "selected", offer_access.get("status") or "", "Утверждено", actor_user, data)
                # Остальные КП по этой заявке — отклонены
                cur.execute("SELECT request_id FROM supplier_offers WHERE id=%s", (id,))
                r = cur.fetchone()
                if r and r['request_id'] and not scoped_award:
                    cur.execute("UPDATE supplier_offers SET status=%s WHERE request_id=%s AND company_id=%s AND id<>%s AND status<>%s",
                        ('Отклонено', r['request_id'], company_id, id, 'Отклонено'))
                    cur.execute("""
                        UPDATE supply_request_recipients
                           SET status=%s
                         WHERE request_id=%s
                           AND company_id=%s
                           AND status NOT IN (%s)
                    """, ("КП отклонено", r['request_id'], company_id, "КП выбрано"))
            elif action == 'withdraw':
                current_status = offer_access.get("status") or ""
                if current_status == "Утверждено":
                    raise HTTPException(status_code=400, detail="Выигранное КП нельзя отозвать. Сначала отмените счёт/поставку через снабжение.")
                if current_status in ("Отозвано", "Отклонено"):
                    raise HTTPException(status_code=400, detail="КП уже закрыто")
                cur.execute("SELECT id FROM supplier_invoices WHERE offer_id=%s LIMIT 1", (id,))
                has_invoice = cur.fetchone()
                cur.execute("SELECT id FROM supply_deliveries WHERE offer_id=%s LIMIT 1", (id,))
                has_delivery = cur.fetchone()
                if has_invoice or has_delivery or offer_access.get("delivery_status"):
                    raise HTTPException(status_code=400, detail="КП уже связано со счётом или поставкой, отзыв заблокирован")
                cur.execute("UPDATE supplier_offers SET status=%s WHERE id=%s", ('Отозвано', id))
                cur.execute("""
                    UPDATE supply_request_recipients
                       SET status=%s
                     WHERE request_id=%s
                       AND company_id=%s
                       AND (
                            target_supplier_id=%s
                         OR supplier_id=%s
                         OR COALESCE(supplier_group_ids, '{}'::int[]) && %s::int[]
                       )
                """, (
                    "КП отозвано",
                    offer_access.get("request_id"),
                    company_id,
                    offer_access.get("supplier_id"),
                    offer_access.get("supplier_id"),
                    [offer_access.get("supplier_id")],
                ))
                log_event(cur, id, "withdrawn", current_status, "Отозвано", actor_user, data)
            elif action == 'reject':
                cur.execute("UPDATE supplier_offers SET status=%s WHERE id=%s", ('Отклонено', id))
                cur.execute("""
                    UPDATE supply_request_recipients
                       SET status=%s
                     WHERE request_id=%s
                       AND company_id=%s
                       AND (
                            target_supplier_id=%s
                         OR supplier_id=%s
                         OR COALESCE(supplier_group_ids, '{}'::int[]) && %s::int[]
                       )
                """, (
                    "КП отклонено",
                    offer_access.get("request_id"),
                    company_id,
                    offer_access.get("supplier_id"),
                    offer_access.get("supplier_id"),
                    [offer_access.get("supplier_id")],
                ))
                log_event(cur, id, "rejected", offer_access.get("status") or "", "Отклонено", actor_user, data)
            else:
                if 'status' in data:
                    new_status = str(data.get('status') or '').strip()
                    if new_status in ("Утверждено", "Выбрано", "Принято"):
                        _require_offer_choice()
                    if new_status in ("Утверждено", "Выбрано", "Принято"):
                        _require_valid_supplier_offer_for_approval()
                    cur.execute("UPDATE supplier_offers SET status=%s WHERE id=%s", (data['status'], id))
                    if new_status in ("Утверждено", "Выбрано", "Принято"):
                        cur.execute("SELECT request_id FROM supplier_offers WHERE id=%s", (id,))
                        r = cur.fetchone()
                        if r and r['request_id']:
                            cur.execute("UPDATE supplier_offers SET status=%s WHERE request_id=%s AND company_id=%s AND id<>%s AND status<>%s",
                                ('Отклонено', r['request_id'], company_id, id, 'Отклонено'))
                    log_event(cur, id, "status_changed", offer_access.get("status") or "", data.get('status'), actor_user, data)
                if 'deliveryStatus' in data:
                    cur.execute("UPDATE supplier_offers SET delivery_status=%s WHERE id=%s", (data['deliveryStatus'], id))
                    log_event(cur, id, "delivery_status_changed", offer_access.get("delivery_status") or "", data.get('deliveryStatus'), actor_user, data)
            if bindings_enabled and approval_requested and deps.get('automatic_contract_reuse'):
                deps['automatic_contract_reuse'](cur, id, _current_user, x_company_id, x_company_mode)
            cur.execute(OFFERS_SELECT + " WHERE id=%s", (id,))
            row = cur.fetchone()
            conn.commit()
            return dict(row) if row else {"ok": True}
        except Exception:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    @app.post("/supplier-offers/{id}/create-invoice")
    def create_invoice_from_offer(
        id: int,
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(get_current_user),
    ):
        """Поставщик выставляет счёт по выигранному КП.
           Автоматически создаёт supplier_invoice."""
        requested_contract_id = contract_version_id(data, bindings_enabled)
        line_specs_enabled = os.getenv('SUPPLIER_INVOICE_LINE_SPECS_ENABLED', '0') == '1'
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            if line_specs_enabled:
                cur.execute("SET LOCAL lock_timeout='3s'")
                cur.execute("SET LOCAL statement_timeout='15s'")
            ledger_present = ledger_available(cur)
            if line_specs_enabled and not ledger_present:
                # Opt-in requests never enter legacy schema preparation or its
                # preliminary commit, even when deployment is incomplete.
                raise HTTPException(503, 'Схема товарных строк счёта не подготовлена')
            locked_company = None
            if ledger_present:
                cur.execute('SHOW transaction_isolation')
                if cur.fetchone()['transaction_isolation'] != 'read committed':
                    raise HTTPException(409, 'Создание счёта требует новой транзакции')
                cur.execute('SELECT company_id FROM supplier_offers WHERE id=%s', (id,))
                initial = cur.fetchone()
                if not initial:
                    raise HTTPException(404, 'КП не найдено')
                locked_company = _positive_int_or_none(initial['company_id'])
                if not locked_company:
                    raise HTTPException(409, 'Компания КП требует сверки')
                cur.execute('SELECT pg_advisory_xact_lock(%s,%s)', (1735289201, locked_company))
                # Refresh identity after a possible wait; never authorize using
                # a pre-wait role or a revoked membership from the HTTP actor.
                cur.execute('''SELECT id,name,email,role,company_id,platform_account_id,
                    project_name,assigned_projects,assigned_packages,active
                    FROM users WHERE id=%s AND active=TRUE FOR SHARE''', (_current_user.get('id'),))
                fresh_user = cur.fetchone()
                if not fresh_user:
                    raise HTTPException(403, 'Пользователь отключён или не найден')
                _current_user = dict(fresh_user)
                cur.execute('SELECT id FROM companies WHERE id=%s FOR SHARE', (locked_company,))
                cur.fetchall()
                cur.execute('''SELECT id FROM user_company_roles WHERE user_id=%s AND company_id=%s
                    ORDER BY id FOR SHARE''', (_current_user['id'], locked_company))
                locked_memberships = {row['id'] for row in cur.fetchall()}
            else:
                _ensure_supply_runtime_columns(cur)
                conn.commit()
            # Match runtime schema preparation's table order before the JOIN
            # acquires row locks. ROW SHARE does not serialize normal writes.
            cur.execute('LOCK TABLE supply_requests, supplier_offers IN ROW SHARE MODE')
            cur.execute(
                "SELECT o.id, o.supplier_id, o.request_id, o.total_price, o.payment_terms, o.vat_included, "
                "o.company_id, r.company_id AS request_company_id, "
                "s.name as supplier_name, r.project as project_name, r.material_name, "
                "COALESCE(r.work_package,'') AS work_package, "
                "COALESCE(to_jsonb(o)->>'awarded_items_json',r.items_json) AS items_json "
                + (", o.items_kp_json, o.total_price::text AS exact_offer_total " if line_specs_enabled else "") +
                "FROM supplier_offers o "
                "LEFT JOIN suppliers s ON s.id=o.supplier_id "
                "JOIN supply_requests r ON r.id=o.request_id "
                "WHERE o.id=%s AND o.status=%s FOR UPDATE OF o, r",
                (id, 'Утверждено'))
            offer = cur.fetchone()
            if not offer:
                return {"error": "Утверждённое КП не найдено"}
            company_id = int(offer.get("company_id") or 0)
            if ledger_present and company_id != locked_company:
                raise HTTPException(409, 'Компания КП изменилась. Повторите запрос')
            claimed_company_id = data.get("companyId") if "companyId" in data else data.get("company_id")
            try:
                assert_rows_company_scope(
                    [{"company_id": offer.get("request_company_id")}],
                    company_id,
                    "Заявка утверждённого КП",
                )
                if claimed_company_id not in (None, ""):
                    claimed_id = _positive_int_or_none(claimed_company_id)
                    if not claimed_id:
                        raise HTTPException(status_code=400, detail="companyId должен быть положительным целым числом")
                    assert_rows_company_scope(
                        [{"company_id": claimed_id}],
                        company_id,
                        "companyId счёта",
                    )
                if not ledger_present:
                    _ensure_supply_request_recipients_table(cur)
                cur.execute("SELECT company_id FROM supplier_offers WHERE request_id=%s ORDER BY id FOR UPDATE", (offer.get("request_id"),))
                assert_rows_company_scope(cur.fetchall(), company_id, "Коммерческие предложения заявки")
                cur.execute("SELECT company_id FROM supply_request_recipients WHERE request_id=%s ORDER BY id FOR UPDATE", (offer.get("request_id"),))
                assert_rows_company_scope(cur.fetchall(), company_id, "Получатели КП")

                actor_user = _current_user
                if _current_user.get("role") == "поставщик":
                    _require_supplier_offer_visibility(cur, id, _current_user,
                        "Нет доступа к КП для выставления счёта", ensure_schema=not ledger_present)
                    validate_attachment(cur, _current_user, id, data.get('fileUrl'))
                    validate_attachment(cur, _current_user, id, data.get('photoUrl'))
                else:
                    _company_context, actor_user = resolve_resource_company_actor(
                        cur,
                        _current_user,
                        company_id,
                        "create",
                        claimed_company_id=claimed_company_id,
                        x_company_id=x_company_id,
                        x_company_mode=x_company_mode,
                        allowed_roles=SUPPLY_INTERNAL_ROLES,
                        forbidden_detail="Роль в выбранной компании не позволяет создавать счёт по КП",
                        platform_staff_roles=PLATFORM_STAFF_ROLES,
                        client_account_roles=CLIENT_ACCOUNT_ROLES,
                    )
                    if ledger_present and (
                            _company_context.get('source') != 'membership'
                            or _company_context.get('membershipId') not in locked_memberships
                            or not _company_context.get('active')
                            or not _company_context.get('companyActive')
                            or _company_context.get('readOnly')):
                        raise HTTPException(403, 'Требуется активное членство в компании')
                    require_project_or_warehouse_access(actor_user, offer['project_name'] or "")
                    if actor_user.get("role") in PACKAGE_LIMIT_ROLES and not has_package_access(actor_user, offer.get("work_package") or "Основная"):
                        raise HTTPException(status_code=403, detail="Нет доступа к пакету КП")
            except Exception:
                conn.rollback()
                raise
            invoice_number = str(data.get('invoiceNumber') or '').strip()
            if not invoice_number:
                conn.rollback()
                raise HTTPException(status_code=400, detail="Укажите номер счёта")
            if len(invoice_number) > 100:
                conn.rollback()
                raise HTTPException(status_code=400, detail="Номер счёта слишком длинный")
            invoice_date = str(data.get('invoiceDate') or '').strip() or None
            if invoice_date:
                try:
                    dt.date.fromisoformat(invoice_date)
                except ValueError:
                    conn.rollback()
                    raise HTTPException(status_code=400, detail="Дата счёта должна быть в формате ГГГГ-ММ-ДД")
            try:
                raw_amount = data.get('amount')
                amount = float(raw_amount if raw_amount not in (None, "") else (offer['total_price'] or 0))
                vat_amount = float(data.get('vatAmount') or 0)
            except (TypeError, ValueError):
                conn.rollback()
                raise HTTPException(status_code=400, detail="Сумма счёта и НДС должны быть числами")
            if not math.isfinite(amount) or amount <= 0:
                conn.rollback()
                raise HTTPException(status_code=400, detail="Сумма счёта должна быть больше нуля")
            if not math.isfinite(vat_amount) or vat_amount < 0 or vat_amount > amount:
                conn.rollback()
                raise HTTPException(status_code=400, detail="Сумма НДС должна быть от нуля до суммы счёта")
            offer_total = _float_or_zero(offer.get('total_price'))
            if offer_total > 0 and amount > offer_total + max(1.0, offer_total * 0.02):
                conn.rollback()
                raise HTTPException(status_code=400, detail=f"Сумма счёта не может быть выше утверждённого КП: {round(offer_total, 2)} ₽")
            file_url = data.get('fileUrl') or data.get('photoUrl') or ''
            description = data.get('description') or ('Материал: '+(offer['material_name'] or ''))
            supplier_scope_ids = supplier_group_scope_ids(cur, [offer.get("supplier_id")])
            invoice_lock_key = "|".join((
                str(company_id),
                ",".join(str(value) for value in sorted(supplier_scope_ids)),
                invoice_number.casefold(),
                invoice_date or "",
                str(offer.get("project_name") or "").casefold(),
            ))
            invoice_lock_id = int.from_bytes(
                hashlib.sha256(invoice_lock_key.encode("utf-8")).digest()[:8],
                "big",
                signed=True,
            )
            cur.execute("SELECT pg_advisory_xact_lock(%s)", (invoice_lock_id,))
            binding_column = ', contract_version_id' if bindings_enabled else ''
            cur.execute("""SELECT id, status, company_id, supplier_id, request_id, warehouse_invoice_id,
                                  paid_amount, to_jsonb(supplier_invoices)->>'contract_version_id' AS saved_contract_id"""
                            + binding_column + """ FROM supplier_invoices
                           WHERE offer_id=%s
                           ORDER BY id DESC FOR UPDATE""", (id,))
            invoice_rows = cur.fetchall()
            try:
                assert_rows_company_scope(invoice_rows, company_id, "Счета утверждённого КП")
            except Exception:
                conn.rollback()
                raise
            draft_requested = str(data.get("status") or "").strip() == "Черновик"
            existing_invoice = next(
                (row for row in invoice_rows if (row.get("status") or "") not in ("Аннулирован",) and not (
                    (row.get("status") or "") == "Черновик" and not draft_requested
                )),
                None,
            )
            if existing_invoice:
                if bindings_enabled and requested_contract_id is not None and existing_invoice.get('contract_version_id') != requested_contract_id:
                    conn.rollback()
                    raise HTTPException(409, 'Счёт уже выставлен с другой привязкой к договору')
                existing_id = existing_invoice.get('id') if isinstance(existing_invoice, dict) else existing_invoice[0]
                from ..supplier_payments.invoice_line_creation import verify_existing_invoice_tax
                verify_existing_invoice_tax(cur,existing_id,company_id,data)
                conn.commit()
                return {"ok": True, "id": existing_id, "alreadyExists": True}
            if not draft_requested:
                raw_tax = data.get('vatAmount')
                if offer.get('vat_included') is True and (raw_tax is None or not str(raw_tax).strip()):
                    raise HTTPException(400, 'В КП указан НДС. Введите сумму из счёта, в том числе явный ноль при нулевой сумме.')
                if offer.get('vat_included') is False and vat_amount > 0:
                    raise HTTPException(400, 'В КП выбрано «Без НДС». Сверьте счёт с предложением.')
                try:
                    tax = Decimal(str(raw_tax if raw_tax not in (None, '') else 0))
                    valid_tax = tax.is_finite() and tax == tax.quantize(Decimal('0.01'))
                except DecimalException:
                    valid_tax = False
                if not valid_tax:
                    raise HTTPException(400, 'Укажите НДС с точностью до копеек')
            # A saved draft is not proof that an invoice has reached the buyer.
            # Issue a separate immutable document with the selected contract. Never
            # retrofit a binding or change the original draft's values.
            original_draft_id = None
            drafts = [row for row in invoice_rows if row.get('status') == 'Черновик']
            if drafts and not draft_requested:
                draft = drafts[0]
                if (len(drafts) != 1 or draft.get('supplier_id') != offer['supplier_id']
                        or draft.get('request_id') != offer['request_id']
                        or draft.get('warehouse_invoice_id') or draft.get('paid_amount')
                        or draft.get('saved_contract_id')):
                    raise HTTPException(409, 'Проверьте черновики счёта и привязанные документы этого КП')
                original_draft_id = draft['id']
                if ledger_present:
                    require_unmanaged_document(cur, 'invoice', original_draft_id)
            bound_contract = None
            if bindings_enabled and not draft_requested:
                try:
                    bound_contract = select_invoice_contract(cur, id, requested_contract_id)
                    if bound_contract and _current_user.get('role')=='поставщик':
                        from ..supplier_deal_parties.publication import supplier_version_visible
                        from ..supplier_access.contract_denials import contract_access_filter
                        cur.execute('SELECT v.id FROM supplier_contract_versions v WHERE v.id=%s AND v.company_id=%s AND '+supplier_version_visible('v')+' AND '+contract_access_filter('v'),(bound_contract['id'],company_id))
                        if not cur.fetchone():
                            raise HTTPException(403,'Договор не относится к этому поставщику')
                except Exception:
                    conn.rollback()
                    raise
            bound_id = bound_contract['id'] if bound_contract else None
            if bound_contract:
                offer['payment_terms'] = bound_contract['snapshot_json']['paymentTerms']
                try:
                    advance_amount(bound_contract['snapshot_json'], amount)
                except ValueError:
                    raise HTTPException(422, 'Сумма счёта не подходит для графика оплаты')
            item_packages = {
                (it.get("workPackage") or it.get("work_package") or offer.get("work_package") or "").strip()
                for it in _json_list_or_empty(offer.get("items_json")) if isinstance(it, dict)
            }
            item_packages = {p for p in item_packages if p}
            invoice_package = data.get('workPackage') or (next(iter(item_packages)) if len(item_packages) == 1 else (offer.get("work_package") or ""))
            duplicate_invoice = _find_existing_supplier_invoice_duplicate(
                cur,
                company_id=company_id,
                invoice_number=invoice_number,
                invoice_date=invoice_date,
                project_name=offer['project_name'],
                supplier_id=offer['supplier_id'],
                supplier_name=offer['supplier_name'],
                amount=amount,
                request_id=offer['request_id'],
                offer_id=offer['id'],
                original_draft_id=original_draft_id,
            )
            if duplicate_invoice:
                existing_id = int(duplicate_invoice.get("id") or 0)
                from ..supplier_payments.invoice_line_creation import verify_existing_invoice_tax
                verify_existing_invoice_tax(cur,existing_id,company_id,data)
                cur.execute(
                    """
                    SELECT id, company_id, supplier_id, offer_id, request_id, status, warehouse_invoice_id""" + binding_column + """
                      FROM supplier_invoices
                     WHERE id=%s
                     FOR UPDATE
                    """,
                    (existing_id,),
                )
                duplicate_scope = cur.fetchone()
                if ledger_present:
                    if not duplicate_scope or duplicate_scope.get('status') == 'Аннулирован':
                        raise HTTPException(409, 'Найденный счёт изменился. Повторите запрос')
                    require_unmanaged_document(cur, 'invoice', existing_id)
                    warehouse_id = duplicate_scope.get('warehouse_invoice_id')
                    cur.execute('''SELECT id,company_id,supplier_invoice_id,status FROM warehouse_invoices
                        WHERE id=%s OR supplier_invoice_id=%s ORDER BY id FOR UPDATE''',
                        (warehouse_id, existing_id))
                    linked_rows = cur.fetchall()
                    if linked_rows and (len(linked_rows) != 1 or linked_rows[0]['id'] != warehouse_id
                            or linked_rows[0]['company_id'] != company_id
                            or linked_rows[0]['supplier_invoice_id'] != existing_id
                            or linked_rows[0]['status'] == 'Аннулирована'):
                        raise HTTPException(409, 'Обратная связь счёта и накладной требует сверки')
                    if warehouse_id and not linked_rows:
                        raise HTTPException(409, 'Связанная накладная не найдена')
                if bindings_enabled and (duplicate_scope or {}).get('contract_version_id') != bound_id:
                    conn.rollback()
                    raise HTTPException(409, 'Найденный счёт связан с другой версией договора или не имеет привязки')
                try:
                    assert_rows_company_scope([duplicate_scope], company_id, "Найденный дубликат счёта")
                except Exception:
                    conn.rollback()
                    raise
                if int((duplicate_scope or {}).get("supplier_id") or 0) not in supplier_scope_ids:
                    conn.rollback()
                    raise HTTPException(status_code=409, detail="Счёт с такими реквизитами относится к другому поставщику")
                linked_offer_id = int((duplicate_scope or {}).get("offer_id") or 0)
                linked_request_id = int((duplicate_scope or {}).get("request_id") or 0)
                if linked_offer_id and linked_offer_id != int(offer.get("id") or 0):
                    conn.rollback()
                    raise HTTPException(status_code=409, detail="Счёт уже связан с другим КП")
                if linked_request_id and linked_request_id != int(offer.get("request_id") or 0):
                    conn.rollback()
                    raise HTTPException(status_code=409, detail="Счёт уже связан с другой заявкой")
                cur.execute(
                    """
                    UPDATE supplier_invoices
                       SET offer_id=COALESCE(offer_id,%s),
                           request_id=COALESCE(request_id,%s),
                           supplier_id=COALESCE(supplier_id,%s),
                           supplier_name=COALESCE(NULLIF(supplier_name,''),%s),
                           payment_terms=COALESCE(NULLIF(payment_terms,''),%s),
                           material_name=COALESCE(NULLIF(material_name,''),%s),
                           work_package=COALESCE(NULLIF(work_package,''),%s),
                           description=COALESCE(NULLIF(description,''),%s),
                           file_url=COALESCE(NULLIF(file_url,''),%s)
                     WHERE id=%s AND company_id=%s
                    """,
                    (
                        offer['id'],
                        offer['request_id'],
                        offer['supplier_id'],
                        offer['supplier_name'],
                        offer['payment_terms'],
                        offer['material_name'],
                        invoice_package,
                        description,
                        file_url,
                        existing_id,
                        company_id,
                    ),
                )
                if cur.rowcount != 1:
                    conn.rollback()
                    raise HTTPException(status_code=409, detail="Компания счёта изменилась во время создания")
                _invoice_event(
                    cur,
                    id,
                    "invoice_linked",
                    "Утверждено",
                    "Утверждено",
                    actor_user,
                    {
                        "action": "invoice_linked",
                        "invoiceId": existing_id,
                        "invoiceNumber": invoice_number,
                        "amount": amount,
                        "vatAmount": vat_amount,
                        "duplicateDocument": True,
                    },
                    ledger_present=ledger_present, legacy_logger=_log_supplier_offer_event,
                )
                conn.commit()
                return {"ok": True, "id": existing_id, "alreadyExists": True, "duplicateDocument": True}
            line_spec = None
            if line_specs_enabled:
                if not ledger_present or not bindings_enabled or bound_id is None:
                    raise HTTPException(503, 'Товарные строки требуют подготовленной схемы и привязки к договору')
                require_invoice_line_schema(cur)
                line_spec, line_source = prepare_invoice_line_spec(offer, data, invoice_package)
                amount, vat_amount = Decimal(line_spec['amount']), Decimal(line_spec.get('vatAmount','0.00'))
            cur.execute(
                "INSERT INTO supplier_invoices "
                "(company_id, supplier_id, supplier_name, project_name, invoice_number, invoice_date, "
                "amount, vat_amount, description, file_url, status, offer_id, request_id, "
                "payment_terms, material_name, work_package" + binding_column + ") "
                "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s" + (',%s' if bindings_enabled else '') + ") RETURNING id",
                (company_id, offer['supplier_id'], offer['supplier_name'], offer['project_name'],
                 invoice_number, invoice_date, amount, vat_amount, description, file_url,
                 ('Черновик' if draft_requested else 'На утверждении'), offer['id'], offer['request_id'],
                 offer['payment_terms'], offer['material_name'], invoice_package) + ((bound_id,) if bindings_enabled else ()))
            new_id = cur.fetchone()['id']
            if line_spec is not None:
                save_invoice_line_spec(cur, new_id, company_id, line_spec, line_source)
            _invoice_event(
                cur,
                id,
                "invoice_created",
                "Утверждено",
                "Утверждено",
                actor_user,
                {
                    "action": "invoice_created",
                    "invoiceId": new_id,
                    "invoiceNumber": invoice_number,
                    "amount": amount,
                    "vatAmount": vat_amount,
                },
                ledger_present=ledger_present, legacy_logger=_log_supplier_offer_event,
            )
            conn.commit()
            return {"ok": True, "id": new_id}
        except Exception:
            if not conn.closed:
                conn.rollback()
            raise
        except Exception:
            conn.rollback()
            raise
        finally:
            if not cur.closed:
                cur.close()
            if not conn.closed:
                conn.close()

    @app.post("/supplier-offers/{id}/ship")
    def ship_supplier_offer(id: int, data: dict,
                            x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
                            x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
                            _current_user: dict = Depends(get_current_user),
                            _slot=Depends(stock_write_slot)):
        from datetime import datetime
        from backend.features.supplier_offers.shipments import order_lines, shipment_lines, line_key, submission_identity, quote_lines
        from backend.features.material_traceability.guards import lock_distribution_compatible_stock
        requested_contract_id = contract_version_id(data, bindings_enabled)
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            lock_distribution_compatible_stock(cur)
            ledger_present = ledger_available(cur)
            if not ledger_present:
                lock_legacy_supply_writer(cur)
                _ensure_supply_runtime_columns(cur)
            cur.execute('SELECT company_id FROM supplier_offers WHERE id=%s', (id,))
            initial = cur.fetchone()
            if not initial:
                raise HTTPException(404, 'КП не найдено')
            locked_company = _positive_int_or_none(initial['company_id'])
            if not locked_company:
                raise HTTPException(409, 'Компания КП требует сверки')
            cur.execute('SELECT pg_advisory_xact_lock(%s,%s)', (1735289201, locked_company))
            if ledger_present:
                cur.execute('SHOW transaction_isolation')
                if cur.fetchone()['transaction_isolation'] != 'read committed':
                    raise HTTPException(409, 'Изменение КП требует новой транзакции')
                cur.execute('''SELECT id,name,email,role,company_id,platform_account_id,
                    project_name,assigned_projects,assigned_packages,active
                    FROM users WHERE id=%s AND active=TRUE FOR SHARE''', (_current_user.get('id'),))
                fresh_user = cur.fetchone()
                if not fresh_user:
                    raise HTTPException(403, 'Пользователь отключён или не найден')
                _current_user = dict(fresh_user)
                cur.execute('SELECT id FROM companies WHERE id=%s FOR SHARE', (locked_company,))
                cur.fetchall()
                cur.execute('''SELECT id FROM user_company_roles WHERE user_id=%s AND company_id=%s
                    ORDER BY id FOR SHARE''', (_current_user['id'], locked_company))
                locked_memberships = {row['id'] for row in cur.fetchall()}
            if ledger_present:
                cur.execute('LOCK TABLE supply_requests, supplier_offers IN ROW SHARE MODE')
            cur.execute("""
                SELECT o.id, o.request_id, o.supplier_id, o.price_per_unit, o.total_price,
                       o.payment_terms, o.items_kp_json, o.company_id, r.company_id AS request_company_id,
                       s.name as supplier_name,
                       r.project, COALESCE(r.work_package,'') as work_package,
                       r.material_name, r.quantity, r.unit,
                       COALESCE(to_jsonb(o)->>'awarded_items_json',r.items_json) AS items_json
                FROM supplier_offers o
                LEFT JOIN suppliers s ON s.id=o.supplier_id
                JOIN supply_requests r ON r.id=o.request_id
                WHERE o.id=%s AND o.status=%s FOR UPDATE OF o,r
            """, (id, 'Утверждено'))
            offer = cur.fetchone()
            if not offer:
                raise HTTPException(status_code=404, detail="Утверждённое КП не найдено")
            if not offer.get('company_id') or offer['company_id'] != offer['request_company_id']:
                raise HTTPException(409, 'Компания КП не совпадает с компанией заявки')
            if offer['company_id'] != locked_company:
                raise HTTPException(409, 'Компания КП изменилась. Повторите запрос')
            role = _current_user.get("role")
            if role == "поставщик":
                try:
                    _require_supplier_offer_visibility(cur, id, _current_user, ensure_schema=not ledger_present)
                    validate_attachment(cur, _current_user, id, data.get('documentUrl'))
                    validate_attachment(cur, _current_user, id, data.get('photoUrl'))
                except Exception:
                    raise
                supplier_ids = current_supplier_ids(cur, _current_user)
                if offer.get('supplier_id') not in supplier_ids:
                    raise HTTPException(status_code=403, detail="Нет доступа к КП")
            else:
                _context, _current_user = resolve_resource_company_actor(
                    cur, _current_user, offer['company_id'], 'create',
                    claimed_company_id=data.get('companyId', data.get('company_id')),
                    x_company_id=x_company_id, x_company_mode=x_company_mode,
                    allowed_roles=SUPPLY_INTERNAL_ROLES, platform_staff_roles=PLATFORM_STAFF_ROLES,
                    client_account_roles=CLIENT_ACCOUNT_ROLES)
                if ledger_present and (
                        _context.get('source') != 'membership'
                        or _context.get('membershipId') not in locked_memberships
                        or not _context.get('active') or not _context.get('companyActive')
                        or _context.get('readOnly')):
                    raise HTTPException(403, 'Требуется активное членство в компании')
                require_project_or_warehouse_access(_current_user, offer.get('project') or '')
            request_items = order_lines(offer)
            if role != 'поставщик' and _current_user.get('role') in PACKAGE_LIMIT_ROLES:
                if any(not has_package_access(_current_user, item['workPackage']) for item in request_items):
                    raise HTTPException(403, 'Нет доступа к пакету КП')
            requested = shipment_lines(request_items, [], data)
            request_key, payload_hash = submission_identity(requested, data)
            cur.execute('SELECT payload_hash, delivery_ids FROM supplier_shipment_batches WHERE offer_id=%s AND request_key=%s', (id, request_key))
            replay = cur.fetchone()
            if replay:
                if replay['payload_hash'] != payload_hash:
                    raise HTTPException(409, 'Этот идентификатор уже использован для другой отгрузки')
                cur.execute(DELIVERY_SELECT + ' WHERE d.id=ANY(%s) ORDER BY d.id', (replay['delivery_ids'],))
                rows = [dict(row) for row in cur.fetchall()]
                enrich_delivery_documents(cur, rows, strict=True)
                conn.commit()
                return rows[0] if len(rows) == 1 else {'ok': True, 'count': len(rows), 'deliveries': rows}
            if data.get('waybillDate'):
                try:
                    dt.date.fromisoformat(str(data['waybillDate']))
                except ValueError:
                    raise HTTPException(400, 'Дата накладной должна быть в формате ГГГГ-ММ-ДД')
            if ledger_present:
                cur.execute('''SELECT id,company_id FROM supplier_invoices
                    WHERE offer_id=%s OR request_id=%s OR offer_id IN
                        (SELECT id FROM supplier_offers WHERE request_id=%s)
                    ORDER BY id FOR UPDATE''', (id, offer['request_id'], offer['request_id']))
                for invoice in cur.fetchall():
                    if invoice['company_id'] != locked_company:
                        raise HTTPException(409, 'Счета КП относятся к другой компании и требуют сверки')
                    try:
                        from ..supplier_payments.partial_receipt_runtime import supports_managed_receipts
                        if not supports_managed_receipts(cur, locked_company, invoice['id']):
                            require_unmanaged_document(cur, 'invoice', invoice['id'])
                    except HTTPException as error:
                        if error.status_code != 409:
                            raise
                        raise HTTPException(409, 'Отгрузка заблокирована: связанный счёт или накладная требует сверки журнала оплат. '
                                            'Приёмка таких документов пока не поддерживается.') from None
            binding_column = ', contract_version_id' if bindings_enabled else ''
            cur.execute("SELECT id,status,paid_amount,amount,company_id,supplier_id,request_id,to_jsonb(supplier_invoices)->>'contract_version_id' AS saved_contract_id" + binding_column +
                " FROM supplier_invoices WHERE offer_id=%s AND status NOT IN ('Аннулирован','Черновик','') ORDER BY id DESC LIMIT 1 FOR UPDATE", (id,))
            inv = cur.fetchone()
            if not inv:
                raise HTTPException(409, 'Сначала выставьте счёт')
            if any(inv.get(field) != offer[field] for field in ('company_id', 'supplier_id', 'request_id')):
                raise HTTPException(409, 'Счёт не соответствует компании, заявке или поставщику КП')
            if inv and inv.get('saved_contract_id') and not bindings_enabled:
                raise HTTPException(409, 'Для отгрузки этого счёта включите поддержку сохранённого договора')
            bound_contract = None
            if bindings_enabled:
                bound_contract = select_shipment_contract(cur, id, inv, requested_contract_id)
                if bound_contract:
                    offer['payment_terms'] = bound_contract['snapshot_json']['paymentTerms']
            scheduled_advance = None
            effective_amount = None
            if inv:
                from ..supplier_payments.settlements import credits
                effective_amount = Decimal(str(inv['amount'])) - credits(cur,locked_company,inv['id'])
            if bound_contract:
                try:
                    scheduled_advance = advance_amount(bound_contract['snapshot_json'], inv['amount'])
                    if scheduled_advance is not None:
                        scheduled_advance = min(scheduled_advance,effective_amount)
                except ValueError:
                    raise HTTPException(409, 'График оплаты счёта требует проверки')
            if scheduled_advance is not None:
                paid = Decimal(str(inv.get('paid_amount') or 0))
                if not paid.is_finite() or paid < scheduled_advance:
                    raise HTTPException(400, f'По сохранённому графику до отгрузки требуется {scheduled_advance:.2f} ₽')
            kp_by_key = quote_lines(_json_list_or_empty(offer.get('items_kp_json')))
            cur.execute('SELECT * FROM supply_deliveries WHERE offer_id=%s ORDER BY id FOR UPDATE', (id,))
            existing_rows = cur.fetchall()
            if any(row.get('company_id') != locked_company for row in existing_rows):
                raise HTTPException(409, 'Компания предыдущих отгрузок требует сверки')
            if existing_rows and any(row.get('contract_version_id') is not None
                                     or row.get('source_supplier_invoice_id') is not None for row in existing_rows):
                if not bound_contract or not inv or any(
                        row.get('contract_version_id') != bound_contract['id']
                        or row.get('source_supplier_invoice_id') != inv['id'] for row in existing_rows):
                    raise HTTPException(409, 'Предыдущая отгрузка связана с другим счётом или договором')
            cur.execute("SELECT to_regclass('supply_claim_fulfilments') AS ready")
            if cur.fetchone()['ready']:
                cur.execute('SELECT replacement_delivery_id FROM supply_claim_fulfilments WHERE company_id=%s AND replacement_delivery_id=ANY(%s)', (locked_company,[row['id'] for row in existing_rows]))
                replacement_ids = {row['replacement_delivery_id'] for row in cur.fetchall()}
                existing_rows = [row for row in existing_rows if row['id'] not in replacement_ids]
            requested = shipment_lines(request_items, existing_rows, data)
            has_item_kp = bool(kp_by_key)
            fallback_total = _float_or_zero(offer.get("total_price"))
            fallback_line_total = fallback_total / len(request_items) if request_items and fallback_total > 0 else 0

            delivery_ids = []
            single_request = len(request_items) == 1
            for item in requested:
                kp = kp_by_key.get(line_key(item)) or {}
                planned_qty = float(item['quantity'])
                shipped_qty = float(item['shippedQuantity'])
                price_per_unit = _float_or_zero(kp.get("pricePerUnit")) if has_item_kp else 0
                line_total = _float_or_zero(kp.get("totalPrice")) if has_item_kp else 0
                if line_total <= 0 and price_per_unit > 0:
                    line_total = round(price_per_unit * planned_qty, 2)
                if line_total <= 0:
                    line_total = fallback_line_total if not single_request else fallback_total
                if price_per_unit <= 0 and planned_qty > 0 and line_total > 0:
                    price_per_unit = round(line_total / planned_qty, 6)
                shipped_line_total = round(price_per_unit * shipped_qty, 2) if price_per_unit > 0 else line_total
                vals = (
                    locked_company,
                    offer['request_id'], offer['supplier_id'], offer['supplier_name'] or '',
                    offer['project'] or '', _supply_work_package(item.get("workPackage") or offer.get('work_package')),
                    item.get("materialName") or '',
                    planned_qty, shipped_qty, item.get("unit") or offer.get("unit") or '',
                    price_per_unit, shipped_line_total,
                    data.get('waybillNumber') or '', data.get('waybillDate') or None,
                    data.get('vehicleNumber') or '', data.get('driverName') or '',
                    data.get('documentUrl') or '', data.get('photoUrl') or '', datetime.now()
                )
                contract_columns = ',contract_version_id,source_supplier_invoice_id' if bindings_enabled else ''
                contract_values = ',%s,%s' if bindings_enabled else ''
                contract_params = ((bound_contract['id'] if bound_contract else None,
                                    inv['id'] if bound_contract and inv else None) if bindings_enabled else ())
                cur.execute(f"""INSERT INTO supply_deliveries
                               (offer_id, company_id, request_id, supplier_id, supplier_name, project,
                                work_package, material_name, planned_quantity, shipped_quantity, unit,
                                price_per_unit, total_price, waybill_number, waybill_date,
                                vehicle_number, driver_name, document_url, photo_url, shipped_at, status{contract_columns})
                               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s{contract_values})
                               RETURNING id""",
                            (id,) + vals + ('В пути',) + contract_params)
                delivery_id = cur.fetchone()['id']
                delivery_ids.append(delivery_id)
            cur.execute("""INSERT INTO supplier_shipment_batches
                (offer_id, company_id, request_key, payload_hash, delivery_ids, created_by_user_id)
                VALUES (%s,%s,%s,%s,%s,%s)""",
                (id, offer['company_id'], request_key, payload_hash, delivery_ids, _current_user.get('id')))
            deps['_update_supply_flow_status_after_delivery'](cur, offer['request_id'], id)
            cur.execute(DELIVERY_SELECT + " WHERE d.id=ANY(%s) ORDER BY d.id", (delivery_ids,))
            rows = [dict(r) for r in cur.fetchall()]
            enrich_delivery_documents(cur, rows, strict=True)
            row = rows[0] if rows else None
            conn.commit()
            if len(rows) == 1:
                return row
            return {"ok": True, "count": len(rows), "deliveries": rows}
        except Exception:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()
