"""Routes moved verbatim from backend/main.py."""

from decimal import Decimal, InvalidOperation

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from typing import Optional
import os
import psycopg2


def _accepted_quantity(value):
    if isinstance(value, bool) or value in (None, "") or not isinstance(value, (str, int, float)):
        raise HTTPException(400, "Укажите принятое количество")
    try:
        amount = Decimal(str(value).replace(",", "."))
        if (
            not amount.is_finite()
            or amount < 0
            or amount > Decimal("9999999999.9999")
            or amount != amount.quantize(Decimal(".0001"))
        ):
            raise ValueError()
    except (InvalidOperation, ValueError):
        raise HTTPException(400, "Количество должно быть неотрицательным числом с точностью до 4 знаков") from None
    return value


def _supplier_return_quantities(cur, rows):
    """Only physical quantities for already authorized deliveries, never the buyer's ledger."""
    visible = {(r['companyId'], r['supplierId'], r['id']): r for r in rows
               if r.get('companyId') and r.get('supplierId') and r.get('id')}
    if not visible:
        return
    cur.execute("SELECT to_regclass('supplier_goods_returns') IS NOT NULL AS ready")
    if not cur.fetchone()['ready']:
        return
    cur.execute("SELECT to_regclass('supplier_goods_return_settlements') IS NOT NULL AS ready")
    settlements_ready = bool(cur.fetchone()['ready'])
    replaced_sql = (
        "COALESCE(sum(t.quantity) FILTER (WHERE s.status='replaced'),0)"
        if settlements_ready else "0"
    )
    join_sql = (
        """LEFT JOIN supplier_goods_return_settlements s
             ON s.company_id=t.company_id AND s.source_kind='delivery' AND s.return_id=t.id"""
        if settlements_ready else ""
    )
    cur.execute(f"""SELECT t.company_id, t.supplier_id, t.delivery_id,
                          sum(t.quantity) AS returned,
                          {replaced_sql} AS replaced
                     FROM supplier_goods_returns t
                     {join_sql}
                    WHERE t.delivery_id = ANY(%s) AND t.company_id = ANY(%s)
                    GROUP BY t.company_id, t.supplier_id, t.delivery_id""",
                ([key[2] for key in visible], list({key[0] for key in visible})))
    for row in cur.fetchall():
        delivery = visible.get((row['company_id'], row['supplier_id'], row['delivery_id']))
        if delivery is not None:
            delivery['returnedToSupplierQuantity'] = float(row['returned'])
            delivery['replacedToSupplierQuantity'] = float(row['replaced'] or 0)


def project_delivery_prices(rows, visibility_roles, default_role):
    for row in rows:
        company = int(row.get("companyId") or row.get("company_id") or 0)
        role = visibility_roles.get(company, default_role)
        if role == "кладовщик":
            # Keep the receiving workflow, not the commercial documents or AI transcription.
            for key in ("documentUrl", "photoUrl", "receiptOriginalUrls", "documentParties",
                        "paymentDeadline", "aiCheckResult"):
                row.pop(key, None)
        if role in ("прораб", "кладовщик"):
            row.pop("pricePerUnit", None)
            row.pop("totalPrice", None)
    return rows


