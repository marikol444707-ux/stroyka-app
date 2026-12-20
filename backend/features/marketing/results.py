"""First-party requests. The sandbox can never grant services or post a payment."""
import csv
import io
import os
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from uuid import UUID, uuid4

from fastapi import Depends, HTTPException, Request, Response

from .pilot_config import pilot_run, targets

NOTICE = 'demo-company-topic-v1'
MIN_GROUP = 5


def enabled():
    return os.getenv('MARKETING_RESULTS_ENABLED') == '1' and bool(pilot_run())


def event(cur, issue, cid, uid, action, now, result):
    """The caller has revalidated the campaign, placement, date and membership."""
    cur.execute("""SELECT i.campaign_id, i.opened_at, c.name
                   FROM marketing_pilot_issues i JOIN companies c ON c.id=i.company_id
                   WHERE i.id=%s AND i.company_id=%s AND i.viewer_id=%s AND i.is_test
                   AND i.hidden_at IS NULL AND c.active AND c.is_demo AND c.suspended_at IS NULL
                   FOR UPDATE OF i""", (issue, cid, uid))
    row = cur.fetchone()
    if not row:
        raise HTTPException(409, 'Предложение недоступно')
    if action == 'complaint':
        cur.execute("""UPDATE marketing_pilot_issues SET complaint_at=%s,hidden_at=%s
                       WHERE id=%s AND company_id=%s AND viewer_id=%s""", (now, now, issue, cid, uid))
        return {'available': False}
    if action == 'details':
        cur.execute("""UPDATE marketing_pilot_issues SET opened_at=coalesce(opened_at,%s)
                       WHERE id=%s AND company_id=%s AND viewer_id=%s""", (now, issue, cid, uid))
    elif not row['opened_at']:
        raise HTTPException(409, 'Сначала откройте условия')
    elif action == 'confirm':
        cur.execute("""INSERT INTO marketing_requests
                        (id,issue_id,campaign_id,company_id,confirmed_at,notice_version)
                       VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT (campaign_id) DO NOTHING""",
                    (str(uuid4()), issue, row['campaign_id'], cid, now, NOTICE))
    cur.execute("""SELECT 1 FROM marketing_requests WHERE company_id=%s AND campaign_id=%s""",
                (cid, row['campaign_id']))
    return {**result, 'submitted': bool(cur.fetchone()), 'company': row['name'], 'notice': NOTICE}


def _percentage(num, den):
    if not den:
        return None
    return str((Decimal(num)*100/den).quantize(Decimal('0.01'),rounding=ROUND_HALF_UP))


def _paid(cur, keys):
    # Never infer attribution by name, proximity in time, or a matching amount.
    # Only an explicitly linked invoice may contribute its matching service line.
    if not keys:
        return {}
    cur.execute("""SELECT r.id, v.content->>'topic' AS topic, d.module_lines, d.amount
                   FROM marketing_requests r
                   JOIN marketing_pilot_issues i ON i.id=r.issue_id AND NOT i.is_test
                     AND i.company_id=r.company_id AND i.campaign_id=r.campaign_id
                   JOIN marketing_pilot_campaigns p ON p.id=r.campaign_id AND p.company_id=r.company_id
                   JOIN marketing_draft_versions v ON v.draft_id=p.draft_id AND v.version=p.version
                   JOIN companies c ON c.id=r.company_id AND c.is_demo IS FALSE
                   JOIN platform_billing_documents d ON d.id=r.billing_document_id
                     AND d.company_id=c.id AND d.platform_account_id=c.platform_account_id
                   JOIN company_payments pay ON pay.id=d.module_payment_id AND pay.company_id=c.id
                     AND pay.invoice_number=d.number AND pay.amount=d.amount
                   WHERE r.id=ANY(%s::uuid[]) AND d.document_type='invoice' AND d.status='closed'
                     AND d.currency='RUB' AND d.amount>0 AND d.module_lines IS NOT NULL
                     AND pay.status='paid' AND pay.payment_date<=CURRENT_DATE
                     AND pay.payment_date>=(r.confirmed_at AT TIME ZONE 'Europe/Moscow')::date
                     AND NOT EXISTS (SELECT 1 FROM platform_billing_documents other
                                     WHERE other.id<>d.id AND other.module_payment_id=pay.id)""",
                (keys,))
    receipts = {}
    for row in cur.fetchall():
        try:
            lines = row['module_lines']
            amounts = {line['code']:Decimal(str(line['amount'])) for line in lines}
            if (len(lines) == len(amounts) and row['topic'] in amounts
                    and all(n.is_finite() and n > 0 and n == n.quantize(Decimal('0.01')) for n in amounts.values())
                    and sum(amounts.values()) == row['amount']):
                receipts[str(row['id'])] = amounts[row['topic']]
        except (TypeError, KeyError, ArithmeticError, ValueError):
            continue
    return receipts


