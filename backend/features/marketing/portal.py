"""Opt-in, invitation-only demo portal. No public delivery, external URLs or file references."""
import re
import secrets
from datetime import datetime, timedelta
from uuid import UUID, uuid4

from fastapi import Depends, HTTPException, Request, Response
from psycopg2.extras import Json

from . import delivery, moderation, targeting, partners as trials
from .drafts import _picture, _scope
from .partners import check
from .pilot import _transaction
from .portal_config import settings, editor

ROOT = '/users/marketing-advertiser'
INBOX = '/system/marketing/proposals'
SAMPLE = '/users/marketing-sample'
WITHDRAWN = 'Заявка отозвана'


def access(user, request, response, panel=False):
    response.headers['Cache-Control'] = 'private, no-store'
    bindings, audience = settings()
    cid = user.get('companyId')
    check(bindings, 'Кабинет отключён', 404)
    check(type(cid) is int and cid in (audience if panel else bindings)
          and user.get('company_id', cid) == cid and (user.get('role')=='директор' or
              (panel and user.get('role') in targeting.DELEGATES) or
              (not panel and editor(cid,user.get('id'),user.get('role'))))
          and type(user.get('id')) is int and user['id'] > 0
          and not user.get('platformRole') and not user.get('supportDataSession')
          and request.headers.get('X-Company-Mode') == 'company'
          and request.headers.get('X-Company-Id') == str(cid)
          and not request.headers.get('X-Support-Data-Session'), 'Нет доступа в этом режиме', 403)
    return cid, bindings.get(cid)


def demo(cur, cid):
    cur.execute("""SELECT id FROM companies WHERE id=%s AND is_demo AND active
                   AND suspended_at IS NULL FOR SHARE""", (cid,))
    check(cur.fetchone(), 'Нужна активная учебная компания', 403)


def field(value, limit):
    check(isinstance(value, str) and 0 < len(value.strip()) <= limit
          and not re.search(r'[\x00-\x1f<>]|://|www\.|[a-zа-я0-9]\.[a-zа-я]{2,}\b', value, re.I),
          'Проверьте длину текста. Ссылки и разметка запрещены.', 422)
    return value.strip()


def proposal(data, partner):
    check(set(data)-{'target'} == {'title','alternative','description','conditions','photo','starts','ends',
                        'minimum','confirmed'} and data['confirmed'] is True,
          'Подтвердите отправку материалов', 422)
    a = field(data['title'], 60)
    b = field(data['alternative'], 60) if data['alternative'] != '' else ''
    check(a.casefold() != b.casefold(), 'Заголовки должны различаться', 422)
    check(type(data['minimum']) is int and 5 <= data['minimum'] <= 1000, 'Минимум от 5 до 1000', 422)
    starts, ends = trials.day(data['starts']), trials.day(data['ends'])
    check(trials.today() <= starts <= ends <= trials.today()+timedelta(days=365) and (ends-starts).days <= 30,
          'Выберите от 1 до 31 дня по Москве', 422)
    creative = dict(name=a, title=a, description=field(data['description'],115),
                    conditions=field(data['conditions'],65), advertiser=trials.PARTNERS[partner]['name'],
                    topic='partner', theme='pine', button='Интересно', photo=_picture(data['photo'],False), logo='')
    return starts, ends, creative, b


def calendar(cur):
    # Return availability only, never identifiers or the dates of individual contracts.
    first = trials.today()
    last = first + timedelta(days=365)
    cur.execute("""SELECT DISTINCT d::date AS day FROM marketing_partner_trials t
                   CROSS JOIN LATERAL generate_series(greatest(t.starts,%s::date)::timestamp,
                       least(t.ends,%s::date)::timestamp,interval '1 day') d
                   WHERE t.starts<=%s AND t.ends>=%s AND NOT (state ? 'cancelled')
                   AND coalesce((state->>'holdUntil')::timestamptz > clock_timestamp(), true) ORDER BY day""",
                (first,last,last,first))
    return dict(today=first, until=last, busy=[row['day'] for row in cur.fetchall()])


