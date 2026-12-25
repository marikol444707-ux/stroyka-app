"""One selected organization, one project, explicit user actions only."""
from contextlib import closing, contextmanager
from datetime import date
from decimal import InvalidOperation
from urllib.parse import quote

from fastapi import Depends, File, Form, HTTPException, Request, Response, UploadFile
from psycopg2.extras import RealDictCursor

from .upd import review
from .rpc import register_rows, rpc
from .client import INCOMING, Saby, credentials, identity, unavailable
from .documents import (TYPES, addressed, attachments, check_data, describe, filename, original,
                        outgoing, sha, stamp, xml_preview)

ROOT = '/company-documents/saby/{company_id}/{project_id}'
ROLES = ('директор', 'бухгалтер')
PRIVATE = {'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'}
SELECT = """SELECT d.id,d.project_id,d.company_id,d.doc_type,d.customer_client_id,p.client_id,
                 d.scan_url,d.party_snapshot_hash,d.party_snapshot_json
            FROM project_documents d JOIN projects p ON p.company_id=d.company_id AND p.id=d.project_id
           WHERE d.company_id=%s AND d.project_id=%s AND d.side='customer'
             AND d.sign_status='Подписан' AND d.doc_type IN %s AND d.party_snapshot_hash IS NOT NULL"""


def insert(cur, ctx, row, key, data, *, inbound):
    cid, pid, actor, _ = ctx
    direction = 'in' if inbound else 'out'
    digest = sha(data)
    if inbound:
        # Lock pending row before insert for both queue and manual imports.
        cur.execute("SELECT id FROM saby_inbox WHERE company_id=%s AND digest=%s FOR UPDATE",(cid,digest))
    cur.execute("""INSERT INTO saby_exchange
        (company_id, project_id, actor_id, actor_name, direction, state, source_key, remote_id,
         local_document_id, filename, digest, original, party, number, doc_date, kind, amount)
         VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
         ON CONFLICT DO NOTHING RETURNING id""",
        (cid,pid,actor['id'],actor.get('name') or '',direction,'received' if inbound else 'creating',
         key,row.get('remoteId'),row.get('documentId'),row['filename'],digest,data if inbound else None,
         row['party'],row['number'],row['doc_date'],row['kind'],row['amount']))
    saved = cur.fetchone()
    if inbound:
        # Same transaction as assignment, including imports through the file tab.
        cur.execute("DELETE FROM saby_inbox WHERE company_id=%s AND digest=%s",(cid,digest))
    if saved:
        return {'id': saved['id'], 'duplicate': False}
    cur.execute("""SELECT id,state,digest FROM saby_exchange WHERE company_id=%s AND project_id=%s
                   AND direction=%s AND (source_key=%s OR (direction='in' AND digest=%s))""",
                (cid,pid,direction,key,digest))
    old = cur.fetchall()
    if len(old)!=1 or old[0]['digest']!=digest:
        raise HTTPException(409,'Файл уже привязан к другому объекту или изменился. Нужна сверка')
    if old[0]['state'] not in ('received','draft'):
        raise HTTPException(409,'Создание уже начато. Проверьте черновики в СБИС перед повтором')
    return {'id':old[0]['id'],'duplicate':True}


def download(name, data):
    return Response(data, media_type='application/octet-stream',
                    headers={**PRIVATE,'Content-Disposition':"attachment; filename*=UTF-8''"+quote(name,safe=''),
                             'Content-Security-Policy':"sandbox; default-src 'none'"})


