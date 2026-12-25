"""Project-document versions, approval, signed copies and archive."""
from datetime import date, datetime
import json
import re
from uuid import UUID

from fastapi import HTTPException

APPROVERS = frozenset(('директор', 'зам_директора'))
CONTENT_KEYS = (
    'side', 'docType', 'number', 'docDate', 'counterparty',
    'scanUrl', 'amount', 'basisContractDocumentId',
)
SNAPSHOT_FIELDS = (
    'id', 'company_id', 'project_id', 'project_name', 'side', 'doc_type', 'number',
    'doc_date', 'counterparty', 'sign_status', 'scan_url', 'amount', 'notes',
    'content_version', 'review_status', 'signed_scan_url', 'archived_at',
    'party_snapshot_hash', 'contract_version', 'revises_document_id',
    'created_by_user_id',
)
FILE_URL = re.compile(r'/tenant-files/([1-9][0-9]*)/content')


def _row(cur):
    row = cur.fetchone()
    if row is None:
        return None
    if isinstance(row, dict):
        return row
    keys = [item[0] for item in (cur.description or ())]
    return dict(zip(keys, row)) if keys else None


def schema_ready(cur):
    cur.execute("""SELECT 1 FROM information_schema.columns
        WHERE table_schema='public' AND table_name='project_documents'
          AND column_name='content_version'""")
    if getattr(cur, 'description', None) is None:
        return False
    if not cur.fetchone():
        return False
    cur.execute("SELECT to_regclass('public.document_versions')")
    found = cur.fetchone()
    return bool(found and (found[0] if not isinstance(found, dict) else next(iter(found.values()))))


def parse_request_id(value):
    if value in (None, ''):
        return None
    try:
        return str(UUID(str(value)))
    except (TypeError, ValueError):
        raise HTTPException(422, 'Некорректный идентификатор запроса')


def parse_due(value):
    if value in (None, ''):
        return None
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        raise HTTPException(422, 'Укажите срок возврата в формате ГГГГ-ММ-ДД')


def lifecycle_fields(raw):
    payload = raw if isinstance(raw, dict) else {}
    archived = payload.get('archived_at')
    due = payload.get('review_due_at')
    return {
        'contentVersion': int(payload.get('content_version') or 1),
        'reviewStatus': payload.get('review_status') or 'Черновик',
        'reviewReason': payload.get('review_reason') or '',
        'reviewAssigneeId': payload.get('review_assignee_id') or None,
        'reviewDueAt': str(due) if due else '',
        'submittedVersion': payload.get('submitted_version') or None,
        'signedScanUrl': payload.get('signed_scan_url') or '',
        'archivedAt': str(archived) if archived else '',
        'archivedById': payload.get('archived_by_id') or None,
    }


def is_signed(record):
    status = str(record.get('sign_status') or record.get('signStatus') or '').strip()
    signed_scan = str(record.get('signed_scan_url') or record.get('signedScanUrl') or '').strip()
    return status == 'Подписан' or bool(signed_scan) or record.get('party_snapshot_json') is not None or record.get('partySnapshot') is not None


def is_archived(record):
    return bool(record.get('archived_at') or record.get('archivedAt'))


def content_changed(data):
    return any(key in data for key in CONTENT_KEYS)


def retain_scan(cur, scan_url, company_id, project_id):
    match = FILE_URL.fullmatch(str(scan_url or '').strip())
    if not match:
        return
    cur.execute("""UPDATE file_ownership SET retained_at=COALESCE(retained_at,NOW())
        WHERE id=%s AND company_id=%s AND project_id=%s
          AND COALESCE(deletion_status,'active')='active'""",
                (int(match.group(1)), company_id, project_id))


def snapshot_document(cur, document_id, actor, reason):
    if not schema_ready(cur):
        return None
    cur.execute('SELECT ' + ','.join(SNAPSHOT_FIELDS) + ' FROM project_documents WHERE id=%s', (document_id,))
    current = _row(cur)
    if not current:
        return None
    payload = {key: current.get(key) for key in SNAPSHOT_FIELDS}
    for key, value in list(payload.items()):
        if hasattr(value, 'isoformat'):
            payload[key] = value.isoformat()
    cur.execute("""SELECT COUNT(*) FROM document_versions
        WHERE document_type='project_document' AND document_id=%s
          AND (company_id IS NULL OR company_id=%s)""",
                (document_id, current['company_id']))
    count_row = cur.fetchone()
    count = count_row[0] if not isinstance(count_row, dict) else next(iter(count_row.values()))
    label = 'v' + str(int(count) + 1)
    cur.execute("""INSERT INTO document_versions
        (document_type, document_id, company_id, version_label, snapshot_json, changed_by, change_reason)
        VALUES ('project_document', %s, %s, %s, %s, %s, %s)""",
                (document_id, current['company_id'], label,
                 json.dumps(payload, ensure_ascii=False, default=str),
                 actor.get('name') or '', reason))
    return label


