"""Return a standalone main-warehouse receipt, which has no project delivery."""
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import json
import os

from fastapi import Depends, HTTPException, Request, Response
from psycopg2 import DatabaseError
from psycopg2.extras import RealDictCursor

from ..request_capacity import stock_write_slot
from ..supplier_payments.routes import _headers, _query
from ..warehouse_distribution.models import MAIN, conflict, validate_source
from ..warehouse_distribution.service import exact_stock_quantity, normalized_unit_sql
from ..warehouse_distribution.routes import require_active_membership
from ..warehouse_history.clock import movement_timestamp
from ..warehouse_history.movements import insert_movement
from .goods_returns import _qty, document


def _enabled():
    return os.getenv('SUPPLIER_PAYMENTS_ENABLED') == '1' and os.getenv('SUPPLIER_SETTLEMENTS_ENABLED') == '1'


def _authority(cur, deps, user, company, action):
    context = deps['resolve_work_company_context'](
        cur, user, company, 'read' if action == 'read' else 'write',
        x_company_id=str(company), x_company_mode='company')
    require_active_membership(context)
    if action == 'handover':
        membership = context['membershipId']
        cur.execute('''SELECT r.id FROM user_company_roles r JOIN users u ON u.id=r.user_id
            JOIN companies c ON c.id=r.company_id WHERE r.id=%s AND r.user_id=%s AND r.company_id=%s
            AND u.active AND r.active AND c.active FOR SHARE OF u,c,r''',(membership,user['id'],company))
        if not cur.fetchone():
            raise HTTPException(403, 'Членство в компании больше не действует')
        context = deps['resolve_work_company_context'](
            cur, user, company, 'write', x_company_id=str(company), x_company_mode='company')
        require_active_membership(context)
        if context.get('membershipId') != membership or context.get('readOnly'):
            raise HTTPException(403, 'Нет права на изменение склада')
    actors = list(deps['effective_company_actors'](user, context))
    if (context.get('mode') != 'company' or context.get('companyId') != company
            or len(actors) != 1 or actors[0].get('role') != context.get('role')
            or actors[0].get('companyId') != company):
        raise HTTPException(403, 'Выберите одну рабочую компанию')
    actor = actors[0]
    physical = actor['role'] in deps['main_warehouse_roles']
    finance = actor['role'] in ('директор', 'бухгалтер')
    if ((action == 'handover' and not physical) or (action == 'credit' and not finance)
            or not (physical or finance)):
        raise HTTPException(403, 'Нет прав на операцию возврата с основного склада')
    if action == 'credit' and not _enabled():
        conflict('Корректировки по возвратам отключены')
    if finance and action != 'handover':
        authorize = deps['main_finance_write' if action == 'credit' else 'main_finance_read']
        actor = authorize(cur, user['id'], company)
        if actor['role'] not in ('директор', 'бухгалтер'):
            raise HTTPException(403, 'Требуются права директора или бухгалтера')
    return actor, physical, finance


