"""Explicit per-company pricing. Catalogue, contracts and paid periods stay unchanged."""
import json
import re
from collections import defaultdict
from contextlib import closing
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP

from fastapi import Depends, HTTPException
from psycopg2.extras import RealDictCursor

from ..company_limits.service import active_user_ids
from .payment_commands import money


def _company(cur, company_id, lock=False):
    cur.execute("""SELECT id, name, inn, platform_account_id, plan, monthly_fee, trial_until,
                          max_projects, max_users, plan_expires_at, payment_status, active,
                          suspended_at, payment_access_status, is_demo
                   FROM companies WHERE id=%s""" + (" FOR UPDATE" if lock else ""), (company_id,))
    row = cur.fetchone()
    if not row:
        raise HTTPException(404, "Компания не найдена")
    if row['id'] == 1 or row['is_demo'] or not row['platform_account_id']:
        raise HTTPException(409, "Выберите клиентскую организацию")
    return row


def _snapshot(row):
    return dict(companyId=row['id'], accountId=row['platform_account_id'], companyName=row['name'],
                inn=row['inn'] or '', plan=row['plan'] or 'demo',
                monthlyFee=format(row['monthly_fee'] or 0, '.2f'),
                maxUsers=row['max_users'], maxProjects=row['max_projects'],
                trialUntil=str(row['trial_until'] or ''), paidUntil=str(row['plan_expires_at'] or ''),
                paymentStatus=row['payment_status'], access=row['payment_access_status'],
                active=row['active'], suspended=bool(row['suspended_at']))


def _usage(cur, company_id):
    cur.execute("""SELECT COUNT(*) AS used FROM projects
                   WHERE company_id=%s AND NOT COALESCE(archived,FALSE)""", (company_id,))
    projects = cur.fetchone()['used']
    return dict(maxProjects=projects, maxUsers=len(active_user_ids(cur, company_id)))


def _calculate(row, usage, terms, tariffs, today):
    required = {'plan', 'maxProjects', 'maxUsers', 'price', 'discount', 'trialDays'}
    if not isinstance(terms, dict) or set(terms) != required:
        raise HTTPException(422, "Укажите тариф, лимиты, цену, скидку и срок демо")
    plan = terms['plan']
    if not any(item['id'] == plan for item in tariffs):
        raise HTTPException(422, "Неизвестный тариф")
    before = _snapshot(row)
    after = dict(before, plan=plan)
    for field, label in [('maxProjects', 'объектов'), ('maxUsers', 'пользователей')]:
        limit = terms[field]
        if limit is not None:
            if type(limit) is not int or not 1 <= limit <= 2147483647:
                raise HTTPException(422, 'Проверьте лимит ' + label)
            old = before[field]
            if limit < usage[field] and (not old or old < 0 or limit < old):
                raise HTTPException(409, f"Нельзя снизить лимит {label}. Сейчас занято {usage[field]}")
        after[field] = limit

    days = terms['trialDays']
    if type(days) is not int or not 0 <= days <= 3650:
        raise HTTPException(422, "Укажите целое число дней продления от 0 до 3650")
    discount = str(terms['discount'])
    if not re.fullmatch(r"[0-9]{1,2}(?:[.][0-9]{1,2})?", discount):
        raise HTTPException(422, "Скидка должна быть от 0 до 99,99 %")
    discount = Decimal(discount)
    blocked = ''
    if plan == 'demo':
        if before['plan'] != 'demo':
            raise HTTPException(409, "Нельзя заменять платный тариф пробным доступом")
        if str(terms['price']) not in ('0', '0.00') or discount:
            raise HTTPException(422, "Для демо цена и скидка равны нулю")
        if before['monthlyFee'] != '0.00':
            raise HTTPException(409, "У демо задана ненулевая цена. Проверьте договор")
        if days:
            base = max(row['trial_until'] or today, today)
            if base > date.max - timedelta(days=days):
                raise HTTPException(422, "Слишком поздняя дата окончания")
            after['trialUntil'] = str(base + timedelta(days=days))
        price = Decimal('0.00')
    else:
        if days:
            raise HTTPException(422, "Продление демо доступно только в демо-тарифе")
        price = money(terms['price'])
        after['monthlyFee'] = str(money((price * (100-discount) / 100).quantize(Decimal('.01'), rounding=ROUND_HALF_UP)))
        if before['plan'] == 'demo':
            if not row['plan_expires_at'] or row['plan_expires_at'] < today:
                blocked = "Сначала зачислите оплату основного тарифа с датой окончания. Демо сохранится."
            after['trialUntil'] = ''
    if not row['active'] or row['suspended_at'] or row['payment_access_status'] != 'active':
        blocked = "Доступ ограничен. Смена условий не снимает блокировку."
    if before == after:
        blocked = "Условия уже действуют. Изменений нет."
    return dict(before=before, after=after, usage=usage, price=str(price), discount=format(discount, '.2f'),
                savings=str(price - Decimal(after['monthlyFee'])), blocked=blocked)


def _quote(cur, row, terms, tariffs):
    result = _calculate(row, _usage(cur, row['id']), terms, tariffs, date.today())
    if result['before']['plan'] == 'demo' and terms['plan'] != 'demo' and not result['blocked']:
        cur.execute("""SELECT 1 FROM company_payments
                       WHERE company_id=%s AND status='paid' AND amount>0
                         AND payment_date<=CURRENT_DATE AND period_end>=CURRENT_DATE
                         AND (period_start IS NULL OR period_start<=CURRENT_DATE)
                         AND COALESCE(UPPER(TRIM(invoice_number)),'') NOT LIKE 'MOD-%%' LIMIT 1""", (row['id'],))
        if not cur.fetchone():
            result['blocked'] = "Нет подтверждённого платежа за основной тариф на сегодня."
    return result


