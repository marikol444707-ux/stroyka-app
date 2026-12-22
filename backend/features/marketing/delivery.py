"""Demo audience preferences and consent-bound attribution. Never create or rank offers here."""
import json
import os
from uuid import uuid4

from . import partners
from .partners import check
from .portal_config import settings


def audience(advertiser):
    panel=settings()[1]
    raw=os.getenv('MARKETING_PORTAL_AUDIENCE')
    if raw is None:
        return panel
    try:
        ids=json.loads(raw)[str(advertiser)]
        if isinstance(ids,list) and all(type(i) is int for i in ids):
            return set(ids) & panel
    except (ValueError, KeyError, TypeError, RecursionError):
        pass
    return set()


def supplier(cur, advertiser, cid):
    # Exact customer-local supplier id explicitly assigned to a verified demo advertiser.
    try:
        sid=json.loads(os.getenv('MARKETING_PORTAL_SUPPLIERS','{}'))[str(advertiser)][str(cid)]
    except (ValueError, KeyError, TypeError, RecursionError):
        return None
    if type(sid) is not int or not 0<sid<=2147483647:
        return None
    cur.execute("""SELECT s.id,s.name FROM company_supplier_links l
                   JOIN companies c ON c.id=l.company_id AND c.platform_account_id=l.platform_account_id
                   JOIN suppliers s ON s.id=l.supplier_id
                   WHERE l.company_id=%s AND s.id=%s AND l.status='Активный'
                     AND c.is_demo AND c.active AND c.suspended_at IS NULL
                     AND coalesce(s.status,'Активный') IN ('Активный','')
                     AND NOT (coalesce(to_jsonb(l)->'profile','{}'::jsonb) ? 'mergedIntoSupplierId')
                   FOR SHARE OF l,s""",(cid,sid))
    rows=cur.fetchall()
    return rows[0] if len(rows)==1 else None


def opt_out(cur,cid,uid,advertiser):
    cur.execute("""INSERT INTO marketing_opt_out(company_id,actor,advertiser) VALUES (%s,%s,%s)
                   ON CONFLICT DO NOTHING""",(cid,uid,advertiser))


COMPLAINTS = {
    'conditions':'Цена или условия не совпадают',
    'supplier':'Неверный поставщик',
    'marking':'Проблема с маркировкой',
    'content':'Неподходящее содержание',
}


def restrictions(cur,cid):
    bindings=settings()[0]
    cur.execute('''SELECT advertiser,changed_at FROM marketing_opt_out
                   WHERE company_id=%s ORDER BY changed_at DESC,advertiser''',(cid,))
    items=[]
    for row in cur.fetchall():
        ad=row['advertiser']
        binding=bindings.get(ad)
        name=partners.PARTNERS[binding[2]]['name'] if binding else 'Отключённый партнёр'
        items.append(dict(advertiser=ad,name=name if ad else 'Все партнёры',at=row['changed_at'].isoformat()))
    return items


def touch(cur,row,cid,uid,action,ticket,advertiser,category=''):
    params=(row['id'],cid,uid)
    if action=='open':
        cur.execute("""INSERT INTO marketing_delivery(trial_id,company_id,viewer,ticket,revision)
                       VALUES (%s,%s,%s,%s,%s)
                       ON CONFLICT (trial_id,company_id,viewer) DO UPDATE SET
                       ticket=EXCLUDED.ticket,revision=EXCLUDED.revision,opened_at=clock_timestamp()
                       WHERE NOT marketing_delivery.hidden AND
                        (marketing_delivery.revision<>EXCLUDED.revision OR
                         marketing_delivery.opened_at<clock_timestamp()-interval '10 minutes')""",
                    (*params,str(uuid4()),row['revision']))
    cur.execute("""SELECT ticket,hidden,opened_at<=clock_timestamp()-interval '1 second' AS ready
                   FROM marketing_delivery WHERE trial_id=%s AND company_id=%s AND viewer=%s
                     AND revision=%s AND opened_at>clock_timestamp()-interval '10 minutes' FOR UPDATE""",
                (*params,row['revision']))
    hit=cur.fetchone()
    if not hit or hit['hidden']:
        return None
    if action!='open':
        check(str(hit['ticket'])==ticket,'Показ не найден',404)
    if action=='visible':
        check(hit['ready'],'Слишком рано')
        cur.execute("""UPDATE marketing_delivery SET visible_at=coalesce(visible_at,clock_timestamp())
                       WHERE ticket=%s""",(ticket,))
    if action in ('hide','mute','complaint'):
        cur.execute("UPDATE marketing_delivery SET hidden=true,complained=%s WHERE ticket=%s",
                    (action=='complaint',ticket))
        if action=='mute':
            opt_out(cur,cid,uid,advertiser)
        if action=='complaint':
            from .portal import event
            from psycopg2.extras import Json
            label='Проверить жалобу зрителя'
            if category:
                label+=' · '+COMPLAINTS[category]
            partners.stop(row['state'],label)
            partners.finish_window(row['state'],'complaint')
            cur.execute("UPDATE marketing_partner_trials SET state=%s,revision=revision+1 WHERE id=%s",
                        (Json(row['state']),row['id']))
            event(cur,row['id'],row['revision']+1,uid,dict(action='complaint',category=category))
    return hit['ticket']


