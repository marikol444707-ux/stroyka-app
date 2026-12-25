"""Keep goods movement, supplier settlement and cash confirmation as separate facts."""
from decimal import Decimal
import os

from fastapi import HTTPException
from psycopg2 import DatabaseError
from psycopg2.extras import RealDictCursor

from .engine import execute_in_transaction
from .goods_return_schema import settlements_ready
from .mixed_payments import resolve_if_bound, validate_dispatch
from .settlements import credits
from .statuses import payment_status_eligible
from . import reads
from ..warehouse_distribution.service import exact_stock_quantity
from ..warehouse_history.clock import movement_timestamp
from ..warehouse_history.movements import insert_movement
from ..warehouse_receipts.goods_returns import document


SETTLEMENT_KINDS = ('credit', 'refund', 'replace', 'refund_cash', 'replace_receive')
FINANCE_KINDS = ('credit', 'refund', 'refund_cash', 'replace')
WAREHOUSE_KINDS = ('replace_receive',)


def settlement_document(data):
    if not isinstance(data, dict) or data.get('kind') not in SETTLEMENT_KINDS:
        raise HTTPException(400, 'Выберите зачёт, возврат денег или замену')
    payload = {key: data[key] for key in ('requestId', 'documentNumber', 'documentDate', 'confirmed')
               if key in data}
    if set(data) != set(payload) | {'kind'}:
        raise HTTPException(400, 'Проверьте поля и подтвердите операцию')
    key, number, day = document(payload)
    return data['kind'], key, number, day


def project_item(item, settlement, finance):
    adjusted = bool(item.get('adjusted'))
    kind = (settlement or {}).get('kind')
    status = (settlement or {}).get('status')
    # A reversed credit restores the debt; a leftover credited/awaiting_cash row
    # must not keep the card settled or hide the next settlement action.
    if settlement and not adjusted and status in ('credited', 'awaiting_cash'):
        settlement = None
        kind = None
        status = None
    if not status:
        status = 'credited' if adjusted else 'pending'
        kind = 'credit' if adjusted else 'pending'
    item.update(
        goodsMovement='handed',
        stockReduced=True,
        settlementKind=kind,
        settlementStatus=status,
        settled=status in ('credited', 'refunded', 'replaced'),
    )
    if finance and settlement:
        if settlement.get('document_number'):
            item['settlementDocument'] = settlement['document_number']
        if settlement.get('document_date'):
            item['settlementDocumentDate'] = settlement['document_date'].isoformat()
        if settlement.get('confirmation_document_number'):
            item['confirmationDocument'] = settlement['confirmation_document_number']
        if settlement.get('confirmation_document_date'):
            item['confirmationDocumentDate'] = settlement['confirmation_document_date'].isoformat()
    return item


def replaced_quantity(cur, company, source_kind, *, receipt=None, delivery=None, line_index=None):
    if not settlements_ready(cur):
        return Decimal(0)
    if source_kind == 'delivery':
        cur.execute("""SELECT COALESCE(sum(t.quantity),0) AS quantity
            FROM supplier_goods_returns t
            JOIN supplier_goods_return_settlements s
              ON s.company_id=t.company_id AND s.source_kind='delivery' AND s.return_id=t.id
            WHERE t.company_id=%s AND t.warehouse_invoice_id=%s AND s.status='replaced'""" +
                    (' AND t.delivery_id=%s' if delivery is not None else ''),
                    (company, receipt, delivery) if delivery is not None else (company, receipt))
    else:
        cur.execute("""SELECT COALESCE(sum(t.quantity),0) AS quantity
            FROM supplier_main_goods_returns t
            JOIN supplier_goods_return_settlements s
              ON s.company_id=t.company_id AND s.source_kind='main' AND s.return_id=t.id
            WHERE t.company_id=%s AND t.warehouse_invoice_id=%s AND t.line_index=%s
              AND s.status='replaced'""", (company, receipt, line_index))
    row = cur.fetchone()
    return Decimal(str((row['quantity'] if isinstance(row, dict) else row[0]) or 0))


