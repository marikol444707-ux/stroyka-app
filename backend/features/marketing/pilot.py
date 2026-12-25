"""Scheduled test placements on demo dashboards. No public route, checkout or external link."""
from contextlib import closing, contextmanager
from datetime import date, datetime, timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import Depends, HTTPException, Request, Response
from psycopg2.extras import RealDictCursor

from . import results
from .drafts import _read, _scope
from .pilot_config import pilot_run, targets

ADMIN = '/system/marketing/pilot'
VIEW = '/users/marketing-pilot'
MOSCOW = ZoneInfo('Europe/Moscow')
ROLES = ('директор', 'зам_директора')
# Additional seats/projects cannot be ordered by demo companies.
EXCLUDED = ('partner', 'extra_projects', 'extra_users')


def _now():
    return datetime.now(MOSCOW)


@contextmanager
def _transaction(get_db):
    with closing(get_db()) as conn:
        conn.autocommit = False
        with conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute("SET LOCAL lock_timeout = '2s'")
            yield cur


def _operator(user, request, response):
    scope = _scope(user, request, response)
    if not pilot_run() or user.get('supportDataSession'):
        raise HTTPException(404, 'Пилот выключен')
    return scope


def _audience(user, request, response):
    response.headers['Cache-Control'] = 'private, no-store'
    if not pilot_run():
        raise HTTPException(404, 'Пилот выключен')
    uid, cid = user.get('id'), user.get('companyId')
    if (type(uid) is not int or uid <= 0 or type(cid) is not int or cid not in targets()
            or user.get('company_id', cid) != cid or user.get('role') not in ROLES
            or user.get('supportDataSession') or user.get('platformRole')
            or request.headers.get('X-Support-Data-Session')
            or request.headers.get('X-Company-Mode') != 'company'
            or request.headers.get('X-Company-Id') != str(cid)):
        raise HTTPException(403, 'Недоступно в этом контексте')
    return cid, uid


def _schedule(data):
    fields = {'version', 'companyId', 'starts', 'ends', 'interval', 'audience', 'confirmed', 'run'}
    if (set(data) != fields or data['confirmed'] is not True or data['run'] != pilot_run()
            or type(data['version']) is not int or type(data['companyId']) is not int
            or data['companyId'] not in targets() or data['audience'] not in ('director','leadership')
            or type(data['interval']) is not int or data['interval'] not in (1, 3, 7)):
        raise HTTPException(422, 'Проверьте компанию, аудиторию и подтверждение показа')
    try:
        starts, ends = (date.fromisoformat(data[k]) for k in ('starts', 'ends'))
    except (ValueError, TypeError):
        raise HTTPException(422, 'Укажите даты пилота')
    if starts < _now().date() or ends < starts or (ends - starts).days > 30 or ends.year >= 9999:
        raise HTTPException(422, 'Начало не раньше сегодняшнего дня, длительность до 31 дня')
    return starts, ends


def _can_offer_jev(cur, cid):
    cur.execute("""SELECT EXISTS (
                     SELECT 1 FROM platform_company_features WHERE company_id=%s
                     AND feature_code='jev_procurement' AND enabled IS TRUE
                   ) OR EXISTS (
                     SELECT 1 FROM platform_billing_documents WHERE company_id=%s
                     AND status<>'cancelled' AND module_lines @> '[{"code":"jev_procurement"}]'
                     AND (module_payment_id IS NULL OR period_end IS NULL OR period_end>=%s)
                   ) AS blocked""", (cid, cid, _now().date()))
    return not cur.fetchone()['blocked']