def load_document(cur, document_id):
    if schema_ready(cur):
        cur.execute("""SELECT id,company_id,project_id,created_by_user_id,side,doc_type,number,doc_date,
            counterparty,sign_status,scan_url,amount,notes,party_snapshot_json,content_version,
            review_status,review_reason,review_assignee_id,review_due_at,submitted_version,
            signed_scan_url,archived_at,archived_by_id,client_request_id
            FROM project_documents WHERE id=%s FOR UPDATE""", (document_id,))
    else:
        cur.execute("""SELECT id,company_id,project_id,created_by_user_id,side,doc_type,number,doc_date,
            counterparty,sign_status,scan_url,amount,notes,party_snapshot_json
            FROM project_documents WHERE id=%s FOR UPDATE""", (document_id,))
    record = _row(cur)
    if not record:
        raise HTTPException(404, 'Запись не найдена в доступном объекте')
    record.setdefault('content_version', 1)
    record.setdefault('review_status', 'Черновик')
    return record


def refuse_archived(record):
    if is_archived(record):
        raise HTTPException(409, 'Архивный документ доступен только для чтения')


def refuse_signed_overwrite(record, data):
    if not is_signed(record):
        return
    protected = set(CONTENT_KEYS) | {'ks2Documents', 'bothSignaturesVerified', 'verifiedScanUrl'}
    if any(key in data for key in protected):
        raise HTTPException(409, 'Подписанный экземпляр хранится. Создайте новую версию документа')


def after_create(cur, document_id, actor, data):
    if not schema_ready(cur):
        return
    request_id = parse_request_id(data.get('clientRequestId') or data.get('requestId'))
    if request_id:
        cur.execute("""UPDATE project_documents SET client_request_id=%s
            WHERE id=%s AND client_request_id IS NULL""", (request_id, document_id))
    snapshot_document(cur, document_id, actor, 'Создание документа')
    record = load_document(cur, document_id)
    if is_signed(record) and record.get('scan_url'):
        cur.execute("""UPDATE project_documents SET signed_scan_url=COALESCE(signed_scan_url, scan_url)
            WHERE id=%s""", (document_id,))
        retain_scan(cur, record.get('scan_url'), record['company_id'], record['project_id'])


def before_update(cur, document_id, actor, data):
    record = load_document(cur, document_id)
    refuse_archived(record)
    if record.get('party_snapshot_json') is None:
        refuse_signed_overwrite(record, data)
    if schema_ready(cur) and content_changed(data):
        snapshot_document(cur, document_id, actor, 'Изменение документа')
        next_version = int(record.get('content_version') or 1) + 1
        cur.execute("""UPDATE project_documents
            SET content_version=%s,
                review_status=CASE WHEN review_status IN ('На согласовании','Согласован','Возвращён')
                                   THEN 'Черновик' ELSE review_status END,
                submitted_version=NULL
            WHERE id=%s""", (next_version, document_id))
    return record


def after_update(cur, document_id, actor):
    if not schema_ready(cur):
        return
    record = load_document(cur, document_id)
    if is_signed(record) and record.get('scan_url'):
        cur.execute("""UPDATE project_documents SET signed_scan_url=COALESCE(NULLIF(signed_scan_url,''), scan_url)
            WHERE id=%s""", (document_id,))
        retain_scan(cur, record.get('signed_scan_url') or record.get('scan_url'),
                    record['company_id'], record['project_id'])


def before_delete(cur, document_id):
    record = load_document(cur, document_id)
    refuse_archived(record)
    if is_signed(record):
        raise HTTPException(409, 'Подписанный документ хранится в истории и не удаляется')
    return record


def find_replay(cur, company_id, request_id):
    if not request_id or not schema_ready(cur):
        return None
    cur.execute("""SELECT id FROM project_documents
        WHERE company_id=%s AND client_request_id=%s""", (company_id, request_id))
    row = cur.fetchone()
    if not row:
        return None
    return row['id'] if isinstance(row, dict) else row[0]


