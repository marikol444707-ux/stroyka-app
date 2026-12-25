"""Prescriptions scoped to the selected company, project and immutable author."""
from fastapi import Depends, HTTPException, Request

from ..customer_cabinet.record_scope import require_record_author


def queue_prescription_assignment(cur, *, company_id, project_id, project_name, prescription_id, text, deadline, actor):
    """A foreman of this object gets a поручение and can answer it."""
    dedupe = 'PRESCRIPTION:' + str(prescription_id)
    title = 'Предписание по объекту ' + str(project_name or '')
    description = str(text or '').strip()
    if deadline:
        description = description + '\nСрок: ' + str(deadline)
    cur.execute(
        """INSERT INTO ai_tasks (
            owner_scope, company_id, project_id, finding_id, project_name, title, description,
            assigned_role, assigned_to, status, due_date, action_label, action_payload, dedupe_key,
            source_type, source_id, created_by, created_by_id, created_at, updated_at)
           SELECT 'company', %s, %s, NULL, %s, %s, %s, 'прораб', '', 'Новое', NULLIF(%s,'')::date,
                  'Ответить на предписание', %s, %s, 'prescription', %s, %s, %s, NOW(), NOW()
           WHERE NOT EXISTS (
             SELECT 1 FROM ai_tasks WHERE company_id=%s AND (
                dedupe_key=%s OR starts_with(dedupe_key,%s)
                OR (source_type='prescription' AND source_id=%s)
             ) AND archived_at IS NULL
               AND status NOT IN ('Закрыто','Отклонено','Отменено','Исправлено'))""",
        (company_id, project_id, project_name, title, description, deadline or '',
         '{"prescriptionId":' + str(int(prescription_id)) + '}', dedupe, str(int(prescription_id)),
         actor.get('name') or '', actor.get('id'), company_id, dedupe,
         'PRESCRIPTION_REVIEW:' + str(int(prescription_id)) + ':', str(int(prescription_id))),
    )


def finish_prescription_tasks(cur, owner, record_id):
    # Complete only system-created tasks of this prescription in this project.
    cur.execute("""UPDATE ai_tasks SET status='Закрыто',updated_at=NOW()
                   WHERE owner_scope='company' AND company_id=%s AND project_id=%s
                     AND (dedupe_key=%s OR starts_with(dedupe_key,%s)
                          OR (source_type='prescription' AND source_id=%s))
                     AND status IN ('Новое','Принято к исполнению','В работе','На проверке')""",
                (owner[1], owner[0], f'PRESCRIPTION:{record_id}', f'PRESCRIPTION_REVIEW:{record_id}:', str(record_id)))


def send_review_task(cur, actor, owner, record_id, project, role, title, comment):
    import json
    cur.execute("""INSERT INTO ai_tasks(owner_scope,company_id,project_id,project_name,title,description,
                      assigned_role,assigned_to,status,action_label,action_payload,dedupe_key,
                      source_type,source_id,created_by,created_by_id,created_at,updated_at)
                    VALUES ('company',%s,%s,%s,%s,%s,%s,'','Новое','Открыть предписание',%s,
                         'PRESCRIPTION_REVIEW:' || %s || ':' || txid_current(),
                         'prescription',%s,%s,%s,NOW(),NOW())""",
                (owner[1],owner[0],project,title,comment,role,json.dumps({'prescriptionId':record_id}),
                 str(record_id),str(record_id),actor.get('name',''),actor.get('id')))