def report(cur, row, minimum, alternative):
    if 'finalGroups' in row['state']:
        return row['state']['finalGroups']
    if trials.today() <= row['ends'] or row['state'].get('cancelled'):
        return None
    cur.execute("""SELECT arm,count(*) AS opened,count(interested_at) AS clicks,
                          count(DISTINCT opened_by) AS people
                   FROM marketing_comparison WHERE trial_id=%s GROUP BY arm ORDER BY arm""", (row['id'],))
    groups = cur.fetchall()
    if len(groups) != (2 if alternative else 1) or any(
            g['opened'] < minimum or g['people'] < 5 for g in groups):
        return None
    return [dict(arm=g['arm'], opened=g['opened'], clicks=g['clicks']) for g in groups]


def public_order(cur, p):
    # A deliberate allow-list. Never send the ledger, staff, audit, audience or internal costs.
    scope = (p['owner_id'],p['workspace'])
    row = trials.orders(cur, scope, p['trial_id'], lock=False)[0]
    item = trials.present(row)
    s = item['state']
    portal = s['portal']
    closed = s.get('closed')
    cur.execute("""SELECT revision, recorded_at AS at, command->>'action' AS action
                   FROM marketing_partner_events WHERE trial_id=%s ORDER BY revision DESC LIMIT 100""",
                (row['id'],))
    events=cur.fetchall()
    groups=report(cur,row,p['minimum'],p['alternative'])
    return dict(events=events, reconciliation=item['reconciliation'], stats=delivery.metrics(cur,row,groups), snapshot=item['snapshot'], starts=item['starts'], ends=item['ends'],
                version=item['version'], revision=item['revision'], current=item['current'],
                status=item['status'], seconds=item['seconds'], paid=item['paid'], refunded=item['refunded'], balance=item['balance'],
                holdUntil=s.get('holdUntil'), priceAccepted=portal.get('priceAccepted',True),
                agreed=bool(portal.get('agreed')) and item['current'], refused=portal.get('refused'),
                state=dict(history=s['history'], receipt=s.get('receipt'), receiptB=s.get('receiptB'),
                           closed={k:closed.get(k) for k in ('date','provided','settlement','seconds','acceptedAt')} if closed else None),
                groups=groups)


def visibility(scope, cid, partner):
    where = 'owner_id=%s AND workspace IS NOT DISTINCT FROM %s'
    args = list(scope)
    if cid is not None:
        where += ' AND advertiser_id=%s AND partner=%s'
        args += [cid,partner]
    else:
        # Removing one binding must hide its pending material even when this
        # operator is still authorised for a different advertiser.
        allowed = [(company, value[2]) for company,value in settings()[0].items() if value[:2]==scope]
        check(allowed, 'Кабинет отключён',404)
        where += ' AND ('+' OR '.join(['(advertiser_id=%s AND partner=%s)']*len(allowed))+')'
        args.extend(part for pair in allowed for part in pair)
        where += ''' AND EXISTS (SELECT 1 FROM companies c WHERE c.id=advertiser_id
                                 AND c.is_demo AND c.active AND c.suspended_at IS NULL)'''
    return where,args


