"""Private payroll and field journals. Ownership always comes from the active membership."""
import math
import re
from datetime import date

from fastapi import Depends, HTTPException, Request
from psycopg2.extras import Json

from ..customer_cabinet.record_scope import positive_id

PAYROLL = {'директор', 'бухгалтер'}
WEATHER = {'директор', 'зам_директора', 'прораб', 'главный_инженер'}
FIELD = {'мастер', 'бригадир', 'субподрядчик'}
GEO = FIELD | {'директор', 'прораб'}
ROLES = PAYROLL | WEATHER | GEO
MONEY = {'bonus', 'deduct', 'extras'}


def require(ok, message='Проверьте поля записи', status=422):
    if not ok:
        raise HTTPException(status, message)


def amount(value, lower=0, upper=10**12):
    require(type(value) in (int, float) and lower <= value <= upper and math.isfinite(value))
    return value


def string(value, limit, *, optional=False):
    require(isinstance(value, str) and len(value) <= limit and (optional or value.strip()))
    return value.strip()


def owner(request, actors, user):
    cid = positive_id(request.headers.get('x-company-id'))
    require(cid and request.headers.get('x-company-mode') == 'company' and len(actors) == 1,
            'Выберите одну доступную компанию', 403)
    actor = actors[0]
    uid = positive_id(user.get('id'))
    require(uid and cid == positive_id(actor.get('companyId') or actor.get('company_id'))
            and not user.get('supportDataSession'), 'Нет доступа к записям компании', 403)
    return cid, uid, actor


def normalize(scope, cur, actor, cid, uid, data):
    kind, role = data.get('kind'), actor['role']
    require(isinstance(kind, str) and kind in MONEY | {'geo', 'weather'})
    require(data.get('companyId', cid) == cid, 'Выбрана другая компания', 403)
    if kind in MONEY:
        require(role in PAYROLL, 'Нет доступа к ФОТ', 403)
        month = string(data.get('month'), 7)
        require(re.fullmatch(r'(?:19|20)[0-9]{2}-(?:0[1-9]|1[0-2])', month))
        if kind == 'extras':
            items = data.get('items')
            require(isinstance(items, list) and len(items) <= 1000)
            clean = []
            for item in items:
                require(isinstance(item, dict) and positive_id(item.get('id')))
                clean.append(dict(id=positive_id(item['id']), name=string(item.get('name'), 240),
                                  amount=amount(item.get('amount'))))
            require(len({row['id'] for row in clean}) == len(clean))
            return month, None, dict(month=month, items=clean)
        sid = positive_id(data.get('staffId'))
        require(sid)
        cur.execute('SELECT id FROM staff WHERE company_id=%s AND id=%s '
                    'AND company_scope_verified IS TRUE FOR SHARE', (cid, sid))
        require(cur.fetchone(), 'Сотрудник не найден в компании', 404)
        return f'{month}/{sid}', None, dict(month=month, staffId=sid, value=amount(data.get('value')))

    if kind == 'geo':
        require(role in FIELD and data.get('userId', uid) == uid, 'Можно отметить только себя', 403)
        source = positive_id(data.get('sourceId'))
        require(source and source <= 9007199254740991)
        imported = data.get('imported') is True
        project = None
        if data.get('projectId') is not None or not imported:
            project = scope.parent(cur, actor, data, GEO)['id']
        payload = dict(lat=amount(data.get('lat'), -90, 90), lng=amount(data.get('lng'), -180, 180))
        if imported:
            payload['time'] = string(data.get('time'), 64)
            payload['date'] = valid_day(data.get('date'))
        return f'{uid}/{source}', project, payload

    require(role in WEATHER, 'Нет доступа к погоде', 403)
    parent = scope.parent(cur, actor, data, WEATHER)
    day = valid_day(data.get('date'))
    return f"{parent['id']}/{day}", parent['id'], dict(
        date=day, temperature=amount(data.get('temperature'), -100, 100),
        windSpeed=amount(data.get('windSpeed'), 0, 200),
        condition=string(data.get('condition'), 100), notes=string(data.get('notes', ''), 4000, optional=True))


