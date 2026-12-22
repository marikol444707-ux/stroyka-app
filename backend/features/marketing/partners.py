"""Private rehearsal of a fixed-price placement. No connection to delivery, banks or ORD."""
import os
import re
from datetime import date, datetime, time, timedelta
from uuid import UUID, uuid4

from fastapi import Depends, HTTPException, Request, Response
from psycopg2.extras import Json

from .portal_config import settings as portal_settings
from .drafts import _read, _scope, editor_enabled
from .pilot import MOSCOW, _transaction

ROOT = '/system/marketing/partners'
# Server-side fixtures only. Never look up a real company by a banner's text.
SELLER = dict(name='ДемоСтройка', bank='Учебный банк · DEMO-01', signer='Директор площадки')
PARTNERS = {
    'concrete': dict(name='ДемоБетон', bank='Учебный банк · DEMO-02', signer='Директор завода'),
    'supply': dict(name='ДемоСнаб', bank='Учебный банк · DEMO-03', signer='Директор базы'),
}
FIELDS = {
    'issue': 'draftId version partner starts ends price',
    'statement': 'reference amount payer invoice booked',
    'payment': 'reference amount payer', 'reverse': 'reference',
    'refund': 'reference amount', 'shift': 'starts', 'register': 'accepted',
    'approve': 'rightsUntil receipt partnerAgreed labelled', 'launch': '',
    'pause': '', 'complaint': '', 'cancel': '', 'resolve': '',
    'offer': 'provided settlement', 'close': 'provided aiCost fees',
}


def enabled(user, request):
    return (editor_enabled() and os.getenv('MARKETING_PARTNERS_ENABLED') == '1'
            and user.get('role') == 'system_owner' and not user.get('supportDataSession')
            and not request.headers.get('X-Support-Data-Session'))


def today():
    return datetime.now(MOSCOW).date()


def check(ok, message, status=409):
    if not ok:
        raise HTTPException(status, message)


def day(value):
    try:
        result = date.fromisoformat(value)
        if result.isoformat() == value and result.year < 9999:
            return result
    except (ValueError, TypeError):
        pass
    raise HTTPException(422, 'Проверьте дату')


def money(value, zero=False):
    check(isinstance(value, str) and re.fullmatch(r'[0-9]{1,10}([.,][0-9]{1,2})?', value),
          'Укажите сумму в рублях с точностью до копейки', 422)
    rub, _, kop = value.replace(',', '.').partition('.')
    total = int(rub) * 100 + int(kop.ljust(2, '0'))
    check(zero or total > 0, 'Сумма должна быть положительной', 422)
    return total


def reference(value):
    check(isinstance(value, str) and re.fullmatch('[A-Za-z0-9-]{1,50}', value),
          'Укажите уникальный номер учебной операции латиницей или цифрами', 422)
    return value.upper()


def moment():
    return datetime.combine(today(), datetime.now(MOSCOW).time(), MOSCOW)


def service_seconds(row):
    # Only the enabled intervals inside the booked period, never the advance or the click count.
    start = datetime.combine(row['starts'], time.min, MOSCOW)
    end = min(moment(), datetime.combine(row['ends'] + timedelta(days=1), time.min, MOSCOW))
    total = 0
    for item in row['state'].get('windows', []):
        left = max(start, datetime.fromisoformat(item['start']))
        right = min(end, datetime.fromisoformat(item['end'])) if 'end' in item else end
        total += max(0, (right-left).total_seconds())
    return int(total)


def finish_window(s, reason):
    if not s['active'] and s.get('windows') and 'end' not in s['windows'][-1]:
        s['windows'][-1].update(end=moment().isoformat(), reason=reason)


def expired(s):
    return bool(s.get('holdUntil') and datetime.fromisoformat(s['holdUntil']) <= datetime.now(MOSCOW))


def capacity(cur, minimum, alternative, advertiser, target):
    from .targeting import feasible
    check(feasible(cur,advertiser,target,minimum,alternative),
          'Не хватает компаний. Уменьшите минимум или оставьте один заголовок.', 422)


