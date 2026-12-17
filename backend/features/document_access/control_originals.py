"""A director decision applies to one issuance, one named inspector and one original."""
from contextlib import contextmanager
from typing import Optional

from fastapi import Depends, Header, HTTPException, Response
from fastapi.responses import JSONResponse
from psycopg2.extras import RealDictCursor

from .print_packet import MAX_BYTES, packet_file

CONTROL = 'стройконтроль'
DIRECTOR = 'директор'


def reject_direct_original(cur, actor, row):
    if actor.get('role') != CONTROL:
        return
    # A blank amount is not evidence that the attached scan contains no prices.
    # Also cover scans attached under a different upload context.
    if row.get('context') != 'project-documents':
        cur.execute("""SELECT 1 FROM project_documents WHERE company_id=%s
                       AND scan_url IN (%s,%s) LIMIT 1""",
                    (row['company_id'], f"/tenant-files/{row['id']}/content", row['file_url']))
        if not cur.fetchone():
            return
    raise HTTPException(403, 'Для каждой выдачи оригинала нужно согласование директора')


# The version changes even on replacement followed by restoring the old link.
# Both tuples are pinned while deciding or consuming an approval.
_FILES = """
    SELECT d.id AS doc_id, f.id AS file_id, d.doc_type, d.number,
           d.xmin::text || '/' || f.xmin::text AS version_key
      FROM project_documents d JOIN file_ownership f
        ON f.company_id=d.company_id AND f.project_id=d.project_id
       AND (d.scan_url='/tenant-files/' || f.id::text || '/content' OR d.scan_url=f.file_url)
     WHERE d.company_id=%s AND d.project_id=%s AND COALESCE(d.sign_status,'')<>'Аннулирован'
       AND COALESCE(f.deletion_status,'active')='active'
       AND f.context='project-documents'
"""


