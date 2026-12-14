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

    def collect(source,params,page,icon):
        cur.execute(f"""SELECT title,subtitle FROM ({source}) source
            WHERE position(lower(%s) in lower(concat_ws(' ',title,subtitle)))>0
            ORDER BY title,id LIMIT 12""",(*params,text))
        for record in cur.fetchall():
            results.append(dict(title=record['title'],subtitle=record['subtitle'],page=page,icon=icon))

    if full:
        collect("SELECT id,name AS title,'Объект' AS subtitle FROM projects WHERE company_id=%s",
                [company],'projects','📋')
    else:
        from .access import string_list
        names=string_list(actor.get('assignedProjects') or actor.get('assigned_projects'))
        collect("""SELECT id,name AS title,'Объект' AS subtitle FROM projects p WHERE company_id=%s AND name=ANY(%s)
            AND NOT EXISTS(SELECT 1 FROM projects p2 WHERE p2.company_id=p.company_id AND p2.name=p.name AND p2.id<>p.id)""",
            [company,names],'projects','📋')
        return results

    collect("""SELECT id,coalesce(contract_number,'Договор № '||id) AS title,concat_ws(' · ',master_name,project) AS subtitle
        FROM contracts WHERE company_id=%s""",[company],'projects','📄')
    collect("""SELECT id,'Договор бригады № '||id AS title,concat_ws(' · ',brigade_name,project_name) AS subtitle
        FROM brigade_contracts WHERE company_id=%s""",[company],'projects','📄')
    collect("""SELECT id,'Акт № '||id AS title,concat_ws(' · ',master_name,project) AS subtitle
        FROM interim_acts WHERE company_id=%s""",[company],'accounting','📄')
    collect("""SELECT d.id,concat_ws(' ',d.doc_type,d.number) AS title,concat_ws(' · ',p.name,d.counterparty) AS subtitle
        FROM project_documents d JOIN projects p ON p.company_id=d.company_id AND p.id=d.project_id
        WHERE d.company_id=%s""",[company],'projects','📄')
    collect("""SELECT id,name AS title,role AS subtitle FROM staff s
        WHERE company_id=%s AND to_jsonb(s)->>'company_scope_verified'='true'""",[company],'personnel','👤')
    collect("""SELECT id,name AS title,project AS subtitle FROM materials WHERE company_id=%s""",
            [company],'warehouse','📦')
    return results