def valid_day(value):
    try:
        parsed = date.fromisoformat(string(value, 10))
    except ValueError:
        raise HTTPException(422, 'Проверьте дату')
    require(parsed.isoformat() == value)
    return value


def register_company_records(app, scope, authenticated):
    @app.get('/tb-journal/company-records')
    def records(request: Request, current_user: dict = Depends(authenticated)):
        with scope.transaction(current_user, request, ROLES) as (cur, actors):
            cid, uid, actor = owner(request, actors, current_user)
            role = actor['role']
            conditions, args = [], [cid]
            if role in PAYROLL:
                conditions.append("r.kind IN ('bonus','deduct','extras')")
            if role in WEATHER:
                where, params = scope.visible([actor], WEATHER)
                conditions.append("(r.kind='weather' AND " + where + ")")
                args.extend(params)
            if role == 'директор':
                conditions.append("r.kind='geo'")
            elif role == 'прораб':
                where, params = scope.visible([actor], GEO)
                conditions.append("(r.kind='geo' AND " + where + ")")
                args.extend(params)
            elif role in FIELD:
                conditions.append("(r.kind='geo' AND r.author_id=%s)")
                args.append(uid)
            cur.execute(
                'SELECT r.id,r.kind,r.project_id,p.name,r.author_id,r.author_name,r.payload,'
                'r.revision,r.recorded_at,r.imported FROM company_records r LEFT JOIN projects p '
                'ON p.id=r.project_id AND p.company_id=r.company_id WHERE r.company_id=%s AND ('
                + ' OR '.join(conditions) + ') ORDER BY r.id DESC', args)
            result = []
            for rid, kind, pid, name, author, label, payload, revision, ts, imported in cur.fetchall():
                row = dict(payload, id=rid, kind=kind, companyId=cid, revision=revision, imported=imported)
                if kind in ('geo', 'weather'):
                    row.update(projectId=pid, projectName=name, createdBy=label)
                if kind == 'geo':
                    row.update(userName=label, userId=author, recordedAt=ts.isoformat())
                    row.setdefault('date', ts.date().isoformat())
                    row.setdefault('time', ts.isoformat())
                result.append(row)
            return result

    @app.post('/tb-journal/company-records')
    def save_record(data: dict, request: Request, current_user: dict = Depends(authenticated)):
        with scope.transaction(current_user, request, ROLES, write=True) as (cur, actors):
            cid, uid, actor = owner(request, actors, current_user)
            key, pid, payload = normalize(scope, cur, actor, cid, uid, data)
            kind = data['kind']
            revision = data.get('revision', 0)
            imported = data.get('imported') is True
            require(type(revision) is int and 0 <= revision < 2**63)
            require(not revision or (kind in MONEY and not imported))
            values = (uid, actor.get('name') or current_user.get('name') or str(uid), Json(payload))
            identity = (cid, kind, key)
            if revision:
                cur.execute('UPDATE company_records SET author_id=%s,author_name=%s,payload=%s,'
                            'revision=revision+1,imported=FALSE,recorded_at=CURRENT_TIMESTAMP '
                            'WHERE company_id=%s AND kind=%s AND record_key=%s AND revision=%s '
                            'RETURNING id,revision', (*values, *identity, revision))
            else:
                cur.execute('INSERT INTO company_records(company_id,kind,record_key,project_id,'
                            'author_id,author_name,payload,imported) VALUES(%s,%s,%s,%s,%s,%s,%s,%s) '
                            'ON CONFLICT(company_id,kind,record_key) DO NOTHING RETURNING id,revision',
                            (*identity, pid, *values, imported))
            saved = cur.fetchone()
            if not saved and (imported or kind == 'geo'):
                cur.execute('SELECT id,revision FROM company_records WHERE company_id=%s AND kind=%s '
                            'AND record_key=%s AND project_id IS NOT DISTINCT FROM %s AND payload=%s::jsonb',
                            (*identity, pid, Json(payload)))
                saved = cur.fetchone()
            require(saved, 'Запись уже есть или была изменена. Обновите данные и сравните значения.', 409)
            return {'id': saved[0], 'revision': saved[1], 'companyId': cid}
