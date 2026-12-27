"""Selected-company access and membership writes shared by user administration."""
import json
from contextlib import contextmanager

import psycopg2.extras
from fastapi import HTTPException

ADMIN_ROLES = ('директор','зам_директора','system_owner','platform_admin')
COMPANY_ROLES = ('директор','зам_директора','бухгалтер','главный_инженер','сметчик',
    'прораб','снабженец','кладовщик','мастер','субподрядчик','бригадир','заказчик',
    'технадзор','стройконтроль','менеджер_crm')
PROJECT_ROLES = ('прораб','главный_инженер','технадзор','стройконтроль','мастер','субподрядчик','бригадир','заказчик','снабженец','кладовщик')
REGISTRATION_OBJECT_MESSAGE = 'Попросите администратора назначить объект в приглашении'
FOREIGN_OBJECT_MESSAGE = 'Объект относится к другой компании'


def string_list(value):
    if isinstance(value,str):
        try:value=json.loads(value)
        except ValueError:value=[]
    return list(dict.fromkeys(str(v).strip() for v in (value or []) if str(v).strip())) if isinstance(value,list) else []


@contextmanager
def transaction(deps,user,request,write=False):
    conn=deps['get_db']();conn.autocommit=False
    try:
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            headers=request.headers if request else {}
            context=deps['resolve_context'](cur,user,None,'write' if write else 'read',
                x_company_id=headers.get('x-company-id'),x_company_mode=headers.get('x-company-mode'))
            actors=deps['effective_actors'](user,context)
            if len(actors)!=1:
                raise HTTPException(403,'Выберите одну компанию для управления доступом')
            actor=actors[0];company=int(actor.get('companyId') or actor['company_id'])
            if write:
                if actor['role'] not in ADMIN_ROLES:
                    raise HTTPException(403,'Нет прав на управление доступом в выбранной компании')
                cur.execute('SELECT id FROM companies WHERE id=%s FOR UPDATE',(company,))
                # A preceding access change may have committed while we waited.
                context=deps['resolve_context'](cur,user,None,'write',
                    x_company_id=headers.get('x-company-id'),x_company_mode=headers.get('x-company-mode'))
                actors=deps['effective_actors'](user,context)
                if len(actors)!=1 or actors[0]['role'] not in ADMIN_ROLES:
                    raise HTTPException(403,'Полномочия в выбранной компании изменились')
                actor=actors[0]
            yield cur,actor,company
        if write:conn.commit()
    except Exception:
        conn.rollback();raise
    finally:conn.close()


def target(cur,user_id,company):
    cur.execute('SELECT * FROM users WHERE id=%s FOR UPDATE',(user_id,))
    user=cur.fetchone()
    if not user or user['role'] not in COMPANY_ROLES:raise HTTPException(404,'Пользователь не найден в выбранной компании')
    cur.execute('SELECT * FROM user_company_roles WHERE user_id=%s ORDER BY active DESC,id DESC FOR UPDATE',(user_id,))
    memberships=cur.fetchall()
    own=[m for m in memberships if m['company_id']==company]
    if not own:
        if memberships or user.get('company_id')!=company:
            raise HTTPException(404,'Пользователь не найден в выбранной компании')
        own=[dict(role=user['role'],assigned_projects=user.get('assigned_projects'),
                  assigned_packages=user.get('assigned_packages'),active=user.get('active') is not False,
                  is_default=True,staff_id=None)]
    shared=any(m['company_id']!=company for m in memberships)
    return user,own[0],shared


def project_ids(data):
    raw=[]
    single=data.get('projectId', data.get('project_id'))
    if single not in (None,''):raw.append(single)
    extra=data.get('projectIds', data.get('project_ids'))
    if extra not in (None,''):
        if isinstance(extra,str):
            try:extra=json.loads(extra)
            except ValueError:raise HTTPException(422,'Некорректный список объектов')
        if not isinstance(extra,list):raise HTTPException(422,'Некорректный список объектов')
        raw.extend(extra)
    ids=[]
    for item in raw:
        if isinstance(item,bool) or item in (None,''):raise HTTPException(422,'Некорректный объект')
        try:pid=int(item)
        except (TypeError,ValueError):raise HTTPException(422,'Некорректный объект')
        if pid<=0:raise HTTPException(422,'Некорректный объект')
        if pid not in ids:ids.append(pid)
    return ids