def _source(cur, deps, actor, company, receipt, index, writing):
    # The reciprocal pair is the accounting evidence. Never match by name or number.
    cur.execute("""SELECT w.id,w.number,w.items,w.company_id,w.supplier_id,w.project,w.location,w.status,
               w.total_with_vat,w.supplier_invoice_id,i.amount,i.work_package,i.paid_amount,
               l.id AS lot_id,l.material_name,l.unit,l.invoice_line_index,l.received_quantity,
               l.available_quantity,l.document_quantity,l.document_unit,l.warehouse_target,
               l.warehouse_location,l.created_at::date AS received_on
        FROM warehouse_invoices w
        JOIN supplier_invoices i ON i.id=w.supplier_invoice_id AND i.company_id=w.company_id
            AND i.warehouse_invoice_id=w.id AND i.supplier_id=w.supplier_id
            AND COALESCE(i.project_name,'')='' AND i.offer_id IS NULL AND i.request_id IS NULL
            AND COALESCE(i.status,'') NOT IN ('Аннулирован','Отклонён')
        JOIN warehouse_receipt_lots l ON l.warehouse_invoice_id=w.id AND l.company_id=w.company_id
            AND l.invoice_line_index=%s AND l.status='active' AND l.project_id IS NULL
            AND COALESCE(l.project_name,'')=''
        WHERE w.company_id=%s AND w.id=%s AND w.warehouse_target='main' AND w.location=%s
            AND COALESCE(w.project,'')='' AND to_jsonb(w)->>'project_id' IS NULL
            AND w.supply_delivery_id IS NULL AND w.supply_request_id IS NULL AND w.status='Принята'
            AND NOT EXISTS (SELECT 1 FROM supplier_invoices other
                            WHERE other.warehouse_invoice_id=w.id AND other.id<>i.id)
            AND NOT EXISTS (SELECT 1 FROM warehouse_invoices other
                            WHERE other.supplier_invoice_id=i.id AND other.id<>w.id)
        """ + (' FOR UPDATE OF i,w,l' if writing else ''), (index,company,receipt,MAIN))
    row = cur.fetchone()
    if not row:
        raise HTTPException(404, 'Нет принятой партии основного склада с однозначной связью со счётом')
    validate_source(dict(row, status='active'), row)
    try:
        items = json.loads(row['items'], parse_float=Decimal) if isinstance(row['items'], str) else row['items']
        values = [Decimal(str(item['lineTotal'])) for item in items]
        if (any(not v.is_finite() or v <= 0 or v != v.quantize(Decimal('.01')) for v in values)
                or sum(values) != row['total_with_vat'] or sum(values) != row['amount']
                or any(Decimal(str(items[index].get(k) or 0)) != 0 for k in ('shortage','defective'))
                or items[index].get('conversionStatus') == 'needs_review'):
            raise ValueError()
        row['line_amount'] = values[index]
        row['package'] = items[index].get('workPackage') or items[index].get('work_package') or 'Основная'
    except (ValueError, TypeError, KeyError, IndexError, AttributeError, InvalidOperation):
        conflict('Сверьте единицы, количество и стоимость строк накладной со счётом')
    if not all(deps['has_package_access'](actor, p) for p in (row['package'], row['work_package'] or 'Основная')):
        raise HTTPException(403, 'Нет доступа к разделу накладной')
    return row


def _state(cur, row, writing):
    cur.execute("""SELECT t.*,c.document_number AS adjustment FROM supplier_main_goods_returns t
        LEFT JOIN supplier_main_return_credits c ON c.return_id=t.id AND c.company_id=t.company_id
        WHERE t.company_id=%s AND t.warehouse_invoice_id=%s AND t.line_index=%s ORDER BY t.id""",
        (row['company_id'],row['id'],row['invoice_line_index']))
    history = cur.fetchall()
    if any(t['lot_id'] != row['lot_id'] or t['supplier_invoice_id'] != row['supplier_invoice_id']
           or t['supplier_id'] != row['supplier_id'] for t in history):
        conflict('Источник предыдущего возврата изменился')
    returned = sum((t['quantity'] for t in history),Decimal(0))
    from ..supplier_payments.goods_return_settlement import replaced_quantity
    returned -= replaced_quantity(cur, row['company_id'], 'main', receipt=row['id'],
                                  line_index=row['invoice_line_index'])
    stock, available = stock_balance(cur, row, returned, writing)
    return history, returned, stock, available


def stock_balance(cur, row, returned, writing):
    cur.execute(f"""SELECT id,quantity FROM warehouse_main WHERE company_id=%s AND lower(name)=lower(%s)
              AND {normalized_unit_sql()}={normalized_unit_sql('%s')}""" + (' FOR UPDATE' if writing else ''),
              (row['company_id'],row['material_name'],row['unit']))
    stocks = cur.fetchall()
    stock = stocks[0] if len(stocks) == 1 else None
    # available_quantity is already net of distributions AND past supplier handovers.
    available = min(row['available_quantity'],row['received_quantity']-returned,
                    exact_stock_quantity(stock['quantity']) if stock else Decimal(0))
    if available < 0:
        conflict('Остаток партии требует сверки')
    return stock, available


