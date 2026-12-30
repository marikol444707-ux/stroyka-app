"""Tenant-aware visibility for fulfilment rows; SQL identifiers are code-owned."""
from fastapi import HTTPException
import math
import psycopg2.extras


def invoice_payment_status(status, amount, paid):
    if (not math.isfinite(amount) or not math.isfinite(paid)
            or amount < 0 or paid < 0 or paid > amount + 0.01):
        raise HTTPException(400, 'Некорректная сумма счёта или оплаты')
    if status not in ('Оплачен', 'Частично оплачен'):
        return status
    if paid <= 0:
        raise HTTPException(400, 'Для статуса оплаты укажите положительную оплаченную сумму')
    # A validation tolerance must not forgive an unpaid kopeck.
    return 'Оплачен' if paid >= amount else 'Частично оплачен'



def assert_delivery_chain(cur, delivery):
    cur.execute('''SELECT o.id, to_jsonb(r)->>'delivery_warehouse_target' AS request_warehouse_target
                    FROM supplier_offers o JOIN supply_requests r
                    ON r.id=o.request_id AND r.company_id=o.company_id
                   WHERE o.id=%s AND r.id=%s AND o.company_id=%s
                     AND o.supplier_id=%s AND r.project=%s FOR SHARE OF o,r''',
                (delivery.get('offer_id'), delivery.get('request_id'), delivery.get('company_id'),
                 delivery.get('supplier_id'), delivery.get('project')))
    chain = cur.fetchone()
    if not chain:
        raise HTTPException(409, 'Нарушена связь поставки с компанией, заявкой или поставщиком')
    return chain


def apply_receipt_destination_choice(cur, delivery, data, actor):
    """Authorized roles may still choose the warehouse in the receipt window.

    The choice is stored on the request and on unreceived deliveries. After the
    first physical receipt the destination is frozen.
    """
    requested = None if not isinstance(data, dict) else data.get('deliveryWarehouseTarget')
    if requested is None:
        return
    from ..supply_requests.delivery_destination import (
        DESTINATION_ROLES, DeliveryDestinationError, changed_destination, effective_destination,
    )
    role = (actor or {}).get('role') or ''
    cur.execute('''SELECT id,project,status,company_id,
            to_jsonb(supply_requests)->>'delivery_warehouse_target' AS delivery_warehouse_target
        FROM supply_requests WHERE id=%s AND company_id=%s FOR UPDATE''',
        (delivery.get('request_id'), delivery.get('company_id')))
    request = cur.fetchone()
    if not request:
        raise HTTPException(409, 'Заявка поставки не найдена')
    try:
        current = effective_destination(request['project'], request.get('delivery_warehouse_target'))
        echoed = effective_destination(request['project'], requested)
    except DeliveryDestinationError as exc:
        raise HTTPException(exc.status_code, str(exc)) from exc
    # The delivery list always returns the saved destination. Echoing that same
    # value is a receipt confirmation, not a destination change.
    if echoed == current:
        return
    if role not in DESTINATION_ROLES:
        raise HTTPException(403, 'Изменить назначение поставки может снабженец или руководство')
    cur.execute('''SELECT id FROM supply_deliveries
        WHERE request_id=%s AND company_id=%s
          AND (received_at IS NOT NULL OR status IN ('Принято','Проблема'))
        LIMIT 1''', (delivery.get('request_id'), delivery.get('company_id')))
    try:
        target = changed_destination(request['project'], requested, role, request['status'],
                                     has_receipts=bool(cur.fetchone()))
    except DeliveryDestinationError as exc:
        raise HTTPException(exc.status_code, str(exc)) from exc
    cur.execute('UPDATE supply_requests SET delivery_warehouse_target=%s WHERE id=%s AND company_id=%s',
                (target, request['id'], request['company_id']))
    stored = target if target is not None else effective_destination(request['project'])
    snapshot = stored if stored != effective_destination(request['project']) else None
    cur.execute('''UPDATE supply_deliveries SET delivery_warehouse_target=%s
        WHERE request_id=%s AND company_id=%s
          AND received_at IS NULL AND COALESCE(status,'') NOT IN ('Принято','Проблема')''',
        (snapshot, request['id'], request['company_id']))
    delivery['delivery_warehouse_target'] = snapshot


def require_delivery_receipt_destination(cur, delivery):
    """Check the dispatch against the locked request before any stock write.

    The caller holds the delivery row lock. The target is read from the
    database, never from OCR or an untrusted receipt payload.
    """
    from ..supply_requests.delivery_destination import DeliveryDestinationError, shipment_destination

    chain = assert_delivery_chain(cur, delivery)
    request_target = chain['request_warehouse_target'] if isinstance(chain, dict) else chain[1]
    shipment_target = delivery.get('delivery_warehouse_target')
    if shipment_target is None and isinstance(delivery, dict):
        shipment_target = delivery.get('deliveryWarehouseTarget')
    try:
        return shipment_destination(delivery.get('project'), request_target, shipment_target)
    except DeliveryDestinationError as exc:
        raise HTTPException(exc.status_code, str(exc)) from exc


def save_delivery_check_result(get_db, snapshot, result, authorize):
    """Recheck current ownership after model latency, outside any financial writer."""
    conn = get_db()
    cur = None
    try:
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        cur.execute("SET LOCAL statement_timeout='15s'")
        cur.execute('SELECT * FROM supply_deliveries WHERE id=%s FOR UPDATE', (snapshot['id'],))
        current = cur.fetchone()
        authorize(cur, current)
        assert_delivery_chain(cur, current)
        fields = ('company_id', 'request_id', 'offer_id', 'supplier_id', 'project',
                  'work_package', 'material_name', 'planned_quantity', 'unit')
        if any(current.get(key) != snapshot.get(key) for key in fields):
            raise HTTPException(409, 'Поставка изменилась во время проверки. Повторите сверку')
        cur.execute('UPDATE supply_deliveries SET ai_check_result=%s WHERE id=%s', (result, snapshot['id']))
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        if cur is not None:
            cur.close()
        conn.close()


def internal_fulfilment_filter(actors, *, company_column, project_column,
                                package_column, deps, worker_condition=None, full_view_roles=None, additional_project_roles=()):
    clauses, params = [], []
    for actor in actors:
        role = actor.get('role') or ''
        condition, values = '', []
        if deps['can_see_all_company_data'](actor):
            if full_view_roles is not None and role not in full_view_roles:
                continue
        elif role in ('снабженец', 'кладовщик', 'прораб', *additional_project_roles):
            condition, values = deps['scoped_project_filter'](actor, project_column)
        elif role in deps['worker_execution_roles'] and worker_condition:
            condition = ' AND ' + worker_condition
            values = [actor.get('id'), actor.get('name') or '']
        else:
            continue
        package_sql, package_params = deps['package_access_filter'](actor, package_column)
        clauses.append('(' + company_column + '=%s' + condition + package_sql + ')')
        params.extend([actor['company_id']] + list(values) + list(package_params))
    return '(' + ' OR '.join(clauses) + ')' if clauses else 'FALSE', params