def attribute(cur, cid, user, request_id, created, source):
    """Called only in the normal approved RFQ transaction, after ordinary supplier checks."""
    from .portal import demo, preview
    check(type(source) is dict and set(source)=={'ticket','accepted','supplierId'}
          and source['accepted'] is True and type(source['supplierId']) is int
          and type(source['ticket']) is str and len(source['ticket'])==36,
          'Подтвердите связь запроса с объявлением',422)
    check(cid in settings()[1] and user.get('role') in ('директор','зам_директора','снабженец') and not user.get('platformRole')
          and not user.get('supportDataSession'),'Нет доступа',403)
    demo(cur,cid)
    card=preview(cur,cid,user['id'],source['ticket'],'attribute',user['role'])
    sid=source['supplierId']
    check((card.get('supplier') or {}).get('id')==sid,'Изменился поставщик или показ завершён')
    cur.execute("""SELECT id FROM supplier_offers WHERE company_id=%s AND request_id=%s AND supplier_id=%s
                   AND id=ANY(%s) FOR SHARE""", (cid,request_id,sid,created))
    offers=cur.fetchall()
    check(len(offers)==1,'Требуется новое КП выбранного поставщика')
    cur.execute("""INSERT INTO marketing_rfq(offer_id,trial_id,company_id,viewer,supplier_id,request_id)
                   SELECT %s,trial_id,company_id,viewer,%s,%s FROM marketing_delivery
                   WHERE ticket=%s AND company_id=%s AND viewer=%s ON CONFLICT DO NOTHING""",
                (offers[0]['id'],sid,request_id,source['ticket'],cid,user['id']))
    check(cur.rowcount==1,'Запрос уже учтён')


def metrics(cur, row, groups):
    """Only aggregates. A closed period keeps its original reporting cut-off."""
    s=row['state']
    if 'finalStats' in s:
        return s['finalStats']
    if not groups:
        return None
    cur.execute("""SELECT count(DISTINCT company_id) FILTER (WHERE visible_at IS NOT NULL) AS views,
                   count(DISTINCT company_id) FILTER (WHERE hidden) AS hidden,
                   count(DISTINCT company_id) FILTER (WHERE complained) AS complaints
                   FROM marketing_delivery WHERE trial_id=%s""",(row['id'],))
    counts=dict(cur.fetchone())
    cur.execute("SELECT count(*) AS n FROM marketing_rfq WHERE trial_id=%s",(row['id'],))
    n=cur.fetchone()['n']
    counts.update(requests=n,answers=0,selected=0)
    if n:
        cur.execute("""SELECT count(*) FILTER (WHERE o.responded_at IS NOT NULL) AS answers,
                       count(*) FILTER (WHERE o.status='Утверждено' AND o.responded_at IS NOT NULL) AS selected
                       FROM marketing_rfq r JOIN supplier_offers o ON o.id=r.offer_id AND o.company_id=r.company_id
                       AND o.request_id=r.request_id AND o.supplier_id=r.supplier_id
                       WHERE r.trial_id=%s""",(row['id'],))
        counts.update(cur.fetchone())
    return dict(opened=sum(group['opened'] for group in groups),
                interested=sum(group['clicks'] for group in groups),**counts)
