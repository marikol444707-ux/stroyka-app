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