def load_settlements(cur, company, source_kind, return_ids):
    if not return_ids or not settlements_ready(cur):
        return {}
    cur.execute("""SELECT * FROM supplier_goods_return_settlements
        WHERE company_id=%s AND source_kind=%s AND return_id=ANY(%s)""",
                (company, source_kind, list(return_ids)))
    return {row['return_id']: row for row in cur.fetchall()}


def require_settlements(cur):
    if not settlements_ready(cur):
        raise HTTPException(409, 'Учёт решений по возврату ещё не подключён')


def current_settlement(cur, company, source_kind, return_id, writing=False):
    require_settlements(cur)
    cur.execute("""SELECT * FROM supplier_goods_return_settlements
        WHERE company_id=%s AND source_kind=%s AND return_id=%s""" +
                (' FOR UPDATE' if writing else ''),
                (company, source_kind, return_id))
    return cur.fetchone()


def assert_credit_allowed(cur, company, source_kind, return_id):
    if not settlements_ready(cur):
        return
    row = current_settlement(cur, company, source_kind, return_id, writing=True)
    if row and row['kind'] != 'credit' and row['status'] != 'credited':
        raise HTTPException(409, 'По возврату уже выбрано другое решение поставщика')
    if row and row['kind'] == 'replace':
        raise HTTPException(409, 'Замена уже закрывает требование без корректировки долга')


def record_credit(cur, company, source_kind, return_id, actor_id, request_id, number, day,
                  credit_operation_id=None):
    if not settlements_ready(cur):
        return
    existing = current_settlement(cur, company, source_kind, return_id, writing=True)
    if existing:
        if (existing['kind'], existing['status'], str(existing['request_id'])) == (
                'credit', 'credited', str(request_id)):
            return existing
        if existing['kind'] == 'refund' and existing['status'] in ('awaiting_cash', 'refunded'):
            return existing
        if existing['kind'] != 'credit':
            raise HTTPException(409, 'По возврату уже выбрано другое решение поставщика')
        return existing
    cur.execute("""INSERT INTO supplier_goods_return_settlements
        (company_id,source_kind,return_id,kind,status,document_number,document_date,
         actor_id,request_id,credit_operation_id)
        VALUES (%s,%s,%s,'credit','credited',%s,%s,%s,%s,%s)""",
                (company, source_kind, return_id, number, day, actor_id, request_id,
                 credit_operation_id))


def _invoice_balance(cur, company, invoice_id):
    cur.execute("""SELECT amount, paid_amount, status FROM supplier_invoices
        WHERE id=%s AND company_id=%s FOR UPDATE""", (invoice_id, company))
    row = cur.fetchone()
    if not row:
        raise HTTPException(404, 'Счёт возврата не найден')
    from .obligation_registry import is_cancelled, recalculate
    projected = recalculate(row['amount'], row['paid_amount'] or 0, credits(cur, company, invoice_id),
                            cancelled=is_cancelled(row.get('status')))
    return dict(amount=projected['amount'], paid=projected['paidAmount'],
                effective=projected['effectiveAmount'], remaining=projected['remainingAmount'],
                overpaid=projected['overpaidAmount'])


def _replay_or_conflict(existing, kind, request_id, actor_id, number, day):
    if not existing:
        return None
    same_decision = (str(existing['request_id']), existing['actor_id'], existing['document_number'],
                     existing['document_date']) == (str(request_id), actor_id, number, day)
    same_confirmation = (
        str(existing.get('confirmation_request_id') or ''), existing.get('confirmation_actor_id'),
        existing.get('confirmation_document_number'), existing.get('confirmation_document_date')
    ) == (str(request_id), actor_id, number, day)
    if kind == 'refund_cash' and existing['kind'] == 'refund' and existing['status'] == 'refunded' and same_confirmation:
        return existing
    if kind == 'replace_receive' and existing['kind'] == 'replace' and existing['status'] == 'replaced' and same_confirmation:
        return existing
    if kind in ('credit', 'refund', 'replace') and existing['kind'] == kind and same_decision:
        return existing
    if kind in ('refund_cash', 'replace_receive'):
        return None
    raise HTTPException(409, 'По возврату уже зафиксировано решение поставщика')