def proposals(cur, scope, cid=None, partner=None, offset=0, key=None, query='', tab='all', author=None, focus=None):
    where,args=visibility(scope,cid,partner)
    if focus:
        where += ' AND id=%s'
        args.append(str(focus))
    if author is not None:
        where += ' AND submitted_by=%s'
        args.append(author)
    if query:
        where += " AND strpos(lower(creative->>'title' || ' ' || alternative || ' ' || (creative->>'advertiser')),lower(%s))>0"
        args.append(query)
    if tab != 'all':
        if tab == 'pending':
            where += ' AND decided_at IS NULL'
        elif tab == 'returned':
            where += ' AND rejection IS NOT NULL'
        else:
            where += """ AND trial_id IN (SELECT id FROM marketing_partner_trials WHERE
                         (state ? 'closed' OR state ? 'cancelled' OR ends<%s OR
                          coalesce((state->>'holdUntil')::timestamptz<=clock_timestamp(),false))=%s)"""
            args.extend([trials.today(),tab=='archive'])
    if key:
        where += ' AND id=%s'
        args.append(key)
    elif cid is None:
        where += ' AND decided_at IS NULL'
    cur.execute('SELECT *, (SELECT target FROM marketing_proposal_targets WHERE proposal_id=marketing_proposals.id) AS target FROM marketing_proposals WHERE '+where+
                ' ORDER BY submitted_at DESC,id LIMIT 7 OFFSET %s'+(' FOR UPDATE' if key else ''),
                (*args,offset))
    rows = cur.fetchall()
    for p in rows:
        if p['target'] is None:
            p['target']=targeting.DEFAULT
    if key:
        check(rows, 'Заявка не найдена',404)
        return rows[0]
    data = []
    for p in rows[:6]:
        item = {k:p[k] for k in ('id','creative','alternative','minimum','starts','ends','rejection')}
        item.update(target=p['target'],audienceLabel=targeting.label(p['target']),withdrawn=p['rejection']==WITHDRAWN)
        if cid is None:
            item['blocked']=moderation.blocked(cur,scope,p['advertiser_id'])
        if author is not None:
            # An editor can see the outcome of their own submission without seeing order terms.
            item['accepted']=p['trial_id'] is not None
        if p['trial_id'] and author is None:
            item['order'] = public_order(cur, p)
        data.append(item)
    page=dict(items=data,more=len(rows)>6,**calendar(cur))
    if cid is not None:
        page['blocked']=moderation.blocked(cur,scope,cid)
        for item in data:
            if 'order' in item:
                item['order']['blocked']=page['blocked']
    if author is None:
        page.update(reminders(cur,scope,cid,partner))
    return page


def reminders(cur, scope, cid=None, partner=None):
    # Scope before joining orders. Never return staff, audience, amounts, event data or complaint text.
    where,args=visibility(scope,cid,partner)
    from .reminders import collect
    return collect(cur,where,args,cid is None,trials.today())


def accept(cur, p, scope, price):
    trials.capacity(cur,p['minimum'],p['alternative'],p['advertiser_id'],p['target'])
    draft, oid = str(uuid4()), str(uuid4())
    cur.execute("""INSERT INTO marketing_draft_versions(author_id,company_id,draft_id,version,content)
                   VALUES (%s,%s,%s,1,%s)""", (*scope,draft,Json(p['creative'])))
    trials.issue(cur,scope,oid,dict(draftId=draft,version=1,partner=p['partner'],price=price,alternative=p['alternative'],target=p['target'],
                                   starts=p['starts'].isoformat(),ends=p['ends'].isoformat()))
    portal = dict(priceAccepted=False,company=p['advertiser_id'], alternative=p['alternative'],minimum=p['minimum'])
    cur.execute("""UPDATE marketing_partner_trials SET state=state || %s
                   WHERE id=%s""",(Json(dict(portal=portal,holdUntil=(
                       datetime.now(trials.MOSCOW)+timedelta(hours=24)).isoformat())),oid))
    event(cur,oid,1,scope[0],dict(action='accept',proposal=str(p['id']),price=price))
    return oid


def event(cur, oid, revision, uid, command):
    cur.execute("""INSERT INTO marketing_partner_events(trial_id,revision,operation,actor_id,command)
                   VALUES (%s,%s,%s,%s,%s)""", (oid,revision,str(uuid4()),uid,Json(command)))


