"""Physical return of an accepted project delivery. No cash or debt write here."""
from datetime import date, datetime
from decimal import Decimal, ROUND_HALF_UP, InvalidOperation
from uuid import UUID
from zoneinfo import ZoneInfo
import os

from fastapi import Depends, HTTPException, Request, Response
from psycopg2 import DatabaseError
from psycopg2.extras import RealDictCursor

from ..material_traceability.guards import outbound_from_receipt
from ..request_capacity import stock_write_slot
from ..supplier_payments.routes import _headers, _query
from ..warehouse_history.clock import movement_timestamp
from ..warehouse_history.movements import insert_movement


def require_schema(cur):
    cur.execute("""SELECT to_regclass('supplier_goods_returns') IS NOT NULL
                   AND to_regclass('supplier_goods_return_credits') IS NOT NULL AS ready""")
    if not cur.fetchone()['ready']:
        raise HTTPException(409, 'Учёт возвратов ещё не подключён')


def mark_returns(cur, rows, roles):
    """Only company-scoped internal deliveries. Never project prices on this list."""
    visible = {(r.get('companyId'),r['id']):r for r in rows if r.get('status') == 'Принято'
               and r.get('qualityStatus') == 'Принято' and r.get('companyId') in roles}
    if not visible:
        return
    cur.execute("SELECT to_regclass('supplier_goods_return_credits') IS NOT NULL AS ready")
    if not cur.fetchone()['ready']:
        return
    cur.execute("SELECT to_regclass('supplier_payment_receipt_relations') IS NOT NULL AS ready")
    proof_rows = []
    if cur.fetchone()['ready']:
        cur.execute("""SELECT r.company_id,r.source_delivery_id,
            count(t.id) FILTER (WHERE c.operation_id IS NULL) AS pending
        FROM supplier_payment_receipt_relations r
        JOIN supplier_receipt_line_proofs pr ON pr.company_id=r.company_id AND pr.receipt_relation_id=r.id
        JOIN warehouse_invoices w ON w.company_id=r.company_id AND w.id=r.warehouse_invoice_id
            AND w.supply_delivery_id=r.source_delivery_id AND w.status='Принята'
            AND w.warehouse_target IN ('object','main')
        LEFT JOIN supplier_goods_returns t ON t.company_id=r.company_id AND t.delivery_id=r.source_delivery_id
        LEFT JOIN supplier_goods_return_credits c ON c.company_id=t.company_id AND c.return_id=t.id
            AND NOT EXISTS (SELECT 1 FROM supplier_payment_operations rev
                            WHERE rev.company_id=c.company_id AND rev.reverses_id=c.operation_id)
        WHERE r.company_id=ANY(%s) AND r.source_delivery_id=ANY(%s)
        GROUP BY r.company_id,r.source_delivery_id""",
        (list({k[0] for k in visible}),[k[1] for k in visible]))
        proof_rows = cur.fetchall()
    marked = set()
    for item in proof_rows:
        delivery = visible.get((item['company_id'],item['source_delivery_id']))
        if delivery:
            delivery.update(goodsReturnAvailable=True, pendingReturns=item['pending'])
            marked.add((item['company_id'], item['source_delivery_id']))
    from ..supplier_payments.partial_receipt_runtime import managed_receipts_enabled
    if managed_receipts_enabled():
        return
    cur.execute("""SELECT d.company_id, d.id AS source_delivery_id,
            count(t.id) FILTER (WHERE c.operation_id IS NULL) AS pending
        FROM supply_deliveries d
        JOIN warehouse_invoices w ON w.company_id=d.company_id AND w.supply_delivery_id=d.id
            AND w.status='Принята' AND w.warehouse_target='main' AND w.location='Основной склад'
        LEFT JOIN supplier_goods_returns t ON t.company_id=d.company_id AND t.delivery_id=d.id
        LEFT JOIN supplier_goods_return_credits c ON c.company_id=t.company_id AND c.return_id=t.id
            AND NOT EXISTS (SELECT 1 FROM supplier_payment_operations rev
                            WHERE rev.company_id=c.company_id AND rev.reverses_id=c.operation_id)
        WHERE d.company_id=ANY(%s) AND d.id=ANY(%s)
          AND d.status='Принято' AND d.quality_status='Принято' AND d.received_at IS NOT NULL
        GROUP BY d.company_id, d.id""",
        (list({k[0] for k in visible}), [k[1] for k in visible]))
    for item in cur.fetchall():
        key = (item['company_id'], item['source_delivery_id'])
        delivery = visible.get(key)
        if delivery and key not in marked:
            delivery.update(goodsReturnAvailable=True, pendingReturns=item['pending'])