def require_confirmation_chronology(day, row, existing):
    if day < row['handed_on']:
        raise HTTPException(400, 'Подтверждение не может быть раньше передачи поставщику')
    if existing and day < existing['document_date']:
        raise HTTPException(400, 'Подтверждение не может быть раньше решения поставщика')


def payment_authorize(deps):
    def authorize(cur, actor_id, owner_id, normalized):
        resolver = deps.get('resolve_documents')
        if not callable(resolver):
            raise HTTPException(503, 'Сервис оплат не подготовлен')
        reads.require_schema(cur, deps)
        bound = resolve_if_bound(cur, deps.get('authorize_write'), actor_id, owner_id, normalized)
        return bound if bound is not None else resolver(cur, actor_id, owner_id, normalized)
    return authorize


def apply_delivery(deps, user, company, identity, data):
    return _apply(deps, user, company, identity, data, source_kind='delivery')


def apply_main(deps, user, company, receipt, index, identity, data, actor):
    kind, key, number, day = settlement_document(data)
    conn = deps['get_db']()
    try:
        conn.autocommit = False
        with conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute("SET LOCAL lock_timeout='5s'")
            cur.execute('SELECT pg_advisory_xact_lock(%s,%s)', (1735289201, company))
            require_settlements(cur)
            cur.execute("""SELECT t.*, w.project, i.amount AS invoice_amount, i.work_package
                FROM supplier_main_goods_returns t
                JOIN warehouse_invoices w ON w.id=t.warehouse_invoice_id AND w.company_id=t.company_id
                JOIN supplier_invoices i ON i.id=t.supplier_invoice_id AND i.company_id=t.company_id
                WHERE t.company_id=%s AND t.id=%s AND t.warehouse_invoice_id=%s AND t.line_index=%s
                FOR UPDATE OF t""", (company, identity, receipt, index))
            row = cur.fetchone()
            if not row:
                raise HTTPException(404, 'Возврат не найден')
            return _dispatch(cur, deps, payment_authorize(deps), user, actor, company, row, kind, key, number, day,
                             source_kind='main')
    except DatabaseError as error:
        if error.pgcode in ('23514', '23505', '55P03', '40P01'):
            raise HTTPException(409, 'Проверьте решение по возврату и остатки') from None
        raise HTTPException(503, 'Результат не подтверждён. Обновите возвраты перед повтором') from None
    finally:
        conn.close()


def _apply(deps, user, company, identity, data, source_kind):
    kind, key, number, day = settlement_document(data)
    conn = deps['get_db']()
    try:
        conn.autocommit = False
        with conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute("SET LOCAL lock_timeout='5s'")
            cur.execute('SELECT pg_advisory_xact_lock(%s,%s)', (1735289201, company))
            require_settlements(cur)
            cur.execute("""SELECT t.*, p.name AS project, d.work_package
                FROM supplier_goods_returns t
                JOIN projects p ON p.company_id=t.company_id AND p.id=t.project_id
                JOIN supply_deliveries d ON d.id=t.delivery_id AND d.company_id=t.company_id
                WHERE t.company_id=%s AND t.id=%s FOR UPDATE OF t""", (company, identity))
            row = cur.fetchone()
            if not row:
                raise HTTPException(404, 'Возврат не найден')
            if kind in WAREHOUSE_KINDS:
                context = deps['resolve_work_company_context'](
                    cur, user, company, 'write', x_company_id=str(company), x_company_mode='company')
                actors = list(deps['effective_company_actors'](user, context))
                if (context.get('mode') != 'company' or context.get('companyId') != company
                        or len(actors) != 1 or context.get('source') != 'membership'):
                    raise HTTPException(403, 'Нужна рабочая компания')
                actor = actors[0]
            else:
                authorize = deps.get('authorize_write')
                if not callable(authorize):
                    raise HTTPException(503, 'Сервис расчётов не подготовлен')
                actor = authorize(cur, user['id'], company, row['project'], row['work_package'])
            return _dispatch(cur, deps, payment_authorize(deps), user, actor, company, row,
                             kind, key, number, day, source_kind=source_kind)
    except DatabaseError as error:
        if error.pgcode in ('23514', '23505', '55P03', '40P01'):
            raise HTTPException(409, 'Проверьте решение по возврату и остатки') from None
        raise HTTPException(503, 'Результат не подтверждён. Обновите возвраты перед повтором') from None
    finally:
        conn.close()


