"""Scoped owner controls for demo placements. No money or customer accounts are changed."""
import re
from psycopg2.extras import Json

from . import partners
from .partners import check
from .portal_config import settings


def lock(cur):
    # Same ordering as reservations and launches. Held until commit, including the audit.
    cur.execute('SELECT pg_advisory_xact_lock(169, 1)')


def decisions(cur, scope, cid):
    cur.execute("""SELECT revision,blocked,reason,stopped,recorded_at AS at
                   FROM marketing_moderation
                   WHERE owner_id=%s AND coalesce(workspace,0)=coalesce(%s,0) AND advertiser_id=%s
                   ORDER BY revision DESC LIMIT 10""", (*scope,cid))
    return cur.fetchall()


def blocked(cur, scope, cid):
    cur.execute("""SELECT blocked FROM marketing_moderation
                   WHERE owner_id=%s AND coalesce(workspace,0)=coalesce(%s,0) AND advertiser_id=%s
                   ORDER BY revision DESC LIMIT 1""", (*scope,cid))
    return (cur.fetchone() or {}).get('blocked',False)


def require_open(cur, scope, cid):
    check(not blocked(cur,scope,cid),'Площадка приостановила размещения рекламодателя. Обновите кабинет.')


def overview(cur, scope):
    # At most one company per fixture partner in this owner's current workspace.
    bindings={cid:v[2] for cid,v in settings()[0].items() if v[:2]==scope}
    cur.execute("""SELECT id FROM companies WHERE id=ANY(%s::int[]) AND is_demo AND active
                   AND suspended_at IS NULL ORDER BY id""", (list(bindings),))
    rows=[]
    for company in cur.fetchall():
        cid=company['id']
        partner=bindings[cid]
        log=decisions(cur,scope,cid)
        cur.execute("""SELECT count(*) FILTER (WHERE p.decided_at IS NULL) AS pending,
                              count(*) FILTER (WHERE t.state->>'active'='true' AND t.ends>=%s) AS enabled,
                              count(*) FILTER (WHERE t.state->>'review' IS NOT NULL) AS reviews
                       FROM marketing_proposals p LEFT JOIN marketing_partner_trials t ON p.trial_id=t.id
                       WHERE p.owner_id=%s AND p.workspace IS NOT DISTINCT FROM %s
                         AND p.advertiser_id=%s AND p.partner=%s""",(partners.today(),*scope,cid,partner))
        rows.append(dict(id=cid,partner=partner,name=partners.PARTNERS[partner]['name'],
                         revision=log[0]['revision'] if log else 0,blocked=bool(log and log[0]['blocked']),
                         history=log,**cur.fetchone()))
    return rows


def stop_orders(cur, scope, cid):
    from .portal import event
    cur.execute("""SELECT t.id,t.state,t.revision,t.starts
                   FROM marketing_partner_trials t JOIN marketing_proposals p ON t.id=p.trial_id
                   WHERE p.owner_id=%s AND p.workspace IS NOT DISTINCT FROM %s AND p.advertiser_id=%s
                     AND NOT (t.state ? 'closed' OR t.state ? 'cancelled') AND t.ends>=%s
                     AND (t.state->>'active'='true' OR t.state->>'approved' IS NOT NULL
                          OR t.state#>>'{portal,agreed}'='true')
                   ORDER BY t.id FOR UPDATE OF t""", (*scope,cid,partners.today()))
    stopped=0
    for row in cur.fetchall():
        state=row['state']
        if partners.expired(state):
            continue
        stopped+=int(state['active'])
        state['portal']['agreed']=False
        partners.stop(state,'Площадка приостановила размещения рекламодателя')
        partners.finish_window(state,'moderation')
        if partners.today()<row['starts']:
            state['started']=False
        cur.execute("""UPDATE marketing_partner_trials SET state=%s,revision=revision+1
                       WHERE id=%s""",(Json(state),row['id']))
        event(cur,row['id'],row['revision']+1,scope[0],dict(action='moderation'))
    return stopped


def decide(cur, scope, cid, data):
    from .portal import demo
    binding=settings()[0].get(cid)
    check(binding and binding[:2]==scope,'Рекламодатель недоступен',404)
    check(set(data)=={'partner','blocked','reason','revision','confirmed'} and data['confirmed'] is True
          and data['partner']==binding[2] and type(data['blocked']) is bool
          and type(data['revision']) is int and data['revision']>=0,
          'Проверьте данные и подтвердите действие',422)
    reason=data['reason']
    check(isinstance(reason,str) and 4<=len(reason.strip())<=240
          and not re.search(r'[<>\x00-\x1f]',reason),'Укажите причину от 4 до 240 символов',422)
    lock(cur)
    demo(cur,cid)
    log=decisions(cur,scope,cid)
    current=log[0] if log else dict(revision=0,blocked=False)
    check(current['revision']==data['revision'] and current['blocked']!=data['blocked'],
          'Решение изменилось. Обновите список заказов.')
    stopped=stop_orders(cur,scope,cid) if data['blocked'] else 0
    revision=current['revision']+1
    cur.execute("""INSERT INTO marketing_moderation
                   (owner_id,workspace,advertiser_id,partner,revision,blocked,reason,stopped)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
                (*scope,cid,binding[2],revision,data['blocked'],reason.strip(),stopped))
    return dict(blocked=data['blocked'],revision=revision,stopped=stopped)
