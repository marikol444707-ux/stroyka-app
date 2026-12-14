"""Receipt metadata for a payment to a self-employed performer."""
from datetime import date
from fastapi import HTTPException
from psycopg2.extras import RealDictCursor, Json


def require_receipt(conn, company, staff_id, actor, data, project=None,contract_id=None):
    if not staff_id:
        return None
    with conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("""SELECT employment_type,role FROM staff WHERE company_id=%s AND id=%s
                     AND company_scope_verified IS TRUE FOR UPDATE""",(company,staff_id))
        staff=cur.fetchone() or {}
        descriptions=[staff.get('employment_type'),staff.get('role')]
        if contract_id:
            cur.execute("""SELECT contract_type FROM contracts
                WHERE id=%s AND company_id=%s AND master_id=%s FOR SHARE""",(contract_id,company,staff_id))
            descriptions.append((cur.fetchone() or {}).get('contract_type'))
        description=' '.join(str(v or '').lower() for v in descriptions)
        raw=data.get('npdReceipt')
        if raw is None and 'самозан' not in description and 'нпд' not in description:
            return None
        message='Чек НПД обязателен. Укажите номер, дату и файл.'
        if not isinstance(raw,dict) or type(raw.get('fileId'))!=int or not isinstance(raw.get('number'),str):
            raise HTTPException(422,message)
        number=raw['number'].strip()
        try:
            day=date.fromisoformat(raw['date'])
        except (TypeError,ValueError,KeyError):
            raise HTTPException(422,message) from None
        if not 1<=len(number)<=80 or not number.isprintable() or day>date.today():
            raise HTTPException(422,message)
        cur.execute("""SELECT f.id FROM file_ownership f
            LEFT JOIN projects p ON p.id=f.project_id AND p.company_id=f.company_id
            WHERE f.id=%s AND f.company_id=%s AND f.context='npd' AND f.uploaded_by_id=%s
              AND f.deletion_status='active' AND (f.project_id IS NULL OR p.name=%s)
            FOR UPDATE OF f""",(raw['fileId'],company,actor['id'],project))
        if not cur.fetchone():
            raise HTTPException(404,'Загрузите чек в выбранной компании')
        for table in ('project_payments','salary_payments'):
            cur.execute(f"""SELECT 1 FROM {table} WHERE company_id=%s AND npd_receipt IS NOT NULL
                AND (npd_receipt->>'fileId'=%s OR (npd_receipt->>'number'=%s AND npd_receipt->>'staffId'=%s)) LIMIT 1""",
                (company,str(raw['fileId']),number,str(staff_id)))
            if cur.fetchone():
                raise HTTPException(409,'Этот чек уже приложен к выплате')
        return dict(fileId=raw['fileId'],number=number,date=day.isoformat(),staffId=staff_id)


def save_receipt(cur,table,company,payment,receipt):
    if receipt is None:
        return
    if table not in ('project_payments','salary_payments'):
        raise ValueError('Unknown payment source')
    cur.execute("""UPDATE file_ownership SET retained_at=COALESCE(retained_at,NOW())
                   WHERE id=%s AND company_id=%s AND deletion_status='active'""",(receipt["fileId"],company))
    if cur.rowcount!=1:
        raise HTTPException(409,'Не удалось сохранить файл чека')
    cur.execute(f'UPDATE {table} SET npd_receipt=%s WHERE id=%s AND company_id=%s',
                (Json(receipt),payment,company))
    if cur.rowcount!=1:
        raise HTTPException(409,'Выплата не сохранена')
