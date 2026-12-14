"""Safety journal records belong to one stored company and project."""
import json
from datetime import date,datetime,timezone
from fastapi import HTTPException
from fastapi import Depends, Request

COLUMNS = 'id,project_name,master_name,instructor,instruction_type,program,instruction_text,participants_json,photo_url,date,ai_filled,created_at,company_id,project_id,attendance'


def serialize(row):
    try:
        participants = json.loads(row[7]) if row[7] else []
    except (ValueError, TypeError):
        participants = []
    return {'id':row[0],'projectName':row[1] or '', 'masterName':row[2] or '',
        'instructor':row[3] or '', 'instructionType':row[4] or '', 'program':row[5] or '',
        'instructionText':row[6] or '', 'participants':participants if isinstance(participants,list) else [],
        'photoUrl':row[8] or '', 'date':str(row[9]) if row[9] else '', 'aiFilled':bool(row[10]),
        'createdAt':str(row[11]), 'companyId':row[12], 'projectId':row[13], 'attendance':row[14] or {}}


def register_tb_journal(app, scope, authenticated, read_roles, write_roles, delete_roles):
    @app.get('/tb-journal')
    def list_entries(project_name: str = None, current_user: dict = Depends(authenticated), request: Request = None):
        with scope.transaction(current_user,request,read_roles) as (cur,actors):
            where,params=scope.visible(actors,read_roles)
            if project_name:
                where+=' AND p.name=%s';params.append(project_name)
            columns=','.join('p.name' if col=='project_name' else 'r.'+col for col in COLUMNS.split(','))
            cur.execute('SELECT '+columns+' FROM tb_journal r JOIN projects p '
                'ON p.id=r.project_id AND p.company_id=r.company_id WHERE '+where+' ORDER BY r.id DESC',params)
            return [serialize(row) for row in cur.fetchall()]

    @app.post('/tb-journal')
    def create_entry(data: dict, current_user: dict = Depends(authenticated), request: Request = None):
        with scope.transaction(current_user,request,write_roles,write=True) as (cur,actors):
            actor=actors[0];parent=scope.parent(cur,actor,data,write_roles)
            ids=data.get('participantIds',[])
            if not isinstance(ids,list) or len(ids)>200 or any(type(uid)!=int or uid<=0 for uid in ids):
                raise HTTPException(422,'Проверьте список сотрудников')
            ids=list(dict.fromkeys(ids))
            repeat=data.get('repeatOn') or None
            if repeat:
                try:
                    if date.fromisoformat(repeat)<=date.fromisoformat(data.get('date') or date.today().isoformat()):
                        raise ValueError()
                except (ValueError,TypeError):
                    raise HTTPException(422,'Повторный инструктаж должен быть позже первичного') from None
            members=[]
            if ids:
                cur.execute('''SELECT DISTINCT u.id,u.name FROM users u JOIN user_company_roles m ON m.user_id=u.id
                    WHERE u.id=ANY(%s) AND m.company_id=%s AND m.active AND u.active AND u.deleted_at IS NULL
                    AND m.role=ANY(%s) ORDER BY u.id''',(ids,parent['companyId'],list(set(read_roles)-{'заказчик','стройконтроль','технадзор'})))
                members=[dict(userId=uid,name=name) for uid,name in cur.fetchall()]
                if len(members)!=len(ids):
                    raise HTTPException(422,'Выберите действующих сотрудников компании')
            attendance=dict(members=members,repeatOn=repeat)
            cur.execute('''INSERT INTO tb_journal(project_name,master_name,instructor,instruction_type,
                program,instruction_text,participants_json,photo_url,date,ai_filled,company_id,project_id,created_by_user_id,attendance)
                VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING '''+COLUMNS,
                (parent['name'],data.get('masterName',''),data.get('instructor',''),
                 data.get('instructionType','Первичный инструктаж'),data.get('program',''),
                 data.get('instructionText',''),json.dumps(data.get('participants') or [],ensure_ascii=False),
                 data.get('photoUrl',''),data.get('date') or None,bool(data.get('aiFilled',False)),
                 parent['companyId'],parent['id'],actor['id'],json.dumps(attendance)))
            saved=serialize(cur.fetchone())
        return dict(saved,ok=True)

    def change(entry,user,request,reason=None):
        roles=('директор',) if reason is not None else tuple(set(read_roles)-{'заказчик','стройконтроль','технадзор'})
        with scope.transaction(user,request,roles,write=True) as (cur,actors):
            actor=actors[0]
            scope.record(cur,actor,'tb_journal',entry,roles)
            cur.execute('SELECT attendance FROM tb_journal WHERE id=%s',(entry,))
            state=cur.fetchone()[0] or {}
            if state.get('cancelledAt'):
                raise HTTPException(409,'Запись аннулирована')
            stamp=datetime.now(timezone.utc).isoformat()
            if reason is not None:
                if not isinstance(reason,str) or not 1<=len(reason.strip())<=500:
                    raise HTTPException(422,'Укажите причину аннулирования')
                state.update(cancelledAt=stamp,cancelledBy=actor['id'],reason=reason.strip())
            else:
                member=next((m for m in state.get('members',[]) if m['userId']==actor['id']),None)
                if not member:
                    raise HTTPException(403,'Инструктаж назначен другому сотруднику')
                member.setdefault('confirmedAt',stamp)
            cur.execute('UPDATE tb_journal SET attendance=%s WHERE id=%s RETURNING '+COLUMNS,(json.dumps(state),entry))
            return serialize(cur.fetchone())

    @app.post('/tb-journal/{id}/confirm')
    def confirm(id:int,current_user:dict=Depends(authenticated),request:Request=None):
        return change(id,current_user,request)

    @app.post('/tb-journal/{id}/cancel')
    def cancel(id:int,data:dict,current_user:dict=Depends(authenticated),request:Request=None):
        return change(id,current_user,request,data.get('reason') or '')

    @app.delete('/tb-journal/{id}')
    def delete_entry(id: int, current_user: dict = Depends(authenticated), request: Request = None):
        with scope.transaction(current_user,request,delete_roles,write=True) as (cur,actors):
            scope.record(cur,actors[0],'tb_journal',id,delete_roles)
            cur.execute('SELECT attendance FROM tb_journal WHERE id=%s',(id,))
            state=cur.fetchone()[0] or {}
            if state.get('members') or state.get('cancelledAt'):
                raise HTTPException(409,'Назначенный инструктаж можно только аннулировать')
            cur.execute('DELETE FROM tb_journal WHERE id=%s',(id,))
        return {'ok':True}
