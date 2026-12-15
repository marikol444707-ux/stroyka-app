"""A quantity change and its immutable history share one company transaction."""
from decimal import Decimal, InvalidOperation
from fastapi import HTTPException
from ..warehouse_history.clock import movement_timestamp
from ..material_traceability.guards import guard_main_stock_edit, lock_distribution_compatible_stock


def writeoff(cur,actor,company,data):
    if 'reverseId' in data:
        return reverse_writeoff(cur, actor, company, data)
    table={'main':'warehouse_main','project':'materials'}.get(str(data.get('stock')))
    reason=data.get('reason')
    if not table or type(data.get('id')) is not int or not isinstance(reason,str) or not 1<=len(reason.strip())<=40:
        raise HTTPException(422,'Укажите остаток и причину списания до 40 символов')
    try:
        qty=Decimal(str(data.get('quantity')))
        expected=Decimal(str(data.get('expected')))
        if not qty.is_finite() or not expected.is_finite() or not 0<qty<=10**12 or qty.as_tuple().exponent < -6:
            raise ValueError()
    except (InvalidOperation,ValueError):
        raise HTTPException(422,'Укажите положительное количество, до 6 знаков после запятой') from None
    lock_distribution_compatible_stock(cur)
    fields="project,work_package" if table=='materials' else "'Основной склад' AS project,'' AS work_package"
    cur.execute(f"SELECT id,company_id,name,unit,quantity,{fields} FROM {table} WHERE company_id=%s AND id=%s FOR UPDATE",
                (company,data['id']))
    row=cur.fetchone()
    if not row:
        raise HTTPException(404,'Остаток не найден')
    current=Decimal(str(row['quantity'] or 0))
    if not current.is_finite() or current!=expected or qty>current:
        raise HTTPException(409,'Недостаточно материала или остаток изменился. Обновите склад.')
    remaining=current-qty
    if float(remaining)>=float(current):
        raise HTTPException(422,'Уточните количество')
    lot = None
    if table=='warehouse_main' and data.get('lotId') is not None:
        if type(data['lotId']) is not int:
            raise HTTPException(422,'Выберите приходную партию')
        cur.execute('''UPDATE warehouse_receipt_lots SET available_quantity=available_quantity-%s
            WHERE company_id=%s AND id=%s AND material_name=%s AND unit=%s
              AND warehouse_location='Основной склад' AND status='active' AND available_quantity>=%s
            RETURNING warehouse_invoice_id,invoice_line_index''',
            (qty,company,data['lotId'],row['name'],row['unit'],qty))
        lot=cur.fetchone()
        if not lot:
            raise HTTPException(409,'Проверьте партию и её доступный остаток')
    elif table=='warehouse_main':
        guard_main_stock_edit(cur,row,name=row['name'],unit=row['unit'],quantity=remaining)
    else:
        cur.execute('SELECT id FROM projects WHERE company_id=%s AND name=%s FOR SHARE',(company,row['project']))
        if len(cur.fetchall())!=1:
            raise HTTPException(409,'Не удалось однозначно определить объект')
    cur.execute(f'UPDATE {table} SET quantity=%s WHERE id=%s AND company_id=%s',(remaining,row['id'],company))
    stamp=movement_timestamp()
    cur.execute("""INSERT INTO warehouse_history
        (company_id,material,type,quantity,unit,date,project,issued_by,work_package,date_time,source_type,source_id)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
        (company,row['name'],'Списание: '+reason.strip(),qty,row['unit'],stamp[:10],row['project'],actor['name'],
         row['work_package'],stamp,data['stock']+'_writeoff',row['id']))
    history_id=cur.fetchone()['id']
    if lot:
        cur.execute('UPDATE warehouse_history SET source_invoice_id=%s,source_invoice_line_index=%s WHERE company_id=%s AND id=%s',
                    (lot['warehouse_invoice_id'],lot['invoice_line_index'],company,history_id))
    return dict(historyId=history_id,remaining=remaining)


def reverse_writeoff(cur,actor,company,data):
    if actor['role'] not in ('директор','кладовщик'):
        raise HTTPException(403,'Нет прав на сторно')
    reason=data.get('reason')
    if type(data['reverseId']) is not int or not isinstance(reason,str) or not 1<=len(reason.strip())<=40:
        raise HTTPException(422,'Выберите списание и укажите причину до 40 символов')
    lock_distribution_compatible_stock(cur)
    cur.execute('''SELECT * FROM warehouse_history WHERE company_id=%s AND id=%s
        AND source_type IN ('main_writeoff','project_writeoff') FOR UPDATE''',(company,data['reverseId']))
    h=cur.fetchone()
    if not h:
        raise HTTPException(404,'Списание не найдено')
    reversal=h['source_type']+'_reversal'
    cur.execute('SELECT id FROM warehouse_history WHERE company_id=%s AND source_type=%s AND source_id=%s',
                (company,reversal,h['id']))
    if cur.fetchone():
        raise HTTPException(409,'Это списание уже отменено')
    main=h['source_type']=='main_writeoff'
    table='warehouse_main' if main else 'materials'
    cur.execute(f'SELECT * FROM {table} WHERE company_id=%s AND id=%s AND name=%s AND unit=%s FOR UPDATE',
                (company,h['source_id'],h['material'],h['unit']))
    stock=cur.fetchone()
    if not stock or (not main and (stock['project']!=h['project'] or (stock.get('work_package') or '')!=(h['work_package'] or ''))):
        raise HTTPException(409,'Исходный остаток изменён. Проверьте карточку материала')
    qty=Decimal(str(h['quantity']))
    remaining=Decimal(str(stock['quantity']))+qty
    if main and h.get('source_invoice_id'):
        cur.execute('''UPDATE warehouse_receipt_lots SET available_quantity=available_quantity+%s
            WHERE company_id=%s AND warehouse_invoice_id=%s AND invoice_line_index=%s
              AND warehouse_location='Основной склад' AND status='active' AND material_name=%s
              AND unit=%s AND available_quantity+%s<=received_quantity''',
            (qty,company,h['source_invoice_id'],h['source_invoice_line_index'],h['material'],h['unit'],qty))
        if cur.rowcount!=1:
            raise HTTPException(409,'Исходная партия недоступна для возврата')
    elif main:
        guard_main_stock_edit(cur,stock,name=h['material'],unit=h['unit'],quantity=remaining)
    cur.execute(f'UPDATE {table} SET quantity=%s WHERE company_id=%s AND id=%s',(remaining,company,stock['id']))
    stamp=movement_timestamp()
    cur.execute('''INSERT INTO warehouse_history
        (company_id,material,type,quantity,unit,date,project,issued_by,work_package,date_time,source_type,source_id)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id''',
        (company,h['material'],f"Сторно №{h['id']} — "+reason.strip(),qty,h['unit'],stamp[:10],h['project'],
         actor['name'],h['work_package'],stamp,reversal,h['id']))
    return dict(historyId=cur.fetchone()['id'],remaining=remaining)
