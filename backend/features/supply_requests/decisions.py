"""Director decisions on material requests. No new state machine or delivery channel."""
from fastapi import HTTPException
from ..audit_ownership.runtime import insert_audit_event

OUTSIDE = {'no_estimate_material', 'consumable_outside_estimate'}
APPROVED = ('Утверждена', 'КП запрошены')


def outside_line(item):
    return isinstance(item, dict) and (item.get('outsideEstimate') is True or
        (item.get('estimateControl') or {}).get('status') in OUTSIDE)


def check_lines(items, enforce, source='заявка'):
    # The durable marker lives on each items_json row. Never waive over-limit
    # quantities or missing active estimates, including in mixed requests.
    checked = []
    for item in items:
        if outside_line(item):
            item['outsideEstimate'] = True
        if (item.get('estimateControl') or {}).get('status') not in OUTSIDE:
            checked.append(item)
    enforce(checked, source=source)


def cancel_approved(cur, request_id, company_id, actor, reason):
    if actor.get('role') != 'директор':
        raise HTTPException(403, 'Отменить утверждённую заявку может только директор')
    if not isinstance(reason, str) or not 1 <= len(reason.strip()) <= 500:
        raise HTTPException(400, 'Укажите причину отмены от 1 до 500 символов')
    reason = reason.strip()
    scope = (request_id, company_id)
    cur.execute('SELECT status,project FROM supply_requests WHERE id=%s AND company_id=%s FOR UPDATE', scope)
    request = cur.fetchone()
    if not request or request['status'] not in APPROVED:
        raise HTTPException(409, 'Статус изменился. Проверьте поставки и оплаты заявки')
    cur.execute('SELECT id FROM supplier_offers WHERE request_id=%s AND company_id=%s ORDER BY id FOR UPDATE', scope)
    offers = [r['id'] for r in cur.fetchall()]
    cur.execute('''SELECT id FROM supply_deliveries
        WHERE (request_id=%s OR offer_id=ANY(%s)) AND company_id=%s FOR UPDATE''',
        (request_id, offers, company_id))
    if cur.fetchone():
        raise HTTPException(409, 'По заявке уже есть поставка. Отмена запрещена')
    cur.execute('''SELECT id FROM warehouse_invoices
        WHERE supply_request_id=%s AND company_id=%s FOR UPDATE''', scope)
    if cur.fetchone():
        raise HTTPException(409, 'По заявке уже есть складская накладная. Отмена запрещена')
    cur.execute('''SELECT id,paid_at,paid_amount,status FROM supplier_invoices
        WHERE (request_id=%s OR offer_id=ANY(%s)) AND company_id=%s FOR UPDATE''',
        (request_id, offers, company_id))
    for invoice in cur.fetchall():
        if invoice['paid_at'] or invoice['paid_amount'] or invoice['status'] in ('Оплачен','Частично оплачен'):
            raise HTTPException(409, 'По заявке есть оплата. Отмена запрещена')
    cur.execute("""UPDATE supplier_offers SET status='Отклонено'
        WHERE request_id=%s AND company_id=%s AND status NOT IN ('Отозвано','Отклонено')""", scope)
    cur.execute("""UPDATE supply_request_recipients SET status='Заявка отменена',
        email_notification_status=CASE WHEN email_notification_status='В очереди email'
            THEN 'Отменено' ELSE email_notification_status END
        WHERE request_id=%s AND company_id=%s""", scope)
    cur.execute("""UPDATE messenger_outbox SET status='cancelled', updated_at=NOW()
        WHERE entity_id=%s AND company_id=%s AND entity_type='supply_request'
        AND event_type='supplier_kp_requested' AND provider='max' AND status='queued'""", scope)
    cur.execute("""UPDATE supply_requests SET status='Отменена', reject_reason=%s
        WHERE id=%s AND company_id=%s""", (reason, *scope))
    insert_audit_event(cur, user_id=actor['id'], user_name=actor.get('name') or '',
        user_role=actor['role'], action='cancel', entity_type='supply_request', entity_id=request_id,
        description='Заявка отменена. Причина — '+reason, project_name=request['project'] or '',
        owner_scope='company', company_id=company_id)


def merge_lines(lines):
    """Coalesce only equivalent positions before rechecking their combined need."""
    from decimal import Decimal
    merged = {}
    for line in lines:
        ctrl = line.get('estimateControl') or {}
        link = line.get('estimateItemKey') or line.get('estimate_item_key') or ctrl.get('estimateItemKey')
        key = (line.get('workPackage'), line.get('unit'), str(line.get('estimateId') or ''),
               str(link or ''), line['materialName'].strip().casefold() if not link else '',
               outside_line(line))
        if key not in merged:
            merged[key] = dict(line)
        else:
            row = merged[key]
            row['quantity'] = float(Decimal(str(row['quantity'])) + Decimal(str(line['quantity'])))
    return list(merged.values())


def dispatch_reason(row):
    if row.get('status') == 'Утверждена':
        row['dispatchReason'] = ('Не указана категория поставщиков' if not (row.get('category') or '').strip()
                                 else 'Для категории нет доступных поставщиков')
    return row


def combined_header(items):
    if len(items) == 1:
        line = items[0]
        return line["materialName"], line["quantity"], line["unit"]
    return f"{items[0]['materialName'][:160]} и ещё {len(items)-1} поз.", len(items), 'поз.'


def repair_combined_before_dispatch(cur, req, data):
    """Only change the old position count before the first RFQ, under the request lock."""
    import json
    from ..supplier_offers.item_scopes import positions, rows
    if req.get('unit') != 'поз.' or not str(req.get('notes') or '').startswith('Объединены заявки №'):
        return data
    old = rows(req['items_json'])
    if not old or not all(isinstance(x,dict) and x.get('materialName') and x.get('quantity') for x in old):
        return data
    items = merge_lines(old)
    if len(items)==len(old):
        return data
    scope = req['id'],req['company_id']
    cur.execute('SELECT id FROM supplier_offers WHERE request_id=%s AND company_id=%s LIMIT 1', scope)
    if cur.fetchone():
        return data
    selection=data.get('supplierItems')
    if selection is not None:
        if not isinstance(selection,dict) or any(len(positions(v,range(len(old))))!=len(old) for v in selection.values()):
            raise HTTPException(409,'В старой общей заявке есть повторы. Выберите все позиции для каждого поставщика.')
        data=dict(data,supplierItems={sid:list(range(len(items))) for sid in selection})
    name, quantity, unit = combined_header(items)
    req.update(material_name=name, quantity=quantity,unit=unit,items_json=json.dumps(items,ensure_ascii=False))
    cur.execute('''UPDATE supply_requests SET material_name=%s,quantity=%s,unit=%s,items_json=%s
                   WHERE id=%s AND company_id=%s''',(name,quantity,unit,req['items_json'],*scope))
    return data