def document(data, *, physical=False):
    fields = {'requestId', 'documentNumber', 'documentDate', 'confirmed'}
    if physical:
        fields.update(('quantity', 'expectedReturned', 'warehouseInvoiceId'))
    if set(data) != fields or data.get('confirmed') is not True:
        raise HTTPException(400, 'Проверьте поля и подтвердите операцию')
    number = data['documentNumber']
    if not isinstance(number, str) or not number.strip() or len(number)>80 or not number.isprintable():
        raise HTTPException(400, 'Укажите номер документа до 80 символов')
    try:
        key = str(UUID(data['requestId']))
        day = date.fromisoformat(data['documentDate'])
        if day.isoformat() != data['documentDate'] or day > datetime.now(ZoneInfo('Europe/Moscow')).date():
            raise ValueError()
    except (ValueError, TypeError, AttributeError):
        raise HTTPException(400, 'Проверьте дату документа и номер операции') from None
    return key, ' '.join(number.upper().split()), day


def _qty(value):
    try:
        qty = Decimal(str(value).strip().replace(',', '.'))
        if not qty.is_finite() or not 0 <= qty < 10**10 or qty != qty.quantize(Decimal('.0001')):
            raise ValueError()
        return qty
    except (ValueError, InvalidOperation):
        raise HTTPException(400, 'Проверьте количество, допустимо до четырёх знаков после запятой') from None


