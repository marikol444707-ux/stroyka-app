"""Find accessible company records before applying the display limit."""
from fastapi import HTTPException


def find_records(cur, actor, company, query):
    text=query.strip()
    if not 2<=len(text)<=100:
        raise HTTPException(422,'Введите от 2 до 100 символов')
    role=actor['role']
    full=role in ('директор','зам_директора')
    if not full and role not in ('прораб','главный_инженер','мастер','сметчик','бухгалтер','кладовщик','снабженец'):
        return []
    results=[]

    def collect(source,params,page,icon,record_type):
        cur.execute(f"""SELECT id,title,subtitle,version,project_id FROM ({source}) source
            WHERE position(lower(%s) in lower(concat_ws(' ',title,subtitle,version)))>0
            ORDER BY title,id LIMIT 12""",(*params,text))
        for record in cur.fetchall():
            results.append(dict(
                id=record['id'], title=record['title'], subtitle=record['subtitle'],
                page=page, icon=icon, recordType=record_type, companyId=company,
                projectId=record['project_id'], version=record['version'] or '',
            ))

    if full:
        collect("SELECT id,name AS title,'Объект' AS subtitle,'' AS version,id AS project_id FROM projects WHERE company_id=%s",
                [company],'projects','📋','project')
    else:
        from .access import string_list
        names=string_list(actor.get('assignedProjects') or actor.get('assigned_projects'))
        collect("""SELECT id,name AS title,'Объект' AS subtitle,'' AS version,id AS project_id FROM projects p WHERE company_id=%s AND name=ANY(%s)
            AND NOT EXISTS(SELECT 1 FROM projects p2 WHERE p2.company_id=p.company_id AND p2.name=p.name AND p2.id<>p.id)""",
            [company,names],'projects','📋','project')
        collect("""SELECT id,title,concat_ws(' · ',assigned_to,status,due_date) AS subtitle,'' AS version,project_id
            FROM ai_tasks WHERE owner_scope='company' AND company_id=%s AND archived_at IS NULL
              AND (LOWER(BTRIM(COALESCE(assigned_to,'')))=LOWER(BTRIM(%s))
                   OR (COALESCE(assigned_to,'')='' AND assigned_role=%s)
                   OR created_by_id=%s)""",
            [company, actor.get('name') or '', role, actor.get('id')], 'assignments', '📌', 'assignment')
        return results

    collect("""SELECT id,coalesce(contract_number,'Договор № '||id) AS title,concat_ws(' · ',master_name,project) AS subtitle,
            '' AS version, NULL::int AS project_id
        FROM contracts WHERE company_id=%s""",[company],'projects','📄','contract')
    collect("""SELECT id,'Договор бригады № '||id AS title,concat_ws(' · ',brigade_name,project_name) AS subtitle,
            '' AS version, NULL::int AS project_id
        FROM brigade_contracts WHERE company_id=%s""",[company],'projects','📄','brigade_contract')
    collect("""SELECT id,'Акт № '||id AS title,concat_ws(' · ',master_name,project) AS subtitle,
            '' AS version, NULL::int AS project_id
        FROM interim_acts WHERE company_id=%s""",[company],'accounting','📄','interim_act')
    collect("""SELECT d.id,concat_ws(' ',d.doc_type,d.number) AS title,concat_ws(' · ',p.name,d.counterparty) AS subtitle,
            COALESCE(to_jsonb(d)->>'contract_version','') AS version, d.project_id
        FROM project_documents d JOIN projects p ON p.company_id=d.company_id AND p.id=d.project_id
        WHERE d.company_id=%s""",[company],'projects','📄','document')
    collect("""SELECT id,name AS title,role AS subtitle,'' AS version, NULL::int AS project_id FROM staff s
        WHERE company_id=%s AND to_jsonb(s)->>'company_scope_verified'='true'""",[company],'personnel','👤','staff')
    collect("""SELECT id,name AS title,project AS subtitle,'' AS version, NULL::int AS project_id FROM materials WHERE company_id=%s""",
            [company],'warehouse','📦','material')
    collect("""SELECT id,title,concat_ws(' · ',assigned_to,status,due_date) AS subtitle,'' AS version,project_id
        FROM ai_tasks WHERE owner_scope='company' AND company_id=%s AND archived_at IS NULL""",
            [company],'assignments','📌','assignment')
    return results