def reserve(cur, order_id, start, end):
    check(today() <= start <= end and (end-start).days <= 30 and end.year < 9999,
          'Выберите от 1 до 31 дня, начиная с сегодняшнего дня или позже', 422)
    # One guaranteed dashboard slot. Recheck after serializing concurrent reservations.
    cur.execute('SELECT pg_advisory_xact_lock(169, 1)')
    cur.execute("""SELECT 1 FROM marketing_partner_trials WHERE id<>%s
                   AND starts<=%s AND ends>=%s AND NOT (state ? 'cancelled')
                   AND coalesce((state->>'holdUntil')::timestamptz > clock_timestamp(), true) LIMIT 1""",
                (order_id, end, start))
    check(not cur.fetchone(), 'Место на главной уже занято. Выберите другие даты.')


def issue(cur, scope, order_id, data):
    try:
        draft_id = str(UUID(str(data['draftId'])))
    except ValueError:
        raise HTTPException(422, 'Проверьте номер черновика')
    draft = _read(cur, scope, draft_id)
    check(draft, 'Черновик недоступен', 404)
    check(type(data['version']) is int and draft['version'] == data['version'], 'Обновите версию')
    content = draft['content']
    buyer = PARTNERS.get(str(data['partner']))
    check(buyer and content['topic'] == 'partner' and content['advertiser'] == buyer['name']
          and all(content[k].strip() for k in ('title', 'description', 'button', 'conditions')),
          'Выберите учебного рекламодателя и заполните все поля баннера', 422)
    start, end = day(data['starts']), day(data['ends'])
    price = money(data['price'])
    reserve(cur, order_id, start, end)
    snapshot = dict(number='DEMO-'+order_id, seller=SELLER, buyer=buyer, partner=data['partner'],
                    issued=today().isoformat(), starts=data['starts'], ends=data['ends'], price=price,
                    title=content['title'], description=content['description'], conditions=content['conditions'],
                    alternative=data.get('alternative',''), placement='Главная · учебное размещение',
                    terms='Полная предоплата. Перенос на тот же срок по согласованию сторон. '
                          'При остановке сверить объём услуг и возврат. Закрытие по отчёту и акту.')
    if 'target' in data:
        from .targeting import label
        snapshot.update(target=data['target'], audienceLabel=label(data['target']))
    state = dict(payments={}, refunds={}, active=False, history=[])
    cur.execute("""INSERT INTO marketing_partner_trials
                   (id,draft_id,version,snapshot,starts,ends,revision,state)
                   VALUES (%s,%s,%s,%s,%s,%s,1,%s) ON CONFLICT DO NOTHING RETURNING id""",
                (order_id, draft_id, draft['version'], Json(snapshot), start, end, Json(state)))
    check(cur.fetchone(), 'Заказ уже существует. Обновите список.')


def totals(state):
    paid = sum(v['amount'] for v in state['payments'].values() if not v.get('reversed'))
    returned = sum(state['refunds'].values())
    return dict(paid=paid, refunded=returned, balance=paid-returned)


