"""Routes moved verbatim from backend/main.py."""

from ..warehouse_history.clock import movement_timestamp
from ..warehouse_history.movements import has_project_column
import datetime as dt
import json
from typing import Optional

import psycopg2
import psycopg2.extras
from ..input_validation import internal_error
from fastapi import APIRouter, Depends, Header, HTTPException


from ..company_context.service import effective_company_actors


def receipt_quantities(receipt):
    """Allow physical receipt fields only, including nested lines from OCR."""
    visible = {k: receipt[k] for k in (
        "id", "number", "date", "supplierId", "supplierName", "acceptedBy", "location", "project",
        "status", "addedBy", "sourceType", "sourceId", "supplyDeliveryId", "supplyRequestId",
        "warehouseTarget", "selectedAction", "companyId", "historySupplierId",
    ) if k in receipt}
    visible["items"] = [
        {k: line[k] for k in ("id", "name", "materialName", "quantity", "documentQuantity", "shortage", "defective", "unit", "category", "workPackage",
                              "shortage", "defective", "receivedQuantity") if k in line}
        for line in receipt["items"] if isinstance(line, dict)
    ]
    if (receipt.get("sourceType") == "supply_delivery" and receipt.get("projectId")
            and len(visible["items"]) == 1 and len(receipt["items"]) == 1):
        line = receipt["items"][0]
        if line.get("outsideEstimate") is True and line.get("invoiceLineIndex") == 0:
            visible["projectId"] = receipt["projectId"]
            visible["items"][0].update(outsideEstimate=True, invoiceLineIndex=0)
    return visible


