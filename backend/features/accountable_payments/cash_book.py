"""Company cash book. Expenses report on money already issued and never debit the till twice."""
import hashlib
import json
from contextlib import closing
from decimal import Decimal
from typing import Optional
from uuid import UUID

from fastapi import Depends, Header, HTTPException, Response
from psycopg2.extras import RealDictCursor

from .advances import money


def positive(value):
    if type(value) is not int or not 0 < value <= 2147483647:
        raise HTTPException(422, 'Выберите запись в текущей компании')
    return value


def outstanding(cur, cid, pid):
    # Caller holds the payment lock. Sum only the returns, never the initial issue.
    cur.execute("""SELECT p.amount-COALESCE(p.spent_amount,0)-COALESCE((
                   SELECT SUM(e.amount) FROM company_cash_events e
                   WHERE e.company_id=p.company_id AND e.payment_id=p.id AND e.kind='return'),0) AS due
                   FROM accountable_payments p WHERE p.company_id=%s AND p.id=%s AND EXISTS (
                   SELECT 1 FROM company_cash_events e WHERE e.company_id=p.company_id
                   AND e.payment_id=p.id AND e.kind='issue')""", (cid, pid))
    row = cur.fetchone()
    return row['due'] if row else None


def state(cur, cid, requested=None):
    cur.execute("""SELECT id,opening,closing,opened_at AS "openedAt",closed_at AS "closedAt"
        FROM company_cash_shifts WHERE company_id=%s ORDER BY id DESC LIMIT 50""", (cid,))
    shifts = cur.fetchall()
    latest = shifts[0] if shifts else None
    target = requested if requested is not None else latest and latest['id']
    cur.execute("""SELECT e.id,e.kind,e.amount,e.balance,e.note,e.actor_name AS "actorName",
        e.occurred_at AS "occurredAt",e.payment_id AS "paymentId",p.project_name AS project,
        p.given_to AS recipient,p.payment_kind AS "paymentKind"
        FROM company_cash_events e LEFT JOIN accountable_payments p
          ON p.company_id=e.company_id AND p.id=e.payment_id
        WHERE e.company_id=%s AND e.shift_id=%s ORDER BY e.id DESC""",(cid,target))
    events = cur.fetchall()
    if requested is not None and not events:
        raise HTTPException(404,'Смена не найдена')
    cur.execute("""SELECT id, balance FROM company_cash_events
        WHERE company_id=%s ORDER BY id DESC LIMIT 1""",(cid,))
    last = cur.fetchone()
    cur.execute("""SELECT p.id,p.project_name AS project,p.given_to AS recipient,
        p.amount-COALESCE(p.spent_amount,0)-COALESCE(sum(e.amount) FILTER (WHERE e.kind='return'),0) AS due
        FROM company_cash_events e JOIN accountable_payments p
          ON p.company_id=e.company_id AND p.id=e.payment_id
        WHERE e.company_id=%s AND p.payment_kind='expense' AND p.company_scope_verified IS TRUE
        GROUP BY p.id,p.project_name,p.given_to,p.amount,p.spent_amount
        HAVING p.amount-COALESCE(p.spent_amount,0)>COALESCE(sum(e.amount) FILTER (WHERE e.kind='return'),0)
        ORDER BY p.id DESC""",(cid,))
    book = dict(companyId=cid,activeShiftId=latest['id'] if latest and not latest['closedAt'] else None,
                shiftId=target,shifts=shifts,events=events,unsettled=cur.fetchall(),
                balance=last['balance'] if last else 0,revision=last['id'] if last else 0)
    from .money_accounts import snapshot
    book.update(snapshot(cur, cid))
    return book


