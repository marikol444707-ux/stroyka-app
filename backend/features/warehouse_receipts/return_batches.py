"""One confirmed supplier act, one transaction. Unbilled stock never enters payables."""
import json
from uuid import uuid4

from fastapi import HTTPException
from psycopg2.extras import Json, RealDictCursor

from ..warehouse_distribution.models import MAIN, conflict, validate_source
from ..warehouse_distribution.service import normalized_unit_sql
from . import goods_returns, main_returns


# A broken accounting link, an object delivery or an intercompany transfer must
# never become a stock-only receipt. Use the same predicate for list and write.
_STOCK_SOURCE = """
    SELECT w.id,w.company_id,w.number,w.items,w.project,w.location,w.status,w.supplier_id,
           l.id AS lot_id,l.material_name,l.unit,l.invoice_line_index,l.received_quantity,
           l.available_quantity,l.document_quantity,l.document_unit,l.warehouse_target,
           l.warehouse_location,l.created_at::date AS received_on,
           COALESCE((SELECT sum(h.quantity) FROM supplier_stock_handovers h
                     WHERE h.company_id=l.company_id AND h.lot_id=l.id),0) AS returned
    FROM warehouse_invoices w
    JOIN warehouse_receipt_lots l ON l.company_id=w.company_id AND l.warehouse_invoice_id=w.id
    WHERE w.company_id=%s AND w.id=ANY(%s) AND w.supplier_invoice_id IS NULL
      AND w.location=%s AND COALESCE(NULLIF(w.warehouse_target,''),'main')='main'
      AND w.status='Принята' AND COALESCE(w.project,'')='' AND to_jsonb(w)->>'project_id' IS NULL
      AND w.supply_delivery_id IS NULL AND w.supply_request_id IS NULL
      AND COALESCE(w.source_type,'') IN ('','manual_main_receipt','manual_main_invoice','warehouse_invoice','scan_main_invoice')
      AND l.status='active' AND l.warehouse_target='main' AND l.warehouse_location=%s
      AND l.project_id IS NULL AND COALESCE(l.project_name,'')='' AND l.available_quantity>0
      AND NOT EXISTS (SELECT FROM supplier_invoices i WHERE i.warehouse_invoice_id=w.id)
"""


def stock_lines(cur, receipts, actors, roles):
    """Physical fields only. The selected recipient is never inferred from a name."""
    company_ids = [cid for cid, actor in actors.items() if actor['role'] in roles]
    if len(company_ids) != 1:
        return {}
    company = company_ids[0]
    ids = [r[0] for r in receipts if r[33] == company and r[6] == MAIN and not r[32]]
    if not ids:
        return {}
    cur.execute("SELECT to_regclass('supplier_stock_handovers') IS NOT NULL")
    if not cur.fetchone()[0]:
        return {}
    result = {}
    with cur.connection.cursor(cursor_factory=RealDictCursor) as sources:
        sources.execute(f"""
            WITH candidates AS ({_STOCK_SOURCE}), balances AS (
                SELECT lower(name) AS name_key, {normalized_unit_sql()} AS unit_key, min(quantity) AS quantity
                FROM warehouse_main WHERE company_id=%s
                GROUP BY 1,2 HAVING count(*)=1 AND min(quantity)>0
            )
            SELECT a.*, least(a.available_quantity, a.received_quantity-a.returned, b.quantity::numeric) AS available
            FROM candidates a JOIN balances b ON lower(a.material_name)=b.name_key
                AND {normalized_unit_sql('a.unit')}=b.unit_key
            WHERE a.received_quantity>a.returned
        """, (company, ids, MAIN, MAIN, company))
        for row in sources.fetchall():
            result[(company, row['id'], row['invoice_line_index'])] = dict(
                index=row['invoice_line_index'], name=row['material_name'], unit=row['unit'],
                lotId=row['lot_id'], available=str(row['available']), returned=str(row['returned']))
    return result


