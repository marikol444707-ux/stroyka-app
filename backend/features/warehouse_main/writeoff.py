"""A quantity change and its immutable history share one company transaction."""
from decimal import Decimal, InvalidOperation
from fastapi import HTTPException
from ..warehouse_history.clock import movement_timestamp
from ..material_traceability.guards import guard_main_stock_edit, lock_distribution_compatible_stock


def writeoff(cur,actor,company,data):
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
    if table=='warehouse_main':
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
    return dict(historyId=cur.fetchone()['id'],remaining=remaining)
