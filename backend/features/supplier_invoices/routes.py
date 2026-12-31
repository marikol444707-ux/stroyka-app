"""Routes moved verbatim from backend/main.py."""

import os
from typing import Optional

import psycopg2
import psycopg2.extras
from ..input_validation import number
from ..supply_runtime_schema import schema_ready
from fastapi import APIRouter, Depends, Header, HTTPException, Query
from ..supplier_finance_scope import (
    company_invoice_approval_allowed,
    company_invoice_mutation_allowed,
)


# A single supplier invoice may cover several independently received shipments.
# Never attach the latest receipt for the entire request to every invoice.
_SUPPLIER_RECEIPTS = """
    LEFT JOIN LATERAL (
        SELECT array_agg(d.id ORDER BY d.id) AS ids
          FROM supply_deliveries d
         WHERE d.company_id = si.company_id AND d.supplier_id = si.supplier_id
           AND (si.request_id IS NULL OR d.request_id = si.request_id)
           AND (si.offer_id IS NULL OR d.offer_id = si.offer_id)
           AND (
                (to_jsonb(d)->>'source_supplier_invoice_id')::bigint = si.id
                OR (to_jsonb(d)->>'source_supplier_invoice_id' IS NULL
                    AND d.offer_id = si.offer_id
                    AND COALESCE(si.status,'') NOT IN ('Аннулирован','Черновик','')
                    AND NOT EXISTS (
                        SELECT 1 FROM supplier_invoices other
                         WHERE other.company_id = si.company_id AND other.offer_id = si.offer_id
                           AND other.supplier_id = si.supplier_id AND other.id <> si.id
                           AND COALESCE(other.status,'') NOT IN ('Аннулирован','Черновик','')
                    ))
           )
    ) shipments ON TRUE
    LEFT JOIN supply_deliveries sd ON cardinality(shipments.ids) = 1 AND sd.id = shipments.ids[1]
    LEFT JOIN LATERAL (
        SELECT CASE
                 WHEN count(*) = 0 THEN NULL
                 WHEN bool_and(lower(trim(COALESCE(to_jsonb(d)->>'delivery_warehouse_target',''))) IN ('main', 'основной склад'))
                   THEN 'main'
                 WHEN bool_and(lower(trim(COALESCE(to_jsonb(d)->>'delivery_warehouse_target',''))) IN ('object', 'склад объекта'))
                   THEN 'object'
                 ELSE NULL
               END AS target
          FROM supply_deliveries d
         WHERE d.id = ANY(shipments.ids)
    ) shipment_destination ON TRUE
    LEFT JOIN LATERAL (
        SELECT w.*, count(*) OVER () AS match_count FROM warehouse_invoices w
         WHERE w.company_id = si.company_id AND COALESCE(w.status,'Принята') <> 'Аннулирована'
           AND COALESCE(to_jsonb(w)->>'selected_action','') <> 'supply_receipt_partial'
           AND (w.supplier_id IS NULL OR w.supplier_id = si.supplier_id)
           AND (w.supplier_invoice_id IS NULL OR w.supplier_invoice_id = si.id)
           AND (w.supply_delivery_id IS NULL OR w.supply_delivery_id = ANY(shipments.ids))
           AND CASE WHEN si.warehouse_invoice_id IS NOT NULL THEN w.id = si.warehouse_invoice_id
                    ELSE w.supplier_invoice_id = si.id OR w.supply_delivery_id = sd.id END
    ) wi ON wi.match_count = 1
"""


def _ensure_delivery_link_fields(cur):
    if schema_ready(cur, {"warehouse_invoices": ("supply_delivery_id", "supply_request_id", "photo_urls")}):
        return
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS supply_delivery_id INT")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS supply_request_id INT")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS photo_urls TEXT")





def main_warehouse_approval_allowed(invoice, warehouse, payload, actor):
    """Allow finance approval of a Main Warehouse or unlinked no-object invoice."""
    return company_invoice_approval_allowed(invoice, warehouse, payload, actor)


def _load_invoice_warehouse_guard(cur, warehouse_invoice_id):
    if not warehouse_invoice_id:
        return None
    cur.execute("""SELECT id, company_id, supplier_id, supplier_invoice_id,
                          project, location, status,
                          to_jsonb(warehouse_invoices)->>'warehouse_target' AS warehouse_target,
                          to_jsonb(warehouse_invoices)->>'selected_action' AS selected_action
                   FROM warehouse_invoices
                   WHERE id=%s FOR SHARE""", (warehouse_invoice_id,))
    row = cur.fetchone()
    if not row:
        return None
    if isinstance(row, dict):
        return {
            "id": row["id"], "company_id": row["company_id"], "supplier_id": row["supplier_id"],
            "supplier_invoice_id": row["supplier_invoice_id"], "project": row["project"],
            "location": row["location"], "status": row["status"],
            "warehouse_target": row["warehouse_target"], "selected_action": row["selected_action"],
        }
    return {
        "id": row[0], "company_id": row[1], "supplier_id": row[2],
        "supplier_invoice_id": row[3], "project": row[4], "location": row[5],
        "status": row[6], "warehouse_target": row[7], "selected_action": row[8],
    }


