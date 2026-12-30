"""A company's training ledger is separate from its billable projects and real postings."""
from datetime import date, timedelta

from fastapi import Depends, Header, HTTPException
from psycopg2.extras import Json, RealDictCursor, execute_values

from ..company_limits.service import lock_company


def sample_records(day):
    material = 'Керамогранит 600×600'
    work = 'Укладка керамогранита'
    area, ordered, done = 120, 132, 60
    labour, price = 950, 1400
    purchase = ordered * price
    return {
        'project': dict(name='Ремонт входной группы учебного центра', client='Учебный заказчик',
                        deadline=(day + timedelta(days=14)).isoformat(), progress=done * 100 // area,
                        budget=area * labour + purchase),
        'estimate': dict(items=[
            dict(name=work, quantity=area, price=labour, amount=area * labour),
            dict(name=material, quantity=ordered, price=price, amount=purchase),
        ], unit='м²', total=area * labour + purchase),
        'request': dict(number='Д-01', name=material, quantity=ordered, unit='м²', status='Доставлено'),
        'stock': dict(request='Д-01', name=material, operation='Приход на объект',
                      quantity=ordered, unit='м²', price=price, amount=purchase),
        'act': dict(number='А-01', name=work, quantity=done, unit='м²', amount=done * labour),
        'expense': dict(request='Д-01', name='Оплата поставщику за керамогранит',
                        amount=purchase, date=day.isoformat()),
    }


def training_ledger(cur, company_id, method):
    if method != 'GET':
        # Same serialization as project creation. Never infer demo ownership from names.
        lock_company(cur, company_id)
    if method == 'DELETE':
        cur.execute('DELETE FROM company_demo_records WHERE company_id=%s AND is_demo IS TRUE',
                    (company_id,))
    cur.execute('SELECT kind, payload FROM company_demo_records WHERE company_id=%s AND is_demo IS TRUE',
                (company_id,))
    records = {row['kind']: row['payload'] for row in cur.fetchall()}
    if not records:
        cur.execute('SELECT 1 FROM projects WHERE company_id=%s LIMIT 1', (company_id,))
        if cur.fetchone():
            if method == 'POST':
                raise HTTPException(409, 'В компании уже есть рабочие объекты')
            return {'companyId': company_id, 'available': False, 'records': {}}
        if method == 'POST':
            records = sample_records(date.today())
            execute_values(cur, """INSERT INTO company_demo_records(company_id,kind,payload,is_demo)
                                   VALUES %s""",
                           [(company_id, kind, Json(value), True) for kind, value in records.items()])
    return {'companyId': company_id, 'available': True, 'records': records}


def register_training_routes(app, deps):
    def handle(method, user, cid, mode):
        if mode != 'company' or not cid:
            raise HTTPException(400, 'Выберите компанию')
        conn = deps['get_db']()
        try:
            conn.autocommit = False
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                context = deps['resolve_work_company_context'](
                    cur, user, None, 'read' if method == 'GET' else 'write',
                    x_company_id=cid, x_company_mode=mode)
                actors = deps['effective_company_actors'](user, context)
                if (context.get('mode') != 'company' or context.get('readOnly')
                        or len(actors) != 1 or actors[0].get('role') != 'директор'
                        or str(actors[0].get('companyId')) != cid or user.get('supportDataSession')):
                    raise HTTPException(403, 'Учебный проект доступен директору выбранной компании')
                result = training_ledger(cur, int(cid), method)
            conn.commit()
            return result
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def endpoint(method):
        def company_demo(x_company_id: str = Header(default=None, alias='X-Company-Id'),
                         x_company_mode: str = Header(default=None, alias='X-Company-Mode'),
                         current_user: dict = Depends(deps['get_current_user'])):
            return handle(method, current_user, x_company_id, x_company_mode)
        company_demo.__name__ = method.lower() + '_company_demo'
        return company_demo

    for register, method in ((app.get, 'GET'), (app.post, 'POST'), (app.delete, 'DELETE')):
        register('/projects/demo/training')(endpoint(method))