def register_original_routes(app, deps, load_file, authorize_file, build_response):
    user = deps['get_current_user']

    @contextmanager
    def scoped(current, project_id, company, mode, roles, write):
        conn = deps['get_db']()
        try:
            conn.autocommit = False
            with conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute('SELECT company_id FROM projects WHERE id=%s', (project_id,))
                parent = cur.fetchone()
                if not parent or not parent['company_id']:
                    raise HTTPException(404, 'Объект недоступен')
                cid = parent['company_id']
                _, actor = deps['resolve_resource_company_actor'](
                    cur, current, cid, 'update' if write else 'read',
                    x_company_id=company, x_company_mode=mode, allowed_roles=roles,
                    platform_staff_roles=deps.get('platform_staff_roles', ()),
                    client_account_roles=deps.get('client_account_roles', ()))
                project = deps['resolve_project_parent'](cur, actor, project_id=project_id)
                deps['require_project_parent_access'](cur, actor, project, deps['project_full_view_roles'])
                yield cur, cid, actor
        finally:
            conn.close()

    @app.get('/project-documents/control-originals/{project_id}')
    def list_requests(project_id: int, response: Response, current=Depends(user),
                      company: Optional[str] = Header(None, alias='X-Company-Id'),
                      mode: Optional[str] = Header(None, alias='X-Company-Mode')):
        response.headers['Cache-Control'] = 'private, no-store'
        with scoped(current, project_id, company, mode, (DIRECTOR, CONTROL), False) as (cur, cid, actor):
            director = actor['role'] == DIRECTOR
            cur.execute('WITH originals AS (' + _FILES + """)
                SELECT o.doc_id AS "documentId", o.doc_type AS "docType", o.number,
                       o.file_id AS "fileId", o.version_key AS version,
                       r.id AS "requestId", r.state, r.requester_name AS "requester",
                       r.requester_id AS "requesterId", r.requested_at AS "requestedAt"
                  FROM originals o LEFT JOIN LATERAL (
                    SELECT DISTINCT ON (requester_id) * FROM control_original_requests
                    WHERE company_id=%s AND project_id=%s AND document_id=o.doc_id
                      AND file_id=o.file_id AND version_key=o.version_key
                      AND (%s OR requester_id=%s) ORDER BY requester_id, id DESC
                  ) r ON TRUE
                 WHERE NOT %s OR r.state='pending' ORDER BY r.id DESC""",
                        (cid, project_id, cid, project_id, director, actor['id'], director))
            return cur.fetchall()

    @app.post('/project-documents/control-originals/{project_id}/{document_id}/{action}')
    def act(project_id: int, document_id: int, action: str, body: dict, current=Depends(user),
            company: Optional[str] = Header(None, alias='X-Company-Id'),
            mode: Optional[str] = Header(None, alias='X-Company-Mode')):
        if action not in ('request', 'issue', 'approve', 'deny'):
            raise HTTPException(404, 'Действие недоступно')
        decision = action in ('approve', 'deny')
        roles = (DIRECTOR,) if decision else (CONTROL,)
        with scoped(current, project_id, company, mode, roles, True) as (cur, cid, actor):
            return process(cur, cid, actor, project_id, document_id, action, body, current, company, mode)

    @app.post('/project-documents/control-originals/{project_id}/print')
    def packet(project_id: int, body: dict, current=Depends(user),
               company: Optional[str] = Header(None, alias='X-Company-Id'),
               mode: Optional[str] = Header(None, alias='X-Company-Mode')):
        items = body.get('items')
        if not isinstance(items, list) or not 1 <= len(items) <= 10:
            raise HTTPException(422, 'Выберите от 1 до 10 оригиналов')
        docs = {}
        for item in items:
            did = item.get('documentId') if isinstance(item, dict) else None
            if type(did) is not int or not 0 < did <= 2**63-1 or did in docs:
                raise HTTPException(422, 'Проверьте номера документов и повторы')
            docs[did] = item
        files = {}
        remaining = MAX_BYTES
        with scoped(current, project_id, company, mode, (CONTROL,), True) as (cur, cid, actor):
            # Fixed lock order. A missing permission or unreadable file rolls back the whole packet.
            for did in sorted(docs):
                response = process(cur, cid, actor, project_id, did, 'issue', docs[did], current, company, mode)
                files[did], remaining = packet_file(response, did, remaining)
            return JSONResponse({'files': [files[did] for did in docs]},
                                headers={'Cache-Control': 'private, no-store'})

    def process(cur, cid, actor, project_id, document_id, action, body, current, company, mode):
        decision = action in ('approve', 'deny')
        cur.execute(_FILES + ' AND d.id=%s FOR SHARE OF d,f', (cid, project_id, document_id))
        originals = cur.fetchall()
        if len(originals) != 1:
            raise HTTPException(404, 'Защищённый оригинал не найден')
        original = originals[0]
        fid, version = original['file_id'], original['version_key']
        if body.get('version') != version or body.get('fileId') != fid:
            raise HTTPException(409, 'Оригинал изменился. Обновите список')
        row = load_file(cur, fid)
        authorize_file(cur, current, row, 'read', company, mode, single_issue=True)
        key = (cid, project_id, document_id, fid, version)
        if action == 'request':
            cur.execute("""INSERT INTO control_original_requests
                (company_id,project_id,document_id,file_id,version_key,requester_id,requester_name)
                VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING id""",
                        (*key, actor['id'], actor.get('name') or 'Стройконтроль'))
            if not cur.fetchone():
                raise HTTPException(409, 'Запрос уже отправлен. Обновите список')
            return {'state': 'pending'}
        rid = body.get('requestId')
        if type(rid) is not int or rid <= 0 or rid > 2**63-1:
            raise HTTPException(422, 'Нужен номер запроса')
        match = ' WHERE company_id=%s AND project_id=%s AND document_id=%s AND file_id=%s AND version_key=%s AND id=%s'
        if decision:
            state = 'approved' if action == 'approve' else 'denied'
            cur.execute("""UPDATE control_original_requests SET state=%s,decision_by=%s,
                decided_at=clock_timestamp()""" + match +
                " AND requester_id<>%s AND state='pending' RETURNING id",
                (state, actor['id'], *key, rid, actor['id']))
        else:
            cur.execute("""UPDATE control_original_requests SET state='issued',issued_at=clock_timestamp()"""
                        + match + " AND requester_id=%s AND state='approved' RETURNING id",
                        (*key, rid, actor['id']))
        if not cur.fetchone():
            raise HTTPException(409, 'Нет действующего разрешения для этой выдачи')
        if decision:
            return {'state': state}
        # Open before commit. Failure to open rolls back consumption. No bytes
        # leave the process until the transaction has successfully committed.
        return build_response(row)