def _source(cur, deps, user, company, delivery, writing):
    context = deps['resolve_work_company_context'](
        cur, user, company, 'write' if writing else 'read', x_company_id=str(company), x_company_mode='company')
    actors = list(deps['effective_company_actors'](user, context))
    if (context.get('mode') != 'company' or context.get('companyId') != company
            or len(actors) != 1 or context.get('source') != 'membership'):
        raise HTTPException(403, 'Нужна рабочая компания')
    actor = actors[0]
    role = actor.get('role')
    physical = role in deps['warehouse_roles']
    finance = role in ('директор', 'бухгалтер')
    if not physical and (writing or not finance):
        raise HTTPException(403, 'Нет права на возврат со склада')
    scope, params = deps['fulfilment_visibility'](
        cur, user, 'd.company_id', 'd.project', 'd.work_package', str(company), 'company')
    require_schema(cur)
    if writing:
        deps['lock_stock'](cur)
    cur.execute("SELECT to_regclass('supplier_payment_receipt_relations') IS NOT NULL AS ready")
    row = None
    if cur.fetchone()['ready']:
        cur.execute("""SELECT d.company_id,d.id,d.project_id,d.project,d.work_package,d.supplier_id,
                    d.material_name,d.unit,d.source_supplier_invoice_id AS invoice_id,
                    w.id AS receipt_id,w.number,w.warehouse_target,pr.quantity,pr.amount,
                    (d.received_at AT TIME ZONE 'Europe/Moscow')::date AS received_on,
                    COALESCE((to_jsonb(p)->>'archived')::boolean,FALSE) AS archived
            FROM supply_deliveries d
            JOIN projects p ON p.id=d.project_id AND p.company_id=d.company_id AND p.name=d.project
            JOIN warehouse_invoices w ON w.company_id=d.company_id AND w.supply_delivery_id=d.id
                AND w.supplier_id=d.supplier_id AND w.status='Принята' AND w.source_type='supply_delivery'
                AND (
                    (w.warehouse_target='object' AND w.project_id=d.project_id AND w.project=d.project)
                    OR (w.warehouse_target='main' AND w.location='Основной склад'
                        AND (w.project=d.project OR COALESCE(w.project,'')=''))
                )
            JOIN supplier_payment_receipt_relations r ON r.company_id=d.company_id
                AND r.source_delivery_id=d.id AND r.warehouse_invoice_id=w.id
            JOIN supplier_receipt_line_proofs pr ON pr.company_id=d.company_id AND pr.receipt_relation_id=r.id
                AND pr.quantity=d.received_quantity::numeric AND pr.amount=r.amount
            JOIN supplier_invoice_lines l ON l.company_id=d.company_id AND l.id=pr.invoice_line_id
                AND l.material_name=d.material_name AND l.unit=d.unit AND l.work_package=d.work_package
            JOIN supplier_invoice_line_specs s ON s.company_id=d.company_id AND s.id=l.spec_id
                AND s.invoice_id=d.source_supplier_invoice_id
            JOIN supplier_invoices i ON i.id=s.invoice_id AND i.company_id=d.company_id
                AND i.supplier_id=d.supplier_id AND i.project_name=d.project
            WHERE d.id=%s AND d.company_id=%s AND d.status='Принято' AND d.quality_status='Принято'
                AND d.received_at IS NOT NULL AND (""" + scope + ')' +
            (' FOR UPDATE OF d,w FOR SHARE OF p' if writing else ''), (delivery, company, *params))
        row = cur.fetchone()
    if not row:
        # Test copies keep line-proof receipts off. A project delivery received
        # onto the main warehouse still has to be returnable from that stock.
        from ..supplier_payments.partial_receipt_runtime import managed_receipts_enabled
        if managed_receipts_enabled():
            raise HTTPException(404, 'Нужна принятая без замечаний поставка с подтверждённой строкой счёта')
        cur.execute("""SELECT d.company_id,d.id,p.id AS project_id,d.project,d.work_package,d.supplier_id,
                    d.material_name,d.unit,
                    COALESCE(d.source_supplier_invoice_id, i.id) AS invoice_id,
                    w.id AS receipt_id,w.number,w.warehouse_target,
                    d.received_quantity::numeric AS quantity,
                    COALESCE(w.total_with_vat, w.total_base, d.received_quantity * d.price_per_unit) AS amount,
                    (d.received_at AT TIME ZONE 'Europe/Moscow')::date AS received_on,
                    COALESCE((to_jsonb(p)->>'archived')::boolean,FALSE) AS archived
            FROM supply_deliveries d
            JOIN projects p ON p.company_id=d.company_id AND p.name=d.project
                AND (d.project_id IS NULL OR p.id=d.project_id)
            JOIN warehouse_invoices w ON w.company_id=d.company_id AND w.supply_delivery_id=d.id
                AND w.supplier_id=d.supplier_id AND w.status='Принята' AND w.source_type='supply_delivery'
                AND w.warehouse_target='main' AND w.location='Основной склад'
                AND (w.project=d.project OR COALESCE(w.project,'')='')
            JOIN supplier_invoices i ON i.company_id=d.company_id AND i.supplier_id=d.supplier_id
                AND i.project_name=d.project
                AND (i.id=d.source_supplier_invoice_id OR i.warehouse_invoice_id=w.id
                     OR (i.request_id=d.request_id AND i.offer_id=d.offer_id))
                AND COALESCE(i.status,'') NOT IN ('Аннулирован','Отклонён')
            WHERE d.id=%s AND d.company_id=%s AND d.status='Принято' AND d.quality_status='Принято'
                AND d.received_at IS NOT NULL AND (""" + scope + ')' +
            (' FOR UPDATE OF d,w FOR SHARE OF p' if writing else ''), (delivery, company, *params))
        rows = cur.fetchall()
        if len(rows) != 1 or not rows[0].get('invoice_id'):
            raise HTTPException(404, 'Нужна принятая без замечаний поставка с подтверждённой строкой счёта')
        row = rows[0]
    if writing and row['archived']:
        raise HTTPException(409, 'Объект в архиве')
    if physical:
        deps['require_project_or_warehouse_access'](actor, row['project'])
    if finance:
        deps['finance_read'](cur, user['id'], company, row['project'], row['work_package'])
    return row, actor, physical, finance