def reconciliation(row, actual):
    """Time is a benchmark only. Keep the financial decision separate from the ledger."""
    state = row['state']
    if ('portal' not in state or state.get('closed')
            or not (state.get('cancelled') or today() > row['ends'])):
        return None
    planned = ((row['ends'] - row['starts']).days + 1) * 86400
    price = row['snapshot']['price']
    suggested = (price * min(actual, planned) + planned // 2) // planned
    offer = state.get('settlementOffer')
    # Share only the agreed fields. Never return the ledger or an actor identifier.
    if offer:
        offer = {k: offer[k] for k in ('provided', 'settlement', 'refund', 'status', 'sentAt',
                                      'answeredAt', 'reason') if k in offer}
    return dict(planned=planned, actual=actual, suggested=suggested, offer=offer)


def propose_amount(row, data):
    state = row['state']
    actual = service_seconds(row)
    check(reconciliation(row, actual) and actual > 0 and not state.get('review'),
          'Завершите размещение и проверьте замечания. Без оказания услуги сумма равна нулю.')
    provided = money(data['provided'])
    balance = totals(state)['balance']
    check(provided <= min(row['snapshot']['price'], balance), 'Сумма превышает цену или остаток')
    basis = data['settlement']
    check(isinstance(basis, str) and 8 <= len(basis.strip()) <= 320
          and not re.search(r'[<>\x00-\x1f]', basis), 'Укажите основание от 8 до 320 символов', 422)
    state['settlementOffer'] = dict(provided=provided, settlement=basis.strip(),
                                    seconds=actual, refund=balance-provided,
                                    status='pending', sentAt=moment().isoformat())


def blockers(row):
    state = row['state']
    days = today()
    reasons = []
    if expired(state):
        reasons.append('Срок брони истёк. Создайте новую заявку')
    if state.get('closed'):
        reasons.append('Период закрыт')
    if state.get('cancelled'):
        reasons.append('Заказ отменён')
    if not row['current']:
        reasons.append('Баннер изменился. Нужен новый заказ')
    if state.get('review'):
        reasons.extend(state.get('reviews') or [state['review']])
    if totals(state)['balance'] != row['snapshot']['price']:
        reasons.append('Поступление за вычетом возвратов должно совпадать со счётом')
    if state.get('portal',{}).get('alternative') and not state.get('receiptB'):
        reasons.append('Нужна регистрация варианта Б')
    if not state.get('receipt'):
        reasons.append('Нет подтверждения учебного ОРД')
    if 'portal' in state and not state['portal'].get('agreed'):
        reasons.append('Нет согласия рекламодателя в кабинете')
    if not state.get('approved'):
        reasons.append('Требуется согласование')
    elif day(state['approved']['rightsUntil']) < max(days, row['ends']):
        reasons.append('Права на материалы не покрывают период')
    if days > row['ends']:
        reasons.append('Период закончился')
    elif days > row['starts'] and not state.get('started'):
        reasons.append('Начало пропущено. Перенесите весь срок')
    return reasons


def present(row):
    state = row['state']
    reasons = blockers(row)
    status = ('closed' if state.get('closed') else 'cancelled' if state.get('cancelled')
              else 'expired' if expired(state) else 'review' if state.get('review') else 'ended' if today() > row['ends']
              else 'blocked' if reasons else 'ready' if not state['active']
              else 'scheduled' if today() < row['starts'] else 'running')
    # Expiry or a new draft version invalidates the effective permit immediately.
    effective = status in ('scheduled', 'running')
    seconds = service_seconds(row)
    return {**row, 'reconciliation': reconciliation(row, seconds), 'state': {**state, 'active': effective,
                             'approved': state.get('approved') if row['current'] else None},
            'status': status, 'seconds': seconds, 'blockers': reasons, **totals(state)}


def stop(state, reason):
    reviews = state.setdefault('reviews', [state['review']] if state.get('review') else [])
    reviews.append(reason)
    state.update(active=False, approved=None, review=reviews[0])


def emergency_stop(cur, uid, draft=None):
    cur.execute("SELECT to_regclass('marketing_partner_trials') AS orders")
    if not cur.fetchone()['orders']:
        return 0
    cur.execute("SELECT pg_advisory_xact_lock(169, 1)")
    cur.execute("""SELECT id, state, starts FROM marketing_partner_trials
                   WHERE state->>'active'='true' AND ends >= %s
                   AND (%s::uuid IS NULL OR draft_id=%s) FOR UPDATE""", (today(),draft,draft))
    rows = cur.fetchall()
    for row in rows:
        s = row['state']
        reason = 'draftChanged' if draft else 'stopAll'
        stop(s, 'Изменился макет' if draft else 'Общая остановка показов')
        finish_window(s,reason)
        if today() < row['starts']:
            s['started'] = False
        cur.execute("""UPDATE marketing_partner_trials SET state=%s,revision=revision+1
                       WHERE id=%s RETURNING revision""", (Json(s),row['id']))
        cur.execute("""INSERT INTO marketing_partner_events(trial_id,revision,operation,actor_id,command)
                       VALUES (%s,%s,%s,%s,%s)""",
                    (row['id'],cur.fetchone()['revision'],str(uuid4()),uid,Json(dict(action=reason))))
    return len(rows)


def restore_unpaid_hold(cur, row):
    """A payment correction before service must not grant a new or unlimited booking."""
    s=row['state']
    if ('portal' not in s or s.get('cancelled') or s.get('holdUntil')
            or totals(s)['balance'] >= row['snapshot']['price']
            or (s.get('started') and today() >= row['starts'])):
        return
    # Orders paid before this fix do not store the original deadline.
    if not s.get('originalHoldUntil'):
        cur.execute("""SELECT created_at + interval '24 hours' AS deadline
                       FROM marketing_partner_trials WHERE id=%s""",(row['id'],))
        s['originalHoldUntil']=cur.fetchone()['deadline'].isoformat()
    s['holdUntil']=s['originalHoldUntil']


def apply(cur, row, action, data):
    s, doc = row['state'], row['snapshot']
    check(not s.get('closed'), 'Период закрыт')
    check(not s.get('cancelled') or action in ('refund', 'reverse', 'close', 'resolve', 'offer'),
          'Заказ отменён')
    portal = s.get('portal')
    check(not expired(s) or action in ('cancel','refund','reverse','resolve','close','offer'),
          'Бронь истекла. Сверьте аванс и оформите новую заявку')
    if portal and action in ('payment','statement'):
        check(portal.get('priceAccepted', True), 'Сначала подтвердите цену в кабинете рекламодателя')
    if portal and action == 'launch':
        from .targeting import DEFAULT
        capacity(cur,portal['minimum'],portal['alternative'],portal['company'],doc.get('target',DEFAULT))
    if portal and action in ('shift','register'):
        portal.update(agreed=False, refused=False)
    if portal and action in ('approve','launch'):
        check(portal.get('agreed'), 'Нужно согласие рекламодателя в кабинете')
    bank_ref = None
    if action in ('payment', 'statement', 'refund'):
        bank_ref = reference(data['reference'])
        amount = money(data['amount'])
        if action != 'refund':
            booked = today()
            if action == 'statement':
                check(data['invoice']==doc['number'], 'В выписке указан другой счёт')
                booked = day(data['booked'])
                check(day(doc['issued']) <= booked <= today(), 'Проверьте дату выписки')
            check(data['payer'] == doc['partner'], 'Плательщик не совпадает с рекламодателем')
            s['payments'][bank_ref] = dict(amount=amount, date=booked.isoformat(), source=action)
            if totals(s)['balance'] >= doc['price'] and s.get('holdUntil'):
                s['originalHoldUntil']=s.pop('holdUntil')
            if s['active']:
                stop(s, 'Новое поступление после запуска')
        else:
            check(amount <= totals(s)['balance'], 'Недостаточный остаток для возврата')
            s['refunds'][bank_ref] = amount
            restore_unpaid_hold(cur,row)
            stop(s, 'Проверить возврат')
    elif action == 'reverse':
        item = s['payments'].get(reference(data['reference']))
        check(item and not item.get('reversed') and totals(s)['balance'] >= item['amount'],
              'Операция не найдена, уже отменена или частично возвращена')
        item['reversed'] = True
        restore_unpaid_hold(cur,row)
        stop(s, 'Проверить отмену поступления')
    elif action == 'cancel':
        s.update(cancelled=today().isoformat(), active=False, approved=None)
    elif action == 'pause':
        s['active'] = False
    elif action == 'complaint':
        stop(s, 'Проверить жалобу')
    elif action == 'resolve':
        check(s.get('review'), 'Нет открытого замечания')
        reviews = s.setdefault('reviews', [s['review']])
        issue = data.get('issue',0)
        check(type(issue) is int and 0<=issue<len(reviews),'Обновите список замечаний')
        reason=reviews.pop(issue)
        s.setdefault('resolutions',[]).append(dict(at=moment().isoformat(),reason=reason,
                                                   decision=data.get('decision','Подтверждено')))
        s['review'] = reviews[0] if reviews else None
    elif action == 'shift':
        check(not s.get('started') or today() < row['starts'], 'Начавшийся показ переносить нельзя')
        start = day(data['starts'])
        check(start != row['starts'] and start.year < 9998, 'Укажите новую дату начала', 422)
        end = start + (row['ends']-row['starts'])
        reserve(cur, row['id'], start, end)
        if portal and totals(s)['balance'] < doc['price']:
            # A partially paid order needs approval of the new dates before another payment.
            portal['priceAccepted']=False
        row.update(starts=start, ends=end)
        s.update(active=False, started=False, approved=None, receipt=None, receiptB=None)
        s['history'].append(dict(date=today().isoformat(), starts=start.isoformat(), ends=end.isoformat()))
    elif action == 'register':
        check(type(data['accepted']) is bool and row['current'], 'Нужна актуальная версия баннера')
        s.update(active=False, approved=None, receipt=None, receiptB=None)
        if data['accepted']:
            s['receipt'] = 'DEMO-'+str(row['id'])+'-'+str(row['revision']+1)
            if portal and portal['alternative']:
                s['receiptB'] = s['receipt']+'-B'
        else:
            stop(s, 'Отказ учебного ОРД')
        s.setdefault('registrations',[]).append(dict(at=moment().isoformat(),accepted=data['accepted'],
            version=row['version'],starts=row['starts'].isoformat(),ends=row['ends'].isoformat(),
            first=s.get('receipt'),second=s.get('receiptB')))
    elif action == 'approve':
        check(row['current'] and not s.get('review') and s.get('receipt')
              and data['receipt'] == s['receipt'] and data['partnerAgreed'] is True
              and data['labelled'] is True, 'Проверьте версию, маркировку и согласования')
        check(day(data['rightsUntil']) >= max(today(), row['ends']), 'Недостаточный срок прав')
        s.update(active=False, approved=dict(data, date=today().isoformat()))
    elif action == 'launch':
        reasons = blockers(row)
        check(not reasons, ' · '.join(reasons))
        check(not s['active'], 'Размещение уже запущено')
        s.update(active=True, started=True)
        s.setdefault('windows',[]).append(dict(start=moment().isoformat()))
    elif action == 'offer':
        propose_amount(row, data)
    elif action == 'close':
        planned = ((row['ends']-row['starts']).days+1)*86400
        actual = service_seconds(row)
        check(s.get('cancelled') or today() > row['ends'], 'Период ещё не закончился')
        provided = money(data['provided'], zero=True)
        check(not s.get('review') and provided == totals(s)['balance'] and provided <= doc['price'],
              'Сверьте замечания, оказанные услуги и остаток после возвратов')
        check(not provided or (actual > 0 and today() >= row['starts']
              and s.get('cancelled', '9999-12-31') >= row['starts'].isoformat()),
              'Услуга не начиналась')
        offer = s.get('settlementOffer')
        accepted_at = None
        if portal and provided and (actual < planned or provided < doc['price'] or offer):
            check(offer and offer['status'] == 'accepted' and offer['provided'] == provided
                  and offer['seconds'] == actual and offer['settlement'] == data.get('settlement'),
                  'Согласуйте с директором рекламодателя сумму и основание до оформления акта')
            accepted_at = offer['answeredAt']
        if portal:
            from .portal import report
            from .delivery import metrics
            s['finalGroups'] = report(cur,row,portal['minimum'],portal['alternative'])
            s['finalStats'] = metrics(cur,row,s['finalGroups'])
        s.update(active=False, closed=dict(date=today().isoformat(), provided=provided, seconds=actual,
                 settlement=data.get('settlement',''),
                 aiCost=money(data['aiCost'], zero=True), fees=money(data['fees'], zero=True)))
        if accepted_at:
            s['closed']['acceptedAt'] = accepted_at
    offer = s.get('settlementOffer')
    if offer and (action in ('payment', 'statement', 'reverse', 'shift') or
                  (action == 'refund' and (offer['status'] != 'accepted'
                                           or totals(s)['balance'] < offer['provided']))):
        # Expected refunds can be split. Other ledger changes require a new decision.
        del s['settlementOffer']
    finish_window(s,action)
    return bank_ref


def orders(cur, scope, order_id=None, offset=0, lock=True, query="", attention=False):
    cur.execute("""SELECT t.id,t.draft_id AS "draftId",t.version,t.snapshot,t.revision,t.starts,t.ends,t.state,
                          NOT EXISTS (SELECT 1 FROM marketing_draft_versions n
                                      WHERE n.draft_id=t.draft_id AND n.version>t.version) AS current
                   FROM marketing_partner_trials t JOIN marketing_draft_versions v
                     ON v.draft_id=t.draft_id AND v.version=t.version
                   WHERE v.author_id=%s AND v.company_id IS NOT DISTINCT FROM %s
                     AND (%s::uuid IS NULL OR t.id=%s)
                     AND strpos(lower((t.snapshot->>'title') || ' ' || (t.snapshot#>>'{buyer,name}')
                                || ' ' || (t.snapshot->>'number')),lower(%s))>0
                     AND (NOT %s OR (NOT (t.state ? 'closed') AND
                        (t.state->>'review' IS NOT NULL OR NOT (t.state->>'active')::boolean OR t.ends<%s)))
                   ORDER BY t.created_at DESC,t.id LIMIT 26 OFFSET %s"""
                + (' FOR UPDATE OF t' if order_id and lock else ''), (*scope, order_id, order_id, query, attention, today(), offset))
    return cur.fetchall()


def overview(cur, scope, month):
    # One record per order. Amounts are classified by closing month, not cash date.
    check(isinstance(month,str) and re.fullmatch('[0-9]{4}-(0[1-9]|1[0-2])',month),
          'Проверьте месяц',422)
    cur.execute("""SELECT count(*) FILTER (WHERE state->>'review' IS NOT NULL) AS reviews,
                   count(*) FILTER (WHERE NOT (state ? 'cancelled') AND NOT (state ? 'closed')
                    AND ends<%s) AS ended,
                   count(*) FILTER (WHERE NOT (state ? 'cancelled') AND state->>'holdUntil' IS NOT NULL
                    AND (state->>'holdUntil')::timestamptz > clock_timestamp()) AS held,
                   count(*) FILTER (WHERE left(state#>>'{closed,date}',7)=%s) AS documents,
                   coalesce(sum((state#>>'{closed,provided}')::bigint)
                    FILTER (WHERE left(state#>>'{closed,date}',7)=%s),0)::bigint AS provided,
                   coalesce(sum((state#>>'{closed,fees}')::bigint)
                    FILTER (WHERE left(state#>>'{closed,date}',7)=%s),0)::bigint AS fees,
                   coalesce(sum((state#>>'{closed,aiCost}')::bigint)
                    FILTER (WHERE left(state#>>'{closed,date}',7)=%s),0)::bigint AS ai
                   FROM marketing_partner_trials t JOIN marketing_draft_versions v
                   ON t.draft_id=v.draft_id AND t.version=v.version
                   WHERE v.author_id=%s AND v.company_id IS NOT DISTINCT FROM %s""",
                (today(),month,month,month,month,*scope))
    return dict(month=month,**cur.fetchone())


def register_partners(app, deps, audit):
    owner = deps['require_roles']('system_owner')

    def access(user, request, response):
        scope = _scope(user, request, response)
        check(enabled(user, request), 'Учебные размещения отключены', 404)
        return scope

    @app.get(ROOT)
    def listing(request: Request, response: Response, offset: int = 0, q: str = '', attention: bool = False,
                month: str = '', focus: UUID | None = None, user: dict = Depends(owner)):
        check(len(q)<=80,'Слишком длинный запрос',422)
        scope = access(user, request, response)
        check(0 <= offset <= 1000000, 'Проверьте страницу', 422)
        with _transaction(deps['get_db']) as cur:
            rows = orders(cur, scope, order_id=str(focus) if focus else None, lock=False, offset=offset, query=q.strip(), attention=attention)
            portal = any(v[:2] == scope for v in portal_settings()[0].values())
            decisions=[]
            if portal:
                from .moderation import overview as advertiser_overview
                decisions=advertiser_overview(cur,scope)
                from .portal import report
                from .delivery import metrics
                for row in rows[:25]:
                    plan = row['state'].get('portal')
                    if plan:
                        row['groups'] = report(cur,row,plan['minimum'],plan['alternative'])
                        row['stats'] = metrics(cur,row,row['groups'])
            summary=overview(cur,scope,month or today().strftime('%Y-%m'))
            return dict(today=today(), summary=summary, moderation=decisions, portalEnabled=portal, partners={k:v['name'] for k,v in PARTNERS.items()},
                        items=[present(row) for row in rows[:25]], more=len(rows)>25)

    @app.put(ROOT+'/{order_id}')
    def change(order_id: UUID, data: dict, request: Request, response: Response,
               user: dict = Depends(owner)):
        scope = access(user, request, response)
        action = data.get('action')
        extra = {'settlement'} if action=='close' and 'settlement' in data else set()
        if action=='resolve' and ('issue' in data or 'decision' in data):
            extra={'issue','decision'}
            decision=data.get('decision')
            check(isinstance(decision,str) and 4<=len(decision.strip())<=240
                  and not re.search(r'[<>\x00-\x1f]',decision), 'Опишите решение',422)
        if 'settlement' in extra:
            check(isinstance(data['settlement'],str) and len(data['settlement'])<=320
                  and not re.search(r'[<>\x00-\x1f]',data['settlement']), 'Проверьте основание',422)
        check(isinstance(action, str) and action in FIELDS and data.get('confirmed') is True
              and type(data.get('revision')) is int and set(data) ==
              {'action', 'revision', 'operation', 'confirmed', *FIELDS[action].split(), *extra},
              'Проверьте данные и подтвердите учебную операцию', 422)
        try:
            operation = str(UUID(str(data['operation'])))
        except ValueError:
            raise HTTPException(422, 'Не указан номер операции')
        oid = str(order_id)
        fields = {k:data[k] for k in set(FIELDS[action].split()) | extra}
        with _transaction(deps['get_db']) as cur:
            if action in ('issue', 'shift', 'launch', 'payment', 'statement', 'register', 'approve'):
                cur.execute('SELECT pg_advisory_xact_lock(169, 1)')
            rows = orders(cur, scope, oid)
            bank = None
            if rows:
                row = rows[0]
                cur.execute("""SELECT command FROM marketing_partner_events
                               WHERE trial_id=%s AND operation=%s""", (oid, operation))
                old = cur.fetchone()
                if old:
                    check(old['command'] == data, 'Этот номер операции уже использован')
                    return present(row)
                check(action != 'issue' and row['revision'] == data['revision'],
                      'Заказ изменился. Обновите список.')
                apply_state = row['state']
                if 'portal' in apply_state and action in ('approve','launch','register','shift','payment','statement'):
                    from .moderation import require_open
                    require_open(cur,scope,apply_state['portal']['company'])
                if 'portal' in apply_state and action in ('approve','launch'):
                    cid = apply_state['portal']['company']
                    check(portal_settings()[0].get(cid) == (*scope,row['snapshot']['partner']),
                          'Связь с рекламодателем отключена')
                    cur.execute('''SELECT id FROM companies WHERE id=%s AND is_demo AND active
                                   AND suspended_at IS NULL FOR SHARE''', (cid,))
                    check(cur.fetchone(), 'Рекламодатель недоступен')
                bank = apply(cur, row, action, fields)
                if not apply_state['active'] and today() < row['starts']:
                    apply_state['started'] = False
                cur.execute("""UPDATE marketing_partner_trials SET state=%s, starts=%s, ends=%s,
                               revision=revision+1 WHERE id=%s AND revision=%s""",
                            (Json(apply_state), row['starts'], row['ends'], oid, row['revision']))
            else:
                check(action == 'issue' and data['revision'] == 0, 'Заказ не найден', 404)
                issue(cur, scope, oid, fields)
            result = orders(cur, scope, oid)[0]
            cur.execute("""INSERT INTO marketing_partner_events
                           (trial_id,revision,operation,actor_id,command,bank_ref)
                           VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
                        (oid, result['revision'], operation, scope[0], Json(data), bank))
            check(cur.rowcount == 1, 'Номер учебной операции уже учтён')
            audit(cur, user, 'marketing_partner_trial', 'marketing_partner_trial', company_id=scope[1],
                  details=dict(id=oid, action=action, version=result['version'], revision=result['revision']))
            if 'finalGroups' in result['state']:
                result.update(groups=result['state']['finalGroups'],stats=result['state'].get('finalStats'))
            return present(result)
