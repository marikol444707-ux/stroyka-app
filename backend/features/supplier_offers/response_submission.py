"""Quote response persistence and replay protection within the caller's transaction."""
import datetime as dt
import hashlib
import json
from decimal import Decimal
from .shipments import quote_line_amount
from uuid import UUID
from fastapi import HTTPException

from ..supplier_access.offer_party_snapshot import OfferPartySnapshotError, freeze_offer_party_snapshot
from .item_scopes import validate_response_items


def submission_identity(data, actor):
    token = data.get('requestId')
    if token is None:
        return None  # Existing API clients remain supported.
    try:
        token = str(UUID(str(token)))
        serialized = json.dumps(data, ensure_ascii=False, sort_keys=True, allow_nan=False, separators=(',', ':'))
    except (ValueError, TypeError):
        raise HTTPException(400, 'Некорректный идентификатор или данные отправки КП')
    return dict(requestId=token, actorId=actor.get('id'), fingerprint=hashlib.sha256(serialized.encode()).hexdigest())


def is_submission_replay(cur, offer_id, identity):
    if identity is None:
        return False
    cur.execute("SELECT payload_json FROM supplier_offer_events WHERE offer_id=%s AND event_type='responded' ORDER BY id DESC", (offer_id,))
    for row in cur.fetchall():
        payload = json.loads(row['payload_json'] or '{}')
        prior = payload.get('_submission', {})
        if prior.get('requestId') == identity['requestId']:
            if prior != identity:
                raise HTTPException(409, 'Эта отправка уже выполнена с другими данными')
            return True
    return False


def require_current_response(data, current):
    if current['status'] not in ('Ожидает ответа', 'Получено', 'Отозвано'):
        raise HTTPException(409, 'Решение по КП уже принято. Обновите заявки.')
    if 'expectedRespondedAt' in data:
        raw = data['expectedRespondedAt']
        try:
            expected = dt.datetime.fromisoformat(raw) if raw is not None else None
        except (TypeError, ValueError):
            raise HTTPException(400, 'Некорректная версия КП')
        if expected != current.get('responded_at'):
            raise HTTPException(409, 'КП уже изменено. Обновите заявки перед редактированием.')


def log_response(cur, offer_id, status_from, actor, data, identity):
    allowed = {'action', 'pricePerUnit', 'totalPrice', 'deliveryDays', 'paymentTerms',
               'vatIncluded', 'validUntil', 'supplierMessage', 'pdfUrl', 'itemsKp'}
    payload = {key: data[key] for key in allowed if key in data}
    if identity is not None:
        payload['_submission'] = identity
    cur.execute("""INSERT INTO supplier_offer_events
        (offer_id,event_type,status_from,status_to,actor_name,actor_role,payload_json)
        VALUES (%s,'responded',%s,'Получено',%s,%s,%s)""", (
            offer_id, status_from, actor.get('name') or actor.get('email') or '',
            actor.get('role') or '', json.dumps(payload, ensure_ascii=False)))


def save_response(cur, offer_id, company_id, offer_access, item_scope, current, data, actor, identity,
                  *, json_list_or_empty, float_or_zero, recipient_id=None):
    """Save an authorized response with the request and ledger already locked."""
    require_current_response(data, current)
    current_status = current['status'] or ''
    try:
        freeze_offer_party_snapshot(cur, offer_access, actor)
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
        calc_total = Decimal(0)
        for quote_position, it in enumerate(items_kp):
            if not isinstance(it, dict):
                continue
            p = float(it.get('pricePerUnit') or 0)
            q = float(it.get('quantity') or 0)
            line_total = quote_line_amount(p, q, scoped=bool(item_scope.get('requested')))
            normalized.append({
                **({'quotePosition': quote_position} if item_scope.get('requested') else {}),
                'materialName': it.get('materialName',''),
                'quantity': q,
                'unit': it.get('unit','шт'),
                'workPackage': (it.get('workPackage') or it.get('work_package') or '').strip(),
                'pricePerUnit': p,
                'totalPrice': float(line_total),
                'deliveryDays': int(it.get('deliveryDays') or 0) if it.get('deliveryDays') else None,
                'notes': it.get('notes','')
            })
            calc_total += line_total
        items_kp_json = json.dumps(normalized, ensure_ascii=False)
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
        req_items = json_list_or_empty(req_line.get("items_json") if req_line else None)
        if not req_items and req_line:
            req_items = [{
                "materialName": req_line.get("material_name") or "",
                "quantity": req_line.get("quantity") or qty_for_total,
                "unit": req_line.get("unit") or "",
                "workPackage": req_line.get("work_package") or "Основная",
            }]
        if len(req_items) == 1:
            req_item = req_items[0]
            req_qty = float_or_zero(req_item.get("quantity") or qty_for_total)
            items_kp_json = json.dumps([{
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
         dt.datetime.now(dt.timezone.utc).replace(tzinfo=None), offer_id))
    if recipient_id is not None:
        cur.execute("""UPDATE supply_request_recipients SET status=%s,responded_at=NOW()
            WHERE id=%s AND request_id=%s AND company_id=%s AND target_supplier_id=%s""",
            ("КП получено", recipient_id, offer_access["request_id"], company_id, offer_access["supplier_id"]))
        if cur.rowcount != 1:
            raise HTTPException(409, "Получатель запроса КП изменился")
        log_response(cur, offer_id, current_status, actor, data, identity)
        return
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
    log_response(cur, offer_id, current_status, actor, data, identity)