def register_supply_deliveries_module(app, deps):
    CLIENT_ACCOUNT_ROLES = deps["CLIENT_ACCOUNT_ROLES"]
    DELIVERY_SELECT = deps["DELIVERY_SELECT"]
    PLATFORM_STAFF_ROLES = deps["PLATFORM_STAFF_ROLES"]
    WAREHOUSE_ROLES = deps["WAREHOUSE_ROLES"]
    YANDEX_API_KEY = deps["YANDEX_API_KEY"]
    YANDEX_FOLDER_ID = deps["YANDEX_FOLDER_ID"]
    _ensure_supply_runtime_columns = deps["_ensure_supply_runtime_columns"]
    _float_or_zero = deps["_float_or_zero"]
    _fulfilment_visibility = deps["_fulfilment_visibility"]
    authorize_procurement_document = deps["authorize_procurement_document"]
    current_supplier_access_ids = deps["current_supplier_access_ids"]
    generate_supply_delivery_check = deps["generate_supply_delivery_check"]
    get_current_user = deps["get_current_user"]
    get_db = deps["get_db"]
    has_package_access = deps["has_package_access"]
    limit_offset_sql = deps["limit_offset_sql"]
    require_project_or_warehouse_access = deps["require_project_or_warehouse_access"]
    resolve_resource_company_actor = deps["resolve_resource_company_actor"]
    router = APIRouter()

    @router.get("/supply-deliveries")
    def list_supply_deliveries(
        limit: Optional[int] = None, offset: int = 0,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        _ensure_supply_runtime_columns(cur)
        conn.commit()
        role = current_user.get("role")
        visibility_roles = {}
        page_sql, page_params = limit_offset_sql(limit, offset)
        if role == "поставщик":
            supplier_ids = current_supplier_access_ids(cur, current_user)
            if not supplier_ids:
                cur.close(); conn.close()
                return []
            try:
                from backend.features.supplier_access.service import supplier_delivery_visibility_filter
            except ModuleNotFoundError:
                from features.supplier_access.service import supplier_delivery_visibility_filter
            visibility, params = supplier_delivery_visibility_filter(supplier_ids, current_user.get('id'))
            cur.execute(DELIVERY_SELECT + ' WHERE ' + visibility + ' ORDER BY d.id DESC' + page_sql, params + page_params)
        else:
            try:
                scope, params = _fulfilment_visibility(cur, current_user, 'd.company_id',
                    'd.project', 'd.work_package', x_company_id, x_company_mode, visibility_roles=visibility_roles)
                cur.execute(DELIVERY_SELECT + ' WHERE ' + scope + ' ORDER BY d.id DESC' + page_sql, params + page_params)
            except Exception:
                cur.close(); conn.close()
                raise
        try:
            rows = [dict(r) for r in cur.fetchall()]
            try:
                from backend.features.supply_claim_cases.fulfilment import enrich_deliveries
            except ModuleNotFoundError:
                from features.supply_claim_cases.fulfilment import enrich_deliveries
            enrich_deliveries(cur, rows)
            try:
                from backend.features.supplier_offers.delivery_document import enrich_delivery_documents
            except ModuleNotFoundError:
                from features.supplier_offers.delivery_document import enrich_delivery_documents
            enrich_delivery_documents(cur, rows)
            if os.getenv('SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED') == '1':
                try:
                    from backend.features.supplier_deal_parties.payment_deferral import enrich_delivery_deadlines
                except ModuleNotFoundError:
                    from features.supplier_deal_parties.payment_deferral import enrich_delivery_deadlines
                enrich_delivery_deadlines(cur, rows)
            if role == 'поставщик':
                _supplier_return_quantities(cur, rows)
            elif visibility_roles:
                from ..warehouse_receipts.goods_returns import mark_returns
                mark_returns(cur, rows, visibility_roles)
            return project_delivery_prices(rows, visibility_roles, role)
        finally:
            cur.close(); conn.close()

    @router.put("/supply-deliveries/{id}/receive")
    def receive_supply_delivery(
        id: int, data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(get_current_user),
    ):
        if data.get("quantityAcceptance") is True:
            if _current_user.get("role") not in WAREHOUSE_ROLES:
                raise HTTPException(403, "Нет права принимать поставки")
            if data.get("physicalReceiptConfirmed") is not True:
                raise HTTPException(400, "Подтвердите фактическое количество")
            quantity = _accepted_quantity(data.get("receivedQuantity"))
            quality = data.get("qualityStatus") or "Принято"
            if quality not in ("Принято", "Частично", "Недостача", "Брак", "Несоответствие"):
                raise HTTPException(400, "Укажите результат качества")
            payload = dict(data)
            payload["receivedQuantity"] = quantity
            payload["qualityStatus"] = quality
            payload["receivedBy"] = str(_current_user.get("name") or _current_user.get("email") or "").strip()
            return deps["receive_delivery"](
                id, payload,
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
                _current_user=_current_user,
            )
        raise HTTPException(409, 'Приёмка выполняется через проверку оригинала накладной: откройте «Принять» и загрузите документ')

    @router.post("/supply-deliveries/{id}/shortage-review")
    def shortage_review(
        id: int, data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(get_current_user),
    ):
        from ..supplier_access.fulfilment import assert_delivery_chain
        from .shortage import queue_shortage
        if x_company_mode != 'company' or not x_company_id:
            raise HTTPException(403, 'Выберите компанию поставки')
        quantity = Decimal(str(_accepted_quantity(data.get('receivedQuantity'))).replace(',', '.'))
        conn = get_db()
        try:
            conn.autocommit = False
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                cur.execute("SET LOCAL statement_timeout='15s'")
                cur.execute("SELECT * FROM supply_deliveries WHERE id=%s AND company_id::text=%s FOR UPDATE",
                            (id, x_company_id))
                delivery = cur.fetchone()
                _, actor = authorize_procurement_document(
                    cur, delivery, _current_user, resolve_actor=resolve_resource_company_actor,
                    project_access=require_project_or_warehouse_access, package_access=has_package_access,
                    allowed_roles=WAREHOUSE_ROLES, platform_staff_roles=PLATFORM_STAFF_ROLES,
                    client_account_roles=CLIENT_ACCOUNT_ROLES, x_company_id=x_company_id,
                    x_company_mode=x_company_mode, action_mode='update',
                )
                assert_delivery_chain(cur, delivery)
                assignment = queue_shortage(cur, delivery, actor, quantity)
            conn.commit()
            return {"taskId": assignment}
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    @router.post("/supply-deliveries/{id}/ai-check")
    def ai_check_supply_delivery(
        id: int, data: dict, request: Request,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(get_current_user),
    ):
        try:
            from backend.features.supplier_access.fulfilment import assert_delivery_chain, save_delivery_check_result
        except ModuleNotFoundError:
            from features.supplier_access.fulfilment import assert_delivery_chain, save_delivery_check_result
        def authorize(cursor, delivery, actor):
            if data.get('companyId', data.get('company_id')) not in (None, delivery.get('company_id') if delivery else None):
                raise HTTPException(403, 'Компания не соответствует поставке')
            return authorize_procurement_document(
                cursor, delivery, actor, resolve_actor=resolve_resource_company_actor,
                project_access=require_project_or_warehouse_access, package_access=has_package_access,
                allowed_roles=WAREHOUSE_ROLES, platform_staff_roles=PLATFORM_STAFF_ROLES,
                client_account_roles=CLIENT_ACCOUNT_ROLES, x_company_id=x_company_id,
                x_company_mode=x_company_mode, action_mode='update',
            )
        conn = get_db()
        cur = None
        try:
            conn.autocommit = False
            cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
            cur.execute("SET LOCAL statement_timeout='15s'")
            cur.execute("SELECT * FROM supply_deliveries WHERE id=%s", (id,))
            d = cur.fetchone()
            authorize(cur, d, _current_user)
            assert_delivery_chain(cur, d)
        finally:
            conn.rollback()
            if cur is not None:
                cur.close()
            conn.close()
        parsed_items = data.get('parsedItems') or []
        doc_text = data.get('documentText') or ''
        expected = {
            "material": d['material_name'],
            "quantity": _float_or_zero(d['planned_quantity']),
            "unit": d['unit'] or '',
            "supplier": d['supplier_name'] or '',
            "project": d['project'] or '',
        }
        result_text = ""
        try:
            if parsed_items:
                best = None
                exp_name = (expected['material'] or '').lower()
                for it in parsed_items:
                    nm = (it.get('name') or it.get('materialName') or '').lower()
                    if nm and (nm in exp_name or exp_name in nm or any(w in nm for w in exp_name.split()[:2])):
                        best = it
                        break
                if best:
                    qty = _float_or_zero(best.get('quantity'))
                    diff = expected['quantity'] - qty
                    result_text = (
                        f"В документе найдена похожая позиция: {best.get('name') or best.get('materialName')} "
                        f"{qty:g} {best.get('unit') or expected['unit']}. "
                        + ("Количество совпадает." if abs(diff) < 0.0001 else f"Расхождение: {diff:g} {expected['unit']}.")
                    )
                else:
                    result_text = "В распознанном документе не нашёл позицию, похожую на заявку. Проверьте накладную вручную."
            elif doc_text:
                prompt = (
                    "Сверь поставку с текстом накладной. Ожидалось: "
                    f"{expected['material']} — {expected['quantity']} {expected['unit']}, "
                    f"поставщик {expected['supplier']}, объект {expected['project']}.\n"
                    "Текст/заметки документа:\n" + doc_text[:4000] +
                    "\nОтветь коротко: совпадает ли материал и количество, есть ли риск недопоставки или пересорта."
                )
                result_text = generate_supply_delivery_check(
                    prompt,
                    "Ты помощник кладовщика на стройке. Проверяешь накладную перед приёмкой.",
                    YANDEX_API_KEY,
                    YANDEX_FOLDER_ID,
                )
            else:
                result_text = "Загрузите фото накладной или вставьте текст/позиции документа для AI-сверки."
        except Exception as e:
            print("DELIVERY AI CHECK ERROR:", e)
            result_text = "AI-сверка не сработала, проверьте поставку вручную."
        # Authentication can expire or be revoked while the model is running.
        # Resolve the original credential again, then recheck the current document.
        fresh_user = get_current_user(request, request.headers.get('authorization'))
        save_delivery_check_result(get_db, d, result_text,
                                   lambda cursor, current: authorize(cursor, current, fresh_user))
        return {"ok": True, "result": result_text, "expected": expected}

    app.include_router(router)