def _stock_only(cur, deps, actor, company, supplier, line, key, number, day):
    receipt, index = line['warehouseInvoiceId'], line['lineIndex']
    cur.execute(_STOCK_SOURCE + " AND l.invoice_line_index=%s AND l.id=%s FOR UPDATE OF w,l",
                (company, [receipt], MAIN, MAIN, index, line['lotId']))
    row = cur.fetchone()
    if not row or row['supplier_id'] not in (None, supplier):
        conflict('Проверьте исходную партию, поставщика и отсутствие связанного счёта')
    validate_source(dict(row, status='active'), row)
    items = json.loads(row['items']) if isinstance(row['items'], str) else row['items']
    item = items[index]
    if item.get('conversionStatus') == 'needs_review':
        conflict('Сверьте единицы партии')
    row['package'] = item.get('workPackage') or item.get('work_package') or 'Основная'
    if not deps['has_package_access'](actor, row['package']):
        raise HTTPException(403, 'Нет доступа к разделу накладной')
    if not row['received_on'] or day < row['received_on']:
        raise HTTPException(400, 'Дата передачи раньше приёмки')
    qty = goods_returns._qty(line['quantity'])
    stock, available = main_returns.stock_balance(cur, row, row['returned'], True)
    if not qty or qty > available or goods_returns._qty(line['expectedReturned']) != row['returned']:
        conflict('Остаток партии изменился или недостаточен')
    cur.execute("""INSERT INTO supplier_stock_handovers
        (company_id,request_id,warehouse_invoice_id,line_index,lot_id,quantity,unit,material_name)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
        (company, key, receipt, index, row['lot_id'], qty, row['unit'], row['material_name']))
    return main_returns.move_stock(cur, actor, row, stock, qty, day, number, cur.fetchone()['id'],
                                   'supplier_stock_return')


def _positive(value):
    return type(value) is int and 0 < value <= 2147483647


def _validate(rows):
    if not isinstance(rows, list) or not 1 <= len(rows) <= 100:
        raise HTTPException(400, 'Выберите от 1 до 100 строк')
    seen = set()
    for line in rows:
        if not isinstance(line, dict) or not _positive(line.get('warehouseInvoiceId')):
            raise HTTPException(400, 'Выберите накладную')
        fields = {'warehouseInvoiceId', 'quantity', 'expectedReturned'}
        if 'deliveryId' in line:
            fields.add('deliveryId')
            if not _positive(line['deliveryId']):
                raise HTTPException(400, 'Выберите поставку')
        else:
            fields.update(('lineIndex', 'lotId'))
            if line.get('stockOnly') is True:
                fields.add('stockOnly')
            if (type(line.get('lineIndex')) is not int or not 0 <= line['lineIndex'] < 500
                    or not _positive(line.get('lotId'))):
                raise HTTPException(400, 'Выберите строку партии')
        source = (line['warehouseInvoiceId'], line.get('lineIndex'))
        if set(line) != fields or source in seen:
            raise HTTPException(400, 'Проверьте поля и повторы строк возврата')
        seen.add(source)


def post_batch(cur, deps, user, actor, company, data):
    cur.execute("SELECT to_regclass('supplier_return_batches') IS NOT NULL AS ready")
    if not cur.fetchone()['ready']:
        conflict('Групповые возвраты ещё не подключены')
    rows, supplier = data.get('rows'), data.get('supplierId')
    _validate(rows)
    if not _positive(supplier):
        raise HTTPException(400, 'Выберите поставщика из справочника')
    header = {k: v for k, v in data.items() if k not in ('rows', 'supplierId')}
    key, number, day = goods_returns.document(header)
    cur.execute("""SELECT actor_id,payload,result FROM supplier_return_batches
                   WHERE company_id=%s AND request_id=%s""", (company, key))
    previous = cur.fetchone()
    if previous:
        if previous['actor_id'] != actor['id'] or previous['payload'] != data:
            conflict('Номер операции уже использован')
        return previous['result']
    cur.execute("""SELECT s.name FROM company_supplier_links l JOIN suppliers s ON s.id=l.supplier_id
        JOIN companies c ON c.id=l.company_id AND c.platform_account_id=l.platform_account_id
        WHERE l.company_id=%s AND l.supplier_id=%s
          AND COALESCE(l.status,'') NOT IN ('Неактивный','Заблокирован')
          AND l.profile->>'mergedIntoSupplierId' IS NULL FOR SHARE OF l,s""", (company, supplier))
    recipient = cur.fetchone()
    if not recipient:
        conflict('Поставщик недоступен в выбранной компании')
    results = []
    for line in rows:
        if line.get('stockOnly'):
            result = _stock_only(cur, deps, actor, company, supplier, line, key, number, day)
        else:
            command = dict(header, requestId=str(uuid4()), **{k: v for k, v in line.items()
                                                             if k not in ('lineIndex', 'deliveryId')})
            if 'deliveryId' in line:
                row, delivery_actor, _, _ = goods_returns._source(cur, deps, user, company, line['deliveryId'], True)
                if row['supplier_id'] != supplier:
                    conflict('В одном акте допустим только один поставщик')
                result = goods_returns._handover(cur, row, delivery_actor, command)
            else:
                row = main_returns._source(cur, deps, actor, company, line['warehouseInvoiceId'], line['lineIndex'], True)
                if row['supplier_id'] != supplier:
                    conflict('В одном акте допустим только один поставщик')
                result = main_returns._handover(cur, actor, row, main_returns._state(cur, row, True), command)
        results.append(result)
    response = dict(items=results)
    cur.execute("""INSERT INTO supplier_return_batches
        (company_id,request_id,actor_id,supplier_id,supplier_name,document_number,handed_on,payload,result)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (company,key,actor['id'],supplier,recipient['name'],number,day,Json(data),Json(response)))
    return response