def _dispatch(cur, deps, authorize, user, actor, company, row, kind, key, number, day, source_kind):
    role = actor.get('role')
    if kind in FINANCE_KINDS and role not in ('директор', 'бухгалтер'):
        raise HTTPException(403, 'Решение по возврату принимает директор или бухгалтер')
    if kind in WAREHOUSE_KINDS and role not in tuple(deps.get('warehouse_roles') or ()) + (
            'директор', 'зам_директора', 'кладовщик', 'снабженец'):
        raise HTTPException(403, 'Приём замены подтверждает склад')
    if day < row['handed_on']:
        raise HTTPException(400, 'Решение не может быть раньше передачи поставщику')
    existing = current_settlement(cur, company, source_kind, row['id'], writing=True)
    replay = _replay_or_conflict(existing, kind, key, actor['id'], number, day)
    if replay:
        return _result(row, replay)
    if existing and kind in ('credit', 'refund', 'replace'):
        raise HTTPException(409, 'По возврату уже зафиксировано решение поставщика')
    if existing and kind == 'refund_cash' and not (
            existing['kind'] == 'refund' and existing['status'] == 'awaiting_cash'):
        raise HTTPException(409, 'Сначала зафиксируйте требование вернуть деньги')
    if existing and kind == 'replace_receive' and not (
            existing['kind'] == 'replace' and existing['status'] == 'awaiting_replacement'):
        raise HTTPException(409, 'Сначала зафиксируйте решение о замене')
    if kind in ('refund_cash', 'replace_receive'):
        require_confirmation_chronology(day, row, existing)
    if kind == 'credit':
        return _credit(cur, deps, authorize, user, actor, company, row, key, number, day, source_kind)
    if kind == 'refund':
        return _choose_refund(cur, deps, authorize, user, actor, company, row, key, number, day, source_kind)
    if kind == 'refund_cash':
        return _confirm_cash(cur, deps, authorize, user, actor, company, row, existing, key, number, day,
                             source_kind)
    if kind == 'replace':
        return _choose_replace(cur, company, actor, row, key, number, day, source_kind)
    if kind == 'replace_receive':
        return _receive_replace(cur, deps, actor, company, row, existing, key, number, day, source_kind)
    raise HTTPException(400, 'Выберите зачёт, возврат денег или замену')


def _result(row, settlement):
    refunded = settlement['kind'] == 'refund' and settlement['status'] == 'refunded'
    replaced = settlement['kind'] == 'replace' and settlement['status'] == 'replaced'
    payload = dict(id=row['id'], kind=settlement['kind'], status=settlement['status'],
                   amount=str(row['amount']), nonCash=not refunded, stockUnchanged=not replaced)
    if refunded and settlement.get('refund_operation_id'):
        payload['operationId'] = settlement['refund_operation_id']
    return payload


def _credit(cur, deps, authorize, user, actor, company, row, key, number, day, source_kind):
    if source_kind == 'delivery':
        from .goods_return_credit import confirm_locked
        result = confirm_locked(cur, deps, authorize, user, company, row, key, number, day)
        record_credit(cur, company, source_kind, row['id'], actor['id'], key, number, day,
                      result.get('operationId'))
        settlement = current_settlement(cur, company, source_kind, row['id'])
        return dict(result, settlementStatus=settlement['status'], stockUnchanged=True)
    from ..warehouse_receipts.main_returns import _credit as main_credit
    source = dict(company_id=company, id=row['warehouse_invoice_id'], lot_id=row['lot_id'],
                  supplier_invoice_id=row['supplier_invoice_id'], supplier_id=row['supplier_id'],
                  amount=row['invoice_amount'])
    result = main_credit(cur, actor, source, row['id'],
                         dict(requestId=key, documentNumber=number, documentDate=day.isoformat(),
                              confirmed=True))
    record_credit(cur, company, source_kind, row['id'], actor['id'], key, number, day)
    return dict(result, settlementStatus='credited', stockUnchanged=True)


