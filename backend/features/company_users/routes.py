"""Company-scoped replacement for legacy global /users administration."""
import json
from typing import Optional, Union
from fastapi import Depends, HTTPException, Request
from pydantic import BaseModel, Field
from ..auth_login.attempt_limits import account_key, clear_login_blocks
from ..company_limits.service import require_user_capacity, user_capacity
from .access import ADMIN_ROLES, COMPANY_ROLES, transaction, target, assignments, require_role, save_membership, string_list, audit
from ..staff.assignment_history import current_staff_assignment_names
from ..staff.assignment_sync import staff_primary_project, sync_staff_card_assignments
from ..staff.lifecycle import assert_login_allowed_for_staff

class Deactivation(BaseModel):
    reason: str = Field(default='', max_length=240)


class UserModel(BaseModel):
    name:str
    email:str
    password:str=''
    role:str='прораб'
    projectId:Union[str,int]=''
    projectName:str=''
    assignedProjects:list[str]=Field(default_factory=list)
    assignedPackages:list[str]=Field(default_factory=list)
    active:Optional[bool]=None
    disabledReason:str=Field(default='', max_length=240)
    createStaffCard:bool=False


def register_company_users(app,deps):
    authenticated=deps['authenticated'];hash_password=deps['hash_password'];requires_2fa=deps['requires_2fa']
    revoke=deps['revoke_sessions']

    @app.get('/users/search')
    def search(q:str,user:dict=Depends(authenticated),request:Request=None):
        from .search import find_records
        with transaction(deps,user,request) as (cur,actor,company):
            return find_records(cur,actor,company,q)

    @app.get('/users')
    def listing(user:dict=Depends(authenticated),request:Request=None):
        with transaction(deps,user,request) as (cur,actor,company):
            where='';params=[company,company,list(COMPANY_ROLES)]
            if actor['role'] not in (*ADMIN_ROLES,'бухгалтер'):
                where=' AND u.id=%s';params.append(actor['id'])
            admin = actor['role'] in ADMIN_ROLES
            capacity = user_capacity(cur, company) if admin else None
            cur.execute('''SELECT u.id,u.name,u.email,u.company_id,u.project_id,u.project_name,
                u.company_id=%s AND NOT EXISTS(SELECT FROM user_company_roles related
                    WHERE related.user_id=u.id AND related.company_id<>u.company_id) AS private_login,
                CASE WHEN NOT EXISTS(SELECT 1 FROM user_company_roles other
                         WHERE other.user_id=u.id AND other.company_id<>%s) THEN u.last_login_at END AS last_login_at,
                COALESCE(m.role,u.role) AS role,
                CASE WHEN m.id IS NULL THEN u.assigned_projects ELSE m.assigned_projects END AS assigned_projects,
                CASE WHEN m.id IS NULL THEN u.assigned_packages ELSE m.assigned_packages END AS assigned_packages,
                m.staff_id AS staff_id,
                COALESCE(u.active,TRUE) AND COALESCE(m.active,TRUE) AS active,
                u.two_factor_required,u.two_factor_enabled,u.two_factor_confirmed_at
                FROM users u LEFT JOIN LATERAL (SELECT * FROM user_company_roles
                WHERE user_id=u.id AND company_id=%s ORDER BY active DESC,id DESC LIMIT 1) m ON TRUE
                WHERE (m.id IS NOT NULL OR (u.company_id=%s AND NOT EXISTS
                    (SELECT 1 FROM user_company_roles any_membership WHERE any_membership.user_id=u.id))) AND u.role=ANY(%s)
                    AND u.deleted_at IS NULL'''+where+' ORDER BY u.id',[company,company,*params])
            rows = cur.fetchall()
            blocked = set()
            if actor['role'] == 'директор':
                cur.execute("""SELECT DISTINCT account_key FROM login_attempt_buckets
                    WHERE blocked_until > LOCALTIMESTAMP AND account_key=ANY(%s)""",
                    ([account_key(row['email']) for row in rows if row['private_login']],))
                blocked = {r['account_key'] for r in cur.fetchall()}
            disabled = [r['id'] for r in rows if not r['active']]
            decisions = {}
            if admin and disabled:
                cur.execute('''SELECT DISTINCT ON (entity_id) entity_id,user_name,created_at,description,action
                    FROM audit_log WHERE company_id=%s AND owner_scope='company' AND entity_type='user'
                    AND entity_id=ANY(%s) AND action IN ('deactivate','access_enabled')
                    ORDER BY entity_id,id DESC''', (company,disabled))
                decisions = {r['entity_id']:r for r in cur.fetchall() if r['action']=='deactivate'}
            result=[]
            for row in rows:
                names=string_list(row['assigned_projects'])
                result.append({'id':row['id'],'companyId':company,'name':row['name'],'email':row['email'],
                    'role':row['role'],'active':row['active'],'assignedProjects':names,
                    'assignedPackages':string_list(row['assigned_packages']),
                    'staffId':row.get('staff_id'),
                    'projectId':row['project_id'] if row['company_id']==company else None,
                    'projectName':row['project_name'] if row['company_id']==company else (names[0] if len(names)==1 else ''),
                    'twoFactorRequired':bool(row['two_factor_required']) or requires_2fa(row['role']),
                    'twoFactorEnabled':bool(row['two_factor_enabled']),
                    'twoFactorConfirmedAt':str(row['two_factor_confirmed_at'] or '')})
                if admin:
                    data = result[-1]
                    if actor['role']=='директор' and row['private_login']:
                        data['loginBlocked'] = account_key(row['email']) in blocked
                    data['userCapacity'] = capacity
                    data['lastLoginAt'] = row['last_login_at']
                    decision = decisions.get(row['id'])
                    if decision:
                        data.update(disabledBy=decision['user_name'], disabledAt=decision['created_at'],
                                    disabledReason=decision['description'])
            return result

    @app.post('/users/{user_id}/unlock')
    def unlock(user_id:int,user:dict=Depends(authenticated),request:Request=None):
        with transaction(deps,user,request,True) as (cur,actor,company):
            if actor['role'] != 'директор':
                raise HTTPException(403,'Снять блокировку может директор')
            row,membership,shared = target(cur,user_id,company)
            if shared or row['company_id'] != company:
                raise HTTPException(409,'Для общей учётной записи используйте восстановление по почте')
            if not row['active'] or not membership['active'] or row.get('deleted_at'):
                raise HTTPException(409,'Доступ отключён')
            clear_login_blocks(cur,row['email'])
            audit(cur,actor,company,user_id,'login_unlocked')
            return {'ok':True}

    @app.post('/users')
    def create(data:UserModel,user:dict=Depends(authenticated),request:Request=None):
        values=data.model_dump();name=data.name.strip();email=data.email.strip().lower();password=data.password.strip()
        from ..account_registration.password_policy import ensure_new_password
        if not name or not email:raise HTTPException(400,'Укажите имя, email и пароль не короче 8 символов')
        password = ensure_new_password(password)
        with transaction(deps,user,request,True) as (cur,actor,company):
            require_role(actor,data.role)
            if data.createStaffCard:
                if actor['role'] not in ('директор','зам_директора'):
                    raise HTTPException(403,'Карточку сотрудника может создавать руководитель компании')
                if data.role not in ('мастер','бригадир','субподрядчик') or data.active is False:
                    raise HTTPException(400,'Карточка создаётся только для нового активного исполнителя')
            if data.active is not False:require_user_capacity(cur,company)
            project_id,project_name,names,packages=assignments(cur,company,values)
            cur.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s,0))',('user-email:'+email,))
            cur.execute('SELECT id FROM users WHERE LOWER(email)=%s',(email,))
            if cur.fetchone():raise HTTPException(409,'Email уже зарегистрирован. Для существующего аккаунта используйте доступ сотрудника в разделе «Персонал».')
            staff_id=None
            if data.createStaffCard:
                cur.execute('''SELECT id FROM public.staff
                    WHERE company_id=%s AND company_scope_verified IS TRUE
                    AND (LOWER(BTRIM(email_work))=%s OR LOWER(BTRIM(email_personal))=%s)
                    LIMIT 1''',(company,email,email))
                if cur.fetchone():
                    raise HTTPException(409,'В компании уже есть карточка с этой почтой. Назначьте доступ из раздела «Персонал».')
                # Create a new, explicitly requested card, without assuming pay terms.
                cur.execute('''INSERT INTO public.staff(name,role,salary,project,pay_type,email_work,status,
                    company_id,company_scope_verified)
                    VALUES(%s,%s,0,%s,'',%s,'Активен',%s,TRUE) RETURNING id''',
                    (name,data.role,project_name or (names[0] if names else ''),email,company))
                staff_id=cur.fetchone()['id']
            cur.execute('''INSERT INTO users(name,email,password,role,company_id,project_id,project_name,
                assigned_projects,assigned_packages,active,two_factor_required)
                VALUES(%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s::jsonb,%s,%s) RETURNING id''',
                (name,email,hash_password(password),data.role,company,project_id,project_name,json.dumps(names),json.dumps(packages),data.active is not False,requires_2fa(data.role)))
            user_id=cur.fetchone()['id']
            save_membership(cur,user_id,company,data.role,names,packages,data.active is not False,{'is_default':True,'staff_id':staff_id})
            audit(cur,actor,company,user_id,'create')
            if staff_id is not None:
                cur.execute('''INSERT INTO audit_log(user_id,user_name,user_role,action,entity_type,entity_id,description,owner_scope,company_id)
                    VALUES(%s,%s,%s,'create','staff',%s,%s,'company',%s)''',
                    (actor['id'],actor.get('name',''),actor['role'],staff_id,'Карточка исполнителя создана вместе с доступом',company))
            return {'id':user_id,'name':name,'email':email,'role':data.role,'companyId':company,'staffId':staff_id}

    def update(cur,actor,company,user_id,values,only_assignments=False):
        row,membership,shared=target(cur,user_id,company)
        role=values.get('role') or membership['role'];require_role(actor,role)
        if membership['role'] in ('директор','зам_директора') and actor['role']=='зам_директора':
            raise HTTPException(403,'Изменять доступ руководителя может директор')
        active=membership.get('active') is not False if values.get('active') is None else values['active'] is not False
        if user_id==actor['id'] and (not active or role!=membership['role']):
            raise HTTPException(400,'Нельзя отключить себя или изменить собственную роль')
        if active:
            assert_login_allowed_for_staff(cur, company, membership.get('staff_id'))
            require_user_capacity(cur,company,user_id)
        source=dict(values,role=role)
        if only_assignments:source.update(projectName='',projectId='')
        project_id,project_name,names,packages=assignments(cur,company,source,require_projects=False)
        name=str(values.get('name',row['name']) or '').strip();email=str(values.get('email',row['email']) or '').strip().lower()
        password=str(values.get('password') or '').strip()
        if shared and (name!=row['name'] or email!=row['email'] or password):
            raise HTTPException(409,'Учётная запись используется в других компаниях. Здесь можно менять только доступ в выбранной компании.')
        if not shared:
            if not name or not email:raise HTTPException(400,'Укажите имя и email')
            if password:
                from ..account_registration.password_policy import ensure_new_password
                password = ensure_new_password(password)
            cur.execute('SELECT id FROM users WHERE LOWER(email)=%s AND id<>%s',(email,user_id))
            if cur.fetchone():raise HTTPException(409,'Email уже зарегистрирован')
            cur.execute('''UPDATE users SET name=%s,email=%s,role=%s,project_id=%s,project_name=%s,
                assigned_projects=%s::jsonb,assigned_packages=%s::jsonb,active=%s,
                password=CASE WHEN %s<>'' THEN %s ELSE password END,
                two_factor_required=two_factor_required OR %s WHERE id=%s''',
                (name,email,role,project_id,project_name,json.dumps(names),json.dumps(packages),active,password,
                 hash_password(password) if password else '',requires_2fa(role),user_id))
            if password or not active or role!=membership['role']:revoke(cur,user_id)
        else:
            if row.get('company_id')==company:
                cur.execute('''UPDATE users SET project_id=%s,project_name=%s,
                    assigned_projects=%s::jsonb,assigned_packages=%s::jsonb,
                    two_factor_required=two_factor_required OR %s WHERE id=%s''',
                    (project_id,project_name,json.dumps(names),json.dumps(packages),requires_2fa(role),user_id))
            elif requires_2fa(role):
                cur.execute('UPDATE users SET two_factor_required=TRUE WHERE id=%s',(user_id,))
        staff_id = membership.get('staff_id')
        previous_assignments = []
        if staff_id:
            cur.execute(
                '''SELECT id FROM staff
                    WHERE id=%s AND company_id=%s AND company_scope_verified IS TRUE
                    FOR UPDATE''',
                (staff_id, company),
            )
            previous_assignments = current_staff_assignment_names(
                cur, company, staff_id, staff_primary_project(cur, company, staff_id)
            )
        save_membership(cur,user_id,company,role,names,packages,active,membership)
        if staff_id:
            sync_staff_card_assignments(
                cur, company, staff_id, previous_assignments, names, project_name
            )
        action = 'access_update'
        if active != (membership.get('active') is not False):
            action = 'access_enabled' if active else 'deactivate'
        audit(cur,actor,company,user_id,action,values.get('disabledReason'))
        return {'ok':True}

    @app.put('/users/{user_id}')
    def edit(user_id:int,data:UserModel,user:dict=Depends(authenticated),request:Request=None):
        if data.createStaffCard:
            raise HTTPException(400,'Для существующего доступа используйте раздел «Персонал»')
        with transaction(deps,user,request,True) as (cur,actor,company):
            return update(cur,actor,company,user_id,data.model_dump())

    @app.put('/users/{user_id}/assigned-projects')
    def assign(user_id:int,data:dict,user:dict=Depends(authenticated),request:Request=None):
        if set(data)-{'assignedProjects','assignedPackages'}:
            raise HTTPException(422,'Допустимы только объекты и пакеты работ')
        if any(not isinstance(data.get(key,[]),list) for key in ('assignedProjects','assignedPackages')):
            raise HTTPException(422,'Объекты и пакеты должны быть списками')
        with transaction(deps,user,request,True) as (cur,actor,company):
            return update(cur,actor,company,user_id,data,True)

    @app.delete('/users/{user_id}')
    def deactivate(user_id:int,user:dict=Depends(authenticated),request:Request=None, data:Optional[Deactivation]=None):
        with transaction(deps,user,request,True) as (cur,actor,company):
            row,membership,shared=target(cur,user_id,company)
            if user_id==actor['id']:raise HTTPException(400,'Нельзя отключить собственный доступ')
            if membership['role'] in ('директор','зам_директора') and actor['role']=='зам_директора':
                raise HTTPException(403,'Отключить руководителя может директор')
            save_membership(cur,user_id,company,membership['role'],string_list(membership.get('assigned_projects')),
                            string_list(membership.get('assigned_packages')),False,membership)
            if not shared:
                cur.execute('UPDATE users SET active=FALSE WHERE id=%s',(user_id,));revoke(cur,user_id)
            if membership.get('active') is not False:
                audit(cur,actor,company,user_id,'deactivate',data.reason if data else None)
            return {'ok':True}

    @app.post('/users/{user_id}/2fa-reset')
    def reset(user_id:int,user:dict=Depends(authenticated),request:Request=None):
        with transaction(deps,user,request,True) as (cur,actor,company):
            row,membership,shared=target(cur,user_id,company)
            if shared:raise HTTPException(409,'Для общего аккаунта сброс 2FA выполняется владельцем платформы')
            if membership['role'] in ('директор','зам_директора') and actor['role']=='зам_директора':
                raise HTTPException(403,'Сброс 2FA руководителя выполняет директор')
            cur.execute('UPDATE users SET two_factor_enabled=FALSE,two_factor_secret=NULL,two_factor_confirmed_at=NULL,two_factor_required=%s WHERE id=%s',(requires_2fa(membership['role']),user_id))
            revoke(cur,user_id);audit(cur,actor,company,user_id,'2fa_reset')
            return {'ok':True}