def register_prescriptions_module(app, deps):
    authenticated = deps['get_current_user']
    read_roles = tuple(deps.get('read_roles') or ())
    write_roles = tuple(deps.get('write_roles') or ())
    worker_roles = tuple(deps.get('worker_execution_roles') or ())
    scope = deps['record_scope']
    create_roles = (*write_roles, 'заказчик')

    @app.get('/prescriptions')
    def get_prescriptions(current_user: dict = Depends(authenticated), request: Request = None):
        with scope.transaction(current_user, request, read_roles) as (cur, actors):
            # A customer sees their own remarks and replies; internal findings are not published.
            clauses, params = [], []
            for actor in actors:
                where, values = scope.visible([actor], read_roles)
                if actor.get('role') == 'заказчик':
                    where += ' AND r.created_by_user_id=%s'; values.append(actor.get('id'))
                clauses.append('(' + where + ')'); params.extend(values)
            where = ' OR '.join(clauses) or 'FALSE'
            cur.execute('SELECT r.id,p.name,r.number,r.issued_by,r.issued_by_role,r.violation,'
                        'r.deadline,r.responsible,r.status,r.photo_url,r.fix_photo_url,r.fix_notes,'
                        "r.company_id,r.project_id,r.created_by_user_id,to_jsonb(r)->>'priority',"
                        "to_jsonb(r)->>'work_journal_id' FROM prescriptions r "
                        'JOIN projects p ON p.id=r.project_id AND p.company_id=r.company_id '
                        "WHERE COALESCE(r.status,'') <> 'Аннулировано' AND (" + where + ') ORDER BY r.id DESC', params)
            rows = cur.fetchall()
        keys = ('id','projectName','number','issuedBy','issuedByRole','violation','deadline','responsible',
                'status','photoUrl','fixPhotoUrl','fixNotes','companyId','projectId','createdByUserId','priority',
                'workJournalId')
        result = []
        for row in rows:
            item = dict(zip(keys, row))
            try:
                item['workJournalId'] = int(item['workJournalId']) if item.get('workJournalId') else None
            except (TypeError, ValueError):
                item['workJournalId'] = None
            result.append(item)
        return result

    @app.post('/prescriptions')
    def create_prescription(data: dict, current_user: dict = Depends(authenticated), request: Request = None):
        text = data.get('violation')
        if not isinstance(text, str) or not text.strip() or len(text) > 10000:
            raise HTTPException(status_code=422, detail='Укажите замечание длиной до 10000 символов')
        with scope.transaction(current_user, request, create_roles, write=True) as (cur, actors):
            actor = actors[0]
            parent = scope.parent(cur, actor, data, create_roles)
            customer = actor.get('role') == 'заказчик'
            from ..document_access.customer_files import customer_attachment
            photo_url = customer_attachment(cur, actor, parent, data.get('photoUrl'))
            cur.execute('INSERT INTO prescriptions (project_name,number,issued_by,issued_by_role,violation,'
                        'deadline,responsible,status,photo_url,company_id,project_id,created_by_user_id) '
                        'VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id',
                        (parent['name'], data.get('number',''), actor.get('name',''),
                         'Заказчик' if customer else actor.get('role',''),
                         text.strip(), '' if customer else data.get('deadline',''),
                         '' if customer else data.get('responsible',''),
                         'Открыто', photo_url,
                         parent['companyId'],parent['id'],actor['id']))
            record_id = cur.fetchone()[0]
            priority = data.get('priority')
            if priority and not customer:
                if priority not in ('Критичное', 'Важное', 'Замечание'):
                    raise HTTPException(422, 'Неизвестный приоритет предписания')
                cur.execute("UPDATE prescriptions SET priority=%s WHERE id=%s AND company_id=%s",
                            (priority, record_id, parent['companyId']))
            work_journal_id = data.get('workJournalId')
            if work_journal_id not in (None, '') and not customer:
                try:
                    work_journal_id = int(work_journal_id)
                except (TypeError, ValueError):
                    raise HTTPException(422, 'Некорректная работа журнала')
                cur.execute("""SELECT id FROM work_journal WHERE id=%s AND company_id=%s
                               AND (project_id=%s OR (project_id IS NULL AND project=%s))""",
                            (work_journal_id, parent['companyId'], parent['id'], parent['name']))
                if not cur.fetchone():
                    raise HTTPException(409, 'Работа журнала не принадлежит этому объекту')
                cur.execute("UPDATE prescriptions SET work_journal_id=%s WHERE id=%s AND company_id=%s",
                            (work_journal_id, record_id, parent['companyId']))
            queue_prescription_assignment(
                cur, company_id=parent['companyId'], project_id=parent['id'],
                project_name=parent['name'], prescription_id=record_id, text=text.strip(),
                deadline='' if customer else data.get('deadline', ''), actor=actor,
            )
        return {'id':record_id,'ok':True}

    @app.put('/prescriptions/{id}')
    def update_prescription(id: int, data: dict, current_user: dict = Depends(authenticated), request: Request = None):
        with scope.transaction(current_user, request, read_roles, write=True) as (cur, actors):
            actor = actors[0]
            owner = scope.record(cur, actor, 'prescriptions', id, read_roles)
            require_record_author(actor, owner[2])
            status = data.get('status','')
            if actor.get('role') in (*worker_roles,'кладовщик','снабженец') and status not in ('На проверке',''):
                raise HTTPException(status_code=403, detail='Можно только отправить предписание на проверку')
            if actor.get('role') == 'заказчик':
                if status not in ('Открыто','Закрыто') or any(key in data for key in ('fixPhotoUrl','fixNotes')):
                    raise HTTPException(status_code=403, detail='Заказчик может только закрыть или повторно открыть своё замечание')
                # scope.record already holds both the prescription and project locks.
                cur.execute("""SELECT r.status, p.name, r.violation FROM prescriptions r
                               JOIN projects p ON p.company_id=r.company_id AND p.id=r.project_id
                               WHERE r.id=%s AND r.company_id=%s AND r.project_id=%s""",
                            (id, owner[1], owner[0]))
                previous, project, violation = cur.fetchone()
                if previous == 'Аннулировано':
                    raise HTTPException(409, 'Предписание аннулировано')
                cur.execute('UPDATE prescriptions SET status=%s WHERE id=%s AND company_id=%s AND project_id=%s',
                            (status, id, owner[1], owner[0]))
                if status == 'Закрыто':
                    finish_prescription_tasks(cur, owner, id)
                elif previous == 'Закрыто':
                    send_review_task(cur, actor, owner, id, project, 'прораб',
                                     'Заказчик повторно открыл замечание', violation)
            else:
                role = actor.get('role')
                review = role in ('стройконтроль','технадзор')
                if review and status not in ('Закрыто','В работе'):
                    raise HTTPException(403, 'Можно принять устранение или вернуть на доработку')
                if not review and (role not in (*worker_roles,'прораб','главный_инженер','директор','зам_директора')
                                   or status != 'На проверке'):
                    raise HTTPException(403, 'Устранение принимает стройконтроль или технадзор')
                cur.execute('SELECT status,project_name,fix_notes,issued_by_role FROM prescriptions WHERE id=%s AND company_id=%s FOR UPDATE',
                            (id,owner[1]))
                previous, project, notes, issuer = cur.fetchone()
                if review:
                    if previous != 'На проверке':
                        raise HTTPException(409, 'Предписание ещё не отправлено на проверку')
                    comment = data.get('comment','')
                    if not isinstance(comment,str) or len(comment)>2000 or (status=='В работе' and not comment.strip()):
                        raise HTTPException(400,'Укажите причину возврата')
                    reviewer = 'Технадзор' if role == 'технадзор' else 'Стройконтроль'
                    text = (notes or '') + ('\n' + reviewer + ' — '+comment.strip() if comment.strip() else '')
                    cur.execute('UPDATE prescriptions SET status=%s,fix_notes=%s WHERE id=%s AND company_id=%s',
                                (status,text,id,owner[1]))
                    finish_prescription_tasks(cur, owner, id)
                    if status == 'В работе':
                        send_review_task(cur,actor,owner,id,project,'прораб','Предписание — '+status,comment.strip())
                else:
                    if previous not in ('Открыто','В работе'):
                        raise HTTPException(409,'Предписание уже отправлено на проверку')
                    comment = data.get('fixNotes','')
                    if not isinstance(comment,str) or not comment.strip() or len(comment)>2000:
                        raise HTTPException(400,'Опишите устранение')
                    photo = data.get('fixPhotoUrl') or ''
                    if photo:
                        cur.execute("""SELECT id FROM file_ownership WHERE company_id=%s AND project_id=%s
                                  AND uploaded_by_id=%s AND COALESCE(deletion_status,'active')='active'
                                  AND (file_url=%s OR '/tenant-files/'||id||'/content'=%s)""",
                                    (owner[1],owner[0],actor['id'],photo,photo))
                        if not cur.fetchone():
                            raise HTTPException(403,'Недоступное фото устранения')
                    cur.execute('UPDATE prescriptions SET status=%s,fix_notes=%s,fix_photo_url=%s WHERE id=%s AND company_id=%s',
                                (status,comment.strip(),photo,id,owner[1]))
                    finish_prescription_tasks(cur, owner, id)
                    reviewer = 'технадзор' if issuer == 'технадзор' else 'стройконтроль'
                    send_review_task(cur,actor,owner,id,project,reviewer,'Проверить устранение',comment.strip())
        return {'ok':True}

    @app.delete('/prescriptions/{id}')
    def delete_prescription(id: int, current_user: dict = Depends(authenticated), request: Request = None):
        with scope.transaction(current_user, request, write_roles, write=True) as (cur, actors):
            if actors[0].get('role') not in ('стройконтроль','технадзор','директор'):
                raise HTTPException(403, 'Нет права аннулировать предписание')
            owner = scope.record(cur, actors[0], 'prescriptions', id, write_roles)
            cur.execute("UPDATE prescriptions SET status='Аннулировано' WHERE id=%s", (id,))
            finish_prescription_tasks(cur, owner, id)
        return {'ok':True}