def _choose_refund(cur, deps, authorize, user, actor, company, row, key, number, day, source_kind):
    if os.getenv('SUPPLIER_PAYMENTS_ENABLED') != '1' or os.getenv('SUPPLIER_SETTLEMENTS_ENABLED') != '1':
        raise HTTPException(409, 'Возвраты денег и корректировки пока отключены')
    if source_kind == 'main':
        _require_main_refund_ready(cur, deps, user, company, row)
    preview = _invoice_balance(cur, company, row['supplier_invoice_id'])
    projected = preview['paid'] - (preview['effective'] - Decimal(str(row['amount'])))
    if projected < Decimal(str(row['amount'])):
        raise HTTPException(409, 'Возврат денег доступен после оплаты: сначала зачтите сумму в долг')
    credited = _credit(cur, deps, authorize, user, actor, company, row, key, number, day, source_kind)
    balance = _invoice_balance(cur, company, row['supplier_invoice_id'])
    if balance['overpaid'] < Decimal(str(row['amount'])):
        raise HTTPException(409, 'Возврат денег доступен после оплаты: сначала зачтите сумму в долг')
    cur.execute("""UPDATE supplier_goods_return_settlements
        SET kind='refund', status='awaiting_cash'
        WHERE company_id=%s AND source_kind=%s AND return_id=%s AND status='credited'""",
                (company, source_kind, row['id']))
    settlement = current_settlement(cur, company, source_kind, row['id'])
    return dict(credited, kind='refund', status='awaiting_cash', settlementStatus='awaiting_cash',
                nonCash=True, stockUnchanged=True, operationId=credited.get('operationId'))


def _confirm_cash(cur, deps, authorize, user, actor, company, row, existing, key, number, day, source_kind):
    if not existing or existing['kind'] != 'refund' or existing['status'] != 'awaiting_cash':
        raise HTTPException(409, 'Сначала зафиксируйте требование вернуть деньги')
    if os.getenv('SUPPLIER_PAYMENTS_ENABLED') != '1' or os.getenv('SUPPLIER_SETTLEMENTS_ENABLED') != '1':
        raise HTTPException(409, 'Возвраты денег пока отключены')
    command = dict(requestId=key, documentKind='invoice', documentId=row['supplier_invoice_id'],
                   kind='refund', amount=str(row['amount']), paidAt=day.isoformat(),
                   reason=f"Возврат денег № {number} по возврату #{row['id']}")
    if source_kind == 'main':
        result = _refund_main_invoice(cur, deps, user, company, row, command)
    else:
        result = execute_in_transaction(cur, authorize, user['id'], company, command,
                                        validate_new=validate_dispatch)
    cur.execute("""UPDATE supplier_goods_return_settlements
        SET status='refunded', refund_operation_id=%s,
            confirmation_document_number=%s, confirmation_document_date=%s,
            confirmation_actor_id=%s, confirmation_request_id=%s
        WHERE company_id=%s AND source_kind=%s AND return_id=%s AND status='awaiting_cash'
        RETURNING *""",
                (result.get('operationId'), number, day, actor['id'], key, company, source_kind, row['id']))
    saved = cur.fetchone()
    if not saved:
        raise HTTPException(409, 'Возврат денег уже подтверждён')
    payload = dict(id=row['id'], kind='refund', status='refunded', amount=str(row['amount']),
                   nonCash=False, stockUnchanged=True)
    if result.get('operationId'):
        payload['operationId'] = result['operationId']
    if result.get('projectPaymentId'):
        payload['projectPaymentId'] = result['projectPaymentId']
    return payload