def _select(cur, cid, uid, role, day, issue=None, skip_jev=False):
    # Re-evaluate all conditions for each check. Never replace a dismissed card.
    cur.execute("""
        SELECT p.id, p.ends, v.content
        FROM marketing_pilot_campaigns p
        JOIN companies c ON c.id=p.company_id AND c.active AND c.is_demo AND c.suspended_at IS NULL
        JOIN marketing_draft_versions v ON v.draft_id=p.draft_id AND v.version=p.version
        WHERE p.company_id=%s AND p.run_id=%s AND p.stopped_at IS NULL
          AND %s BETWEEN p.starts AND p.ends
          AND (%s='директор' OR (p.audience='leadership' AND v.content->>'topic'<>'jev_procurement'))
          AND (NOT %s OR v.content->>'topic'<>'jev_procurement')
          AND v.content->>'topic' NOT IN ('partner','extra_projects','extra_users')
          AND NOT EXISTS (SELECT 1 FROM marketing_draft_versions newer
                          WHERE newer.draft_id=p.draft_id AND newer.version>p.version)
          AND NOT EXISTS (
            SELECT 1 FROM marketing_pilot_issues i JOIN marketing_pilot_campaigns past ON past.id=i.campaign_id
            WHERE i.company_id=p.company_id AND i.viewer_id=%s AND past.draft_id=p.draft_id
              AND ((i.hidden_at IS NOT NULL AND past.ends>=%s) OR (i.issued_day>%s::date-p.interval_days AND i.issued_day<%s)))
          AND (%s::uuid IS NULL OR EXISTS (
             SELECT 1 FROM marketing_pilot_issues i WHERE i.id=%s AND i.is_test AND i.company_id=p.company_id
              AND i.viewer_id=%s AND i.campaign_id=p.id AND i.issued_day=%s AND i.hidden_at IS NULL))
        ORDER BY (SELECT max(i.issued_day) FROM marketing_pilot_issues i WHERE i.campaign_id=p.id
                  AND i.company_id=p.company_id AND i.viewer_id=%s) NULLS FIRST, p.approved_at,p.id
        LIMIT 1 FOR SHARE OF p
    """, (cid, pilot_run(), day, role, skip_jev, uid, day, day, day, issue, issue, uid, day, uid))
    row = cur.fetchone()
    if row and row['content']['topic'] == 'jev_procurement' and not _can_offer_jev(cur, cid):
        return None if issue else _select(cur, cid, uid, role, day, skip_jev=True)
    return row