def _handover(cur, actor, row, state, data):
    if type(data.get('lotId')) is not int or data['lotId'] != row['lot_id']:
        conflict('Проверьте выбранную партию')
    key, number, day = document({k:v for k,v in data.items() if k != 'lotId'},physical=True)
    qty = _qty(data['quantity'])
    if not qty or not row['received_on'] or day < row['received_on']:
        raise HTTPException(400, 'Укажите положительное количество и дату не раньше приёмки')
    if type(data['warehouseInvoiceId']) is not int or data['warehouseInvoiceId'] != row['id']:
        conflict('Приход изменился')
    history, returned, stock, available = state
    for t in history:
        if str(t['request_id']) == key:
            if (t['actor_id'],t['document_number'],t['quantity'],t['handed_on']) == (actor['id'],number,qty,day):
                return dict(id=t['id'])
            conflict('Номер операции уже использован')
        if t['document_number'] == number:
            conflict('Акт по этой строке уже проведён')
    if returned != _qty(data['expectedReturned']) or not stock or qty > available:
        conflict('Недостаточно свободного материала в партии. Обновите возвраты')
    def cost(q):
        return (row['line_amount']*q/row['received_quantity']).quantize(Decimal('.01'),rounding=ROUND_HALF_UP)
    amount = cost(returned+qty)-cost(returned)
    if amount <= 0:
        raise HTTPException(400, 'Сумма возврата меньше копейки')
    company, receipt, index = row['company_id'],row['id'],row['invoice_line_index']
    cur.execute("""INSERT INTO supplier_main_goods_returns
        (company_id,warehouse_invoice_id,supplier_invoice_id,supplier_id,lot_id,line_index,material_name,
         unit,quantity,amount,document_number,handed_on,actor_id,request_id)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
        (company,receipt,row['supplier_invoice_id'],row['supplier_id'],row['lot_id'],index,
         row['material_name'],row['unit'],qty,amount,number,day,actor['id'],key))
    identity = cur.fetchone()['id']
    return move_stock(cur, actor, row, stock, qty, day, number, identity, 'supplier_main_return')


def move_stock(cur, actor, row, stock, qty, day, number, identity, source_type):
    company, receipt, index = row['company_id'], row['id'], row['invoice_line_index']
    left = exact_stock_quantity(stock['quantity'])-qty
    cur.execute("""UPDATE warehouse_main SET quantity=%s WHERE company_id=%s AND id=%s AND quantity>=%s
                   RETURNING quantity""", (left,company,stock['id'],qty))
    saved = cur.fetchone()
    if not saved or exact_stock_quantity(saved['quantity']) != left:
        conflict('Не удалось сохранить точный складской остаток')
    cur.execute("""UPDATE warehouse_receipt_lots SET available_quantity=available_quantity-%s
        WHERE id=%s AND company_id=%s AND status='active' AND available_quantity>=%s""",
        (qty,row['lot_id'],company,qty))
    if cur.rowcount != 1:
        conflict('Партия изменилась')
    cur.execute("""INSERT INTO warehouse_movements(company_id,material_name,from_location,to_location,
        quantity,unit,work_package,date,created_by,notes,source_invoice_id,source_invoice_line_index)
        VALUES(%s,%s,%s,'Возврат поставщику',%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
        (company,row['material_name'],MAIN,qty,row['unit'],row['package'],day.isoformat(),actor['name'],
         f'Акт № {number}, возврат #{identity}',receipt,index))
    movement = cur.fetchone()['id']
    cur.execute("""INSERT INTO warehouse_lot_movements(lot_id,company_id,warehouse_movement_id,
        operation_type,quantity,unit,from_location,to_location,created_by)
        VALUES(%s,%s,%s,'supplier_return',%s,%s,%s,'Возврат поставщику',%s)""",
        (row['lot_id'],company,movement,qty,row['unit'],MAIN,actor['name']))
    insert_movement(cur, company_id=company, project_id=None, material=row['material_name'],
                    movement_type='расход (возврат поставщику)', quantity=qty, unit=row['unit'],
                    date=day.isoformat(), project=MAIN, issued_by=actor['name'], work_package=row['package'],
                    date_time=movement_timestamp(), source_type=source_type, source_id=identity,
                    source_invoice_id=receipt, source_invoice_line_index=index)
    return dict(id=identity)


def _credit(cur, actor, row, identity, data):
    key, number, day = document(data)
    company, invoice = row['company_id'],row['supplier_invoice_id']
    cur.execute("""SELECT * FROM supplier_main_goods_returns WHERE company_id=%s AND id=%s
        AND warehouse_invoice_id=%s AND lot_id=%s AND supplier_invoice_id=%s AND supplier_id=%s FOR UPDATE""",
        (company,identity,row['id'],row['lot_id'],invoice,row['supplier_id']))
    returned = cur.fetchone()
    if not returned:
        raise HTTPException(404, 'Возврат по этой накладной не найден')
    if day < returned['handed_on']:
        raise HTTPException(400, 'Дата корректировки раньше даты передачи')
    from ..supplier_payments.goods_return_settlement import assert_credit_allowed, record_credit
    assert_credit_allowed(cur, company, 'main', identity)
    cur.execute("""SELECT * FROM supplier_main_return_credits WHERE company_id=%s AND return_id=%s""",
                (company,identity))
    old = cur.fetchone()
    result = dict(id=identity, nonCash=True, amount=str(returned['amount']))
    if old:
        if (str(old['request_id']),old['actor_id'],old['document_number'],old['document_date']) == (
                key,actor['id'],number,day):
            record_credit(cur, company, 'main', identity, actor['id'], key, number, day)
            return result
        conflict('Возврат уже зачтён')
    from ..supplier_payments.settlements import credits
    if credits(cur,company,invoice)+returned['amount'] > row['amount']:
        conflict('Корректировка превышает сумму счёта')
    cur.execute("""INSERT INTO supplier_main_return_credits
        (company_id,supplier_invoice_id,return_id,document_number,document_date,actor_id,request_id)
        VALUES (%s,%s,%s,%s,%s,%s,%s)""",(company,invoice,identity,number,day,actor['id'],key))
    record_credit(cur, company, 'main', identity, actor['id'], key, number, day)
    return result


def register_main_returns(app, deps):
    from .return_batches import post_batch
    path = '/companies/{company_id}/supplier-returns/main/{receipt_id}/{line_index}'

    def run(request, response, user, company, receipt, index, data=None, identity=None, *, batch=False):
        _headers(request,company)
        _query(request,())
        response.headers['Cache-Control']='no-store'
        if not batch and (not 0 < receipt <= 2147483647 or not 0 <= index < 500):
            raise HTTPException(400, 'Выберите исходную строку накладной')
        action = 'credit' if identity is not None else 'handover' if data is not None else 'read'
        conn = deps['get_db']()
        try:
            conn.autocommit = False
            with conn,conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SET LOCAL lock_timeout='4s'")
                cur.execute("SELECT to_regclass('supplier_main_return_credits') IS NOT NULL AS ready")
                if not cur.fetchone()['ready']:
                    conflict('Возвраты с основного склада ещё не подключены')
                if action == 'handover':
                    deps['lock_stock'](cur)
                if data is not None:
                    cur.execute('SELECT pg_advisory_xact_lock(%s,%s)', (1735289201,company))
                actor, physical, finance = _authority(cur,deps,user,company,action)
                if batch:
                    return post_batch(cur, deps, user, actor, company, data)
                row = _source(cur,deps,actor,company,receipt,index,data is not None)
                if action == 'credit':
                    return _credit(cur,actor,row,identity,data)
                state = _state(cur,row,data is not None)
                if action == 'handover':
                    return _handover(cur,actor,row,state,data)
                history, returned, _, available = state
                from ..supplier_payments.goods_return_settlement import load_settlements, project_item
                settlements = load_settlements(cur, company, 'main', [t['id'] for t in history])
                items = [project_item(dict(id=t['id'],documentNumber=t['document_number'],documentDate=t['handed_on'].isoformat(),
                              quantity=str(t['quantity']),adjusted=bool(t['adjustment']),
                              **(dict(amount=str(t['amount']),adjustment=t['adjustment']) if finance else {})),
                              settlements.get(t['id']), finance)
                         for t in history]
                return dict(warehouseInvoiceId=receipt,lotId=row['lot_id'],number=row['number'],unit=row['unit'],material=row['material_name'],
                            invoiceLineIndex=index,available=str(available),returned=str(returned),items=items,
                            canReturn=physical,canAdjust=finance and _enabled())
        except DatabaseError as error:
            if error.pgcode in ('23503','23505','23514','55P03','40P01','40001'):
                conflict('Проверьте номер документа и обновите возвраты')
            raise
        finally:
            conn.close()

    @app.post('/companies/{company_id}/supplier-returns/batch')
    def batch_handover(company_id:int, data:dict, request:Request, response:Response,
                       user:dict=Depends(deps['get_current_user']), _slot=Depends(stock_write_slot)):
        return run(request, response, user, company_id, None, None, data, batch=True)

    @app.get(path)
    def main_returns(company_id:int, receipt_id:int, line_index:int, request:Request, response:Response,
                     user:dict=Depends(deps['get_current_user'])):
        return run(request,response,user,company_id,receipt_id,line_index)

    @app.post(path)
    def main_handover(company_id:int, receipt_id:int, line_index:int, data:dict, request:Request,
                      response:Response, user:dict=Depends(deps['get_current_user']), _slot=Depends(stock_write_slot)):
        return run(request,response,user,company_id,receipt_id,line_index,data)

    @app.post(path+'/{return_id}/credit')
    def main_credit(company_id:int, receipt_id:int, line_index:int, return_id:int, data:dict,
                    request:Request, response:Response, user:dict=Depends(deps['get_current_user'])):
        return run(request,response,user,company_id,receipt_id,line_index,data,return_id)

    @app.post(path+'/{return_id}/settlement')
    def main_settlement(company_id:int, receipt_id:int, line_index:int, return_id:int, data:dict,
                        request:Request, response:Response, user:dict=Depends(deps['get_current_user'])):
        from ..supplier_payments.goods_return_settlement import apply_main, settlement_document
        _headers(request, company_id)
        _query(request, ())
        response.headers['Cache-Control'] = 'no-store'
        kind = (data or {}).get('kind')
        action = 'handover' if kind == 'replace_receive' else 'credit'
        conn = deps['get_db']()
        try:
            conn.autocommit = False
            with conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
                actor, _, _ = _authority(cur, deps, user, company_id, action)
        finally:
            conn.close()
        settlement_document(data)
        return apply_main(deps, user, company_id, receipt_id, line_index, return_id, data, actor)


def main_return_lines(cur, receipts, actors, warehouse_roles):
    """Batch hints only for already visible main receipts. Commands recheck all evidence."""
    companies = [cid for cid, actor in actors.items() if actor['role'] in (*warehouse_roles,'бухгалтер')]
    ids = [r[0] for r in receipts if r[33] in companies and r[6] == MAIN and not r[7]
           and r[13] == 'Принята' and r[22] == 'main' and r[32] and not r[18]]
    if not ids:
        return {}
    cur.execute("SELECT to_regclass('supplier_main_return_credits') IS NOT NULL")
    if not cur.fetchone()[0]:
        return {}
    cur.execute("""SELECT l.company_id,l.warehouse_invoice_id,l.invoice_line_index,
                   count(t.id) FILTER (WHERE c.return_id IS NULL)
        FROM warehouse_receipt_lots l
        JOIN warehouse_invoices w ON w.company_id=l.company_id AND w.id=l.warehouse_invoice_id
        JOIN supplier_invoices i ON i.id=w.supplier_invoice_id AND i.company_id=w.company_id
            AND i.warehouse_invoice_id=w.id AND i.supplier_id=w.supplier_id
            AND COALESCE(i.project_name,'')='' AND i.offer_id IS NULL AND i.request_id IS NULL
            AND COALESCE(i.status,'') NOT IN ('Аннулирован','Отклонён')
        LEFT JOIN supplier_main_goods_returns t ON t.company_id=l.company_id
            AND t.warehouse_invoice_id=l.warehouse_invoice_id AND t.lot_id=l.id
        LEFT JOIN supplier_main_return_credits c ON c.company_id=t.company_id AND c.return_id=t.id
        WHERE l.company_id=ANY(%s) AND l.warehouse_invoice_id=ANY(%s)
          AND l.warehouse_target='main' AND l.status='active' AND l.project_id IS NULL
        GROUP BY l.company_id,l.warehouse_invoice_id,l.invoice_line_index""", (companies,ids))
    return {(company,receipt,index):pending for company,receipt,index,pending in cur.fetchall()}