def _require_main_refund_ready(cur, deps, user, company, row):
    authorize = deps.get('main_finance_write')
    if not callable(authorize):
        raise HTTPException(503, 'Сервис расчётов основного склада не подготовлен')
    authorize(cur, user['id'], company)
    cur.execute("""SELECT i.id, i.warehouse_invoice_id, i.supplier_id, i.amount, i.paid_amount, i.status,
                          COALESCE(i.project_name,'') AS project_name, COALESCE(i.work_package,'') AS work_package,
                          w.id AS receipt_id, w.supplier_invoice_id, COALESCE(w.project,'') AS project,
                          w.location, w.warehouse_target
        FROM supplier_invoices i
        JOIN warehouse_invoices w ON w.id=i.warehouse_invoice_id AND w.company_id=i.company_id
            AND w.supplier_invoice_id=i.id AND w.supplier_id=i.supplier_id
        WHERE i.id=%s AND i.company_id=%s
          AND COALESCE(i.project_name,'')='' AND i.offer_id IS NULL AND i.request_id IS NULL
          AND w.warehouse_target='main' AND w.location='Основной склад'
        FOR UPDATE OF i,w""",
                (row['supplier_invoice_id'], company))
    source = cur.fetchone()
    if not source or source['receipt_id'] != row['warehouse_invoice_id']:
        raise HTTPException(409, 'Возврат денег основного склада требует однозначной связи счёта и накладной')
    return source