def _stock(cur, row, writing):
    company, receipt = row['company_id'], row['receipt_id']
    if row.get('warehouse_target') == 'main':
        cur.execute("""SELECT m.id,m.quantity FROM warehouse_main m
            WHERE m.company_id=%s AND m.name=%s AND m.unit=%s
            ORDER BY m.id""" + (' FOR UPDATE' if writing else ''),
            (company, row['material_name'], row['unit']))
        records = cur.fetchall()
    else:
        cur.execute("""SELECT m.id,m.quantity FROM materials m
            WHERE m.company_id=%s AND m.project=%s AND m.name=%s AND m.unit=%s
              AND COALESCE(m.work_package,'')=COALESCE(%s,'')
              AND COALESCE(to_jsonb(m)->>'project_id',%s)=%s""" + (' FOR UPDATE' if writing else ''),
            (company,row['project'],row['material_name'],row['unit'],row['work_package'],
             str(row['project_id']),str(row['project_id'])))
        records = cur.fetchall()
    if len(records) != 1:
        return None, Decimal(0)
    cur.execute("SELECT to_regclass('warehouse_receipt_lots') IS NOT NULL AS lots")
    lot = None
    if cur.fetchone()['lots']:
        cur.execute("""SELECT id, available_quantity FROM warehouse_receipt_lots
            WHERE company_id=%s AND warehouse_invoice_id=%s AND status='active'
            ORDER BY id""" + (' FOR UPDATE' if writing else ''), (company, receipt))
        lots = cur.fetchall()
        if lots:
            # Object receipts with a lot stay on the allocated-lot path.
            # A main-warehouse supply receipt owns exactly one lot.
            if row.get('warehouse_target') != 'main' or len(lots) != 1:
                return None, Decimal(0)
            lot = lots[0]
    stock = dict(records[0])
    if lot:
        stock['lot_id'] = lot['id']
        return stock, Decimal(str(lot['available_quantity'] or 0))
    return stock, row['quantity'] - outbound_from_receipt(cur, company, receipt)


def _load(cur, row, writing, finance):
    cur.execute("""SELECT t.*,c.document_number AS adjustment FROM supplier_goods_returns t
        LEFT JOIN supplier_goods_return_credits c ON c.return_id=t.id AND c.company_id=t.company_id
          AND NOT EXISTS (SELECT 1 FROM supplier_payment_operations rev
                          WHERE rev.company_id=t.company_id AND rev.reverses_id=c.operation_id)
        WHERE t.company_id=%s AND t.delivery_id=%s ORDER BY t.id""", (row['company_id'],row['id']))
    previous = cur.fetchall()
    from ..supplier_payments.goods_return_settlement import replaced_quantity
    qty = sum((v['quantity'] for v in previous),Decimal(0))
    qty -= replaced_quantity(cur, row['company_id'], 'delivery', receipt=row['receipt_id'], delivery=row['id'])
    stock, source_left = _stock(cur,row,writing)
    if stock and stock.get('lot_id'):
        # Lot balance already excludes earlier returns and movements.
        available = max(Decimal(0), min(source_left, Decimal(str(stock['quantity'] or 0))))
    else:
        available = max(Decimal(0), min(source_left-qty, Decimal(str(stock['quantity'] or 0)))) if stock else Decimal(0)
    if writing:
        return stock, previous, qty, available
    from ..supplier_payments.goods_return_settlement import load_settlements, project_item
    settlements = load_settlements(cur, row['company_id'], 'delivery', [v['id'] for v in previous])
    items = [project_item(dict(id=v['id'], documentNumber=v['document_number'], documentDate=v['handed_on'].isoformat(),
                  quantity=str(v['quantity']), adjusted=bool(v['adjustment']),
                  **(dict(amount=str(v['amount']),adjustment=v['adjustment']) if finance else {})),
                  settlements.get(v['id']), finance) for v in previous]
    return dict(warehouseInvoiceId=row['receipt_id'], number=row['number'], unit=row['unit'],
                available=str(available), returned=str(qty), items=items)