def assignments(cur,company,data,*,require_packages=True,require_projects=True):
    role=data['role'];names=string_list(data.get('assignedProjects') if 'assignedProjects' in data else data.get('assigned_projects'));packages=string_list(data.get('assignedPackages') if 'assignedPackages' in data else data.get('assigned_packages'))
    name=str(data.get('projectName') or data.get('project_name') or '').strip()
    ids=project_ids(data)
    if ids:
        cur.execute('SELECT id,name FROM projects WHERE company_id=%s AND id=ANY(%s)',(company,ids))
        found={row['id']:row['name'] for row in cur.fetchall()}
        if set(found)!=set(ids):raise HTTPException(404,'Объект не найден в выбранной компании')
        if name and name!=found[ids[0]]:raise HTTPException(409,'Название и идентификатор объекта не совпадают')
        for pid in ids:
            if found[pid] not in names:names.append(found[pid])
        if not name and len(ids)==1:name=found[ids[0]]
    if name and name not in names:names.append(name)
    resolved={}
    if names:
        cur.execute('SELECT id,name FROM projects WHERE company_id=%s AND name=ANY(%s)',(company,names))
        for row in cur.fetchall():resolved.setdefault(row['name'],[]).append(row['id'])
        if set(resolved)!=set(names):raise HTTPException(404,'Один из объектов не найден в выбранной компании')
        if any(len(ids)!=1 for ids in resolved.values()):raise HTTPException(409,'Названия объектов неоднозначны; уточните объекты перед назначением')
    if require_projects and role in PROJECT_ROLES and not names:raise HTTPException(400,'Назначьте хотя бы один объект')
    if role=='заказчик' and len(names)!=1:raise HTTPException(400,'Для кабинета заказчика выберите один объект')
    if role in ('мастер','субподрядчик','бригадир') and require_packages and not packages:raise HTTPException(400,'Назначьте виды работ или пакеты смет')
    if not name and len(names)==1:name=names[0]
    project_id=resolved[name][0] if name else None
    return project_id,name,names,packages


def invite_has_project(data):
    names=string_list(data.get('assignedProjects') if isinstance(data,dict) and 'assignedProjects' in data else data.get('assigned_projects'))
    legacy=str((data.get('projectName') or data.get('project_name') or '') if isinstance(data,dict) else '').strip()
    return bool(names or legacy or project_ids(data))


def client_invite_scope(cur,company_id,role,data):
    """Resolve invitation objects inside one company. Packages stay optional here."""
    payload=dict(data or {});payload['role']=role
    try:
        project_id,name,projects,packages=assignments(cur,company_id,payload,require_packages=False)
    except HTTPException as error:
        if error.status_code==404:raise HTTPException(403,FOREIGN_OBJECT_MESSAGE) from None
        raise
    return project_id,name or '',projects,packages


def require_role(actor,role):
    if role not in COMPANY_ROLES:raise HTTPException(403,'Эта роль не создаётся в разделе сотрудников компании')
    if role in ('директор','зам_директора') and actor['role']=='зам_директора':
        raise HTTPException(403,'Назначать руководителей может директор')


def save_membership(cur,user_id,company,role,names,packages,active,previous=None):
    previous=previous or {}
    cur.execute('UPDATE user_company_roles SET active=FALSE,updated_at=NOW() WHERE user_id=%s AND company_id=%s AND role<>%s',(user_id,company,role))
    cur.execute('''INSERT INTO user_company_roles(user_id,company_id,role,assigned_projects,assigned_packages,active,is_default,staff_id)
        VALUES(%s,%s,%s,%s::jsonb,%s::jsonb,%s,%s,%s)
        ON CONFLICT(user_id,company_id,role) DO UPDATE SET assigned_projects=EXCLUDED.assigned_projects,
        assigned_packages=EXCLUDED.assigned_packages,active=EXCLUDED.active,
        is_default=EXCLUDED.is_default,staff_id=COALESCE(EXCLUDED.staff_id,user_company_roles.staff_id),updated_at=NOW()''',
        (user_id,company,role,json.dumps(names),json.dumps(packages),active,bool(previous.get('is_default')),previous.get('staff_id')))


def audit(cur,actor,company,user_id,action,reason=None):
    description = 'Изменён доступ пользователя в компании'
    if action == 'deactivate':
        description = (reason or '').strip() or 'Доступ отключён руководителем компании'
    cur.execute("""INSERT INTO audit_log(user_id,user_name,user_role,action,entity_type,entity_id,description,owner_scope,company_id)
        VALUES(%s,%s,%s,%s,'user',%s,%s,'company',%s)""",
        (actor['id'],actor.get('name',''),actor['role'],action,user_id,description,company))