def _refund_main_invoice(cur, deps, user, company, row, body):
    # Main receipts keep a reciprocal invoice outside the invoice-only payment
    # journal, the same boundary already used by main-warehouse credits.
    source = _require_main_refund_ready(cur, deps, user, company, row)
    actor = deps['main_finance_write'](cur, user['id'], company)
    amount = Decimal(str(body['amount']))
    balance = _invoice_balance(cur, company, source['id'])
    if amount > balance['overpaid'] or amount > balance['paid']:
        raise HTTPException(400, 'Сумма выходит за пределы долга документа')
    paid = balance['paid'] - amount
    cur.execute("""INSERT INTO project_payments
        (company_id,project_name,work_package,amount,note,date,added_by)
        VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                (company, source['location'] or 'Основной склад', source['work_package'], -amount,
                 body['reason'], body['paidAt'], actor['name']))
    payment_id = cur.fetchone()['id']
    status = 'Оплачен' if paid >= balance['effective'] else 'Частично оплачен' if paid > 0 else 'Утверждён'
    if source.get('status') and not payment_status_eligible('invoice', source):
        status = source['status']
    cur.execute("""UPDATE supplier_invoices SET paid_amount=%s,status=%s,paid_by=%s,paid_at=%s
                   WHERE id=%s AND company_id=%s""",
                (paid, status, actor['name'], body['paidAt'], source['id'], company))
    warehouse_status = 'Оплачена' if paid == balance['amount'] else 'Частично оплачена' if paid > 0 else 'К оплате'
    cur.execute("""UPDATE warehouse_invoices SET paid_amount=%s,accounting_status=%s,paid_by=%s,paid_at=%s
                   WHERE id=%s AND company_id=%s""",
                (paid, warehouse_status, actor['name'], body['paidAt'], source['receipt_id'], company))
    return dict(projectPaymentId=payment_id, kind='refund', amount=format(amount, '.2f'))


def _choose_replace(cur, company, actor, row, key, number, day, source_kind):
    if source_kind == 'delivery':
        cur.execute("""SELECT 1 FROM supplier_goods_return_credits c
            WHERE c.company_id=%s AND c.return_id=%s
              AND NOT EXISTS (SELECT 1 FROM supplier_payment_operations rev
                              WHERE rev.company_id=c.company_id AND rev.reverses_id=c.operation_id)""",
                    (company, row['id']))
        if cur.fetchone():
            raise HTTPException(409, 'Корректировка долга уже проведена, замена создаст второй долг')
    else:
        cur.execute("""SELECT 1 FROM supplier_main_return_credits
            WHERE company_id=%s AND return_id=%s""", (company, row['id']))
        if cur.fetchone():
            raise HTTPException(409, 'Корректировка долга уже проведена, замена создаст второй долг')
    cur.execute("""INSERT INTO supplier_goods_return_settlements
        (company_id,source_kind,return_id,kind,status,document_number,document_date,actor_id,request_id)
        VALUES (%s,%s,%s,'replace','awaiting_replacement',%s,%s,%s,%s)
        RETURNING *""", (company, source_kind, row['id'], number, day, actor['id'], key))
    settlement = cur.fetchone()
    return dict(id=row['id'], kind='replace', status='awaiting_replacement', amount=str(row['amount']),
                nonCash=True, stockUnchanged=True, settlementStatus=settlement['status'])


def _receive_replace(cur, deps, actor, company, row, existing, key, number, day, source_kind):
    if not existing or existing['kind'] != 'replace' or existing['status'] != 'awaiting_replacement':
        raise HTTPException(409, 'Сначала зафиксируйте решение о замене')
    deps['lock_stock'](cur)
    qty = Decimal(str(row['quantity']))
    if source_kind == 'delivery':
        _restore_object_stock(cur, actor, company, row, qty, day, number)
    else:
        _restore_main_stock(cur, actor, company, row, qty, day, number)
    cur.execute("""UPDATE supplier_goods_return_settlements
        SET status='replaced', confirmation_document_number=%s, confirmation_document_date=%s,
            confirmation_actor_id=%s, confirmation_request_id=%s
        WHERE company_id=%s AND source_kind=%s AND return_id=%s AND status='awaiting_replacement'
        RETURNING *""", (number, day, actor['id'], key, company, source_kind, row['id']))
    if not cur.fetchone():
        raise HTTPException(409, 'Замена уже принята')
    return dict(id=row['id'], kind='replace', status='replaced', amount=str(row['amount']),
                nonCash=True, stockUnchanged=False)


def _restore_object_stock(cur, actor, company, row, qty, day, number):
    cur.execute("""SELECT id, quantity FROM materials
        WHERE id=%s AND company_id=%s FOR UPDATE""", (row['material_id'], company))
    stock = cur.fetchone()
    if not stock:
        raise HTTPException(409, 'Исходный остаток возврата не найден')
    cur.execute("""UPDATE materials SET quantity=quantity+%s
        WHERE id=%s AND company_id=%s RETURNING quantity""", (qty, stock['id'], company))
    saved = cur.fetchone()
    if not saved or Decimal(str(saved['quantity'])) != Decimal(str(stock['quantity'])) + qty:
        raise HTTPException(409, 'Не удалось сохранить точный остаток после замены')
    insert_movement(cur, company_id=company, project_id=row['project_id'], material=row['material_name'],
                    movement_type='приход (замена поставщика)', quantity=qty, unit=row['unit'],
                    date=day.isoformat(), project=row['project'], issued_by=actor['name'],
                    work_package=row['work_package'], date_time=movement_timestamp(),
                    source_type='supplier_return_replacement', source_id=row['id'],
                    source_invoice_id=row['warehouse_invoice_id'], source_invoice_line_index=0)


def _restore_main_stock(cur, actor, company, row, qty, day, number):
    from ..warehouse_distribution.models import MAIN
    from ..warehouse_distribution.service import normalized_unit_sql
    cur.execute(f"""SELECT id, quantity FROM warehouse_main WHERE company_id=%s AND lower(name)=lower(%s)
              AND {normalized_unit_sql()}={normalized_unit_sql('%s')} FOR UPDATE""",
                (company, row['material_name'], row['unit']))
    stocks = cur.fetchall()
    if len(stocks) != 1:
        raise HTTPException(409, 'Остаток основного склада требует сверки')
    stock = stocks[0]
    left = exact_stock_quantity(stock['quantity']) + qty
    cur.execute("""UPDATE warehouse_main SET quantity=%s WHERE company_id=%s AND id=%s RETURNING quantity""",
                (left, company, stock['id']))
    saved = cur.fetchone()
    if not saved or exact_stock_quantity(saved['quantity']) != left:
        raise HTTPException(409, 'Не удалось сохранить точный складской остаток')
    cur.execute("""UPDATE warehouse_receipt_lots SET available_quantity=available_quantity+%s
        WHERE id=%s AND company_id=%s AND status='active' RETURNING available_quantity""",
                (qty, row['lot_id'], company))
    if cur.rowcount != 1:
        raise HTTPException(409, 'Партия изменилась')
    insert_movement(cur, company_id=company, project_id=None, material=row['material_name'],
                    movement_type='приход (замена поставщика)', quantity=qty, unit=row['unit'],
                    date=day.isoformat(), project=MAIN, issued_by=actor['name'],
                    work_package=row.get('work_package') or 'Основная',
                    date_time=movement_timestamp(), source_type='supplier_return_replacement',
                    source_id=row['id'], source_invoice_id=row['warehouse_invoice_id'],
                    source_invoice_line_index=row['line_index'])