def _change(get_db, company_id, data, actor, tariffs, audit, apply):
    with closing(get_db()) as conn:
        conn.autocommit = False
        with conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            row = _company(cur, company_id, lock=apply)
            if data.get('accountId') != row['platform_account_id']:
                raise HTTPException(409, "Группа компании изменилась. Обновите список.")
            quote = _quote(cur, row, data.get('terms'), tariffs)
            if not apply:
                return quote
            if data.get('confirmation') != quote:
                raise HTTPException(409, "Условия или загрузка компании изменились. Проверьте расчёт заново.")
            if quote['blocked']:
                raise HTTPException(409, quote['blocked'])
            after = quote['after']
            cur.execute("""UPDATE companies SET plan=%s, monthly_fee=%s, max_users=%s,
                                  max_projects=%s, trial_until=%s
                           WHERE id=%s AND platform_account_id=%s""",
                        (after['plan'], after['monthlyFee'], after['maxUsers'], after['maxProjects'],
                         after['trialUntil'] or None, company_id, row['platform_account_id']))
            action = 'company_trial_extended' if data['terms']['trialDays'] else 'company_tariff_changed'
            audit(cur, actor, action, 'company', company_id, row['name'],
                  platform_account_id=row['platform_account_id'], company_id=company_id, details=quote)
            return {'ok': True, 'current': after}


def _pricing(cur, company):
    """Recover the last agreed breakdown only while the stored net price still matches."""
    current = _snapshot(company)
    cur.execute("""SELECT details_json FROM platform_audit_log
                   WHERE company_id=%s AND platform_account_id=%s
                     AND action='company_tariff_changed' AND entity_type='company'
                   ORDER BY id DESC LIMIT 1""", (company['id'], company['platform_account_id']))
    raw = (cur.fetchone() or {}).get('details_json')
    if raw:
        try:
            record = json.loads(raw)
            if all(record['after'][key] == current[key] for key in ('plan','monthlyFee','companyId','accountId')):
                return dict(price=record['price'], discount=record['discount'])
        except (ValueError, KeyError, TypeError):
            pass
    return dict(price=current['monthlyFee'], discount='0.00')


def _month(value):
    if not re.fullmatch(r'[0-9]{4}-(0[1-9]|1[0-2])', value):
        raise HTTPException(422, "Выберите месяц")
    try:
        return date.fromisoformat(value + '-01')
    except ValueError:
        raise HTTPException(422, "Проверьте год")


def _receipts(cur, company, month):
    # The two optional columns are added together by the separate service-invoice release.
    cur.execute("""SELECT count(*) AS n FROM information_schema.columns
                   WHERE table_schema='public' AND table_name='platform_billing_documents'
                   AND column_name IN ('module_lines','module_payment_id')""")
    services = cur.fetchone()['n'] == 2
    cur.execute("""SELECT id, amount, invoice_number FROM company_payments
                   WHERE company_id=%s AND status='paid' AND payment_date >= %s
                   AND payment_date < %s::date + interval '1 month' AND payment_date<=CURRENT_DATE
                   ORDER BY id""", (company['id'], month, month))
    payments = cur.fetchall()
    invoices = defaultdict(list)
    if services and payments:
        cur.execute("""SELECT module_payment_id, module_lines, amount, number FROM platform_billing_documents
                       WHERE company_id=%s AND platform_account_id=%s AND status='closed'
                         AND module_payment_id=ANY(%s) AND module_lines IS NOT NULL""",
                    (company['id'], company['platform_account_id'], [p['id'] for p in payments]))
        for doc in cur.fetchall():
            invoices[doc['module_payment_id']].append(doc)
    return _totals(payments, invoices, services)


def _totals(payments, invoices, services):
    totals = defaultdict(Decimal)
    for payment in payments:
        amount = payment['amount'] or Decimal(0)
        docs = invoices.get(payment['id'], [])
        if not docs and not (payment['invoice_number'] or '').strip().upper().startswith('MOD-'):
            totals['Тариф и прочие поступления'] += amount
            continue
        try:
            doc, = docs
            lines = [(item['name'], money(item['amount'])) for item in doc['module_lines']]
            if (not lines or not all(isinstance(name, str) and name for name, _ in lines)
                    or doc['number'] != payment['invoice_number'] or doc['amount'] != amount
                    or sum(part for _, part in lines) != amount):
                raise ValueError()
        except (ValueError, KeyError, TypeError, HTTPException):
            totals['Требуется сверка'] += amount
            continue
        for name, part in lines:
            totals[name] += part
    return dict(total=format(sum(totals.values()), '.2f'), count=len(payments), services=services,
                rows=[dict(name=name, amount=format(total, '.2f')) for name, total in sorted(totals.items())])


def register_company_plans(app, deps, tariffs, manage_roles, billing_roles, audit):
    require_roles, get_db = deps['require_roles'], deps['get_db']

    @app.post('/system/tariffs/{company_id}/preview')
    def preview_terms(company_id: int, data: dict, current_user: dict = Depends(require_roles(*manage_roles))):
        return _change(get_db, company_id, data, current_user, tariffs, audit, False)

    @app.put('/system/tariffs/{company_id}')
    def apply_terms(company_id: int, data: dict, current_user: dict = Depends(require_roles(*manage_roles))):
        return _change(get_db, company_id, data, current_user, tariffs, audit, True)

    @app.get('/system/tariffs/{company_id}/receipts')
    def receipts(company_id: int, month: str, current_user: dict = Depends(require_roles(*billing_roles))):
        period = _month(month)
        with closing(get_db()) as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            company = _company(cur, company_id)
            return dict(companyId=company_id, month=month, current=_snapshot(company),
                        pricing=_pricing(cur, company), **_receipts(cur, company, period))