def _history(cur, record, actor, decision, reason='', assignee_id=None, due_at=None):
    cur.execute("SELECT to_regclass('public.project_document_reviews')")
    found = cur.fetchone()
    if not found or not (found[0] if not isinstance(found, dict) else next(iter(found.values()))):
        return
    cur.execute("""INSERT INTO project_document_reviews
        (company_id,project_id,document_id,content_version,actor_id,actor_role,decision,reason,assignee_id,due_at)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                (record['company_id'], record['project_id'], record['id'],
                 int(record.get('content_version') or 1), actor['id'], actor.get('role') or '',
                 decision, reason, assignee_id, due_at))


def submit(cur, actor, document_id, data):
    if not schema_ready(cur):
        raise HTTPException(409, 'Согласование документов ещё не подготовлено')
    record = load_document(cur, document_id)
    refuse_archived(record)
    version = int(record.get('content_version') or 1)
    expected = data.get('contentVersion')
    if expected not in (None, '') and int(expected) != version:
        raise HTTPException(409, 'Редакция документа изменилась. Обновите список')
    status = record.get('review_status') or 'Черновик'
    if status == 'На согласовании' and int(record.get('submitted_version') or 0) == version:
        return record
    if status not in ('Черновик', 'Возвращён'):
        raise HTTPException(409, 'На проверку направляется черновик или возвращённая редакция')
    snapshot_document(cur, document_id, actor, 'Направление на согласование')
    cur.execute("""UPDATE project_documents
        SET review_status='На согласовании', submitted_version=%s, review_reason=NULL,
            review_assignee_id=NULL, review_due_at=NULL
        WHERE id=%s""", (version, document_id))
    _history(cur, record, actor, 'submit')
    return load_document(cur, document_id)


def review(cur, actor, document_id, data):
    if actor.get('role') not in APPROVERS:
        raise HTTPException(403, 'Согласовать или вернуть документ может руководство компании')
    if not schema_ready(cur):
        raise HTTPException(409, 'Согласование документов ещё не подготовлено')
    record = load_document(cur, document_id)
    refuse_archived(record)
    decision = data.get('decision')
    version = int(record.get('content_version') or 1)
    expected = data.get('contentVersion')
    if expected not in (None, '') and int(expected) != version:
        raise HTTPException(409, 'Редакция документа изменилась. Обновите список')
    status = record.get('review_status') or 'Черновик'
    if decision == 'approve':
        if status == 'Согласован' and int(record.get('submitted_version') or version) == version:
            return record
        if status != 'На согласовании' or int(record.get('submitted_version') or 0) != version:
            raise HTTPException(409, 'Согласовать можно только текущую редакцию на проверке')
        cur.execute("""UPDATE project_documents SET review_status='Согласован', review_reason=NULL
            WHERE id=%s""", (document_id,))
        _history(cur, record, actor, 'approve')
        return load_document(cur, document_id)
    if decision != 'return':
        raise HTTPException(422, 'Укажите решение: утвердить или вернуть')
    reason = str(data.get('reason') or '').strip()
    if len(reason) < 3:
        raise HTTPException(422, 'Укажите причину возврата')
    due_at = parse_due(data.get('dueAt') or data.get('due_at'))
    if due_at is None:
        raise HTTPException(422, 'Укажите срок доработки')
    assignee_id = data.get('assigneeId') or record.get('created_by_user_id')
    if assignee_id in (None, ''):
        cur.execute("""SELECT actor_id FROM project_document_reviews
            WHERE company_id=%s AND document_id=%s AND decision='submit'
            ORDER BY id DESC LIMIT 1""", (record['company_id'], document_id))
        submitted = cur.fetchone()
        if submitted:
            assignee_id = submitted['actor_id'] if isinstance(submitted, dict) else submitted[0]
    try:
        assignee_id = int(assignee_id)
    except (TypeError, ValueError):
        raise HTTPException(422, 'Укажите исполнителя доработки')
    if status == 'Возвращён' and (record.get('review_reason') or '') == reason:
        return record
    if status != 'На согласовании':
        raise HTTPException(409, 'Вернуть можно только документ на согласовании')
    cur.execute("""UPDATE project_documents
        SET review_status='Возвращён', review_reason=%s, review_assignee_id=%s, review_due_at=%s
        WHERE id=%s""", (reason, assignee_id, due_at, document_id))
    _history(cur, record, actor, 'return', reason, assignee_id, due_at)
    return load_document(cur, document_id)


def archive(cur, actor, document_id, data):
    if actor.get('role') not in APPROVERS:
        raise HTTPException(403, 'Перенести документ в архив может руководство компании')
    if not schema_ready(cur):
        raise HTTPException(409, 'Архив документов ещё не подготовлен')
    record = load_document(cur, document_id)
    restore = bool(data.get('restore'))
    if restore:
        if not is_archived(record):
            return record
        cur.execute("""UPDATE project_documents SET archived_at=NULL, archived_by_id=NULL
            WHERE id=%s""", (document_id,))
        _history(cur, record, actor, 'restore')
        return load_document(cur, document_id)
    if is_archived(record):
        return record
    if not is_signed(record) and (record.get('review_status') or '') != 'Согласован':
        raise HTTPException(409, 'В архив переносится согласованный или подписанный документ')
    snapshot_document(cur, document_id, actor, 'Перенос в архив')
    retain_scan(cur, record.get('signed_scan_url') or record.get('scan_url'),
                record['company_id'], record['project_id'])
    cur.execute("""UPDATE project_documents SET archived_at=NOW(), archived_by_id=%s
        WHERE id=%s""", (actor['id'], document_id))
    _history(cur, record, actor, 'archive')
    return load_document(cur, document_id)


def public_state(record):
    return {
        'id': record['id'],
        'companyId': record['company_id'],
        'projectId': record['project_id'],
        **lifecycle_fields(record),
        'signStatus': record.get('sign_status') or '',
        'scanUrl': record.get('signed_scan_url') or record.get('scan_url') or '',
    }