def register_supplier_invoices_module(app, deps):
    CLIENT_ACCOUNT_ROLES = deps["CLIENT_ACCOUNT_ROLES"]
    FINANCE_ROLES = deps["FINANCE_ROLES"]
    PLATFORM_STAFF_ROLES = deps["PLATFORM_STAFF_ROLES"]
    _company_id_for_project_or_user = deps["_company_id_for_project_or_user"]
    _ensure_invoice_document_link_columns = deps["_ensure_invoice_document_link_columns"]
    _ensure_supply_runtime_columns = deps["_ensure_supply_runtime_columns"]
    _ensure_warehouse_invoice_accounting_columns = deps["_ensure_warehouse_invoice_accounting_columns"]
    _find_existing_supplier_invoice_duplicate = deps["_find_existing_supplier_invoice_duplicate"]
    _float_or_zero = deps["_float_or_zero"]
    _json_list_or_empty = deps["_json_list_or_empty"]
    _lock_legacy_supply_writer = deps["_lock_legacy_supply_writer"]
    _lock_payment_document_writer = deps["_lock_payment_document_writer"]
    _normalize_supplier_name_key = deps["_normalize_supplier_name_key"]
    _payment_ledger_available = deps["_payment_ledger_available"]
    _positive_int_or_none = deps["_positive_int_or_none"]
    _remember_supplier_alias = deps["_remember_supplier_alias"]
    _require_unmanaged_payment_document = deps["_require_unmanaged_payment_document"]
    _resolve_work_company_context = deps["_resolve_work_company_context"]
    _row_get = deps["_row_get"]
    _supplier_find_match = deps["_supplier_find_match"]
    _supplier_invoice_internal_visibility_filter = deps["_supplier_invoice_internal_visibility_filter"]
    _update_supplier_missing_fields = deps["_update_supplier_missing_fields"]
    current_supplier_access_ids = deps["current_supplier_access_ids"]
    current_supplier_ids = deps["current_supplier_ids"]
    effective_company_actors = deps["effective_company_actors"]
    get_current_user = deps["get_current_user"]
    get_db = deps["get_db"]
    has_package_access = deps["has_package_access"]
    limit_offset_sql = deps["limit_offset_sql"]
    log_audit = deps["log_audit"]
    require_project_access = deps["require_project_access"]
    require_row_project_access = deps["require_row_project_access"]
    resolve_resource_company_actor = deps["resolve_resource_company_actor"]
    supplier_invoice_visibility_filter = deps["supplier_invoice_visibility_filter"]
    supplier_offer_visibility_filter = deps["supplier_offer_visibility_filter"]
    visible_project_names = deps["visible_project_names"]
    warehouse_invoice_accounting_required = deps["warehouse_invoice_accounting_required"]
    router = APIRouter()

    @router.get("/supplier-invoices")
    def list_supplier_invoices(
        project_name: str = None,
        status: str = None,
        limit: Optional[int] = None,
        offset: int = 0,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        role = current_user.get("role")
        is_supplier = role == "поставщик"
        contract_requisites_enabled = (
            os.getenv("SUPPLIER_DEAL_PARTIES_ENABLED", "0") == "1"
            and os.getenv("SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED", "0") == "1"
            and os.getenv("SUPPLIER_CONTRACT_SNAPSHOTS_ENABLED", "0") == "1"
        )
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        internal_scope_sql = ""
        internal_scope_params = []
        if not is_supplier:
            try:
                company_context = _resolve_work_company_context(
                    cur,
                    current_user,
                    None,
                    "read",
                    x_company_id=x_company_id,
                    x_company_mode=x_company_mode,
                )
                actors = effective_company_actors(current_user, company_context)
                # Warehouse staff use the quantity-only receipts and delivery endpoints.
                # Filter before pagination, including actors in a mixed company context.
                internal_scope_sql, internal_scope_params = _supplier_invoice_internal_visibility_filter(
                    [a for a in actors if a.get("role") not in ("кладовщик", "прораб")],
                )
            except Exception:
                cur.close(); conn.close()
                raise
            if internal_scope_sql == "FALSE":
                cur.close(); conn.close()
                return []
        _ensure_invoice_document_link_columns(cur)
        _ensure_warehouse_invoice_accounting_columns(cur)
        _ensure_delivery_link_fields(cur)
        conn.commit()
        contract_cols = (
            ", si.contract_version_id, cv.snapshot_json AS contract_snapshot_json, "
            "cv.snapshot_hash AS contract_snapshot_hash"
            if contract_requisites_enabled else
            ", NULL::bigint AS contract_version_id, NULL::jsonb AS contract_snapshot_json, "
            "NULL::text AS contract_snapshot_hash"
        )
        # ``shipment_destination`` exists only in the supplier receipt join.
        # Keep the shared projection valid for internal users, whose join only
        # provides ``sd`` and ``wi``.
        delivery_target_sql = "shipment_destination.target" if is_supplier else "NULL"
        cols = """
            si.id, si.company_id, si.supplier_id, si.supplier_name, si.project_name, si.invoice_number,
            si.invoice_date, si.amount, si.vat_amount, si.description, si.file_url,
            si.photo_url, si.status, si.approved_by, si.approved_at, si.paid_at,
            si.paid_by, si.paid_note, si.created_at, si.paid_amount, si.offer_id,
            si.request_id, si.payment_terms, si.material_name, COALESCE(si.work_package,'') AS work_package,
            si.warehouse_invoice_id,
            wi.id AS linked_warehouse_invoice_id,
            wi.number AS warehouse_invoice_number,
            wi.date AS warehouse_invoice_date,
            wi.photo_url AS warehouse_invoice_photo_url,
            wi.photo_urls AS warehouse_invoice_photo_urls,
            wi.items AS warehouse_invoice_items,
            wi.status AS warehouse_invoice_status,
            wi.supplier_id AS warehouse_invoice_supplier_id,
            wi.supplier_name AS warehouse_invoice_supplier_name,
            wi.warehouse_target AS warehouse_invoice_target,
            wi.selected_action AS warehouse_invoice_selected_action,
            wi.location AS warehouse_invoice_location,
            wi.project AS warehouse_invoice_project_name,
            COALESCE(NULLIF(wi.project,''), NULLIF(wi.location,''), si.project_name) AS warehouse_invoice_project,
            sd.id AS delivery_id,
            sd.status AS delivery_status,
            sd.received_quantity AS delivery_received_quantity,
            sd.unit AS delivery_unit,
            sd.received_at AS delivery_received_at,
            sd.received_by AS delivery_received_by,
            sd.waybill_number AS delivery_waybill_number,
            sd.waybill_date AS delivery_waybill_date,
            sd.document_url AS delivery_document_url,
            sd.photo_url AS delivery_photo_url,
            COALESCE(
                """ + delivery_target_sql + """,
                to_jsonb(sd)->>'delivery_warehouse_target',
                NULLIF(wi.warehouse_target, ''),
                CASE WHEN COALESCE(sd.project, si.project_name) = 'Основной склад'
                     THEN 'main' ELSE 'object' END
            ) AS delivery_warehouse_target
        """ + contract_cols
        where, params = [], []
        if internal_scope_sql:
            where.append(internal_scope_sql)
            params.extend(internal_scope_params)
        if project_name:
            allowed_projects = visible_project_names(current_user) if is_supplier else None
            if is_supplier and allowed_projects is not None and project_name not in allowed_projects:
                cur.close(); conn.close()
                return []
            where.append("si.project_name=%s"); params.append(project_name)
        if status: where.append("si.status=%s"); params.append(status)
        if is_supplier:
            supplier_ids = current_supplier_access_ids(cur, current_user)
            if not supplier_ids:
                cur.close(); conn.close()
                return []
            supplier_scope_sql, supplier_scope_params = supplier_invoice_visibility_filter(
                supplier_ids,
                current_user.get("id"),
            )
            where.append(supplier_scope_sql[5:] if supplier_scope_sql.startswith(" AND ") else supplier_scope_sql)
            params.extend(supplier_scope_params)
        if is_supplier:
            cols += ", shipments.ids AS delivery_ids"
            receipt_joins = _SUPPLIER_RECEIPTS
        else:
            receipt_joins = """
              LEFT JOIN LATERAL (
                  SELECT d.*
                    FROM supply_deliveries d
                   WHERE d.company_id=si.company_id
                     AND (
                        (si.offer_id IS NOT NULL AND d.offer_id=si.offer_id)
                     OR (si.request_id IS NOT NULL AND d.request_id=si.request_id
                         AND (si.supplier_id IS NULL OR d.supplier_id=si.supplier_id))
                   )
                   ORDER BY CASE WHEN d.status IN ('Принято','Проблема') THEN 0 ELSE 1 END, d.id DESC
                   LIMIT 1
              ) sd ON TRUE
              LEFT JOIN LATERAL (
                  SELECT w.*
                    FROM warehouse_invoices w
                   WHERE COALESCE(w.status,'Принята') <> 'Аннулирована'
           AND COALESCE(to_jsonb(w)->>'selected_action','') <> 'supply_receipt_partial'
                     AND w.company_id=si.company_id
                     AND (
                        (si.warehouse_invoice_id IS NOT NULL AND w.id=si.warehouse_invoice_id)
                     OR (w.supplier_invoice_id IS NOT NULL AND w.supplier_invoice_id=si.id)
                     OR (sd.id IS NOT NULL AND w.supply_delivery_id=sd.id)
                     OR (si.request_id IS NOT NULL AND w.supply_request_id=si.request_id
                         AND (si.supplier_id IS NULL OR w.supplier_id IS NULL OR w.supplier_id=si.supplier_id))
                     )
                   ORDER BY
                     CASE
                       WHEN si.warehouse_invoice_id IS NOT NULL AND w.id=si.warehouse_invoice_id THEN 0
                       WHEN w.supplier_invoice_id=si.id THEN 1
                       WHEN sd.id IS NOT NULL AND w.supply_delivery_id=sd.id THEN 2
                       ELSE 3
                     END,
                     w.id DESC
                   LIMIT 1
              ) wi ON TRUE
            """
        q = f"""
            SELECT {cols}
              FROM supplier_invoices si
              {"LEFT JOIN supplier_contract_versions cv ON cv.id=si.contract_version_id AND cv.company_id=si.company_id AND (si.offer_id IS NULL OR cv.offer_id=si.offer_id)" if contract_requisites_enabled else ""}
              {receipt_joins}
        """
        if where: q += " WHERE " + " AND ".join(where)
        q += " ORDER BY si.id DESC"
        page_sql, page_params = limit_offset_sql(limit, offset)
        q += page_sql
        params += page_params
        cur.execute(q, params)
        rows = cur.fetchall()
        try:
            from backend.features.supplier_payments.obligation_registry import listed_fields, project_invoice_rows
        except ModuleNotFoundError:
            from features.supplier_payments.obligation_registry import listed_fields, project_invoice_rows
        projected = project_invoice_rows(cur, rows)
        cur.close(); conn.close()
        result = []
        for r in rows:
            payment_requisites = None
            if r.get("contract_version_id") is not None:
                try:
                    from backend.features.supplier_payments.invoice_requisites import invoice_requisites_projection
                except ModuleNotFoundError:
                    from features.supplier_payments.invoice_requisites import invoice_requisites_projection
                payment_requisites = invoice_requisites_projection(
                    snapshot=r.get("contract_snapshot_json"),
                    snapshot_hash=r.get("contract_snapshot_hash"),
                    contract_version_id=r.get("contract_version_id"),
                    company_id=r.get("company_id"),
                    supplier_id=r.get("supplier_id"),
                )
            warehouse_items = _json_list_or_empty(r.get("warehouse_invoice_items"))
            photo_urls = _json_list_or_empty(r.get("warehouse_invoice_photo_urls"))
            warehouse_photo_url = r.get("warehouse_invoice_photo_url") or (photo_urls[0] if photo_urls else "")
            warehouse_invoice_id = r.get("linked_warehouse_invoice_id")
            accounting_required = True
            if warehouse_invoice_id:
                accounting_required = warehouse_invoice_accounting_required({
                    "supplier_id": r.get("warehouse_invoice_supplier_id") or r.get("supplier_id"),
                    "supplier_name": r.get("warehouse_invoice_supplier_name") or r.get("supplier_name") or "",
                    "warehouse_target": r.get("warehouse_invoice_target") or "",
                    "selected_action": r.get("warehouse_invoice_selected_action") or "",
                    "location": r.get("warehouse_invoice_location") or "",
                    "project": r.get("warehouse_invoice_project_name") or "",
                })
            if not accounting_required:
                continue
            obligation = listed_fields(projected[(r.get("company_id"), r.get("id"))])
            result.append({
                "id": r.get("id"), "companyId": r.get("company_id"), "supplierId": r.get("supplier_id"), "supplierName": r.get("supplier_name") or "",
                "projectName": r.get("project_name") or "", "deliveryWarehouseTarget": r.get("delivery_warehouse_target") or "",
                "invoiceNumber": r.get("invoice_number") or "",
                "invoiceDate": str(r.get("invoice_date")) if r.get("invoice_date") else "",
                "amount": float(r.get("amount") or 0), "totalAmount": float(r.get("amount") or 0),
                **obligation,
                "vatAmount": float(r.get("vat_amount") or 0), "description": r.get("description") or "",
                "fileUrl": r.get("file_url") or "", "photoUrl": r.get("photo_url") or "",
                "status": r.get("status") or "На утверждении", "approvedBy": r.get("approved_by") or "",
                "approvedAt": str(r.get("approved_at")) if r.get("approved_at") else "",
                "paidAt": str(r.get("paid_at")) if r.get("paid_at") else "",
                "paidBy": r.get("paid_by") or "", "paidNote": r.get("paid_note") or "",
                "createdAt": str(r.get("created_at")) if r.get("created_at") else "",
                "paidAmount": obligation["paidAmount"],
                "offerId": r.get("offer_id"), "requestId": r.get("request_id"),
                "contractVersionId": r.get("contract_version_id"),
                "paymentRequisites": payment_requisites,
                "paymentTerms": r.get("payment_terms") or "", "materialName": r.get("material_name") or "",
                "workPackage": r.get("work_package") or "", "warehouseInvoiceId": warehouse_invoice_id,
                "accountingRequired": accounting_required,
                "warehouseInvoiceNumber": r.get("warehouse_invoice_number") or "",
                "warehouseInvoiceDate": str(r.get("warehouse_invoice_date")) if r.get("warehouse_invoice_date") else "",
                "warehouseInvoicePhotoUrl": warehouse_photo_url or "",
                "warehouseInvoicePhotoUrls": photo_urls,
                "warehouseInvoiceItems": warehouse_items,
                "warehouseInvoiceStatus": r.get("warehouse_invoice_status") or "",
                "warehouseInvoiceProject": r.get("warehouse_invoice_project") or "",
                **({"deliveryIds": [int(value) for value in (r.get("delivery_ids") or [])]} if is_supplier else {}),
                "deliveryId": r.get("delivery_id"),
                "deliveryStatus": r.get("delivery_status") or "",
                "receivedQuantity": float(r.get("delivery_received_quantity") or 0),
                "deliveryUnit": r.get("delivery_unit") or "",
                "receivedAt": str(r.get("delivery_received_at")) if r.get("delivery_received_at") else "",
                "receivedBy": r.get("delivery_received_by") or "",
                "waybillNumber": r.get("delivery_waybill_number") or "",
                "waybillDate": str(r.get("delivery_waybill_date")) if r.get("delivery_waybill_date") else "",
                "deliveryDocumentUrl": r.get("delivery_document_url") or "",
                "deliveryPhotoUrl": r.get("delivery_photo_url") or "",
            })
        return result

    @router.get("/supplier-invoices/contract-choices")
    def list_manual_invoice_contract_choices(
        supplierId: int = Query(..., gt=0),
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        try:
            from .manual_contracts import bindings_enabled, eligible_manual_invoice_contracts
        except ImportError:
            from backend.features.supplier_invoices.manual_contracts import (
                bindings_enabled, eligible_manual_invoice_contracts,
            )
        if current_user.get("role") == "поставщик":
            raise HTTPException(403, "Поставщик выставляет счёт только по доступному КП")
        if not bindings_enabled():
            raise HTTPException(404, "Привязка документов к версии договора ещё не включена")
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            claimed = None
            if isinstance(x_company_id, str) and x_company_id.strip().isdigit():
                claimed = int(x_company_id)
            company_id = claimed or _company_id_for_project_or_user(cur, "", current_user)
            if not _positive_int_or_none(company_id):
                raise HTTPException(409, "Компания счёта не определена")
            context, actor = resolve_resource_company_actor(
                cur, current_user, company_id, "create", claimed_company_id=claimed,
                x_company_id=x_company_id if isinstance(x_company_id, str) else None,
                x_company_mode=x_company_mode if isinstance(x_company_mode, str) else None,
                allowed_roles=FINANCE_ROLES, platform_staff_roles=PLATFORM_STAFF_ROLES,
                client_account_roles=CLIENT_ACCOUNT_ROLES,
                forbidden_detail="Роль в компании не позволяет создавать счёт")
            cur.execute('''SELECT s.id FROM company_supplier_links l
                JOIN suppliers s ON s.id=l.supplier_id
                JOIN companies c ON c.id=l.company_id AND c.platform_account_id=l.platform_account_id
                WHERE l.company_id=%s AND l.supplier_id=%s''', (company_id, supplierId))
            if not cur.fetchone():
                raise HTTPException(404, "Поставщик не найден в выбранной компании")
            items = eligible_manual_invoice_contracts(cur, company_id, supplierId)
            return {
                "companyId": company_id,
                "supplierId": supplierId,
                "items": [{
                    "id": item["id"],
                    "companyId": item["companyId"],
                    "supplierId": supplierId,
                    "number": item.get("number") or "",
                    "date": item.get("date") or "",
                    "version": item["version"],
                    "status": item["status"],
                    "sourceFileId": item["sourceFileId"],
                    "snapshot": item["snapshot"],
                } for item in items],
            }
        finally:
            cur.close()
            conn.close()

    @router.post("/supplier-invoices")
    def create_supplier_invoice(
        data: dict,
        _current_user: dict = Depends(get_current_user),
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
    ):
        # This legacy writer may enrich/relink existing documents: even "already
        # exists" is a mutation, not an immutable payment-operation replay.
        if _current_user.get("role") == "поставщик":
            raise HTTPException(409, "Выставьте счёт через утверждённое КП в кабинете поставщика")
        data = dict(data)
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            ledger_present = _payment_ledger_available(cur)
            if not ledger_present:
                _lock_legacy_supply_writer(cur)
                _ensure_invoice_document_link_columns(cur)
                _ensure_supply_runtime_columns(cur)
            cur.execute('SHOW transaction_isolation')
            if cur.fetchone()['transaction_isolation'] != 'read committed':
                raise HTTPException(409, 'Создание счёта требует новой транзакции')
            project_name = (data.get("projectName") or "").strip()
            invoice_work_package = (data.get("workPackage") or data.get("work_package") or "").strip()
            def source_id(camel, snake):
                values = []
                for key in (camel, snake):
                    value = data.get(key)
                    if value is None or value == '':
                        continue
                    if (isinstance(value, bool) or not isinstance(value, (int, str))
                            or not str(value).isascii() or not str(value).isdigit()
                            or len(str(value)) > 10 or not 0 < int(value) <= 2147483647):
                        raise HTTPException(422, 'Некорректная ссылка: ' + key)
                    values.append(int(value))
                if len(set(values)) > 1:
                    raise HTTPException(422, 'Ссылки документа не совпадают: ' + camel)
                return values[0] if values else None

            offer_id = source_id('offerId', 'offer_id')
            request_id = source_id('requestId', 'request_id')
            warehouse_invoice_id = source_id('warehouseInvoiceId', 'warehouse_invoice_id')
            claimed_company = data.get("companyId") if "companyId" in data else data.get("company_id")
            claimed_id = _positive_int_or_none(claimed_company)
            if claimed_company not in (None, "") and not claimed_id:
                raise HTTPException(400, 'companyId должен быть положительным целым числом')
            if project_name and not offer_id:
                raise HTTPException(400, 'Счёт по объекту создаётся только из утверждённого КП/заявки')

            # Discovery is read-only. Serialize the authoritative company BEFORE
            # user/membership, offer/request, invoice or warehouse row locks.
            source_owners = []
            for table, source_id in (('supplier_offers', offer_id), ('supply_requests', request_id),
                                     ('warehouse_invoices', warehouse_invoice_id)):
                if source_id:
                    cur.execute(f'SELECT company_id FROM {table} WHERE id=%s', (source_id,))
                    row = cur.fetchone()
                    if not row:
                        raise HTTPException(404, 'Исходный документ не найден')
                    if not _positive_int_or_none(row['company_id']):
                        raise HTTPException(409, 'Компания исходного документа требует сверки')
                    source_owners.append(row['company_id'])
            company_id = source_owners[0] if source_owners else (
                claimed_id or _company_id_for_project_or_user(cur, project_name, _current_user))
            if not _positive_int_or_none(company_id):
                raise HTTPException(409, "Компания счёта не определена")
            if any(owner != company_id for owner in source_owners) or (claimed_id and claimed_id != company_id):
                raise HTTPException(409, 'Компания исходных документов не совпадает с companyId')
            cur.execute('SELECT pg_advisory_xact_lock(%s,%s)', (1735289201, company_id))
            cur.execute('''SELECT id,name,email,role,company_id,platform_account_id,
                project_name,assigned_projects,assigned_packages,active
                FROM users WHERE id=%s AND active=TRUE FOR SHARE''', (_current_user.get('id'),))
            actor = cur.fetchone()
            if not actor:
                raise HTTPException(403, 'Пользователь отключён или не найден')
            actor = dict(actor)
            cur.execute('SELECT id,active FROM companies WHERE id=%s FOR SHARE', (company_id,))
            company = cur.fetchone()
            if not company or not company['active']:
                raise HTTPException(403, 'Компания недоступна')
            cur.execute('''SELECT id FROM user_company_roles WHERE user_id=%s AND company_id=%s
                ORDER BY id FOR SHARE''', (actor['id'], company_id))
            memberships = {row['id'] for row in cur.fetchall()}
            is_supplier = actor.get('role') == 'поставщик'
            if is_supplier:
                if not offer_id:
                    raise HTTPException(403, 'Поставщик выставляет счёт только по доступному КП')
            else:
                context, actor = resolve_resource_company_actor(
                    cur, actor, company_id, "create", claimed_company_id=claimed_company,
                    x_company_id=x_company_id if isinstance(x_company_id, str) else None,
                    x_company_mode=x_company_mode if isinstance(x_company_mode, str) else None,
                    allowed_roles=FINANCE_ROLES, platform_staff_roles=PLATFORM_STAFF_ROLES,
                    client_account_roles=CLIENT_ACCOUNT_ROLES,
                    forbidden_detail="Роль в компании не позволяет создавать счёт")
                if ledger_present and (context.get('source') != 'membership' or context.get('membershipId') not in memberships
                        or not context.get('active') or not context.get('companyActive') or context.get('readOnly')):
                    raise HTTPException(403, 'Требуется активное членство в компании')

            linked_offer = None
            if offer_id:
                cur.execute('LOCK TABLE supply_requests, supplier_offers IN ROW SHARE MODE')
                cur.execute('''SELECT o.*,r.company_id AS request_company_id,r.project,
                    COALESCE(r.work_package,'') AS work_package,r.material_name,s.name AS supplier_name
                    FROM supplier_offers o JOIN supply_requests r ON r.id=o.request_id
                    LEFT JOIN suppliers s ON s.id=o.supplier_id WHERE o.id=%s FOR UPDATE OF o,r''', (offer_id,))
                linked_offer = cur.fetchone()
                if (not linked_offer or linked_offer['company_id'] != company_id
                        or linked_offer['request_company_id'] != company_id or linked_offer['status'] != 'Утверждено'):
                    raise HTTPException(409, 'Утверждённое КП и компания заявки требуют сверки')
                if request_id and request_id != linked_offer['request_id']:
                    raise HTTPException(409, 'КП относится к другой заявке')
                request_id = linked_offer['request_id']
                if project_name and project_name != linked_offer['project']:
                    raise HTTPException(409, 'КП относится к другому объекту')
                project_name = linked_offer['project'] or ''
                if is_supplier:
                    cur.execute('SELECT id FROM supply_request_recipients WHERE request_id=%s ORDER BY id FOR SHARE',
                                (request_id,))
                    cur.fetchall()
                    visibility, params = supplier_offer_visibility_filter(current_supplier_ids(cur, actor), actor['id'])
                    cur.execute('SELECT id FROM supplier_offers WHERE id=%s' + visibility, [offer_id] + params)
                    if not cur.fetchone():
                        raise HTTPException(403, 'Нет доступа к КП для выставления счёта')
                elif data.get('supplierId') and int(data['supplierId']) != linked_offer['supplier_id']:
                    raise HTTPException(409, 'Поставщик счёта не совпадает с поставщиком КП')
                offer_package = linked_offer['work_package']
                if invoice_work_package and offer_package and invoice_work_package != offer_package:
                    raise HTTPException(409, 'Раздел счёта не совпадает с разделом КП')
                invoice_work_package = invoice_work_package or offer_package
                offer_total = _float_or_zero(linked_offer['total_price'])
                amount = _float_or_zero(data.get('amount', offer_total))
                if offer_total > 0 and amount > offer_total + max(1, offer_total * .02):
                    raise HTTPException(400, 'Сумма счёта больше суммы утверждённого КП')
                data.update(supplierId=linked_offer['supplier_id'], supplierName=linked_offer['supplier_name'],
                            amount=amount if amount > 0 else offer_total)
                if not data.get('description'):
                    data['description'] = 'Материал: ' + (linked_offer['material_name'] or '')
            elif request_id:
                cur.execute('SELECT company_id,project FROM supply_requests WHERE id=%s FOR UPDATE', (request_id,))
                request = cur.fetchone()
                if not request or request['company_id'] != company_id:
                    raise HTTPException(409, 'Компания заявки изменилась')
                if request['project']:
                    raise HTTPException(400, 'Счёт по объекту создаётся только из утверждённого КП')
            if project_name and not is_supplier:
                require_project_access(actor, project_name)
                if not has_package_access(actor, invoice_work_package or 'Основная'):
                    raise HTTPException(403, 'Нет доступа к пакету счёта')
            bindings_requested = os.getenv('SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED', '0') == '1'
            if offer_id and (bindings_requested or 'contractVersionId' in data):
                # The offer module owns contract selection and its prerequisite
                # flags. Never downgrade a binding request into an unbound invoice.
                raise HTTPException(409, 'Для счёта по КП используйте /supplier-offers/'
                                    + str(offer_id) + '/create-invoice с проверенной версией договора')
            data['requestId'] = request_id

            if not warehouse_invoice_id and request_id:
                cur.execute('''SELECT id FROM warehouse_invoices WHERE supply_request_id=%s
                    AND COALESCE(to_jsonb(warehouse_invoices)->>'selected_action','') <> 'supply_receipt_partial'
                    AND COALESCE(status,'') <> 'Аннулирована' ORDER BY id DESC LIMIT 1''', (request_id,))
                warehouse_invoice_id = _row_get(cur.fetchone(), 'id', 0)

            def lock_warehouse(document_id):
                cur.execute('SELECT * FROM warehouse_invoices WHERE id=%s FOR UPDATE', (document_id,))
                row = cur.fetchone()
                if (not row or row['company_id'] != company_id or row['status'] == 'Аннулирована'
                        or (request_id and row.get('supply_request_id') not in (None, request_id))):
                    raise HTTPException(409, 'Складская накладная и компания требуют сверки')
                if row.get('selected_action') == 'supply_receipt_partial':
                    raise HTTPException(409, 'Частичное поступление уже относится к счёту поставщика')
                # location is a warehouse display label, not an object identity.
                warehouse_project = row.get('project') or ''
                if warehouse_project and (not linked_offer or warehouse_project != project_name):
                    raise HTTPException(409, 'Для объектной накладной требуется утверждённое КП того же объекта')
                if row.get('warehouse_target') == 'object' and not warehouse_project:
                    raise HTTPException(409, 'Объект складской накладной требует сверки')
                if project_name and warehouse_project != project_name:
                    raise HTTPException(409, 'Складская накладная относится к другому объекту')
                if ledger_present:
                    _require_unmanaged_payment_document(cur, 'warehouse', document_id)
                return row

            warehouse = lock_warehouse(warehouse_invoice_id) if warehouse_invoice_id else None
            existing_id = None
            if offer_id:
                cur.execute('''SELECT id FROM supplier_invoices WHERE offer_id=%s
                    AND COALESCE(status,'') <> 'Аннулирован' ORDER BY id DESC LIMIT 1''', (offer_id,))
                existing_id = _row_get(cur.fetchone(), 'id', 0)
            if warehouse and warehouse['supplier_invoice_id']:
                if existing_id and existing_id != warehouse['supplier_invoice_id']:
                    raise HTTPException(409, 'Складская накладная связана с другим счётом')
                existing_id = warehouse['supplier_invoice_id']
            supplier_payload = {**data, 'supplierName': data.get('supplierName') or data.get('supplier') or '',
                                'supplier': data.get('supplier') or data.get('supplierName') or ''}
            matched_supplier = _supplier_find_match(cur, supplier_payload)
            if matched_supplier:
                if linked_offer and matched_supplier['id'] != linked_offer['supplier_id']:
                    raise HTTPException(409, 'Поставщик КП требует сверки')
                data['supplierId'] = matched_supplier['id']
                data['supplierName'] = matched_supplier['name'] or data.get('supplierName') or ''
            duplicate = None
            if not existing_id:
                duplicate = _find_existing_supplier_invoice_duplicate(
                    cur, company_id=company_id, invoice_number=data.get('invoiceNumber', ''),
                    invoice_date=data.get('invoiceDate') or None, project_name=project_name,
                    supplier_id=data.get('supplierId'), supplier_name=data.get('supplierName', ''),
                    amount=data.get('amount', 0), warehouse_invoice_id=warehouse_invoice_id,
                    request_id=request_id, offer_id=offer_id)
                existing_id = duplicate.get('id') if duplicate else None
            if existing_id:
                cur.execute('SELECT * FROM supplier_invoices WHERE id=%s FOR UPDATE', (existing_id,))
                existing = cur.fetchone()
                if (not existing or existing['company_id'] != company_id or existing['status'] == 'Аннулирован'
                        or (offer_id and existing.get('offer_id') not in (None, offer_id))
                        or (request_id and existing.get('request_id') not in (None, request_id))
                        or (existing.get('project_name') or '') != project_name):
                    raise HTTPException(409, 'Исходный счёт и компания требуют сверки')
                if existing.get('offer_id') and (bindings_requested or existing.get('contract_version_id') is not None):
                    raise HTTPException(409, 'Для счёта по КП используйте /supplier-offers/'
                                        + str(existing['offer_id']) + '/create-invoice')
                if (not _positive_int_or_none(data.get('supplierId'))
                        or existing.get('supplier_id') != int(data['supplierId'])):
                    raise HTTPException(409, 'Поставщик исходного счёта не совпадает с поставщиком операции')
                linked_id = existing['warehouse_invoice_id']
                if linked_id:
                    if warehouse_invoice_id and linked_id != warehouse_invoice_id:
                        raise HTTPException(409, 'Счёт связан с другой накладной')
                    warehouse_invoice_id = linked_id
                    warehouse = lock_warehouse(linked_id)
                    if warehouse['supplier_invoice_id'] != existing_id:
                        raise HTTPException(409, 'Нарушена взаимная связь счёта и накладной')
                elif warehouse and warehouse['supplier_invoice_id']:
                    raise HTTPException(409, 'Нарушена взаимная связь счёта и накладной')
                cur.execute('''SELECT id FROM warehouse_invoices WHERE supplier_invoice_id=%s
                    AND id IS DISTINCT FROM %s ORDER BY id''', (existing_id, linked_id))
                if cur.fetchone():
                    raise HTTPException(409, 'Обратная связь счёта требует сверки')
                if ledger_present:
                    _require_unmanaged_payment_document(cur, 'invoice', existing_id, proposed_link=warehouse_invoice_id)
            if warehouse_invoice_id:
                if (not _positive_int_or_none(data.get('supplierId'))
                        or warehouse.get('supplier_id') != int(data['supplierId'])):
                    raise HTTPException(409, 'Поставщик складской накладной не совпадает с поставщиком счёта')
                cur.execute('''SELECT id FROM supplier_invoices WHERE warehouse_invoice_id=%s
                    AND id IS DISTINCT FROM %s ORDER BY id''', (warehouse_invoice_id, existing_id))
                if cur.fetchone():
                    raise HTTPException(409, 'Накладная связана с другим счётом')

            # No enrichment or document writes until every selected/reused link
            # has passed current ownership, lifecycle and payment-ledger checks.
            bound_contract = None
            invoice_amount = number(data.get('amount', 0), 'Сумма', minimum=0)
            if not offer_id:
                try:
                    from .manual_contracts import (
                        bindings_enabled, contract_column_ready, select_manual_invoice_contract,
                    )
                except ImportError:
                    from backend.features.supplier_invoices.manual_contracts import (
                        bindings_enabled, contract_column_ready, select_manual_invoice_contract,
                    )
                if bindings_enabled() or 'contractVersionId' in data:
                    if not contract_column_ready(cur):
                        raise HTTPException(409, 'Привязка документов к версии договора ещё не включена')
                    bound_contract = select_manual_invoice_contract(
                        cur, company_id, data.get('supplierId'), data, invoice_amount)
            elif 'contractVersionId' in data:
                raise HTTPException(409, 'Счёт с договором создаётся через /supplier-offers/{id}/create-invoice')
            if matched_supplier:
                _update_supplier_missing_fields(cur, matched_supplier['id'], supplier_payload)
                _remember_supplier_alias(cur, matched_supplier['id'], supplier_payload, source='supplier_invoice')
            if existing_id:
                if bound_contract:
                    cur.execute('''SELECT to_jsonb(supplier_invoices)->>'contract_version_id' AS saved
                        FROM supplier_invoices WHERE id=%s''', (existing_id,))
                    saved = (cur.fetchone() or {}).get('saved')
                    if saved != str(bound_contract['id']):
                        raise HTTPException(409, 'Найденный счёт связан с другой версией договора или не имеет привязки')
                cur.execute('''UPDATE supplier_invoices SET offer_id=COALESCE(offer_id,%s),
                    request_id=COALESCE(request_id,%s),supplier_id=COALESCE(supplier_id,%s),
                    supplier_name=COALESCE(NULLIF(supplier_name,''),%s),
                    work_package=COALESCE(NULLIF(work_package,''),%s),
                    warehouse_invoice_id=COALESCE(warehouse_invoice_id,%s) WHERE id=%s''',
                    (offer_id, request_id, data.get('supplierId'), data.get('supplierName', ''),
                     invoice_work_package, warehouse_invoice_id, existing_id))
                result = dict(id=existing_id, ok=True, alreadyExists=True)
                if duplicate:
                    result['duplicateDocument'] = True
            else:
                payment_terms = (
                    (bound_contract.get('snapshot') or {}).get('paymentTerms') or ''
                    if bound_contract else (linked_offer.get('payment_terms') if linked_offer else '')
                )
                if bound_contract:
                    cur.execute('''INSERT INTO supplier_invoices
                        (company_id,supplier_id,supplier_name,project_name,invoice_number,invoice_date,amount,
                         vat_amount,description,file_url,photo_url,status,offer_id,request_id,payment_terms,
                         material_name,work_package,warehouse_invoice_id,contract_version_id)
                        VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id''',
                        (company_id,data.get('supplierId'),data.get('supplierName',''),project_name,
                         data.get('invoiceNumber',''),data.get('invoiceDate') or None,invoice_amount,
                         number(data.get('vatAmount',0), 'НДС', minimum=0),data.get('description',''),data.get('fileUrl',''),
                         data.get('photoUrl',''),data.get('status','На утверждении'),offer_id,request_id,
                         payment_terms,
                         linked_offer.get('material_name') if linked_offer else data.get('materialName',''),
                         invoice_work_package,warehouse_invoice_id,bound_contract['id']))
                else:
                    cur.execute('''INSERT INTO supplier_invoices
                        (company_id,supplier_id,supplier_name,project_name,invoice_number,invoice_date,amount,
                         vat_amount,description,file_url,photo_url,status,offer_id,request_id,payment_terms,
                         material_name,work_package,warehouse_invoice_id)
                        VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id''',
                        (company_id,data.get('supplierId'),data.get('supplierName',''),project_name,
                         data.get('invoiceNumber',''),data.get('invoiceDate') or None,invoice_amount,
                         number(data.get('vatAmount',0), 'НДС', minimum=0),data.get('description',''),data.get('fileUrl',''),
                         data.get('photoUrl',''),data.get('status','На утверждении'),offer_id,request_id,
                         payment_terms,
                         linked_offer.get('material_name') if linked_offer else data.get('materialName',''),
                         invoice_work_package,warehouse_invoice_id))
                result = dict(id=cur.fetchone()['id'], ok=True)
                if bound_contract:
                    result['contractVersionId'] = bound_contract['id']
            if warehouse_invoice_id:
                cur.execute('UPDATE warehouse_invoices SET supplier_invoice_id=%s WHERE id=%s',
                            (result['id'], warehouse_invoice_id))
            conn.commit()
            return result
        except Exception:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    @router.put("/supplier-invoices/{id}")
    def update_supplier_invoice(
        id: int,
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor()
        try:
            ledger_present = _payment_ledger_available(cur)
            if ledger_present:
                _lock_payment_document_writer(cur, 'invoice', id)
            else:
                _ensure_invoice_document_link_columns(cur)
                conn.commit()
            cur.execute("""SELECT si.amount, si.paid_amount, si.work_package, si.offer_id, o.total_price, COALESCE(r.work_package,''),
                                  COALESCE(si.payment_terms, o.payment_terms, ''), si.warehouse_invoice_id,
                                  si.project_name, si.supplier_name, si.company_id,
                                  si.supplier_id
                           FROM supplier_invoices si
                           LEFT JOIN supplier_offers o ON o.id=si.offer_id
                           LEFT JOIN supply_requests r ON r.id=o.request_id
                           WHERE si.id=%s""", (id,))
            invoice_guard = cur.fetchone()
            if not invoice_guard:
                cur.close(); conn.close()
                raise HTTPException(status_code=404, detail="Счёт не найден")
            supplier_company_id = _positive_int_or_none(invoice_guard[10])
            _company_context, actor = resolve_resource_company_actor(
                cur,
                _current_user,
                supplier_company_id,
                "update",
                claimed_company_id=(
                    data.get("companyId")
                    if "companyId" in data
                    else data.get("company_id")
                ),
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
                allowed_roles=FINANCE_ROLES,
                forbidden_detail="Роль в выбранной компании не позволяет изменять счёт поставщика",
                platform_staff_roles=PLATFORM_STAFF_ROLES,
                client_account_roles=CLIENT_ACCOUNT_ROLES,
            )
            _current_user = actor
            allow_company_invoice_approval = False
            if not (invoice_guard[8] or "").strip():
                warehouse_guard = _load_invoice_warehouse_guard(cur, invoice_guard[7])
                invoice_guard_dict = {
                    "id": id, "company_id": invoice_guard[10],
                    "supplier_id": invoice_guard[11],
                    "warehouse_invoice_id": invoice_guard[7],
                    "project_name": invoice_guard[8],
                }
                allow_company_invoice_approval = main_warehouse_approval_allowed(
                    invoice_guard_dict, warehouse_guard, data, _current_user,
                )
            if not allow_company_invoice_approval:
                require_row_project_access(cur, "supplier_invoices", id, _current_user, "project_name")
            if ledger_present:
                proposed_link = data.get('warehouseInvoiceId')
                if proposed_link is None:
                    proposed_link = data.get('warehouse_invoice_id')
                _require_unmanaged_payment_document(cur, 'invoice', id, proposed_link=proposed_link)
            current_amount = _float_or_zero(invoice_guard[0])
            current_paid = _float_or_zero(invoice_guard[1])
            offer_id = invoice_guard[3]
            offer_total = _float_or_zero(invoice_guard[4])
            offer_package = invoice_guard[5] or ""
            payment_terms = str(invoice_guard[6] or "").lower()
            current_warehouse_invoice_id = invoice_guard[7]
            supplier_project_name = invoice_guard[8] or ""
            supplier_name = invoice_guard[9] or ""
            supplier_supplier_id = _positive_int_or_none(invoice_guard[11])
            next_amount = _float_or_zero(data.get("amount", current_amount))
            next_paid = _float_or_zero(data.get("paidAmount", current_paid))
            try:
                try:
                    from backend.features.supplier_deal_parties.payment_schedule import invoice_advance_amount, schedule_paid_amount
                except ModuleNotFoundError:
                    from features.supplier_deal_parties.payment_schedule import invoice_advance_amount, schedule_paid_amount
                scheduled_advance = invoice_advance_amount(cur, id, supplier_company_id, next_amount)
            except ValueError:
                cur.close(); conn.close()
                raise HTTPException(409, 'Сохранённый график оплаты требует проверки')
            try:
                scheduled_paid = schedule_paid_amount(data.get('paidAmount', current_paid)) if scheduled_advance is not None else None
            except ValueError:
                cur.close(); conn.close()
                raise HTTPException(422, 'Сумма оплаты должна быть неотрицательной и точной до копейки')
            try:
                try:
                    from backend.features.supplier_access.fulfilment import invoice_payment_status
                except ModuleNotFoundError:
                    from features.supplier_access.fulfilment import invoice_payment_status
                normalized_status = invoice_payment_status(data.get('status'), next_amount, next_paid)
                if 'status' in data:
                    data = {**data, 'status': normalized_status}
                if data.get('status') == 'Аннулирован':
                    try:
                        from backend.features.supplier_payments.obligation_registry import invoice_obligation, require_voidable
                    except ModuleNotFoundError:
                        from features.supplier_payments.obligation_registry import invoice_obligation, require_voidable
                    with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as obligation_cur:
                        require_voidable(invoice_obligation(obligation_cur, supplier_company_id, id))
            except Exception:
                cur.close(); conn.close()
                raise
            next_package = (data.get("workPackage") if "workPackage" in data else invoice_guard[2]) or ""
            link_payload_present = "warehouseInvoiceId" in data or "warehouse_invoice_id" in data
            automatic_exception_repair = data.get("accountingExceptionRepair") is True
            next_warehouse_invoice_id = current_warehouse_invoice_id
            if link_payload_present:
                raw_warehouse_invoice_id = data.get("warehouseInvoiceId")
                if raw_warehouse_invoice_id is None:
                    raw_warehouse_invoice_id = data.get("warehouse_invoice_id")
                next_warehouse_invoice_id = int(raw_warehouse_invoice_id or 0) or None
            if next_warehouse_invoice_id:
                cur.execute("""SELECT id, project, location, supplier_invoice_id, status,
                                      company_id, supplier_id, supplier_name,
                                      total_with_vat, total_base, to_jsonb(warehouse_invoices)->>'selected_action' AS selected_action
                               FROM warehouse_invoices
                               WHERE id=%s FOR UPDATE""", (next_warehouse_invoice_id,))
                warehouse_invoice_row = cur.fetchone()
                if not warehouse_invoice_row:
                    cur.close(); conn.close()
                    raise HTTPException(status_code=404, detail="Складская накладная для связи не найдена")
                if (_row_get(warehouse_invoice_row, "status", 4, "") or "") == "Аннулирована":
                    cur.close(); conn.close()
                    raise HTTPException(status_code=409, detail="Аннулированную накладную нельзя связать со счётом")
                if _row_get(warehouse_invoice_row, 'selected_action', 10, '') == 'supply_receipt_partial':
                    raise HTTPException(409, 'Частичное поступление нельзя связать как полную накладную')
                warehouse_company_id = _positive_int_or_none(
                    _row_get(warehouse_invoice_row, "company_id", 5),
                )
                if warehouse_company_id != supplier_company_id:
                    cur.close(); conn.close()
                    raise HTTPException(status_code=409, detail="Складская накладная относится к другой компании")
                warehouse_project = (_row_get(warehouse_invoice_row, "project", 1, "") or _row_get(warehouse_invoice_row, "location", 2, "") or "").strip()
                existing_supplier_invoice_id = _row_get(warehouse_invoice_row, "supplier_invoice_id", 3)
                if supplier_project_name and warehouse_project and warehouse_project != supplier_project_name:
                    cur.close(); conn.close()
                    raise HTTPException(status_code=400, detail="Складская накладная относится к другому объекту")
                if existing_supplier_invoice_id and int(existing_supplier_invoice_id) != int(id):
                    cur.close(); conn.close()
                    raise HTTPException(status_code=409, detail="Складская накладная уже связана с другим счётом поставщика")
                if automatic_exception_repair:
                    current_link_id = _positive_int_or_none(current_warehouse_invoice_id)
                    if current_link_id and current_link_id != next_warehouse_invoice_id:
                        cur.execute(
                            "SELECT id FROM warehouse_invoices WHERE id=%s LIMIT 1",
                            (current_link_id,),
                        )
                        if cur.fetchone():
                            cur.close(); conn.close()
                            raise HTTPException(
                                status_code=409,
                                detail="Текущая связь существует и требует ручной проверки",
                            )
                    warehouse_supplier_id = _positive_int_or_none(
                        _row_get(warehouse_invoice_row, "supplier_id", 6),
                    )
                    warehouse_supplier_name = _row_get(
                        warehouse_invoice_row, "supplier_name", 7, "",
                    ) or ""
                    supplier_matches = (
                        supplier_supplier_id == warehouse_supplier_id
                        if supplier_supplier_id and warehouse_supplier_id
                        else bool(
                            _normalize_supplier_name_key(supplier_name)
                            and _normalize_supplier_name_key(supplier_name)
                            == _normalize_supplier_name_key(warehouse_supplier_name)
                        )
                    )
                    warehouse_amount = _float_or_zero(
                        _row_get(warehouse_invoice_row, "total_with_vat", 8)
                        or _row_get(warehouse_invoice_row, "total_base", 9)
                    )
                    exact_amount = (
                        current_amount > 0
                        and warehouse_amount > 0
                        and round(current_amount * 100) == round(warehouse_amount * 100)
                    )
                    if not (
                        supplier_project_name
                        and warehouse_project == supplier_project_name
                        and supplier_matches
                        and exact_amount
                    ):
                        cur.close(); conn.close()
                        raise HTTPException(
                            status_code=409,
                            detail="Документы не прошли безопасную автоматическую сверку",
                        )
            if offer_id:
                if offer_total > 0 and next_amount > offer_total + max(1, offer_total * 0.02):
                    cur.close(); conn.close()
                    raise HTTPException(status_code=400, detail="Сумма счёта больше суммы утверждённого КП")
                if offer_package and next_package and next_package != offer_package:
                    cur.close(); conn.close()
                    raise HTTPException(status_code=400, detail="Раздел счёта нельзя менять: он должен совпадать с заявкой/КП")
                cur.execute("""SELECT
                                      COALESCE(SUM(CASE WHEN status IN ('Принято','Проблема')
                                                        THEN COALESCE(received_quantity,0) * COALESCE(price_per_unit,0)
                                                        ELSE 0 END),0) AS accepted_amount,
                                      SUM(CASE WHEN status IN ('Принято','Проблема') THEN 1 ELSE 0 END) AS received_rows,
                                      SUM(CASE WHEN status='Проблема' THEN 1 ELSE 0 END) AS problem_rows
                               FROM supply_deliveries
                               WHERE offer_id=%s""", (offer_id,))
                delivery_guard = cur.fetchone()
                accepted_amount = _float_or_zero(delivery_guard[0]) if delivery_guard else 0
                received_rows = int(delivery_guard[1] or 0) if delivery_guard else 0
                problem_rows = int(delivery_guard[2] or 0) if delivery_guard else 0
                is_prepay_terms = any(word in payment_terms for word in ("предоплат", "аванс", "50/50"))
                if scheduled_advance is not None and received_rows <= 0 and next_paid > current_paid and scheduled_paid > scheduled_advance:
                    cur.close(); conn.close()
                    raise HTTPException(400, f'До приёмки по графику можно оплатить не больше {scheduled_advance:.2f} ₽')
                if scheduled_advance is None and received_rows <= 0 and next_paid > current_paid + 0.01 and not is_prepay_terms:
                    cur.close(); conn.close()
                    raise HTTPException(status_code=400, detail="Постоплатный счёт нельзя оплачивать до приёмки поставки")
                if next_paid > current_paid and received_rows > 0 and next_paid > accepted_amount + max(1.0, accepted_amount * 0.02):
                    cur.close(); conn.close()
                    raise HTTPException(status_code=400, detail=f"Оплата выше фактически принятой поставки: принято на {round(accepted_amount, 2)} ₽")
                if next_paid > current_paid and problem_rows > 0 and next_paid > accepted_amount + 0.01:
                    cur.close(); conn.close()
                    raise HTTPException(status_code=400, detail="По поставке есть претензия. Оплата доступна только в пределах принятого количества")
            if next_paid > next_amount + 0.01:
                cur.close(); conn.close()
                raise HTTPException(status_code=400, detail="Оплаченная сумма не может быть больше суммы счёта")
            fields_map = [('status','status'),('approvedBy','approved_by'),('approvedAt','approved_at'),
                          ('paidAt','paid_at'),('paidBy','paid_by'),('paidNote','paid_note'),
                          ('description','description'),('amount','amount'),('vatAmount','vat_amount'),
                          ('paidAmount','paid_amount'),('workPackage','work_package')]
            sets, vals = [], []
            for js_key, db_col in fields_map:
                if js_key in data:
                    sets.append(db_col + "=%s")
                    v = data[js_key]
                    if js_key in ('approvedAt','paidAt') and not v: v = None
                    vals.append(v)
            if link_payload_present:
                sets.append("warehouse_invoice_id=%s")
                vals.append(next_warehouse_invoice_id)
            if not sets:
                cur.close(); conn.close(); return {"ok": True}
            vals.append(id)
            cur.execute("UPDATE supplier_invoices SET " + ", ".join(sets) + " WHERE id=%s", vals)
            if current_warehouse_invoice_id and current_warehouse_invoice_id != next_warehouse_invoice_id:
                cur.execute("""UPDATE warehouse_invoices
                               SET supplier_invoice_id=NULL
                               WHERE id=%s AND supplier_invoice_id=%s""", (current_warehouse_invoice_id, id))
            if next_warehouse_invoice_id:
                warehouse_status = None
                next_status_value = data.get("status")
                if next_status_value == "Оплачен":
                    warehouse_status = "Оплачена"
                elif next_status_value == "Частично оплачен":
                    warehouse_status = "Частично оплачена"
                elif next_status_value == "Утверждён":
                    warehouse_status = "К оплате"
                warehouse_sets = ["supplier_invoice_id=%s"]
                warehouse_vals = [id]
                if "paidAmount" in data:
                    warehouse_sets.append("paid_amount=GREATEST(COALESCE(paid_amount,0),%s)")
                    warehouse_vals.append(next_paid)
                if warehouse_status:
                    warehouse_sets.append("accounting_status=%s")
                    warehouse_vals.append(warehouse_status)
                if data.get("paidAt"):
                    warehouse_sets.append("paid_at=%s")
                    warehouse_vals.append(data.get("paidAt"))
                if data.get("paidBy"):
                    warehouse_sets.append("paid_by=%s")
                    warehouse_vals.append(data.get("paidBy"))
                warehouse_vals.append(next_warehouse_invoice_id)
                cur.execute("UPDATE warehouse_invoices SET " + ", ".join(warehouse_sets) + " WHERE id=%s", warehouse_vals)
            link_changed = (
                link_payload_present
                and _positive_int_or_none(current_warehouse_invoice_id)
                != _positive_int_or_none(next_warehouse_invoice_id)
            )
            conn.commit()
            cur.close(); conn.close()
            if link_changed:
                log_audit(
                    user_name=_current_user.get("name") or _current_user.get("email") or "—",
                    user_role=_current_user.get("role") or "—",
                    action="accounting_supplier_warehouse_link_repaired",
                    entity_type="supplier_invoice",
                    entity_id=id,
                    description=(
                        "Исправлена связь со складской накладной №"
                        + str(next_warehouse_invoice_id or "—")
                    ),
                    project_name=supplier_project_name,
                    user_id=_current_user.get("id"),
                    company_id=supplier_company_id,
                )
            if 'status' in data:
                log_audit(user_name=data.get("approvedBy") or data.get("paidBy") or "—", user_role="—",
                          action="status_change", entity_type="supplier_invoice", entity_id=id,
                          description="Новый статус: "+data.get('status',''),
                          project_name="")
            return {"ok": True}
        finally:
            conn.close()

    @router.delete("/supplier-invoices/{id}")
    def delete_supplier_invoice(
        id: int,
        _current_user: dict = Depends(get_current_user),
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor()
        try:
            ledger_present = _payment_ledger_available(cur)
            if ledger_present:
                _lock_payment_document_writer(cur, 'invoice', id)
            else:
                _ensure_invoice_document_link_columns(cur)
                conn.commit()
            cur.execute("""SELECT company_id, warehouse_invoice_id, work_package, project_name, supplier_id
                           FROM supplier_invoices WHERE id=%s FOR UPDATE""", (id,))
            invoice = cur.fetchone()
            if not invoice:
                raise HTTPException(404, "Счёт не найден")
            company_id = _row_get(invoice, "company_id", 0)
            _context, actor = resolve_resource_company_actor(
                cur, _current_user, company_id, "delete", x_company_id=x_company_id, x_company_mode=x_company_mode,
                allowed_roles=FINANCE_ROLES, platform_staff_roles=PLATFORM_STAFF_ROLES,
                client_account_roles=CLIENT_ACCOUNT_ROLES)
            warehouse_invoice_id = _row_get(invoice, "warehouse_invoice_id", 1)
            invoice_scope = {
                "id": id,
                "company_id": company_id,
                "supplier_id": _row_get(invoice, "supplier_id", 4),
                "warehouse_invoice_id": warehouse_invoice_id,
                "project_name": _row_get(invoice, "project_name", 3),
            }
            warehouse_guard = _load_invoice_warehouse_guard(cur, warehouse_invoice_id)
            if not company_invoice_mutation_allowed(invoice_scope, warehouse_guard, actor):
                require_row_project_access(cur, "supplier_invoices", id, actor, "project_name")
            if not has_package_access(actor, _row_get(invoice, "work_package", 2) or "Основная"):
                raise HTTPException(403, "Нет доступа к пакету счёта")
            if ledger_present:
                _require_unmanaged_payment_document(cur, 'invoice', id)
            try:
                from backend.features.supplier_payments.obligation_registry import invoice_obligation, require_voidable
            except ModuleNotFoundError:
                from features.supplier_payments.obligation_registry import invoice_obligation, require_voidable
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as obligation_cur:
                require_voidable(invoice_obligation(obligation_cur, company_id, id))
            cur.execute("UPDATE supplier_invoices SET status='Аннулирован' WHERE id=%s AND company_id=%s", (id, company_id))
            if warehouse_invoice_id:
                cur.execute("""UPDATE warehouse_invoices SET supplier_invoice_id=NULL
                               WHERE id=%s AND supplier_invoice_id=%s AND company_id=%s""",
                            (warehouse_invoice_id, id, company_id))
            conn.commit()
            return {"ok": True}
        except Exception:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    app.include_router(router)
    globals()["list_supplier_invoices"] = list_supplier_invoices
    globals()["create_supplier_invoice"] = create_supplier_invoice
    globals()["update_supplier_invoice"] = update_supplier_invoice
    globals()["delete_supplier_invoice"] = delete_supplier_invoice
