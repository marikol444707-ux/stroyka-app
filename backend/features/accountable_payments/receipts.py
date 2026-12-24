"""Personal receipts are proposals. Only finance can post an actual expense."""
import re
from contextlib import contextmanager
from typing import Optional

import psycopg2.extras
from fastapi import Depends, Header, HTTPException

from . import advances, cash_book


def receipt_ids(value):
    urls = str(value or '').split(',')
    if len(urls) > 10 or any(not re.fullmatch(r'/tenant-files/[1-9][0-9]{0,9}/content', u) for u in urls):
        raise HTTPException(400, 'Приложите от 1 до 10 фотографий чека')
    ids = [int(u.split('/')[2]) for u in urls]
    if len(set(ids)) != len(ids):
        raise HTTPException(400, 'Уберите повторяющиеся фотографии')
    return ids


def check_photos(cur, company, project, uid, urls):
    ids = receipt_ids(urls)
    cur.execute("""SELECT id FROM file_ownership WHERE id=ANY(%s)
                   AND company_id=%s AND project_id=%s AND uploaded_by_id=%s
                   AND context='accountable-expenses' AND content_type LIKE 'image/%%'
                   AND COALESCE(deletion_status,'active')='active' FOR SHARE""",
                (ids, company, project, uid))
    if len(cur.fetchall()) != len(ids):
        raise HTTPException(409, 'Чек недоступен. Загрузите его заново для этого объекта.')


def staff_link(cur, actor):
    cur.execute("""SELECT s.id FROM user_company_roles u JOIN staff s
                     ON s.id=u.staff_id AND s.company_id=u.company_id
                    WHERE u.user_id=%s AND u.company_id=%s AND COALESCE(u.active,TRUE)
                      AND s.company_scope_verified IS TRUE AND s.status='Активен'
                    FOR SHARE""", (actor['id'], actor['companyId']))
    rows = cur.fetchall()
    return rows[0]['id'] if len(rows) == 1 else None