def apply(cur, actor, body, project, staff, payment):
    cid, uid = actor['companyId'],actor['id']
    action = body.get('kind')
    if action in ('account_opening', 'transfer', 'transfer_storno'):
        from .money_accounts import apply_money
        return apply_money(cur, actor, body)
    if action not in ('open','deposit','issue','return','close'):
        raise HTTPException(422, 'Выберите кассовую операцию')
    amount = money(body.get('amount'))
    if not amount and action not in ('open','close'):
        raise HTTPException(422,'Сумма должна быть положительной')
    note = body.get('note','')
    if not isinstance(note,str) or len(note)>500 or (action in ('issue','deposit') and not note.strip()):
        raise HTTPException(422,'Укажите основание операции до 500 символов')
    try:
        key = str(UUID(str(body.get('commandId'))))
    except ValueError:
        raise HTTPException(422,'Не указан номер операции') from None
    digest = hashlib.sha256(json.dumps(body,sort_keys=True).encode()).hexdigest()
    cur.execute('SELECT pg_advisory_xact_lock(159001,%s)',(cid,))
    cur.execute("""SELECT id,actor_id,payload_hash FROM company_cash_events
                   WHERE company_id=%s AND command_id=%s""",(cid,key))
    old = cur.fetchone()
    if old:
        if old['actor_id']!=uid or old['payload_hash']!=digest:
            raise HTTPException(409,'Под этим номером уже проведена другая операция')
        return {'id':old['id'],'duplicate':True}
    cur.execute("SELECT id,balance FROM company_cash_events WHERE company_id=%s ORDER BY id DESC LIMIT 1",(cid,))
    last = cur.fetchone()
    if type(body.get('revision')) is not int or body['revision']!=(last['id'] if last else 0):
        raise HTTPException(409,'Касса изменилась. Обновите журнал и сверьте остаток')
    cur.execute('SELECT id FROM company_cash_shifts WHERE company_id=%s AND closed_at IS NULL FOR UPDATE',(cid,))
    current = cur.fetchone()
    pid = None
    if action=='open':
        if current:
            raise HTTPException(409,'В компании уже открыта смена')
        if last and last['balance']!=amount:
            raise HTTPException(409,'Начальный остаток должен совпадать с закрытием прошлой смены')
        cur.execute("""INSERT INTO company_cash_shifts(company_id,opened_by,opening)
                       VALUES(%s,%s,%s) RETURNING id""",(cid,uid,amount))
        shift, balance = cur.fetchone()['id'],amount
    else:
        if not current or current['id']!=body.get('shiftId') or not last:
            raise HTTPException(409,'Смена закрыта или сменилась. Обновите журнал')
        shift,balance = current['id'],last['balance']
        if action=='close':
            if balance!=amount:
                raise HTTPException(409,'Фактическая сумма не совпадает с журналом. Смена остаётся открытой')
            cur.execute("""UPDATE company_cash_shifts SET closed_by=%s,closed_at=clock_timestamp(),closing=%s
                           WHERE company_id=%s AND id=%s""",(uid,balance,cid,shift))
        elif action=='issue':
            if amount>balance:
                raise HTTPException(409,'В кассе недостаточно денег')
            kind=body.get('paymentKind')
            if kind not in ('expense','salary_advance'):
                raise HTTPException(422,'Укажите назначение выдачи')
            obj=project(cur,cid,project_id=positive(body.get('projectId')),lock=True)
            person=staff(cur,cid,positive(body.get('staffId')))
            cur.execute("""INSERT INTO accountable_payments(company_id,project_id,company_scope_verified,
                project_name,given_to,given_to_id,amount,payment_method,purpose,date,added_by,payment_kind)
                VALUES(%s,%s,true,%s,%s,%s,%s,'Через кассу',%s,
                       to_char(clock_timestamp() AT TIME ZONE 'Europe/Moscow','YYYY-MM-DD'),%s,%s) RETURNING id""",
                (cid,obj['id'],obj['name'],person['name'],person['id'],amount,note.strip(),actor.get('name'),kind))
            pid=cur.fetchone()['id']
            balance-=amount
        elif action=='return':
            if body.get('received') is not True:
                raise HTTPException(422,'Подтвердите фактическое получение наличных')
            pid=positive(body.get('paymentId'))
            payment(cur,cid,pid,lock=True)
            due=outstanding(cur,cid,pid)
            if due is None or amount>due:
                raise HTTPException(409,'Возврат превышает остаток по этой кассовой выдаче')
            cur.execute('UPDATE accountable_payments SET revision=revision+1 WHERE company_id=%s AND id=%s',(cid,pid))
            balance+=amount
        else:
            balance+=amount
    if balance>=Decimal('1000000000000'):
        raise HTTPException(422,'Превышен допустимый остаток кассы')
    cur.execute("""INSERT INTO company_cash_events(company_id,shift_id,command_id,payload_hash,actor_id,
        actor_name,kind,amount,balance,payment_id,note) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
        (cid,shift,key,digest,uid,actor.get('name') or '',action,amount,balance,pid,note.strip()))
    return {'id':cur.fetchone()['id'],'shiftId':shift,'paymentId':pid,'balance':balance}


def register(app,deps,resolve,project,staff,payment):
    def actor(cur,user,company,mode,cid,write):
        who=resolve(cur,user,'write' if write else 'read',company,mode)
        if who['companyId']!=positive(cid) or who['role'] not in (('бухгалтер',) if write else ('директор','бухгалтер')):
            raise HTTPException(403,'Кассу ведёт бухгалтер. Директору доступен просмотр')
        return who

    @app.get('/accountable-payments/cash')
    def journal(companyId:int,response:Response,shiftId:Optional[int]=None,
                user=Depends(deps['get_current_user']),company:Optional[str]=Header(None,alias='X-Company-Id'),
                mode:Optional[str]=Header(None,alias='X-Company-Mode')):
        response.headers['Cache-Control']='private, no-store'
        with closing(deps['get_db']()) as conn:
            conn.autocommit=False
            with conn,conn.cursor(cursor_factory=RealDictCursor) as cur:
                actor(cur,user,company,mode,companyId,False)
                from .money_schema import ensure_company_money_schema
                from .money_accounts import ensure_accounts
                ensure_company_money_schema(cur)
                ensure_accounts(cur, companyId)
            with conn,conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
                actor(cur,user,company,mode,companyId,False)
                return state(cur,companyId,shiftId)

    @app.post('/accountable-payments/cash')
    def transact(body:dict,user=Depends(deps['get_current_user']),
                 company:Optional[str]=Header(None,alias='X-Company-Id'),
                 mode:Optional[str]=Header(None,alias='X-Company-Mode')):
        with closing(deps['get_db']()) as conn:
            conn.autocommit=False
            with conn,conn.cursor(cursor_factory=RealDictCursor) as cur:
                who=actor(cur,user,company,mode,body.get('companyId'),True)
                from .money_schema import ensure_company_money_schema
                ensure_company_money_schema(cur)
                return apply(cur,who,body,project,staff,payment)