def register_portal(app, get_db, require_roles, scoped_user, audit):
    owner = require_roles('system_owner')
    creator = require_roles('директор','зам_директора',dependency=scoped_user)
    viewer = require_roles('директор','зам_директора','снабженец',dependency=scoped_user)
    director = require_roles('директор',dependency=scoped_user)

    def operator(user, request, response):
        scope = _scope(user,request,response)
        check(trials.enabled(user,request) and any(v[:2]==scope for v in settings()[0].values()),
              'Кабинет отключён',404)
        return scope

    @app.put('/system/marketing/moderation/{advertiser_id}')
    def moderate(advertiser_id: int, data: dict, request: Request, response: Response,
                 user: dict=Depends(owner)):
        scope=operator(user,request,response)
        with _transaction(get_db) as cur:
            result=moderation.decide(cur,scope,advertiser_id,data)
            audit(cur,user,'marketing_moderation','marketing_advertiser',company_id=scope[1],
                  details=dict(advertiser=advertiser_id,**result))
            return result

    @app.get(ROOT)
    def account(request: Request, response: Response, offset: int=0, q: str='', tab: str='all',
                alerts: bool=False, focus: UUID | None=None, user: dict=Depends(creator)):
        check(len(q)<=80 and tab in ('all','pending','returned','open','archive'),'Проверьте фильтр',422)
        cid, binding = access(user,request,response)
        check(0 <= offset <= 1000000, 'Проверьте страницу',422)
        with _transaction(get_db) as cur:
            demo(cur,cid)
            author = user['id'] if user['role'] != 'директор' else None
            check(author is None or tab in ('all','pending','returned'),'Фильтр недоступен',403)
            if alerts:
                check(author is None,'Напоминания доступны директору',403)
                return reminders(cur,binding[:2],cid,binding[2])
            return dict(options=targeting.OPTIONS,name=trials.PARTNERS[binding[2]]['name'],editorOnly=author is not None,
                        **proposals(cur,binding[:2],cid,binding[2],offset,query=q.strip(),tab=tab,author=author,focus=focus))

    @app.get(ROOT+'/reach')
    def reach(request: Request, response: Response, place: str='', category: str='', role: str='',
              alternative: bool=False, minimum: int=5, user: dict=Depends(creator)):
        cid,binding=access(user,request,response)
        target=targeting.validate(dict(place=place,category=category,role=role))
        with _transaction(get_db) as cur:
            demo(cur,cid)
            moderation.require_open(cur,binding[:2],cid)
            return dict(enough=targeting.feasible(cur,cid,target,minimum,alternative))

    @app.put(ROOT+'/{proposal_id}')
    def submit(proposal_id: UUID, data: dict, request: Request, response: Response, user: dict=Depends(creator)):
        cid, (author, workspace, partner) = access(user,request,response)
        starts,ends,creative,b = proposal(data,partner)
        target=targeting.validate(data.get('target',targeting.DEFAULT))
        key = str(proposal_id)
        with _transaction(get_db) as cur:
            moderation.lock(cur)
            demo(cur,cid)
            moderation.require_open(cur,(author,workspace),cid)
            cur.execute("""INSERT INTO marketing_proposals
                        (id,advertiser_id,partner,owner_id,workspace,submitted_by,starts,ends,creative,alternative,minimum)
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
                        (key,cid,partner,author,workspace,user['id'],starts,ends,Json(creative),b,data['minimum']))
            if not cur.rowcount:
                old = proposals(cur,(author,workspace),cid,partner,key=key)
                check(old['target']==target, 'Аудитория изменилась. Создайте новую заявку')
                check((old['submitted_by'],old['starts'],old['ends'],old['creative'],old['alternative'],old['minimum'])
                      == (user['id'],starts,ends,creative,b,data['minimum']), 'Создайте новую заявку')
            else:
                trials.capacity(cur,data['minimum'],b,cid,target)
                cur.execute('INSERT INTO marketing_proposal_targets(proposal_id,target) VALUES (%s,%s)',
                            (key,Json(target)))
                audit(cur,user,'marketing_submission','marketing_proposal',company_id=cid,details={'id':key})
            return {'id':key}

    @app.get(INBOX)
    def inbox(request: Request, response: Response, offset: int=0, alerts: bool=False,
              focus: UUID | None=None, user: dict=Depends(owner)):
        scope = operator(user,request,response)
        check(0 <= offset <= 1000000, 'Проверьте страницу',422)
        with _transaction(get_db) as cur:
            if alerts:
                return reminders(cur,scope)
            return proposals(cur,scope,offset=offset,focus=focus)

    @app.put(INBOX+'/{proposal_id}')
    def review(proposal_id: UUID, data: dict, request: Request, response: Response, user: dict=Depends(owner)):
        scope = operator(user,request,response)
        check(set(data) in ({'price','confirmed'},{'reason','confirmed'}) and data['confirmed'] is True,
              'Подтвердите решение',422)
        key = str(proposal_id)
        with _transaction(get_db) as cur:
            moderation.lock(cur)
            p = proposals(cur,scope,key=key)
            check(not p['decided_at'], 'Решение уже принято')
            check(settings()[0].get(p['advertiser_id']) == (*scope,p['partner']), 'Доступ отозван',403)
            demo(cur,p['advertiser_id'])
            reason = field(data['reason'],180) if 'reason' in data else None
            check(reason!=WITHDRAWN,'Укажите причину возврата. Отозвать заявку может сам рекламодатель.',422)
            if not reason:
                moderation.require_open(cur,scope,p['advertiser_id'])
            oid = None if reason else accept(cur,p,scope,data['price'])
            cur.execute("""UPDATE marketing_proposals SET trial_id=%s,rejection=%s,decided_at=clock_timestamp()
                           WHERE id=%s""",(oid,reason,key))
            audit(cur,user,'marketing_review','marketing_proposal',company_id=scope[1],
                  details=dict(id=key,trial=oid,accepted=bool(oid)))
            return {'accepted':bool(oid)}

    @app.put(ROOT+'/{proposal_id}/decision')
    def decision(proposal_id: UUID, data: dict, request: Request, response: Response, user: dict=Depends(director)):
        cid, binding = access(user,request,response)
        if data == {'withdraw':True,'confirmed':True} and data['confirmed'] is True and data['withdraw'] is True:
            with _transaction(get_db) as cur:
                demo(cur,cid)
                p = proposals(cur,binding[:2],cid,binding[2],key=str(proposal_id))
                check(not p['decided_at'],'Решение уже принято')
                cur.execute("UPDATE marketing_proposals SET decided_at=clock_timestamp(), rejection=%s WHERE id=%s",
                            (WITHDRAWN,str(proposal_id)))
                audit(cur,user,'marketing_withdraw','marketing_proposal',company_id=cid,details={'id':str(proposal_id)})
                return {'withdrawn':True}
        if data.get('settlement') is True:
            check(set(data) == {'revision','accept','confirmed','settlement','reason'}
                  and type(data['revision']) is int and type(data['accept']) is bool
                  and data['confirmed'] is True, 'Подтвердите решение по сумме', 422)
            reason = data['reason']
            check(reason == '' if data['accept'] else
                  isinstance(reason, str) and 4 <= len(reason.strip()) <= 240
                  and not re.search(r'[<>\x00-\x1f]', reason), 'Укажите причину возврата расчёта', 422)
            with _transaction(get_db) as cur:
                demo(cur, cid)
                p = proposals(cur, binding[:2], cid, binding[2], key=str(proposal_id))
                check(p['trial_id'], 'Заказ не оформлен')
                row = trials.orders(cur, binding[:2], p['trial_id'])[0]
                s = row['state']
                offer = s.get('settlementOffer')
                check(row['revision'] == data['revision'] and not s.get('closed')
                      and not s.get('review') and offer and offer['status'] == 'pending'
                      and offer['seconds'] == trials.service_seconds(row)
                      and offer['provided'] + offer['refund'] == trials.totals(s)['balance'],
                      'Расчёт изменился или уже рассмотрен. Обновите заказ.')
                status = 'accepted' if data['accept'] else 'returned'
                offer.update(status=status, answeredAt=trials.moment().isoformat(), reason=reason.strip())
                cur.execute('''UPDATE marketing_partner_trials SET state=%s,revision=revision+1
                               WHERE id=%s''', (Json(s), row['id']))
                event(cur, row['id'], row['revision']+1, user['id'],
                      dict(action='settlementDecision', **data))
                audit(cur,user,'marketing_settlement','marketing_proposal',company_id=cid,
                      details=dict(id=str(proposal_id),status=status,revision=row['revision']))
                return {'settlementStatus':status}
        price_only = data.get('priceOnly') is True
        check(set(data)==({'revision','confirmed','accept'} | ({'priceOnly'} if price_only else set())) and type(data['revision']) is int
              and type(data['accept']) is bool and data['confirmed'] is True, 'Подтвердите решение',422)
        with _transaction(get_db) as cur:
            if data['accept']:
                moderation.lock(cur)
            demo(cur,cid)
            p = proposals(cur,binding[:2],cid,binding[2],key=str(proposal_id))
            check(p['trial_id'], 'Заказ не оформлен')
            row = trials.orders(cur,binding[:2],p['trial_id'])[0]
            if data['accept']:
                moderation.require_open(cur,binding[:2],cid)
            s = row['state']
            check(data['revision']==row['revision'] and not s.get('closed') and not s.get('cancelled')
                  and (not data['accept'] or (row['current'] and not trials.expired(s)
                       and trials.today()<=row['ends'] and (price_only or
                       (s.get('receipt') and s['portal'].get('priceAccepted',True))))),
                  'Обновите заказ. Проверьте период, версию и маркировку.')
            check(not s['portal'].get('refused') and not (s['portal'].get('agreed') and data['accept']),
                  'Решение уже принято')
            if price_only:
                check(data['accept'] and s['portal'].get('priceAccepted') is False,'Цена уже согласована')
                s['portal']['priceAccepted'] = True
            else:
                s['portal'].update(agreed=data['accept'],refused=not data['accept'])
                s.update(approved=None,active=False)
            if not data['accept']:
                if trials.today() < row['starts']:
                    s['started'] = False
                s.update(cancelled=trials.today().isoformat())
                trials.stop(s,'Рекламодатель отклонил размещение')
            trials.finish_window(s,'decision')
            cur.execute("""UPDATE marketing_partner_trials SET state=%s,revision=revision+1 WHERE id=%s""",
                        (Json(s),p['trial_id']))
            event(cur,p['trial_id'],row['revision']+1,user['id'],dict(action='decision',**data))
            audit(cur,user,'marketing_consent','marketing_proposal',company_id=cid,
                  details=dict(id=str(proposal_id),accepted=data['accept'],revision=row['revision']))
            return {'accepted':data['accept']}

    @app.get(SAMPLE)
    def preferences(request: Request, response: Response, user: dict=Depends(director)):
        cid,_=access(user,request,response,panel=True)
        with _transaction(get_db) as cur:
            demo(cur,cid)
            return dict(restrictions=delivery.restrictions(cur,cid),**targeting.profile(cur,cid))

    @app.put(SAMPLE)
    def sample(data: dict, request: Request, response: Response, user: dict=Depends(viewer)):
        cid,_ = access(user,request,response,panel=True)
        action=data.get('action')
        if action in ('disable','restore','unmute','mute','preferences'):
            check(user['role']=='директор','Настройки доступны директору',403)
        if action=='unmute':
            check(set(data)=={'action','advertiser','at','confirmed'} and data['confirmed'] is True
                  and type(data['advertiser']) is int and 0<=data['advertiser']<=2147483647
                  and isinstance(data['at'],str),'Выберите ограничение из списка',422)
            with _transaction(get_db) as cur:
                demo(cur,cid)
                cur.execute('''SELECT changed_at FROM marketing_opt_out WHERE company_id=%s
                               AND advertiser=%s FOR UPDATE''',(cid,data['advertiser']))
                row=cur.fetchone()
                check(row and row['changed_at'].isoformat()==data['at'],'Ограничение изменилось. Обновите список.')
                cur.execute('DELETE FROM marketing_opt_out WHERE company_id=%s AND advertiser=%s',
                            (cid,data['advertiser']))
                audit(cur,user,'marketing_preference','marketing_panel',company_id=cid,
                      details={'action':action,'advertiser':data['advertiser']})
                return dict(restrictions=delivery.restrictions(cur,cid))
        if action=='preferences':
            with _transaction(get_db) as cur:
                demo(cur,cid)
                saved=targeting.save(cur,cid,user['id'],data)
                audit(cur,user,'marketing_preference','marketing_panel',company_id=cid,
                      details={'action':action,'revision':saved['preferences']['revision']})
                return dict(restrictions=delivery.restrictions(cur,cid),**saved)
        category=data.get('category','')
        check(isinstance(category,str) and (not category or category in delivery.COMPLAINTS),
              'Выберите причину жалобы из списка',422)
        check(isinstance(action,str) and (
            (set(data)=={'action'} and action in ('open','disable','restore')) or
            (action=='complaint' and set(data)=={'action','ticket','category'}) or
            (set(data)=={'action','ticket'} and action in ('interest','visible','hide','mute','complaint'))),
            'Недоступное действие',422)
        with _transaction(get_db) as cur:
            demo(cur,cid)
            if action in ('disable','restore'):
                if action=='disable':
                    delivery.opt_out(cur,cid,user['id'],0)
                else:
                    cur.execute('DELETE FROM marketing_opt_out WHERE company_id=%s',(cid,))
                audit(cur,user,'marketing_preference','marketing_panel',company_id=cid,details={'action':action})
                return {'available':False,'disabled':action=='disable'}
            result=preview(cur,cid,user['id'],data.get('ticket'),action,user['role'],category)
            if action in ('complaint','hide','mute'):
                check(result.get('applied')==action,'Показ уже изменился. Действие не выполнено.')
            return result


def preview(cur, cid, uid, ticket, action, role, category=''):
    check(targeting.member(cur,cid,role),'Доступ сотрудника к макетам закрыт',403)
    opening=action=='open'
    # Deliberately opened by the test panel. No automatic calls on the main work screen.
    cur.execute("""SELECT p.owner_id,p.workspace,p.partner,p.advertiser_id,p.creative,p.alternative,p.trial_id
                   FROM marketing_proposals p JOIN marketing_partner_trials t ON t.id=p.trial_id
                   JOIN companies c ON c.id=p.advertiser_id AND c.is_demo AND c.active AND c.suspended_at IS NULL
                   WHERE %s BETWEEN t.starts AND t.ends AND NOT (t.state ? 'cancelled')
                     AND t.state->>'active'='true' FOR UPDATE OF t""", (trials.today(),))
    rows = cur.fetchall()
    if len(rows) != 1:
        return {'available':False}
    p = rows[0]
    scope = (p['owner_id'],p['workspace'])
    if (settings()[0].get(p['advertiser_id']) != (*scope,p['partner'])
            or moderation.blocked(cur,scope,p['advertiser_id'])):
        return {'available':False}
    order = trials.orders(cur,scope,p['trial_id'],lock=False)[0]
    if (trials.present(order)['status'] != 'running' or
            not targeting.eligible(cur,p['advertiser_id'],order['snapshot'].get('target',targeting.DEFAULT),
                                   company=cid,role=role)):
        return {'available':False}
    if opening:
        arm='A'
        if p['alternative']:
            # FOR UPDATE OF t serializes first opens. Randomise ties and keep existing
            # assignments, even if a legacy order started with uneven groups.
            cur.execute("""SELECT count(*) FILTER (WHERE arm='A') AS a,
                                  count(*) FILTER (WHERE arm='B') AS b
                           FROM marketing_comparison WHERE trial_id=%s""",(p['trial_id'],))
            counts=cur.fetchone()
            if counts['a']==counts['b']:
                arm=secrets.choice(('A','B'))
            elif counts['a']>counts['b']:
                arm='B'
        cur.execute("""INSERT INTO marketing_comparison(trial_id,company_id,arm,opened_by,ticket)
                       VALUES (%s,%s,%s,%s,%s) ON CONFLICT (trial_id,company_id) DO NOTHING""",
                    (p['trial_id'],cid,arm,uid,str(uuid4())))
    personal=delivery.touch(cur,order,cid,uid,action,ticket,p['advertiser_id'],category)
    if not personal:
        return {'available':False}
    if action in ('complaint','hide','mute'):
        return {'available':False,'applied':action}
    if action=='visible':
        return {'available':True}
    if action=='interest':
        cur.execute("""UPDATE marketing_comparison SET interested_at=coalesce(interested_at,clock_timestamp())
                       WHERE trial_id=%s AND company_id=%s""",(p['trial_id'],cid))
        check(cur.rowcount==1, 'Показ не найден',404)
    cur.execute("""SELECT ticket,arm,interested_at FROM marketing_comparison
                   WHERE trial_id=%s AND company_id=%s""",(p['trial_id'],cid))
    assignment = cur.fetchone()
    card = {k:p['creative'][k] for k in ('title','advertiser','photo','description','conditions')}
    if assignment['arm']=='B':
        card['title'] = p['alternative']
    receipt = order['state']['receiptB' if assignment['arm']=='B' else 'receipt']
    return dict(available=True,card=card,ticket=personal,receipt=receipt,complaints=delivery.COMPLAINTS,
                supplier=delivery.supplier(cur,p['advertiser_id'],cid),
                interested=bool(assignment['interested_at']))