def _handover(cur, row, actor, data):
    key, number, day = document(data,physical=True)
    qty = _qty(data['quantity'])
    if not qty or day < row['received_on']:
        raise HTTPException(400, 'Укажите положительное количество и дату не раньше приёмки')
    if type(data['warehouseInvoiceId']) is not int or data['warehouseInvoiceId'] != row['receipt_id']:
        raise HTTPException(409, 'Приход изменился')
    stock, previous, returned, available = _load(cur,row,True,False)
    for old in previous:
        if str(old['request_id']) == key:
            if (old['actor_id'],old['document_number'],old['quantity'],old['handed_on']) == (actor['id'],number,qty,day):
                return {'id':old['id']}
            raise HTTPException(409, 'Номер операции уже использован')
        if old['document_number'] == number:
            raise HTTPException(409, 'Возврат по этому документу уже проведён')
    if returned != _qty(data['expectedReturned']) or not stock or qty > available:
        raise HTTPException(409, 'Остаток изменился или недостаточен, обновите возвраты')
    def to_money(total):
        return (row['amount'] * total / row['quantity']).quantize(Decimal('.01'), rounding=ROUND_HALF_UP)
    amount = to_money(returned+qty) - to_money(returned)
    if amount <= 0:
        raise HTTPException(400, 'Сумма возврата меньше копейки')
    company = row['company_id']
    cur.execute("""INSERT INTO supplier_goods_returns
        (company_id,project_id,delivery_id,warehouse_invoice_id,supplier_invoice_id,supplier_id,
         material_id,material_name,unit,quantity,amount,document_number,handed_on,actor_id,request_id)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
        (company,row['project_id'],row['id'],row['receipt_id'],row['invoice_id'],row['supplier_id'],
         stock['id'],row['material_name'],row['unit'],qty,amount,number,day,actor['id'],key))
    identity = cur.fetchone()['id']
    stock_table = 'warehouse_main' if row.get('warehouse_target') == 'main' else 'materials'
    cur.execute(f"""UPDATE {stock_table} SET quantity=quantity-%s
        WHERE id=%s AND company_id=%s AND quantity>=%s RETURNING quantity""", (qty,stock['id'],company,qty))
    saved = cur.fetchone()
    if not saved or Decimal(str(saved['quantity'])) != Decimal(str(stock['quantity'])) - qty:
        raise HTTPException(409, 'Не удалось сохранить точный остаток на складе')
    if stock.get('lot_id'):
        cur.execute("""UPDATE warehouse_receipt_lots SET available_quantity=available_quantity-%s
            WHERE id=%s AND company_id=%s AND status='active' AND available_quantity>=%s""",
            (qty, stock['lot_id'], company, qty))
        if cur.rowcount != 1:
            raise HTTPException(409, 'Партия изменилась')
    insert_movement(cur, company_id=company, project_id=row['project_id'], material=row['material_name'],
                    movement_type='расход (возврат поставщику)', quantity=qty, unit=row['unit'],
                    date=day.isoformat(), project=('Основной склад' if row.get('warehouse_target') == 'main' else row['project']),
                    issued_by=actor['name'],
                    work_package=row['work_package'], date_time=movement_timestamp(),
                    source_type='supplier_return', source_id=identity,
                    source_invoice_id=row['receipt_id'], source_invoice_line_index=0)
    return {'id':identity}


def register_goods_returns(app, deps):
    path = '/companies/{company_id}/supplier-returns/delivery/{delivery_id}'

    def run(request, response, user, company, delivery, data=None):
        _headers(request,company)
        _query(request,())
        response.headers['Cache-Control']='no-store'
        conn = deps['get_db']()
        try:
            conn.autocommit = False
            with conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SET LOCAL lock_timeout = '4s'")
                row, actor, physical, finance = _source(cur,deps,user,company,delivery,data is not None)
                if data is not None:
                    return _handover(cur,row,actor,data)
                return dict(**_load(cur,row,False,finance), canReturn=physical and not row['archived'],
                            canAdjust=finance and os.getenv('SUPPLIER_PAYMENTS_ENABLED')=='1'
                            and os.getenv('SUPPLIER_SETTLEMENTS_ENABLED')=='1')
        except DatabaseError as error:
            if error.pgcode in ('23505','55P03','40P01'):
                raise HTTPException(409, 'Обновите возвраты и проверьте остаток') from None
            raise
        finally:
            conn.close()

    @app.get(path)
    def returns(company_id:int, delivery_id:int, request:Request, response:Response,
                user:dict=Depends(deps['get_current_user'])):
        return run(request,response,user,company_id,delivery_id)

    @app.post(path)
    def handover(company_id:int, delivery_id:int, data:dict, request:Request, response:Response,
                 user:dict=Depends(deps['get_current_user']), _slot=Depends(stock_write_slot)):
        return run(request,response,user,company_id,delivery_id,data)

    @app.post('/companies/{company_id}/supplier-returns/{return_id}/settlement')
    def settle(company_id:int, return_id:int, data:dict, request:Request, response:Response,
               user:dict=Depends(deps['get_current_user'])):
        from ..supplier_payments.goods_return_settlement import apply_delivery
        from ..supplier_payments.routes import _headers, _query
        _headers(request, company_id)
        _query(request, ())
        response.headers['Cache-Control'] = 'no-store'
        return apply_delivery(deps, user, company_id, return_id, data)