def register(app, deps, selected_actor, verified_payment, post_expense):
    user = Depends(deps['get_current_user'])
    company = Header(default=None, alias='X-Company-Id')
    mode = Header(default=None, alias='X-Company-Mode')
    access = deps['receipt_project_access']

    @contextmanager
    def session(who, cid, scope, *, personal=False, write=False):
        conn = deps['get_db']()
        try:
            conn.autocommit = False
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                if write:
                    advances.lock_ledger(cur)
                actor = selected_actor(cur, who, 'write' if write else 'read', cid, scope, personal=personal)
                yield cur, actor
            conn.commit()
        except BaseException:
            conn.rollback()
            raise
        finally:
            conn.close()

    @app.get('/accountable-payments/mine')
    def mine(current_user: dict = user, cid: Optional[str] = company, scope: Optional[str] = mode):
        with session(current_user, cid, scope, personal=True) as (cur, actor):
            sid = staff_link(cur, actor)
            if not sid:
                return []
            cur.execute("""SELECT p.id,p.company_id AS "companyId",p.project_id AS "projectId",
                          p.project_name AS "projectName",p.amount,p.spent_amount AS "spentAmount",
                          p.purpose,p.payment_kind AS "paymentKind",p.revision,
                          COALESCE((SELECT SUM(e.amount) FROM company_cash_events e
                            WHERE e.company_id=p.company_id AND e.payment_id=p.id AND e.kind='return'),0)
                            AS "returnedAmount",r.state,r.reason,r.amount AS "reportAmount"
                          FROM accountable_payments p JOIN projects j
                            ON j.company_id=p.company_id AND j.id=p.project_id AND j.name=p.project_name
                          LEFT JOIN LATERAL (SELECT state,amount,reason FROM accountable_receipt_reviews
                            WHERE company_id=p.company_id AND payment_id=p.id AND user_id=%s AND staff_id=%s
                            ORDER BY id DESC LIMIT 1) r ON TRUE
                          WHERE p.company_id=%s AND p.given_to_id=%s AND p.company_scope_verified IS TRUE
                            AND p.payment_kind='expense' ORDER BY p.id DESC""",
                        (actor['id'], sid, actor['companyId'], sid))
            from decimal import Decimal
            def remaining(row):
                issued = Decimal(str(row['amount'] or 0))
                spent = Decimal(str(row['spentAmount'] or 0))
                returned = Decimal(str(row['returnedAmount'] or 0))
                return issued - spent - returned
            return [row for row in cur.fetchall() if access(actor, row['projectName'])
                    and remaining(row) > 0]

    @app.post('/accountable-payments/mine/{pid}/receipts')
    def submit(pid: int, data: dict, current_user: dict = user,
               cid: Optional[str] = company, scope: Optional[str] = mode):
        with session(current_user, cid, scope, personal=True, write=True) as (cur, actor):
            co, uid = actor['companyId'], actor['id']
            sid = staff_link(cur, actor)
            cur.execute("""SELECT revision FROM accountable_payments WHERE company_id=%s AND id=%s
                        AND given_to_id=%s AND company_scope_verified IS TRUE AND payment_kind='expense'
                        FOR UPDATE""", (co, pid, sid))
            row = cur.fetchone()
            if not row:
                raise HTTPException(404, 'Выдача не найдена')
            payment = verified_payment(cur, co, pid, lock=True)
            if not access(actor, payment['projectName']):
                raise HTTPException(404, 'Выдача не найдена')
            if advances.expected_revision(data.get('revision')) != row['revision']:
                raise HTTPException(409, 'Остаток изменился. Обновите выдачу.')
            value = advances.money(data.get('amount'))
            description = str(data.get('description') or '').strip()
            if not 0 < len(description) <= 1000 or not value:
                raise HTTPException(400, 'Укажите сумму и назначение расхода')
            due = cash_book.outstanding(cur, co, pid)
            if value > payment['unreported'] or (due is not None and value > due):
                raise HTTPException(409, 'Сумма превышает остаток выдачи')
            urls = data.get('photoUrl')
            check_photos(cur, co, payment['projectId'], uid, urls)
            cur.execute("""SELECT id FROM accountable_receipt_reviews WHERE company_id=%s
                        AND ((payment_id=%s AND state='pending') OR
                        (state!='returned' AND string_to_array(photo_url,',') && %s::text[]))""",
                        (co, pid, urls.split(',')))
            if cur.fetchone():
                raise HTTPException(409, 'Отчёт уже отправлен или чек использован')
            cur.execute("""INSERT INTO accountable_receipt_reviews
                        (company_id,project_id,payment_id,staff_id,user_id,amount,description,photo_url)
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                        (co, payment['projectId'], pid, sid, uid, value, description, urls))
            return {'ok': True, 'id': cur.fetchone()['id']}

    @app.get('/accountable-payments/receipts')
    def pending(current_user: dict = user, cid: Optional[str] = company, scope: Optional[str] = mode):
        with session(current_user, cid, scope) as (cur, actor):
            cur.execute("""SELECT r.id,r.amount,r.description,r.photo_url AS "photoUrl",
                          r.payment_id AS "paymentId",p.given_to AS "givenTo",p.project_name AS "projectName"
                          FROM accountable_receipt_reviews r JOIN accountable_payments p
                          ON p.id=r.payment_id AND p.company_id=r.company_id AND p.project_id=r.project_id
                          AND p.given_to_id=r.staff_id AND p.company_scope_verified IS TRUE
                          WHERE r.company_id=%s AND r.state='pending' ORDER BY r.id""", (actor['companyId'],))
            return cur.fetchall()

    @app.post('/accountable-payments/receipts/{rid}/review')
    def review(rid: int, data: dict, current_user: dict = user,
               cid: Optional[str] = company, scope: Optional[str] = mode):
        with session(current_user, cid, scope, write=True) as (cur, actor):
            co = actor['companyId']
            cur.execute("""SELECT * FROM accountable_receipt_reviews WHERE company_id=%s
                           AND id=%s AND state='pending' FOR UPDATE""", (co, rid))
            report = cur.fetchone()
            if not report:
                raise HTTPException(409, 'Отчёт недоступен или уже проверен')
            if report['user_id'] == actor['id']:
                raise HTTPException(403, 'Свой отчёт проверять нельзя')
            state = data.get('state')
            reason = str(data.get('reason') or '').strip()
            expense = None
            if state == 'approved':
                pid = report['payment_id']
                parent = verified_payment(cur, co, pid, lock=True)
                cur.execute('SELECT given_to_id FROM accountable_payments WHERE id=%s AND company_id=%s', (pid, co))
                if parent['projectId'] != report['project_id'] or cur.fetchone()['given_to_id'] != report['staff_id']:
                    raise HTTPException(409, 'Изменился объект или получатель')
                check_photos(cur, co, parent['projectId'], report['user_id'], report['photo_url'])
                expense = post_expense(cur, actor, parent, dict(
                    amount=report['amount'], description=report['description'],
                    photoUrl=report['photo_url'], date=report['created_at'].date().isoformat()))
            elif state != 'returned' or not 0 < len(reason) <= 1000:
                raise HTTPException(400, 'Укажите причину возврата')
            cur.execute("""UPDATE accountable_receipt_reviews SET state=%s,reason=%s,expense_id=%s,
                        reviewed_by=%s,reviewed_at=NOW() WHERE company_id=%s AND id=%s""",
                        (state, reason, expense, actor['id'], co, rid))
            return {'ok': True}