def register_warehouse_invoices_list_module(app, deps):
    PACKAGE_LIMIT_ROLES = deps["PACKAGE_LIMIT_ROLES"]
    _create_warehouse_invoice_record = deps["_create_warehouse_invoice_record"]
    _ensure_invoice_document_link_columns = deps["_ensure_invoice_document_link_columns"]
    _ensure_warehouse_invoice_accounting_columns = deps["_ensure_warehouse_invoice_accounting_columns"]
    _float_or_zero = deps["_float_or_zero"]
    _json_list_or_empty = deps["_json_list_or_empty"]
    _resolve_work_company_context = deps["_resolve_work_company_context"]
    can_see_warehouse_data = deps["can_see_warehouse_data"]
    company_id_scope_filter = deps["company_id_scope_filter"]
    get_current_user = deps["get_current_user"]
    get_db = deps["get_db"]
    user_package_names = deps["user_package_names"]
    user_project_names = deps["user_project_names"]
    warehouse_invoice_accounting_required = deps["warehouse_invoice_accounting_required"]
    router = APIRouter()
    from .receipt_order_header import register_receipt_order_header_routes
    register_receipt_order_header_routes(router, deps)

    @router.get("/warehouse-invoices")
    def get_warehouse_invoices(
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        if not can_see_warehouse_data(current_user):
            return []
        conn = get_db()
        cur = conn.cursor()
        _ensure_warehouse_invoice_accounting_columns(cur)
        _ensure_invoice_document_link_columns(cur)
        conn.commit()
        scope_cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            company_context = _resolve_work_company_context(
                scope_cur,
                current_user,
                None,
                "read",
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
            )
            company_filter_sql, company_filter_params = company_id_scope_filter(company_context, "company_id")
        except Exception:
            scope_cur.close()
            cur.close(); conn.close()
            raise
        scope_cur.close()
        actors = effective_company_actors(current_user, company_context)
        by_company = {a["companyId"]: a for a in actors}
        if len(actors) == 1:
            current_user = actors[0]
        # Older installations still serve receipts before the project ownership
        # migration. Never infer a persisted ID from a display name.
        project_column = "project_id" if has_project_column(cur, "warehouse_invoices") else "NULL::integer AS project_id"
        invoice_cols = (
            "id,number,date,supplier_id,supplier_name,accepted_by,location,project,vat,items,"
            "total_base,total_vat,total_with_vat,status,added_by,photo_url,source_type,source_id,"
            "supply_delivery_id,supply_request_id,photo_urls,pages_count,warehouse_target,selected_action,"
            "material_match_json,accounting_status,accounting_comment,accounting_updated_by,accounting_updated_at,"
            "paid_amount,paid_at,paid_by,supplier_invoice_id,company_id," + project_column
        )
        package_names = user_package_names(current_user) if current_user.get("role") in PACKAGE_LIMIT_ROLES else []
        if current_user.get("role") == "прораб":
            allowed_projects = user_project_names(current_user)
            if not allowed_projects:
                cur.close(); conn.close()
                return []
            cur.execute(f"SELECT {invoice_cols} FROM warehouse_invoices WHERE TRUE{company_filter_sql} AND (project = ANY(%s) OR location = ANY(%s)) ORDER BY id DESC", tuple(company_filter_params + [allowed_projects, allowed_projects]))
        elif current_user.get("role") in ("снабженец", "кладовщик"):
            allowed_projects = user_project_names(current_user)
            cur.execute(f"""SELECT {invoice_cols} FROM warehouse_invoices WHERE TRUE{company_filter_sql}
                            AND ((COALESCE(project,'')='' AND COALESCE(NULLIF(warehouse_target,''),'main')='main')
                                 OR project = ANY(%s)) ORDER BY id DESC""",
                        tuple(company_filter_params + [allowed_projects]))
        else:
            cur.execute(f"SELECT {invoice_cols} FROM warehouse_invoices WHERE TRUE{company_filter_sql} ORDER BY id DESC", company_filter_params)
        rows = cur.fetchall()
        try:
            from backend.features.supplier_payments.partial_receipt_runtime import receipt_settlement_context
        except ModuleNotFoundError:
            from features.supplier_payments.partial_receipt_runtime import receipt_settlement_context
        settlement_ids = receipt_settlement_context(cur, [row[0] for row in rows])
        from .receipt_history import history_suppliers
        try:
            history_ids = history_suppliers(cur, rows, settlement_ids, by_company, package_names)
        except Exception:
            cur.close()
            conn.close()
            raise
        from ..warehouse_receipts.main_returns import main_return_lines
        from ..warehouse_receipts.return_batches import stock_lines
        stock_returns = stock_lines(cur, rows, by_company, deps.get('main_warehouse_roles', ()))
        return_lines = main_return_lines(cur, rows, by_company, deps.get('main_warehouse_roles', ()))
        delivery_ids = [row[18] for row in rows if row[18]]
        document_parties_by_delivery = {}
        if delivery_ids:
            try:
                from backend.features.supplier_offers.delivery_document import load_delivery_document_projections
            except ModuleNotFoundError:
                from features.supplier_offers.delivery_document import load_delivery_document_projections
            document_cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
            try:
                document_parties_by_delivery = load_delivery_document_projections(
                    document_cur, delivery_ids, strict=False,
                )
            finally:
                document_cur.close()
        cur.close(); conn.close()
        result = []
        for r in rows:
            # Source identity is the stored JSON position, never the visible position
            # after package filtering or an index supplied in an uploaded item.
            items = [{**item, "invoiceLineIndex": index}
                     for index, item in enumerate(_json_list_or_empty(r[9]))]
            total_base = float(r[10] or 0)
            total_vat = float(r[11] or 0)
            total_with_vat = float(r[12] or 0)
            if package_names:
                filtered_items = []
                for item in items:
                    item_package = (item.get("workPackage") or item.get("work_package") or "Основная").strip() or "Основная"
                    if item_package in package_names:
                        filtered_items.append(item)
                if not filtered_items:
                    continue
                items = filtered_items
                total_base = sum(_float_or_zero(item.get("total") or item.get("totalBase") or 0) for item in items)
                if total_base <= 0:
                    total_base = sum(_float_or_zero(item.get("quantity") or 0) * _float_or_zero(item.get("price") or item.get("pricePerUnit") or 0) for item in items)
                total_vat = 0
                total_with_vat = total_base
            try:
                photo_urls = _json_list_or_empty(r[20])
            except Exception:
                photo_urls = []
            if not photo_urls and r[15]:
                photo_urls = [r[15]]
            material_match = _json_list_or_empty(r[24]) if len(r) > 24 else []
            invoice_result = {"id":r[0],"number":r[1],"date":str(r[2]) if r[2] else "","supplierId":r[3],"supplierName":r[4] or "","acceptedBy":r[5] or "","location":r[6] or "","project":r[7] or "","vat":r[8] or "Без НДС","items":items,"totalBase":total_base,"totalVat":total_vat,"totalWithVat":total_with_vat,"status":r[13] or "Принята","addedBy":r[14] or "","photoUrl":r[15] or "","photos":photo_urls,"pagesCount":r[21] or len(photo_urls) or 1,"sourceType":r[16] or "","sourceId":r[17],"supplyDeliveryId":r[18],"supplyRequestId":r[19],"warehouseTarget":(r[22] if len(r) > 22 else "") or ("object" if r[7] else "main"),"selectedAction":(r[23] if len(r) > 23 else "") or "","materialMatch":material_match,"accountingStatus":(r[25] if len(r) > 25 else "") or "","accountingComment":(r[26] if len(r) > 26 else "") or "","accountingUpdatedBy":(r[27] if len(r) > 27 else "") or "","accountingUpdatedAt":str(r[28]) if len(r) > 28 and r[28] else "","paidAmount":float(r[29] or 0) if len(r) > 29 else 0,"paidAt":(r[30] if len(r) > 30 else "") or "","paidBy":(r[31] if len(r) > 31 else "") or "","supplierInvoiceId":r[32] if len(r) > 32 else None,"companyId":r[33] if len(r) > 33 else None}
            invoice_result["projectId"] = r[34] if len(r) > 34 else None
            if r[18]:
                invoice_result["documentParties"] = document_parties_by_delivery.get(r[18])
            invoice_result["accountingRequired"] = warehouse_invoice_accounting_required(invoice_result)
            if r[0] in settlement_ids:
                invoice_result.update(settlement_ids[r[0]])
            if r[0] in history_ids:
                invoice_result["historySupplierId"] = history_ids[r[0]]
            actor = by_company.get(invoice_result["companyId"], current_user)
            if actor.get("role") in ("кладовщик", "прораб"):
                invoice_result = receipt_quantities(invoice_result)
                if actor.get("role") == "прораб":
                    # Retain the original server-assigned indices after package filtering.
                    for projected, source in zip(invoice_result["items"], items):
                        projected["invoiceLineIndex"] = source["invoiceLineIndex"]
            eligible = [dict(index=item["invoiceLineIndex"],name=item.get("name"),unit=item.get("unit"),
                             pending=return_lines[(r[33],r[0],item["invoiceLineIndex"])])
                        for item in items if (r[33],r[0],item["invoiceLineIndex"]) in return_lines]
            if eligible:
                invoice_result["mainReturnLines"] = eligible
            physical = [stock_returns[(r[33],r[0],item['invoiceLineIndex'])] for item in items
                        if (r[33],r[0],item['invoiceLineIndex']) in stock_returns]
            if physical:
                invoice_result['stockReturnLines'] = physical
            result.append(invoice_result)
        return result

    @router.post("/warehouse-invoices")
    def create_warehouse_invoice(
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(get_current_user),
    ):
        return _create_warehouse_invoice_record(
            data,
            _current_user,
            x_company_id=x_company_id,
            x_company_mode=x_company_mode,
            receipt_admission=True,
        )

    app.include_router(router)


def register_warehouse_invoices_accounting_module(app, deps):
    CLIENT_ACCOUNT_ROLES = deps["CLIENT_ACCOUNT_ROLES"]
    FINANCE_ROLES = deps["FINANCE_ROLES"]
    PLATFORM_STAFF_ROLES = deps["PLATFORM_STAFF_ROLES"]
    WAREHOUSE_INVOICE_ACCOUNTING_STATUSES = deps["WAREHOUSE_INVOICE_ACCOUNTING_STATUSES"]
    _ensure_invoice_document_link_columns = deps["_ensure_invoice_document_link_columns"]
    _ensure_warehouse_invoice_accounting_columns = deps["_ensure_warehouse_invoice_accounting_columns"]
    _float_or_zero = deps["_float_or_zero"]
    _json_list_or_empty = deps["_json_list_or_empty"]
    _linked_supplier_invoice_status_after_accounting = deps["_linked_supplier_invoice_status_after_accounting"]
    _lock_payment_document_writer = deps["_lock_payment_document_writer"]
    _payment_ledger_available = deps["_payment_ledger_available"]
    _positive_int_or_none = deps["_positive_int_or_none"]
    _remove_resolved_supplier_clarification = deps["_remove_resolved_supplier_clarification"]
    _require_unmanaged_payment_document = deps["_require_unmanaged_payment_document"]
    _resolve_or_create_document_supplier = deps["_resolve_or_create_document_supplier"]
    _resolve_or_create_linked_invoice_supplier = deps["_resolve_or_create_linked_invoice_supplier"]
    get_current_user = deps["get_current_user"]
    get_db = deps["get_db"]
    has_package_access = deps["has_package_access"]
    require_project_access = deps["require_project_access"]
    resolve_resource_company_actor = deps["resolve_resource_company_actor"]
    warehouse_invoice_accounting_required = deps["warehouse_invoice_accounting_required"]
    router = APIRouter()

    @router.put("/warehouse-invoices/{id}/accounting")
    def update_warehouse_invoice_accounting(
        id: int,
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            ledger_present = _payment_ledger_available(cur)
            if ledger_present:
                # 0017 requires an initialized finance schema. Runtime DDL here
                # would take table locks ahead of the engine's company lock.
                _lock_payment_document_writer(cur, 'warehouse', id)
            else:
                _ensure_warehouse_invoice_accounting_columns(cur)
                _ensure_invoice_document_link_columns(cur)
            cur.execute("""SELECT id, number, date, supplier_id, supplier_name, location, project, items,
                                  total_base, total_vat, total_with_vat, status, photo_url, photo_urls,
                                  accounting_status, accounting_comment, paid_amount, supplier_invoice_id,
                                  company_id, warehouse_target, selected_action
                           FROM warehouse_invoices WHERE id=%s FOR UPDATE""", (id,))
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Накладная не найдена")
            _company_context, actor = resolve_resource_company_actor(
                cur,
                _current_user,
                row.get("company_id"),
                "update",
                claimed_company_id=data.get("companyId") if "companyId" in data else data.get("company_id"),
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
                allowed_roles=FINANCE_ROLES,
                forbidden_detail="Роль в выбранной компании не позволяет менять бухгалтерский статус накладной",
                platform_staff_roles=PLATFORM_STAFF_ROLES,
                client_account_roles=CLIENT_ACCOUNT_ROLES,
            )
            _current_user = actor
            if row.get('selected_action') == 'supply_receipt_partial':
                raise HTTPException(409, 'Частичное поступление оплачивается по общему счёту поставщика')
            if not warehouse_invoice_accounting_required(row):
                raise HTTPException(
                    status_code=409,
                    detail="Приход на основной склад без поставщика не является документом к оплате",
                )
            if row.get("status") == "Аннулирована":
                raise HTTPException(status_code=409, detail="Аннулированную накладную нельзя отправить в оплату")

            warehouse_target = str(row.get("warehouse_target") or "").strip().lower()
            is_main_warehouse = (
                warehouse_target == "main"
                or (
                    not warehouse_target
                    and str(row.get("location") or "").strip() == "Основной склад"
                    and str(row.get("project") or "").strip() == "Основной склад"
                )
            )
            target_project = "" if is_main_warehouse else (row.get("project") or (row.get("location") if row.get("location") != "Основной склад" else ""))
            if target_project:
                require_project_access(_current_user, target_project)

            if ledger_present:
                proposed_link = data.get('supplierInvoiceId')
                if proposed_link is None:
                    proposed_link = data.get('supplier_invoice_id')
                _require_unmanaged_payment_document(cur, 'warehouse', id, proposed_link=proposed_link)

            supplier_payload_present = "supplierId" in data or "supplier_id" in data
            requested_supplier_id = None
            requested_supplier = None
            if supplier_payload_present:
                raw_supplier_id = data.get("supplierId")
                if raw_supplier_id is None:
                    raw_supplier_id = data.get("supplier_id")
                requested_supplier_id = _positive_int_or_none(raw_supplier_id)
                if not requested_supplier_id:
                    raise HTTPException(status_code=400, detail="Выберите существующую карточку поставщика")
                cur.execute("SELECT id,name FROM suppliers WHERE id=%s LIMIT 1", (requested_supplier_id,))
                requested_supplier = cur.fetchone()
                if not requested_supplier:
                    raise HTTPException(status_code=404, detail="Карточка поставщика не найдена")
                current_supplier_id = _positive_int_or_none(row.get("supplier_id"))
                if current_supplier_id and current_supplier_id != requested_supplier_id:
                    raise HTTPException(status_code=409, detail="У накладной уже указан другой поставщик")

            link_payload_present = "supplierInvoiceId" in data or "supplier_invoice_id" in data
            current_supplier_invoice_id = row.get("supplier_invoice_id")
            linked_supplier_invoice_id = current_supplier_invoice_id
            supplier_invoice_row = None
            if link_payload_present:
                raw_supplier_invoice_id = data.get("supplierInvoiceId")
                if raw_supplier_invoice_id is None:
                    raw_supplier_invoice_id = data.get("supplier_invoice_id")
                linked_supplier_invoice_id = int(raw_supplier_invoice_id or 0) or None
            if linked_supplier_invoice_id:
                cur.execute("""SELECT id, supplier_id, project_name, supplier_name, amount, paid_amount,
                                      status, warehouse_invoice_id, company_id
                               FROM supplier_invoices
                               WHERE id=%s AND COALESCE(status,'') <> 'Аннулирован'
                               FOR UPDATE""", (linked_supplier_invoice_id,))
                supplier_invoice_row = cur.fetchone()
                if not supplier_invoice_row:
                    raise HTTPException(status_code=404, detail="Счёт поставщика для связи не найден")
                if _positive_int_or_none(supplier_invoice_row.get("company_id")) != _positive_int_or_none(row.get("company_id")):
                    raise HTTPException(status_code=409, detail="Счёт поставщика относится к другой компании")
                supplier_project = (supplier_invoice_row.get("project_name") or "").strip()
                if supplier_project and target_project and supplier_project != target_project:
                    raise HTTPException(status_code=400, detail="Счёт поставщика относится к другому объекту")
                existing_warehouse_invoice_id = supplier_invoice_row.get("warehouse_invoice_id")
                if existing_warehouse_invoice_id and int(existing_warehouse_invoice_id) != int(id):
                    raise HTTPException(status_code=409, detail="Счёт поставщика уже связан с другой складской накладной")
                invoice_supplier_id = _positive_int_or_none(supplier_invoice_row.get("supplier_id"))
                if requested_supplier_id and invoice_supplier_id and invoice_supplier_id != requested_supplier_id:
                    raise HTTPException(status_code=409, detail="Счёт поставщика связан с другой карточкой поставщика")

            supplier_recognition_requested = isinstance(
                data.get("supplierRequisites") or data.get("supplier_requisites"),
                dict,
            )
            linked_supplier_resolution_requested = (
                data.get("resolveLinkedSupplier") is True
                or data.get("resolve_linked_supplier") is True
            )
            supplier_recognition_created = False
            supplier_needs_review = False
            existing_supplier_id = (
                requested_supplier_id
                or _positive_int_or_none(row.get("supplier_id"))
                or _positive_int_or_none((supplier_invoice_row or {}).get("supplier_id"))
            )
            if supplier_recognition_requested and not existing_supplier_id:
                requested_supplier = _resolve_or_create_document_supplier(
                    cur,
                    data,
                    fallback_name=row.get("supplier_name") or (supplier_invoice_row or {}).get("supplier_name") or "",
                    source_detail="Определено из накладной #" + str(id),
                )
                requested_supplier_id = _positive_int_or_none(requested_supplier.get("id"))
                supplier_recognition_created = bool(requested_supplier.get("created"))

            if linked_supplier_resolution_requested:
                requested_linked_status = str(
                    data.get("accountingStatus")
                    or data.get("accounting_status")
                    or data.get("status")
                    or ""
                ).strip()
                if requested_linked_status != "К оплате":
                    raise HTTPException(
                        status_code=400,
                        detail="Автоматическое определение поставщика доступно только при переводе в статус «К оплате»",
                    )
                if not supplier_invoice_row:
                    raise HTTPException(
                        status_code=409,
                        detail="Для автоматического определения поставщика нужен связанный счёт",
                    )
                if not existing_supplier_id and not requested_supplier_id:
                    requested_supplier = _resolve_or_create_linked_invoice_supplier(
                        cur,
                        supplier_invoice_row,
                        fallback_name=row.get("supplier_name") or "",
                        warehouse_invoice_id=id,
                    )
                    requested_supplier_id = _positive_int_or_none(requested_supplier.get("id"))
                    supplier_recognition_created = bool(requested_supplier.get("created"))
                    supplier_needs_review = bool(requested_supplier.get("needsReview"))

            requested_status = str(
                data.get("accountingStatus")
                or data.get("accounting_status")
                or data.get("status")
                or ""
            ).strip()
            if requested_status and requested_status not in WAREHOUSE_INVOICE_ACCOUNTING_STATUSES:
                raise HTTPException(status_code=400, detail="Недопустимый бухгалтерский статус накладной")

            current_photos = _json_list_or_empty(row.get("photo_urls"))
            first_existing_photo = str(row.get("photo_url") or "").strip()
            if first_existing_photo and first_existing_photo not in current_photos:
                current_photos.insert(0, first_existing_photo)

            incoming_photos = data.get("photos") or data.get("photoUrls") or data.get("photo_urls") or []
            if isinstance(incoming_photos, str):
                try:
                    incoming_photos = json.loads(incoming_photos)
                except Exception:
                    incoming_photos = [x.strip() for x in incoming_photos.split(",") if x.strip()]
            if not isinstance(incoming_photos, list):
                incoming_photos = []
            for photo_url in incoming_photos:
                photo_url = str(photo_url or "").strip()
                if photo_url and photo_url not in current_photos:
                    current_photos.append(photo_url)

            next_status = requested_status or str(row.get("accounting_status") or "").strip()
            if current_photos and next_status in ("", "Нет фото"):
                next_status = "На проверке"
            if not current_photos and not next_status:
                next_status = "Нет фото"
            resolved_supplier_id = (
                requested_supplier_id
                or _positive_int_or_none(row.get("supplier_id"))
                or _positive_int_or_none((supplier_invoice_row or {}).get("supplier_id"))
            )
            if next_status in ("К оплате", "Частично оплачена", "Оплачена") and not resolved_supplier_id:
                raise HTTPException(
                    status_code=409,
                    detail="Перед оплатой нужно определить поставщика: выберите существующий счёт поставщика или уточните реквизиты накладной",
                )
            if next_status in ("К оплате", "Частично оплачена", "Оплачена") and not current_photos:
                raise HTTPException(status_code=400, detail="Перед оплатой нужно прикрепить фото накладной")

            comment = data.get("accountingComment")
            if comment is None:
                comment = data.get("accounting_comment")
            if comment is None:
                comment = row.get("accounting_comment") or ""
            comment = str(comment or "").strip()
            if linked_supplier_resolution_requested and requested_supplier:
                comment = _remove_resolved_supplier_clarification(comment)
            if requested_supplier:
                selected_supplier_name = str(requested_supplier.get("name") or "").strip()
                original_supplier_name = str(row.get("supplier_name") or "").strip()
                if linked_supplier_resolution_requested:
                    audit_note = (
                        "Новый поставщик создан по связанному счёту: "
                        if supplier_recognition_created
                        else "Поставщик определён по связанному счёту: "
                    ) + selected_supplier_name
                    if supplier_needs_review:
                        audit_note += " (реквизиты требуют проверки)"
                elif supplier_recognition_requested:
                    audit_note = (
                        "Новый поставщик создан по реквизитам документа: "
                        if supplier_recognition_created
                        else "Поставщик определён по реквизитам документа: "
                    ) + selected_supplier_name
                else:
                    audit_note = "Поставщик выбран вручную: " + selected_supplier_name
                if original_supplier_name and original_supplier_name != selected_supplier_name:
                    audit_note += " (в накладной: " + original_supplier_name + ")"
                if audit_note not in comment:
                    comment = (comment + "\n" if comment else "") + audit_note

            paid_amount_before = _float_or_zero(row.get("paid_amount"))
            payment_amount = _float_or_zero(data.get("paymentAmount") or data.get("payment_amount"))
            payment_id = None
            payment_already_recorded = False
            paid_amount_after = paid_amount_before
            paid_at = str(data.get("paidAt") or data.get("paid_at") or dt.date.today().isoformat()).strip()
            actor_name = _current_user.get("name") or _current_user.get("email") or ""

            if payment_amount > 0:
                if not target_project:
                    raise HTTPException(status_code=400, detail="Для оплаты накладной нужна привязка к объекту")
                invoice_total = _float_or_zero(row.get("total_with_vat") or row.get("total_base"))
                items = _json_list_or_empty(row.get("items"))
                work_package = str(data.get("workPackage") or data.get("work_package") or "").strip()
                if not work_package and items:
                    first_item = items[0] if isinstance(items[0], dict) else {}
                    work_package = str(first_item.get("workPackage") or first_item.get("work_package") or "").strip()
                if not has_package_access(_current_user, work_package or "Основная"):
                    raise HTTPException(status_code=403, detail="Нет доступа к пакету платежа")
                note = "Оплата счёта по накладной " + str(row.get("supplier_name") or "").strip()
                if row.get("number"):
                    note += " №" + str(row.get("number"))
                if work_package:
                    note += " · " + work_package
                cur.execute("""SELECT id FROM project_payments
                               WHERE company_id=%s AND project_name=%s
                                 AND COALESCE(work_package,'')=%s AND amount=%s
                                 AND COALESCE(note,'')=%s AND date IS NOT DISTINCT FROM %s
                                 AND COALESCE(added_by,'')=%s
                               ORDER BY id DESC LIMIT 1""",
                            (row.get("company_id"), target_project, work_package,
                             payment_amount, note, paid_at, actor_name))
                existing_payment = cur.fetchone()
                if existing_payment:
                    payment_id = existing_payment["id"]
                    payment_already_recorded = True
                    paid_amount_after = max(paid_amount_before, payment_amount)
                else:
                    if invoice_total > 0:
                        remaining_to_pay = max(0, invoice_total - paid_amount_before)
                        if payment_amount > remaining_to_pay + 0.01:
                            raise HTTPException(status_code=400, detail=f"Оплата превышает долг по накладной. Остаток к оплате: {round(remaining_to_pay, 2)} ₽")
                    cur.execute("""INSERT INTO project_payments
                                      (company_id, project_name, work_package, amount, note, date, added_by)
                                   VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                                (row.get("company_id"), target_project, work_package,
                                 payment_amount, note, paid_at, actor_name))
                    payment_id = cur.fetchone()["id"]
                    paid_amount_after = round(paid_amount_before + payment_amount, 2)
                if invoice_total > 0 and paid_amount_after + 0.01 >= invoice_total:
                    next_status = "Оплачена"
                else:
                    next_status = "Частично оплачена"

            invoice_total = _float_or_zero(row.get("total_with_vat") or row.get("total_base"))
            if invoice_total > 0 and paid_amount_after + 0.01 >= invoice_total:
                next_status = "Оплачена"
                paid_amount_after = min(paid_amount_after, invoice_total)
            elif paid_amount_after > 0 and next_status in ("", "К оплате", "Частично оплачена", "Оплачена"):
                next_status = "Частично оплачена"

            cur.execute("""UPDATE warehouse_invoices
                           SET accounting_status=%s,
                               accounting_comment=%s,
                               accounting_updated_by=%s,
                               accounting_updated_at=NOW(),
                               photo_urls=%s,
                               photo_url=%s,
                               paid_amount=%s,
                               paid_at=CASE WHEN %s > 0 THEN %s ELSE paid_at END,
                               paid_by=CASE WHEN %s > 0 THEN %s ELSE paid_by END,
                               supplier_id=COALESCE(supplier_id,%s),
                               supplier_name=CASE WHEN %s IS NOT NULL THEN %s ELSE supplier_name END,
                               supplier_invoice_id=%s
                           WHERE id=%s""",
                        (
                            next_status,
                            comment,
                            actor_name,
                            json.dumps(current_photos, ensure_ascii=False),
                            current_photos[0] if current_photos else "",
                            paid_amount_after,
                            payment_amount,
                            paid_at,
                            payment_amount,
                            actor_name,
                            resolved_supplier_id,
                            requested_supplier_id,
                            (requested_supplier or {}).get("name") or (supplier_invoice_row or {}).get("supplier_name") or "",
                            linked_supplier_invoice_id,
                            id,
                        ))
            if current_supplier_invoice_id and current_supplier_invoice_id != linked_supplier_invoice_id:
                cur.execute("""UPDATE supplier_invoices
                               SET warehouse_invoice_id=NULL
                               WHERE id=%s AND warehouse_invoice_id=%s""", (current_supplier_invoice_id, id))
            if linked_supplier_invoice_id:
                supplier_sets = ["warehouse_invoice_id=%s"]
                supplier_vals = [id]
                linked_invoice_next_status = None
                if requested_supplier_id:
                    supplier_sets += ["supplier_id=%s", "supplier_name=%s"]
                    supplier_vals += [requested_supplier_id, (requested_supplier or {}).get("name") or ""]
                if payment_amount > 0:
                    supplier_amount = _float_or_zero(supplier_invoice_row.get("amount") if supplier_invoice_row else 0)
                    supplier_paid_before = _float_or_zero(supplier_invoice_row.get("paid_amount") if supplier_invoice_row else 0)
                    if payment_already_recorded:
                        supplier_paid_after = max(supplier_paid_before, min(supplier_amount or payment_amount, payment_amount))
                    else:
                        supplier_paid_after = supplier_paid_before + payment_amount
                    if supplier_amount > 0:
                        supplier_paid_after = min(supplier_paid_after, supplier_amount)
                    supplier_status = "Оплачен" if supplier_amount > 0 and supplier_paid_after + 0.01 >= supplier_amount else "Частично оплачен"
                    supplier_sets += ["paid_amount=%s", "status=%s", "paid_at=%s", "paid_by=%s", "paid_note=%s"]
                    supplier_vals += [
                        supplier_paid_after,
                        supplier_status,
                        paid_at,
                        actor_name,
                        "Оплата по складской накладной №" + str(row.get("number") or id),
                    ]
                else:
                    linked_invoice_next_status = _linked_supplier_invoice_status_after_accounting(
                        (supplier_invoice_row or {}).get("status"),
                        next_status,
                        resolved_automatically=linked_supplier_resolution_requested,
                    )
                if linked_invoice_next_status:
                    supplier_sets.append("status=%s")
                    supplier_vals.append(linked_invoice_next_status)
                supplier_vals.append(linked_supplier_invoice_id)
                cur.execute("UPDATE supplier_invoices SET " + ", ".join(supplier_sets) + " WHERE id=%s", supplier_vals)
            conn.commit()
            return {
                "ok": True,
                "accountingStatus": next_status,
                "photos": current_photos,
                "paidAmount": paid_amount_after,
                "paymentId": payment_id,
                "supplierId": resolved_supplier_id,
                "supplierName": (requested_supplier or {}).get("name") or (supplier_invoice_row or {}).get("supplier_name") or row.get("supplier_name") or "",
                "supplierCreated": supplier_recognition_created,
                "supplierNeedsReview": supplier_needs_review,
            }
        except Exception:
            conn.rollback()
            raise
        finally:
            cur.close(); conn.close()

    app.include_router(router)


def register_warehouse_invoices_delete_module(app, deps):
    CLIENT_ACCOUNT_ROLES = deps["CLIENT_ACCOUNT_ROLES"]
    LEADERSHIP_ROLES = deps["LEADERSHIP_ROLES"]
    PLATFORM_STAFF_ROLES = deps["PLATFORM_STAFF_ROLES"]
    _ensure_invoice_document_link_columns = deps["_ensure_invoice_document_link_columns"]
    _lock_payment_document_writer = deps["_lock_payment_document_writer"]
    _norm_base_unit = deps["_norm_base_unit"]
    _payment_ledger_available = deps["_payment_ledger_available"]
    _positive_int_or_none = deps["_positive_int_or_none"]
    _require_unmanaged_payment_document = deps["_require_unmanaged_payment_document"]
    _run_project_ai_control_safely = deps["_run_project_ai_control_safely"]
    _sql_norm_unit = deps["_sql_norm_unit"]
    get_current_user = deps["get_current_user"]
    get_db = deps["get_db"]
    require_project_or_warehouse_access = deps["require_project_or_warehouse_access"]
    resolve_resource_company_actor = deps["resolve_resource_company_actor"]
    router = APIRouter()

    @router.delete("/warehouse-invoices/{id}")
    def delete_warehouse_invoice(
        id: int,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(get_current_user),
    ):
        import json as j
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            # Authorize without a row lock, then acquire the common stock lock order.
            # The locked row below is authorized again in case its company changed.
            cur.execute('SELECT company_id FROM warehouse_invoices WHERE id=%s', (id,))
            initial = cur.fetchone()
            if not initial:
                raise HTTPException(status_code=404, detail="Накладная не найдена")
            resolve_resource_company_actor(
                cur, _current_user, initial.get('company_id'), 'delete',
                x_company_id=x_company_id, x_company_mode=x_company_mode,
                allowed_roles=(*LEADERSHIP_ROLES, "кладовщик", "снабженец"),
                forbidden_detail="Роль в выбранной компании не позволяет аннулировать складскую накладную",
                platform_staff_roles=PLATFORM_STAFF_ROLES, client_account_roles=CLIENT_ACCOUNT_ROLES,
            )
            # Release the preliminary receipt-table ACCESS SHARE lock before taking
            # stock locks: the legacy column helper below may need ACCESS EXCLUSIVE.
            # No writes have occurred; the locked row is authorized again below.
            conn.rollback()
            try:
                from backend.features.material_traceability.guards import lock_distribution_compatible_stock
            except ModuleNotFoundError:
                from features.material_traceability.guards import lock_distribution_compatible_stock
            lock_distribution_compatible_stock(cur)
            ledger_present = _payment_ledger_available(cur)
            if ledger_present:
                _lock_payment_document_writer(cur, 'warehouse', id)
            else:
                _ensure_invoice_document_link_columns(cur)
            cur.execute("""SELECT id, COALESCE(project,'') AS project, COALESCE(location,'') AS location,
                                  COALESCE(status,'') AS status, items, COALESCE(accepted_by,'') AS accepted_by,
                                  COALESCE(added_by,'') AS added_by, date, supply_delivery_id, supplier_invoice_id,
                                  company_id, COALESCE(warehouse_target,'') AS warehouse_target
                           FROM warehouse_invoices WHERE id=%s FOR UPDATE""", (id,))
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Накладная не найдена")
            _company_context, actor = resolve_resource_company_actor(
                cur,
                _current_user,
                row.get("company_id"),
                "delete",
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
                allowed_roles=(*LEADERSHIP_ROLES, "кладовщик", "снабженец"),
                forbidden_detail="Роль в выбранной компании не позволяет аннулировать складскую накладную",
                platform_staff_roles=PLATFORM_STAFF_ROLES,
                client_account_roles=CLIENT_ACCOUNT_ROLES,
            )
            _current_user = actor
            warehouse_target = str(row.get("warehouse_target") or "").strip().lower()
            is_main_warehouse = (
                warehouse_target == "main"
                or (
                    not warehouse_target
                    and str(row.get("location") or "").strip() == "Основной склад"
                    and str(row.get("project") or "").strip() == "Основной склад"
                )
            )
            target_project = "" if is_main_warehouse else (row.get("project") or (row.get("location") if row.get("location") != "Основной склад" else ""))
            if target_project:
                require_project_or_warehouse_access(_current_user, target_project)
            if ledger_present:
                _require_unmanaged_payment_document(cur, 'warehouse', id)
            if row.get("supply_delivery_id"):
                raise HTTPException(status_code=409, detail="Накладная создана при приёмке поставки. Исправляйте поставку/претензию, а не удаляйте накладную отдельно.")
            if row.get("status") == "Аннулирована":
                conn.rollback()
                return {"ok": True, "annulled": True, "alreadyAnnulled": True, "stockRowsRestored": 0}
            try:
                from backend.features.material_traceability.guards import close_receipt_lots_for_cancellation
            except ModuleNotFoundError:
                from features.material_traceability.guards import close_receipt_lots_for_cancellation
            close_receipt_lots_for_cancellation(cur, row.get('company_id'), id)
            warehouse_target = str(row.get("warehouse_target") or "").strip().lower()
            is_main_warehouse = (
                warehouse_target == "main"
                or (
                    not warehouse_target
                    and str(row.get("location") or "").strip() == "Основной склад"
                    and str(row.get("project") or "").strip() == "Основной склад"
                )
            )
            target_project = "" if is_main_warehouse else (row.get("project") or (row.get("location") if row.get("location") != "Основной склад" else ""))
            if target_project:
                require_project_or_warehouse_access(_current_user, target_project)
            if row.get("supplier_invoice_id"):
                cur.execute("SELECT company_id FROM supplier_invoices WHERE id=%s FOR UPDATE", (row.get("supplier_invoice_id"),))
                linked_supplier_invoice = cur.fetchone()
                if linked_supplier_invoice and _positive_int_or_none(linked_supplier_invoice.get("company_id")) != _positive_int_or_none(row.get("company_id")):
                    raise HTTPException(status_code=409, detail="Связанный счёт поставщика относится к другой компании")
            try:
                items_list = j.loads(row.get("items") or "[]") if isinstance(row.get("items"), str) else (row.get("items") or [])
            except Exception:
                items_list = []
            restored = 0
            actor_name = _current_user.get("name") or row.get("accepted_by") or row.get("added_by") or ""
            date_time = movement_timestamp()
            for it in items_list:
                name = (it.get("name") or "").strip()
                try:
                    qty = float(str(it.get("quantity") or 0).replace(" ", "").replace(",", "."))
                except Exception:
                    qty = 0
                if not name or qty <= 0:
                    continue
                unit = _norm_base_unit(it.get("unit") or "шт") or "шт"
                work_package = (it.get("workPackage") or it.get("work_package") or "").strip()
                if target_project:
                    cur.execute(f"""SELECT id, quantity FROM materials
                                   WHERE LOWER(name)=LOWER(%s)
                                     AND project=%s
                                     AND company_id=%s
                                     AND COALESCE(work_package,'')=%s
                                     AND {_sql_norm_unit('unit')}=%s
                                   ORDER BY id LIMIT 1 FOR UPDATE""", (name, target_project, row.get("company_id"), work_package, unit))
                    mat = cur.fetchone()
                    if not mat:
                        raise HTTPException(status_code=409, detail="Нельзя аннулировать накладную: материал «"+name+"» уже отсутствует на складе объекта")
                    if float(mat.get("quantity") or 0) < qty:
                        raise HTTPException(status_code=409, detail="Нельзя аннулировать накладную: по материалу «"+name+"» остаток меньше прихода. Сначала проверьте списания/перемещения.")
                    cur.execute("UPDATE materials SET quantity=COALESCE(quantity,0)-%s WHERE id=%s", (qty, mat["id"]))
                    history_project = target_project
                else:
                    cur.execute(f"""SELECT id, quantity FROM warehouse_main
                                   WHERE LOWER(name)=LOWER(%s)
                                     AND company_id=%s
                                     AND {_sql_norm_unit('unit')}=%s
                                   ORDER BY id LIMIT 1 FOR UPDATE""", (name, row.get("company_id"), unit))
                    mat = cur.fetchone()
                    if not mat:
                        raise HTTPException(status_code=409, detail="Нельзя аннулировать накладную: материал «"+name+"» уже отсутствует на основном складе")
                    if float(mat.get("quantity") or 0) < qty:
                        raise HTTPException(status_code=409, detail="Нельзя аннулировать накладную: по материалу «"+name+"» остаток меньше прихода. Сначала проверьте списания/перемещения.")
                    cur.execute("UPDATE warehouse_main SET quantity=COALESCE(quantity,0)-%s WHERE id=%s", (qty, mat["id"]))
                    history_project = "Основной склад"
                cur.execute("""INSERT INTO warehouse_history
                                  (company_id,material,type,quantity,unit,date,project,issued_by,work_package,date_time)
                               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                            (row.get("company_id"), name, "сторно прихода по накладной", qty, unit, row.get("date") or None, history_project, actor_name, work_package, date_time))
                restored += 1
            cur.execute("""UPDATE material_inspection_journal
                           SET status=%s, remarks=COALESCE(NULLIF(remarks,''),'') || %s
                           WHERE invoice_id=%s""",
                        ("Аннулирована", "\nНакладная аннулирована: приход сторнирован.", id))
            cur.execute("UPDATE cable_journal SET status=%s WHERE invoice_id=%s", ("Аннулирована", id))
            cur.execute("UPDATE warehouse_invoices SET status=%s WHERE id=%s", ("Аннулирована", id))
            if row.get("supplier_invoice_id"):
                cur.execute("""UPDATE supplier_invoices
                               SET warehouse_invoice_id=NULL
                               WHERE id=%s AND warehouse_invoice_id=%s AND company_id=%s""", (row.get("supplier_invoice_id"), id, row.get("company_id")))
            conn.commit()
            _run_project_ai_control_safely(target_project, "warehouse_invoice:annul", row["company_id"])
            return {"ok": True, "annulled": True, "stockRowsRestored": restored}
        except HTTPException:
            conn.rollback()
            raise
        except Exception as e:
            conn.rollback()
            raise HTTPException(status_code=500, detail=internal_error(e))
        finally:
            cur.close(); conn.close()

    app.include_router(router)