def report(cur, scope, month):
    try:
        start = date.fromisoformat(month + '-01')
        if start.isoformat()[:7] != month:
            raise ValueError
        finish = (start+timedelta(days=32)).replace(day=1)
    except (ValueError, OverflowError):
        raise HTTPException(422, 'Укажите месяц в формате ГГГГ-ММ')
    # Fixed monthly buckets. Never expose identifiers or accept arbitrary dimensions.
    cur.execute("""SELECT i.is_test, count(*) AS issued, count(i.seen_at) AS views,
                     count(DISTINCT i.viewer_id) FILTER (WHERE i.seen_at IS NOT NULL) AS viewers,
                     count(DISTINCT i.company_id) FILTER (WHERE i.seen_at IS NOT NULL) AS companies,
                     count(i.opened_at) FILTER (WHERE i.seen_at IS NOT NULL) AS clicks,
                     count(i.opened_at) FILTER (WHERE i.seen_at IS NULL) AS unverified,
                     count(i.hidden_at) AS hidden, count(i.complaint_at) AS complaints,
                     array_agg(r.id::text) FILTER (WHERE r.id IS NOT NULL AND i.opened_at IS NOT NULL
                                                  AND i.seen_at IS NOT NULL) AS requests
                   FROM marketing_pilot_issues i
                   JOIN marketing_pilot_campaigns p ON p.id=i.campaign_id AND p.company_id=i.company_id
                   JOIN marketing_draft_versions v ON v.draft_id=p.draft_id AND v.version=p.version
                   JOIN companies c ON c.id=i.company_id AND (i.is_test OR c.is_demo IS FALSE)
                   LEFT JOIN marketing_requests r ON r.issue_id=i.id AND r.company_id=i.company_id
                          AND r.campaign_id=i.campaign_id
                   WHERE v.author_id=%s AND v.company_id IS NOT DISTINCT FROM %s
                     AND i.issued_day >= %s AND i.issued_day < %s
                   GROUP BY i.is_test""", (*scope, start, finish))
    data = {'month':month,'pilot':None,'live':None}
    for row in cur.fetchall():
        if min(row.pop('companies'),row['viewers']) < MIN_GROUP:
            continue
        keys = row.pop('requests') or []
        test = row.pop('is_test')
        paid = {} if test else _paid(cur,keys)
        data['pilot' if test else 'live'] = {
            **row, 'leads':len(keys), 'ctr':_percentage(row['clicks'],row['views']),
            'conversion':_percentage(len(keys),row['clicks']),
            # Own demo placements have no agreed advertising cost.
            'costPerLead':None,
            'payments':None if test else len(paid),
            'revenue':None if test else format(sum(paid.values()),'.2f'),
        }
    return data


