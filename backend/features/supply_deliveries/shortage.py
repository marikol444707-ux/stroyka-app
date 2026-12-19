"""Internal accounting handoff only. Never post stock, tax or payment entries."""
import json
from decimal import Decimal

from fastapi import HTTPException


def queue_shortage(cur, delivery, actor, received):
    if delivery.get('status') != 'В пути' or delivery.get('received_at'):
        raise HTTPException(409, 'Обновите поставку. Она уже не в пути.')
    shipped = delivery.get('shipped_quantity')
    shipped = Decimal(str(shipped if shipped is not None else delivery.get('planned_quantity') or 0))
    if not (0 <= received < shipped):
        raise HTTPException(400, 'Для сверки укажите количество меньше отгруженного')
    company = delivery['company_id']
    project_id = delivery.get('project_id')
    if not project_id and delivery.get('project') not in (None, '', 'Основной склад'):
        cur.execute('''SELECT p.id FROM supply_requests r JOIN projects p
                       ON p.company_id=r.company_id AND p.id=r.project_id AND p.name=r.project
                       WHERE r.id=%s AND r.company_id=%s AND r.project=%s FOR SHARE OF p,r''',
                    (delivery['request_id'], company, delivery['project']))
        project = cur.fetchone()
        if not project:
            raise HTTPException(409, 'Не удалось подтвердить объект поставки')
        project_id = project['id']
    elif project_id:
        cur.execute('SELECT id FROM projects WHERE id=%s AND company_id=%s AND name=%s FOR SHARE',
                    (project_id, company, delivery.get('project')))
        if not cur.fetchone():
            raise HTTPException(409, 'Не удалось подтвердить объект поставки')
    if not project_id:
        raise HTTPException(409, 'Для поручения бухгалтеру нужен объект поставки')
    # The caller locks the delivery before checking the existing assignment.
    key = f"DELIVERY_SHORTAGE:{delivery['id']}"
    cur.execute("""SELECT id, action_payload FROM ai_tasks
                   WHERE owner_scope='company' AND company_id=%s AND dedupe_key=%s
                     AND assigned_role='бухгалтер' AND status NOT IN ('Закрыто','Отменено')
                   ORDER BY id DESC LIMIT 1 FOR UPDATE""", (company, key))
    existing = cur.fetchone()
    if existing:
        payload = existing['action_payload']
        if isinstance(payload, str):
            payload = json.loads(payload)
        if Decimal(str(payload['receivedQuantity'])) != received:
            raise HTTPException(409, 'Бухгалтер уже получил другое количество. Сверьте открытое поручение.')
        return existing['id']
    unit = delivery.get('unit') or ''
    title = f"Сверить недостачу и НДС по поставке №{delivery['id']}"
    description = (f"{delivery['material_name']}. Отгружено {shipped.normalize():f} {unit}, "
                   f"фактически {received.normalize():f} {unit}, не хватает {(shipped-received).normalize():f} {unit}. "
                   "Сверьте накладную и НДС по строкам. Приход не проведён.")
    cur.execute("""INSERT INTO ai_tasks (owner_scope,company_id,project_id,project_name,title,description,
                   assigned_role,assigned_to,status,action_label,action_payload,dedupe_key,
                   created_by,created_by_id,created_at,updated_at)
                   VALUES ('company',%s,%s,%s,%s,%s,'бухгалтер','','Новое','Сверить поставку',
                           %s,%s,%s,%s,NOW(),NOW()) RETURNING id""",
                (company, project_id, delivery.get('project') or '', title, description,
                 json.dumps(dict(deliveryId=delivery['id'], receivedQuantity=str(received))),
                 key, actor.get('name') or '', actor['id']))
    return cur.fetchone()['id']