def register_saby(app, deps, load_file, authorize_file, build_response):
    auth = deps['get_current_user']

    def session(company_id:int, project_id:int, request:Request, response:Response, user=Depends(auth)):
        response.headers.update(PRIVATE)
        header = request.headers.get('X-Company-Id')
        mode = request.headers.get('X-Company-Mode')
        if (header!=str(company_id) or mode!='company' or not 0<company_id<2**31 or not 0<project_id<2**31):
            raise HTTPException(409, 'Выберите одну компанию и объект')
        return company_id, project_id, user, header, mode

    @contextmanager
    def scope(session, write=False):
        cid,pid,user,header,mode = session
        with closing(deps['get_db']()) as conn:
            conn.autocommit=False
            with conn,conn.cursor(cursor_factory=RealDictCursor) as cur:
                _,actor=deps['resolve_resource_company_actor'](
                    cur,user,cid,'update' if write else 'read',x_company_id=header,x_company_mode=mode,
                    allowed_roles=ROLES,platform_staff_roles=deps.get('platform_staff_roles',()),
                    client_account_roles=deps.get('client_account_roles',()))
                project=deps['resolve_project_parent'](cur,actor,project_id=pid)
                deps['require_project_parent_access'](cur,actor,project,deps['project_full_view_roles'])
                cur.execute("""SELECT r.inn,r.kpp FROM projects p LEFT JOIN company_requisites r
                               ON r.company_id=p.company_id WHERE p.id=%s AND p.company_id=%s
                               AND NOT COALESCE(p.archived,false)""",(pid,cid))
                row=cur.fetchone()
                if not row:
                    raise HTTPException(404,'Активный объект не найден')
                try:
                    owner=identity(row['inn'],row['kpp'])
                except HTTPException:
                    owner=None
                yield cur,(cid,pid,actor,owner)

    def connected(s):
        with scope(s) as (_,ctx):
            owner=ctx[3]
            keys=credentials(ctx[0],owner)
        return Saby(keys),owner

    @app.get(ROOT)
    def exchange(before:int=0,s=Depends(session)):
        with scope(s) as (cur,(cid,pid,actor,owner)):
            cur.execute("""SELECT id, direction,state,filename,party,number,doc_date,kind,amount,
                         actor_name AS "actorName",created_at AS "createdAt",remote_id AS "remoteId",
                         local_document_id AS "documentId" FROM saby_exchange
                         WHERE company_id=%s AND project_id=%s AND (%s=0 OR id<%s)
                         ORDER BY id DESC LIMIT 101""",(cid,pid,before,before))
            history=cur.fetchall()
            for row in history:
                inbound=row['direction']=='in'
                row['needsReview']=inbound and row['state']=='received'
                row['paymentConfirmed']=False
                row['needsReconcile']=row['state'] in ('creating','unknown')
            chunk={'history':history[:100],'before':history[99]['id'] if len(history)>100 else None}
            if before:
                return chunk
            cur.execute(SELECT+' ORDER BY d.id DESC',(cid,pid,TYPES))
            available=[]
            skipped=0
            for doc in cur.fetchall():
                try:
                    record,_=outgoing(doc,owner)
                    available.append(record)
                except (HTTPException,ValueError,TypeError,InvalidOperation):
                    skipped+=1
            return dict(configured=bool(credentials(cid,owner)),hasIdentity=bool(owner),**chunk,
                        documents=available, skipped=skipped,companyId=cid,projectId=pid)

    @app.get(ROOT+'/pending')
    def pending(before:int=0,s=Depends(session)):
        with scope(s) as (cur,(cid,pid,actor,owner)):
            cur.execute("""SELECT i.id,i.filename,i.number,i.party,i.amount,i.doc_date,i.digest AS stamp
                           FROM saby_inbox i WHERE i.company_id=%s AND i.owner_key=%s
                           AND (%s=0 OR i.id<%s) AND NOT EXISTS (
                               SELECT 1 FROM saby_exchange x WHERE x.company_id=i.company_id
                               AND x.direction='in' AND (x.digest=i.digest OR x.source_key=i.source_key))
                           ORDER BY i.id DESC LIMIT 51""",(cid,stamp(owner),before,before))
            rows=cur.fetchall()
            return dict(rows=rows[:50],before=rows[49]['id'] if len(rows)>50 else None)

    @app.get(ROOT+'/pending/{item_id}')
    def preview_pending(item_id:int,basis:str='net',s=Depends(session)):
        with scope(s) as (cur,ctx):
            return review(cur,ctx,item_id,basis,pending=True)

    @app.post(ROOT+'/pending/{item_id}')
    def assign(item_id:int,body:dict,s=Depends(session)):
        with scope(s,True) as (cur,ctx):
            cid,pid,_,owner=ctx
            cur.execute("""SELECT * FROM saby_inbox WHERE company_id=%s AND id=%s
                           AND owner_key=%s FOR UPDATE""",(cid,item_id,stamp(owner)))
            row=cur.fetchone()
            if (not row or body.get('stamp')!=row['digest'] or body.get('projectId')!=pid
                    or sha(row['original'])!=row['digest']):
                raise HTTPException(409,'Обновите очередь и подтвердите объект')
            data=bytes(row['original'])
            record=xml_preview(row['filename'],data,owner)
            record['remoteId']=row['remote_id']
            return insert(cur,ctx,record,row['source_key'],data,inbound=True)

    @app.get(ROOT+'/review/{item_id}')
    def review_xml(item_id:int,basis:str='net',s=Depends(session)):
        with scope(s) as (cur,ctx):
            return review(cur,ctx,item_id,basis)

    @app.get(ROOT+'/register')
    def register_xml(before:int=0,s=Depends(session)):
        with scope(s) as (cur,(cid,pid,actor,owner)):
            return register_rows(cur,cid,pid,before)

    @app.post(ROOT+'/mcp')
    def director_mcp(body:dict,request:Request,s=Depends(session)):
        with scope(s) as (cur,ctx):
            if ctx[2].get('role')!='директор':
                raise HTTPException(403,'Нужны права директора в выбранной компании')
            return rpc(cur,ctx,body,request)

    @app.post(ROOT+'/connection')
    def check_connection(s=Depends(session)):
        from datetime import datetime, timezone, timedelta
        api,owner=connected(s)
        day=datetime.now(timezone(timedelta(hours=3))).date()
        result=api.incoming(owner,'ДокОтгрВх',day,day,None)
        if not isinstance(result.get('Документ'),list):
            raise unavailable()
        with scope(s) as (_,ctx):
            if owner!=ctx[3] or not credentials(ctx[0],owner):
                raise HTTPException(409,'Проверьте реквизиты и настройки компании')
        return {'ok':True,'addressConfirmed':any(isinstance(d,dict) and addressed(d,owner)
                                                for d in result['Документ'])}

    @app.post(ROOT+'/list')
    def inbox(body:dict,s=Depends(session)):
        kind=body.get('kind')
        position=body.get('position')
        try:
            start,end=date.fromisoformat(body['from']),date.fromisoformat(body['to'])
            if (not 0<=(end-start).days<=30 or kind not in INCOMING
                    or (position is not None and not isinstance(position,dict))):
                raise ValueError()
        except (KeyError,ValueError,TypeError):
            raise HTTPException(422,'Выберите тип документа и период до 31 дня') from None
        api,owner=connected(s)
        result=api.incoming(owner,kind,start,end,position)
        rows=[]
        for doc in result.get('Документ') or []:
            if doc.get('Тип')!=kind:
                continue
            try:
                rows.append(describe(doc,owner))
            except HTTPException:
                continue
        nav=result.get('Навигация') or {}
        return {'rows':rows,'position':nav.get('СледующаяПозиция') if nav.get('ЕстьЕще')=='Да' else None}

    def read(s,body):
        remote=body.get('remoteId')
        if not isinstance(remote,str) or not 0<len(remote)<=160:
            raise HTTPException(422,'Выберите документ в СБИС')
        api,owner=connected(s)
        doc=api.read(remote)
        if doc.get('Идентификатор')!=remote:
            raise HTTPException(409,'Документ в СБИС изменился')
        return api,owner,attachments(doc,owner)

    @app.post(ROOT+'/files')
    def files(body:dict,s=Depends(session)):
        _,_,items=read(s,body)
        return [r for r,_ in items]

    @app.post(ROOT+'/import')
    def receive(body:dict,s=Depends(session)):
        api,owner,items=read(s,body)
        matches=[(r,f) for r,f in items if r['stamp']==body.get('stamp')]
        if len(matches)!=1:
            raise HTTPException(409,'Обновите список вложений. Выбранная версия недоступна')
        row,file=matches[0]
        data=api.download(file)
        check_data(row['filename'],data)
        with scope(s,True) as (cur,ctx):
            if owner!=ctx[3]:
                raise HTTPException(409,'Обновите реквизиты компании')
            key=stamp([row['remoteId'],row['attachment'],row['version']])
            return insert(cur,ctx,row,key,data,inbound=True)

    @app.post(ROOT+'/xml')
    def xml(file:UploadFile=File(...), confirmation:str=Form(''),s=Depends(session)):
        with scope(s,bool(confirmation)) as (cur,ctx):
            data=file.file.read(2*1024*1024+1)
            row=xml_preview(filename(file.filename),data,ctx[3])
            if not confirmation:
                return row
            if row['stamp']!=confirmation:
                raise HTTPException(409,'Выбран другой файл. Снова проверьте реквизиты')
            return insert(cur,ctx,row,'file:'+row['stamp'],data,inbound=True)

    @app.get(ROOT+'/in/{item_id}')
    def received(item_id:int,s=Depends(session)):
        with scope(s) as (cur,(cid,pid,actor,owner)):
            cur.execute("""SELECT filename,original,digest FROM saby_exchange
                           WHERE id=%s AND company_id=%s AND project_id=%s AND direction='in'""",(item_id,cid,pid))
            row=cur.fetchone()
            if not row or sha(row['original'])!=row['digest']:
                raise HTTPException(404,'Вложение недоступно')
            return download(row['filename'],bytes(row['original']))

    def source(cur,s,owner,doc_id,version):
        cid,pid,user,header,mode=s
        cur.execute(SELECT+' AND d.id=%s FOR SHARE OF d,p',(cid,pid,TYPES,doc_id))
        doc=cur.fetchone()
        if not doc or doc['party_snapshot_hash']!=version:
            raise HTTPException(409,'Обновите список и выберите подписанную версию')
        row,party=outgoing(doc,owner)
        file=load_file(cur,row['fileId'])
        if file['company_id']!=cid or file['project_id']!=pid or file['context']!='project-documents':
            raise HTTPException(409,'Источник документа не подтверждён')
        authorize_file(cur,user,file,'read',header,mode)
        row['filename']=filename(file['original_name'])
        data=original(build_response(file))
        check_data(row['filename'],data)
        return row,party,data

    @app.get(ROOT+'/out/{doc_id}')
    def export(doc_id:int,version:str,s=Depends(session)):
        with scope(s) as (cur,ctx):
            record,_,data=source(cur,s,ctx[3],doc_id,version)
            return download(record['filename'],data)

    def marker(item,key):
        return 'Стройка №'+str(item)+' · '+key[:12]

    @app.post(ROOT+'/draft/{doc_id}')
    def create_draft(doc_id:int,body:dict,s=Depends(session)):
        if body.get('confirm') is not True:
            raise HTTPException(422,'Подтвердите создание черновика')
        api,owner=connected(s)
        with scope(s,True) as (cur,ctx):
            if owner!=ctx[3]:
                raise HTTPException(409,'Обновите реквизиты компании')
            record,party,data=source(cur,s,owner,doc_id,body.get('stamp'))
            key=stamp([doc_id,record['stamp']])
            result=insert(cur,ctx,record,key,data,inbound=False)
            if result['duplicate']:
                return result
        # Reserve and commit before external I/O. Never automatically repeat a write after a timeout.
        remote=None
        try:
            reply=api.draft(record,owner,party,data,marker(result['id'],key))
            candidate=reply.get('Идентификатор')
            if (isinstance(candidate,str) and candidate and not reply.get('Ошибка')
                    and (not reply.get('НашаОрганизация') or addressed(reply,owner))):
                remote=candidate
        except HTTPException:
            pass
        with closing(deps['get_db']()) as conn:
            conn.autocommit=False
            with conn,conn.cursor() as cur:
                cur.execute("""UPDATE saby_exchange SET state=%s,remote_id=%s WHERE id=%s
                               AND company_id=%s AND project_id=%s AND state='creating'""",
                            ('draft' if remote else 'unknown',remote,result['id'],s[0],s[1]))
                if cur.rowcount!=1:
                    raise unavailable()
        if not remote:
            raise HTTPException(502,'СБИС не подтвердил создание. Проверьте черновики по номеру записи в журнале. Повтор заблокирован')
        return dict(result,remoteId=remote)

    @app.post(ROOT+'/check/{item_id}')
    def reconcile(item_id:int,body:dict,s=Depends(session)):
        remote=body.get('remoteId')
        if not isinstance(remote,str) or not 0<len(remote.strip())<=160:
            raise HTTPException(422,'Укажите идентификатор документа СБИС')
        remote=remote.strip()
        with scope(s,True) as (cur,ctx):
            cur.execute("""SELECT source_key,digest,filename,local_document_id FROM saby_exchange
                        WHERE company_id=%s AND project_id=%s AND id=%s AND direction='out'
                        AND state IN ('creating','unknown')""",(s[0],s[1],item_id))
            entry=cur.fetchone()
            if not entry:
                raise HTTPException(409,'Обновите журнал обмена')
            cur.execute(SELECT+' AND d.id=%s',(s[0],s[1],TYPES,entry['local_document_id']))
            source_row=cur.fetchone()
            if not source_row:
                raise HTTPException(409,'Исходный документ недоступен')
            record,party=outgoing(source_row,ctx[3])
            if stamp([record['documentId'],record['stamp']])!=entry['source_key']:
                raise HTTPException(409,'Версия документа изменилась')
        api,owner=connected(s)
        doc=api.read(remote)
        if (owner!=ctx[3] or doc.get('Идентификатор')!=remote or doc.get('Направление')!='Исходящий'
                or doc.get('Удален')=='Да' or not addressed(doc,owner)
                or not addressed({'НашаОрганизация':doc.get('Контрагент')},party)
                or doc.get('Примечание')!=marker(item_id,entry['source_key'])):
            raise HTTPException(409,'Реквизиты или метка СБИС не совпадают с записью журнала')
        files=[a['Файл'] for a in doc.get('Вложение') or []
               if (a.get('Файл') or {}).get('Имя')==entry['filename'] and a.get('Удален')!='Да']
        if len(files)!=1 or sha(api.download(files[0]))!=entry['digest']:
            raise HTTPException(409,'Оригинал в СБИС не совпадает с переданным файлом')
        with scope(s,True) as (cur,latest):
            if owner!=latest[3]:
                raise HTTPException(409,'Проверьте реквизиты компании')
            cur.execute("""UPDATE saby_exchange SET state='draft',remote_id=%s WHERE id=%s
                        AND company_id=%s AND project_id=%s AND state IN ('creating','unknown')""",
                        (remote,item_id,s[0],s[1]))
            if cur.rowcount!=1:
                raise HTTPException(409,'Обновите журнал обмена')
        return dict(id=item_id,remoteId=remote)