def register_pilot(app, get_db, require_roles, scoped_user, audit):
    from .portal import register_portal
    register_portal(app, get_db, require_roles, scoped_user, audit)
    owner = require_roles('system_owner')
    results.register_results(app, ADMIN, get_db, owner, _operator, _transaction, audit)
    viewer = require_roles(*ROLES, dependency=scoped_user)

    @app.get(ADMIN)
    def management(request: Request, response: Response, current_user: dict = Depends(owner)):
        scope = _operator(current_user, request, response)
        with _transaction(get_db) as cur:
            cur.execute("""SELECT id,name FROM companies WHERE id=ANY(%s) AND is_demo AND active
                           AND suspended_at IS NULL ORDER BY name,id""", (targets(),))
            companies = cur.fetchall()
            cur.execute("""SELECT p.id,p.draft_id AS "draftId",p.version,p.company_id AS "companyId",
                           p.starts,p.ends,p.audience,p.interval_days AS "interval",v.content->>'name' AS name,
                           EXISTS (SELECT 1 FROM marketing_draft_versions x WHERE x.draft_id=p.draft_id
                                   AND x.version>p.version) AS outdated
                           FROM marketing_pilot_campaigns p JOIN marketing_draft_versions v
                           ON p.draft_id=v.draft_id AND p.version=v.version
                           WHERE v.author_id=%s AND v.company_id IS NOT DISTINCT FROM %s
                           AND p.run_id=%s AND p.stopped_at IS NULL AND p.ends>=%s
                           ORDER BY p.starts,p.approved_at""", (*scope, pilot_run(), _now().date()))
            return {'items': cur.fetchall(), 'companies': companies, 'today': _now().date(),
                    'run': pilot_run(), 'resultsEnabled': results.enabled()}

    @app.post(ADMIN + '/launch/{draft_id}')
    def launch(draft_id: UUID, data: dict, request: Request, response: Response,
               current_user: dict = Depends(owner)):
        scope = _operator(current_user, request, response)
        starts, ends = _schedule(data)
        cid, job = data['companyId'], str(uuid4())
        with _transaction(get_db) as cur:
            cur.execute("SELECT pg_advisory_xact_lock(167, 1)")
            cur.execute("""SELECT id FROM companies WHERE id=%s AND is_demo AND active
                           AND suspended_at IS NULL FOR SHARE""", (cid,))
            if not cur.fetchone():
                raise HTTPException(403, 'Нужна активная учебная компания')
            draft = _read(cur, scope, draft_id)
            if not draft:
                raise HTTPException(404, 'Черновик не найден')
            if draft['version'] != data['version']:
                raise HTTPException(409, 'Откройте последнюю версию')
            content = draft['content']
            if (content['topic'] in EXCLUDED or content.get('advertiser')
                    or not all(content[k].strip() for k in ('title','description','button','conditions'))):
                raise HTTPException(422, 'Для собственного предложения заполните заголовок, описание, условия и кнопку')
            if content['topic'] == 'jev_procurement' and (
                    data['audience'] != 'director' or not _can_offer_jev(cur, cid)):
                raise HTTPException(409, 'JEV доступен только директору без активного доступа и ожидающих счетов')
            cur.execute("""UPDATE marketing_pilot_campaigns SET stopped_at=clock_timestamp()
                           WHERE draft_id=%s AND company_id=%s AND stopped_at IS NULL
                           AND (version<>%s OR ends<%s OR run_id<>%s)""",
                        (str(draft_id), cid, draft['version'], _now().date(), pilot_run()))
            cur.execute("""INSERT INTO marketing_pilot_campaigns
                           (id,draft_id,version,company_id,audience,starts,ends,interval_days,run_id)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
                        (job, str(draft_id), draft['version'], cid, data['audience'], starts, ends,
                         data['interval'], pilot_run()))
            if cur.rowcount != 1:
                raise HTTPException(409, 'Для этой компании уже назначен показ. Сначала остановите его.')
            audit(cur, current_user, 'marketing_pilot_approved', 'marketing_pilot', company_id=cid,
                  details={**data, 'draftId': str(draft_id), 'campaignId': job})
            return {'id': job}

    @app.post(ADMIN + '/stop')
    def stop(data: dict, request: Request, response: Response, current_user: dict = Depends(owner)):
        scope = _operator(current_user, request, response)
        all_campaigns = data == {'stopAll': True} and data.get('stopAll') is True
        if not all_campaigns:
            try:
                if set(data) != {'id'}:
                    raise ValueError
                job = str(UUID(str(data['id'])))
            except ValueError:
                raise HTTPException(422, 'Укажите кампанию для остановки')
        with _transaction(get_db) as cur:
            cur.execute("SELECT pg_advisory_xact_lock(167, 1)")
            if all_campaigns:
                cur.execute("""UPDATE marketing_pilot_campaigns SET stopped_at=clock_timestamp()
                               WHERE stopped_at IS NULL""")
            else:
                cur.execute("""UPDATE marketing_pilot_campaigns p SET stopped_at=clock_timestamp()
                               FROM marketing_draft_versions v WHERE p.id=%s AND p.stopped_at IS NULL
                               AND v.draft_id=p.draft_id AND v.version=p.version AND v.author_id=%s
                               AND v.company_id IS NOT DISTINCT FROM %s""", (job, *scope))
                if not cur.rowcount:
                    raise HTTPException(404, 'Активная кампания не найдена')
            count = cur.rowcount
            if all_campaigns:
                from .partners import emergency_stop
                count += emergency_stop(cur, scope[0])
            audit(cur, current_user, 'marketing_pilot_stopped', 'marketing_pilot',
                  company_id=scope[1], details={**data, 'count': count})
            return {'stopped': count}

    @app.put(VIEW + '/{issue_id}')
    def card(issue_id: UUID, data: dict, request: Request, response: Response,
             current_user: dict = Depends(viewer)):
        cid, uid = _audience(current_user, request, response)
        action = data.get('action')
        if action == 'confirm':
            if (not results.enabled() or set(data) != {'action', 'accepted', 'notice'}
                    or data.get('accepted') is not True or data.get('notice') != results.NOTICE):
                raise HTTPException(422, 'Подтвердите условия передачи заявки')
        elif (set(data) != {'action'} or action not in ('offer','check','visible','hide','details','complaint')
              or (action == 'complaint' and not results.enabled())):
            raise HTTPException(422, 'Недоступное действие')
        now, issue = _now(), str(issue_id)
        day = now.date()
        with _transaction(get_db) as cur:
            if action == 'hide':
                cur.execute("""UPDATE marketing_pilot_issues SET hidden_at=coalesce(hidden_at,clock_timestamp())
                               WHERE is_test AND company_id=%s AND viewer_id=%s AND id=%s""", (cid, uid, issue))
                return {'available': False}
            row = _select(cur, cid, uid, current_user['role'], day, None if action == 'offer' else issue)
            if not row:
                return {'available': False}
            if action == 'offer':
                cur.execute("""INSERT INTO marketing_pilot_issues(id,company_id,viewer_id,campaign_id,issued_day,is_test)
                               VALUES(%s,%s,%s,%s,%s,TRUE) ON CONFLICT DO NOTHING""",
                            (issue, cid, uid, row['id'], day))
                if not cur.rowcount:
                    return {'available': False}
            if action == 'visible':
                cur.execute("""UPDATE marketing_pilot_issues SET seen_at=coalesce(seen_at,clock_timestamp())
                               WHERE is_test AND company_id=%s AND viewer_id=%s AND id=%s AND hidden_at IS NULL""",
                            (cid, uid, issue))
            until = datetime.combine(day + timedelta(days=1), datetime.min.time(), tzinfo=MOSCOW)
            result = {'available': True, 'expiresIn': max(0, int((until - _now()).total_seconds()))}
            if action == 'offer':
                result['card'] = {k: row['content'][k] for k in
                                  ('title','description','conditions','button','photo','logo','theme')}
            if action == 'details':
                result['details'] = row['content']['conditions']
                result['ends'] = row['ends']
            if results.enabled() and action in ('details', 'confirm', 'complaint'):
                return results.event(cur, issue, cid, uid, action, now, result)
            return result