def export_csv(summary):
    # Closed vocabulary and numbers only, no free text from drafts or company cards.
    out = io.StringIO()
    writer = csv.writer(out, delimiter=';')
    writer.writerow(['Месяц','Группа','Выдачи','Просмотры','Зрители','Переходы','Без видимого показа',
                     'Скрытия','Жалобы','Заявки','CTR, %','Конверсия, %','Цена заявки, руб.','Платежи','Поступления, руб.'])
    for key,label in [('live','Клиенты'),('pilot','Учебные данные')]:
        row = summary[key]
        if row:
            writer.writerow([summary['month'],label]+[
                '—' if row[k] is None else str(row[k]).replace('.',',') for k in
                ('issued','views','viewers','clicks','unverified','hidden','complaints','leads','ctr',
                 'conversion','costPerLead','payments','revenue')])
    return '\ufeff'+out.getvalue()


def register_results(app, root, get_db, owner, operator, transaction, audit):
    def access(user, request, response):
        scope = operator(user,request,response)
        if not enabled():
            raise HTTPException(404,'Заявки отключены')
        return scope

    @app.get(root+'/report')
    def summary(month: str, request: Request, response: Response, download: bool=False,
                current_user: dict=Depends(owner)):
        scope = access(current_user,request,response)
        with transaction(get_db) as cur:
            data = report(cur,scope,month)
        if download:
            return Response(export_csv(data),media_type='text/csv',headers={
                'Cache-Control':'private, no-store',
                'Content-Disposition':f'attachment; filename="marketing-{month}.csv"'})
        return data

    @app.get(root+'/requests')
    def inbox(request: Request, response: Response, current_user: dict=Depends(owner)):
        scope = access(current_user,request,response)
        with transaction(get_db) as cur:
            cur.execute("""SELECT r.id,c.name AS company,v.content->>'title' AS title
                           FROM marketing_requests r
                           JOIN marketing_pilot_issues i ON i.id=r.issue_id AND i.is_test
                             AND i.company_id=r.company_id AND i.campaign_id=r.campaign_id
                           JOIN marketing_pilot_campaigns p ON p.id=r.campaign_id AND p.company_id=r.company_id
                           JOIN marketing_draft_versions v ON v.draft_id=p.draft_id AND v.version=p.version
                           JOIN companies c ON c.id=r.company_id AND c.is_demo AND c.active
                             AND c.suspended_at IS NULL
                           WHERE v.author_id=%s AND v.company_id IS NOT DISTINCT FROM %s
                             AND p.run_id=%s AND r.company_id=ANY(%s) AND r.handled_at IS NULL
                           ORDER BY r.confirmed_at,r.id LIMIT 51""", (*scope,pilot_run(),targets()))
            rows=cur.fetchall()
            return {'items':rows[:50],'more':len(rows)>50}

    @app.put(root+'/requests/{request_id}/handled')
    def handle(request_id: UUID, request: Request, response: Response, current_user: dict=Depends(owner)):
        scope = access(current_user,request,response)
        with transaction(get_db) as cur:
            cur.execute("""UPDATE marketing_requests r SET handled_at=clock_timestamp()
                           FROM marketing_pilot_campaigns p,marketing_draft_versions v,
                                marketing_pilot_issues i,companies c
                           WHERE r.id=%s AND r.handled_at IS NULL AND p.id=r.campaign_id
                             AND r.company_id=p.company_id AND r.company_id=ANY(%s)
                             AND c.id=r.company_id AND c.is_demo AND c.active AND c.suspended_at IS NULL
                             AND p.run_id=%s
                             AND i.id=r.issue_id AND i.campaign_id=p.id AND i.company_id=c.id AND i.is_test
                             AND v.draft_id=p.draft_id AND v.version=p.version
                             AND v.author_id=%s AND v.company_id IS NOT DISTINCT FROM %s
                           RETURNING r.company_id""", (str(request_id),targets(),pilot_run(),*scope))
            row=cur.fetchone()
            if not row:
                raise HTTPException(404,'Новая заявка не найдена')
            audit(cur,current_user,'marketing_request_handled','marketing_request',
                  company_id=row['company_id'],details={'requestId':str(request_id)})
            return {'handled':True}
