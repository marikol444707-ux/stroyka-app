"""Owned documents and correspondence; measurement routes remain separate."""
import json

from fastapi import Depends, HTTPException, Request

from ..customer_contract_parties.ks_collection import checked_amount
from ..customer_contract_parties.storage import freeze_customer_contract_if_ready
from ..customer_contract_parties.customer_act_storage import (
    freeze_customer_act_if_ready,
    is_customer_work_act,
)
from ..customer_contract_parties.ks2_volumes import (
    occupy_ks2_volumes,
    release_ks2_volumes,
    volumes_by_document,
)
from ..customer_contract_parties.snapshot import is_customer_contract
from . import lifecycle


DOCUMENT_FIELDS = {
    'side':'side','docType':'doc_type','number':'number','docDate':'doc_date',
    'counterparty':'counterparty','signStatus':'sign_status','scanUrl':'scan_url',
    'amount':'amount','notes':'notes','basisContractDocumentId':'basis_contract_document_id',
}
LETTER_FIELDS = {
    'side':'side','direction':'direction','subject':'subject','body':'body',
    'counterparty':'counterparty','letterDate':'letter_date','fileUrl':'file_url',
}

TECHNICAL_READERS = frozenset(('прораб', 'стройконтроль', 'технадзор'))


def _technical_document(record):
    record.pop('amount', None)
    snapshot = record.get('partySnapshot')
    if isinstance(snapshot, dict):
        # Keep the frozen marker without embedded KS totals or the parties' bank details.
        record['partySnapshot'] = {'documentKind': snapshot.get('documentKind')}
    elif snapshot is not None:
        record.pop('partySnapshot', None)


def register_owned_record_routes(app, deps):
    read_roles = tuple(deps['read_roles'])
    default_write_roles = tuple(deps['write_roles'])
    workers = tuple(deps['worker_execution_roles'])
    authenticated = deps['get_current_user']

    def normalized_basis(data, side, document_type):
        value = data.get('basisContractDocumentId')
        if value in (None, ''):
            return None
        if not is_customer_work_act(side, document_type):
            raise HTTPException(422, 'Договор-основание можно выбрать только для КС-2 или КС-3 заказчика')
        try:
            value = int(value)
        except (TypeError, ValueError):
            raise HTTPException(422, 'Некорректный договор-основание')
        if value <= 0:
            raise HTTPException(422, 'Некорректный договор-основание')
        return value

    def register_kind(path, table, fields, actor_key, actor_column, defaults, void_column, void_value):
        write_roles = (tuple(r for r in default_write_roles if r != 'стройконтроль')
                       if table == 'project_documents' else default_write_roles)

        @app.get(path)
        def list_records(project_name: str = None, archived: str = None, _current_user: dict = Depends(authenticated), request: Request = None):
            scope = deps['record_scope']
            with scope.transaction(_current_user, request, read_roles) as (cur, actors):
                clauses, params = [], []
                customer_actors = {}
                technical_companies = set()
                controlled = set()
                for actor in actors:
                    where, values = scope.visible([actor], read_roles)
                    role = actor.get('role')
                    if table == 'project_documents' and role == 'стройконтроль':
                        controlled.add(int(actor.get('companyId') or actor.get('company_id')))
                    if table == 'project_documents' and role in TECHNICAL_READERS:
                        technical_companies.add(int(actor.get('companyId') or actor.get('company_id')))
                    if role == 'заказчик':
                        where += " AND r.side='customer'"
                        if table == 'project_documents':
                            where += " AND (r.doc_type IS DISTINCT FROM 'Сверка смет' OR r.sign_status='Подписан')"
                            where += (" AND (COALESCE(r.doc_type,'') NOT IN ('Акт КС-2','Акт КС-3')"
                                      " OR (COALESCE(r.scan_url,'')<>'' AND COALESCE(r.sign_status,'') IN "
                                      "('Не подписан','На подписи','Подписан')))")
                        if table == 'project_letters':
                            where += " AND r.published_at IS NOT NULL AND r.delivery_status IN ('sent','received')"
                        customer_actors[int(actor.get('companyId') or actor.get('company_id'))] = actor.get('id')
                    elif role in workers:
                        where += " AND r.side='contractor'"
                        if table == 'project_documents':
                            where += ' AND (r.counterparty=%s OR r.created_by_user_id=%s)'
                            values.extend([actor.get('name') or '',actor.get('id')])
                    clauses.append('(' + where + ')'); params.extend(values)
                where = '(' + (' OR '.join(clauses) or 'FALSE') + ')'
                if project_name:
                    where += ' AND p.name=%s'; params.append(project_name)
                where += f' AND COALESCE(r.{void_column},\'\')<>%s'; params.append(void_value)
                if (table == 'project_documents' and archived in ('true', '1', 'false', '0')
                        and lifecycle.schema_ready(cur)):
                    where += (' AND r.archived_at IS NOT NULL' if archived in ('true', '1')
                              else ' AND r.archived_at IS NULL')
                columns = ','.join('r.'+column for column in fields.values())
                correction_columns = ''
                correction_keys = []
                snapshot_columns = ''
                snapshot_keys = []
                if table == 'project_documents':
                    snapshot_columns = (',r.party_snapshot_json,r.party_snapshot_hash,'
                        'r.party_snapshot_frozen_at,r.customer_client_id,'
                        'r.contract_version,r.revises_document_id')
                    snapshot_keys = ['partySnapshot','partySnapshotHash',
                        'partySnapshotFrozenAt','customerClientId',
                        'contractVersion','revisesDocumentId']
                if table == 'project_letters':
                    snapshot_columns = (',r.party_snapshot_json,r.party_snapshot_hash,'
                        'r.party_snapshot_frozen_at,r.customer_client_id')
                    snapshot_keys = ['partySnapshot','partySnapshotHash',
                        'partySnapshotFrozenAt','customerClientId']
                    correction_columns = (',r.correction_reason,r.correction_requested_at,'
                        'r.corrected_by_letter_id,r.replaces_letter_id,r.delivery_status,'
                        'r.published_at,r.published_by_name')
                    correction_keys = ['correctionReason','correctionRequestedAt',
                        'correctedByLetterId','replacesLetterId','deliveryStatus',
                        'publishedAt','publishedByName']
                    if customer_actors:
                        correction_columns += ',r.created_by_user_id'
                        correction_keys.append('_letterAuthor')
                extra_json = ',to_jsonb(r)' if table == 'project_documents' else ''
                cur.execute('SELECT r.id,p.name,' + columns + f',r.{actor_column},r.created_at,r.company_id,r.project_id '
                            + snapshot_columns + correction_columns + extra_json + ' '
                            f'FROM {table} r JOIN projects p ON p.id=r.project_id AND p.company_id=r.company_id '
                            'WHERE ' + where + ' ORDER BY r.id DESC', params)
                rows = cur.fetchall()
                keys = ['id','projectName',*fields,actor_key,'createdAt','companyId','projectId',
                        *snapshot_keys,*correction_keys]
                if table == 'project_documents':
                    keys.append('_row')
                volume_map = {}
                if table == 'project_documents' and rows:
                    company_ids = {
                        int((row.get('company_id') if isinstance(row, dict) else row[keys.index('companyId')]) or 0)
                        for row in rows
                    }
                    volume_map = volumes_by_document(cur, company_ids)
            result = []
            for row in rows:
                record = dict(zip(keys,row))
                for key in ('docDate','letterDate','createdAt','correctionRequestedAt','publishedAt'):
                    if key in record:
                        record[key] = str(record[key]) if record[key] else ''
                if 'partySnapshotFrozenAt' in record:
                    record['partySnapshotFrozenAt'] = str(record['partySnapshotFrozenAt']) if record['partySnapshotFrozenAt'] else ''
                if isinstance(record.get('partySnapshot'), str):
                    try:
                        record['partySnapshot'] = json.loads(record['partySnapshot'])
                    except (TypeError, ValueError):
                        record['partySnapshot'] = None
                if 'amount' in record:
                    record['amount'] = float(record['amount'] or 0)
                for key in (*fields,actor_key):
                    if record.get(key) is None:
                        record[key] = ''
                letter_author = record.pop('_letterAuthor', None)
                if record['companyId'] in customer_actors:
                    if table == 'project_letters' and record.get('correctionReason'):
                        record['canSubmitCorrection'] = bool(
                            letter_author and letter_author == customer_actors[record['companyId']]
                            and record['direction'] == 'incoming' and record['correctionRequestedAt']
                            and not record['correctedByLetterId'])
                    record.pop('notes',None)
                if table == 'project_documents':
                    raw = record.pop('_row', None)
                    if isinstance(raw, str):
                        try:
                            raw = json.loads(raw)
                        except (TypeError, ValueError):
                            raw = {}
                    record.update(lifecycle.lifecycle_fields(raw if isinstance(raw, dict) else {}))
                    if isinstance(raw, dict) and raw.get('created_by_user_id'):
                        record['createdByUserId'] = raw.get('created_by_user_id')
                    if record.get('signedScanUrl') and not record.get('scanUrl'):
                        record['scanUrl'] = record['signedScanUrl']
                if record['companyId'] in technical_companies:
                    _technical_document(record)
                if record['companyId'] in controlled and record.get('scanUrl'):
                    record['scanUrl'] = ''
                    record['originalApprovalRequired'] = True
                result.append(record)
            if table == 'project_documents':
                for record in result:
                    if record.get('docType') == 'Акт КС-2':
                        record['ks2Volumes'] = volume_map.get(int(record['id']), [])
            return result

        @app.post(path)
        def create_record(data: dict, _current_user: dict = Depends(authenticated), request: Request = None):
            scope = deps['record_scope']
            with scope.transaction(_current_user, request, write_roles, write=True) as (cur, actors):
                actor = actors[0]
                parent = scope.parent(cur, actor, data, write_roles)
                if table == 'project_documents':
                    replay = lifecycle.find_replay(cur, parent['companyId'],
                                                   lifecycle.parse_request_id(data.get('clientRequestId') or data.get('requestId')))
                    if replay:
                        return {'ok': True, 'id': replay}
                if table == 'project_letters' and data.get('side', defaults.get('side')) == 'customer':
                    raise HTTPException(409, 'Для заказчика используйте адресную отправку по объекту')
                contract_version = None
                revises_document_id = data.get('revisesDocumentId') if table == 'project_documents' else None
                if table == 'project_documents' and revises_document_id not in (None, ''):
                    try:
                        revises_document_id = int(revises_document_id)
                    except (TypeError, ValueError):
                        raise HTTPException(422, 'Некорректная исходная версия договора')
                    scope.record(cur, actor, table, revises_document_id, write_roles)
                    cur.execute('''SELECT d.project_id,d.company_id,d.side,d.doc_type,d.number,d.counterparty,
                                          COALESCE(d.contract_version,1),d.party_snapshot_json,d.customer_client_id,
                                          p.client_id AS project_client_id
                                     FROM project_documents d
                                     JOIN projects p ON p.id=d.project_id AND p.company_id=d.company_id
                                    WHERE d.id=%s''', (revises_document_id,))
                    source = cur.fetchone()
                    if not source:
                        raise HTTPException(404, 'Исходная версия договора не найдена')
                    source = dict(source) if isinstance(source, dict) else dict(zip(
                        ('project_id','company_id','side','doc_type','number','counterparty',
                         'contract_version','party_snapshot_json','customer_client_id','project_client_id'), source))
                    if (source['project_id'] != parent['id'] or source['company_id'] != parent['companyId']
                            or source['party_snapshot_json'] is None
                            or source['customer_client_id'] != source['project_client_id']
                            or not is_customer_contract(source['side'], source['doc_type'])):
                        raise HTTPException(409, 'Новая версия должна продолжать зафиксированный договор этого объекта')
                    data = {**data, 'side': source['side'], 'docType': source['doc_type'],
                            'number': source['number'], 'counterparty': source['counterparty']}
                    contract_version = int(source['contract_version']) + 1
                elif table == 'project_documents' and is_customer_contract(
                        data.get('side', defaults.get('side')), data.get('docType', '')):
                    contract_version = 1
                if table == 'project_documents':
                    side = data.get('side', defaults.get('side'))
                    document_type = data.get('docType', '')
                    if actor.get('role') in TECHNICAL_READERS and (
                            data.get('amount') not in (None, '', 0) or is_customer_work_act(side, document_type)):
                        raise HTTPException(403, 'Нет права указывать сумму документа')
                    basis = normalized_basis(data, side, document_type)
                    if is_customer_work_act(side, document_type) and not basis:
                        raise HTTPException(409, 'Для акта КС с заказчиком нужен подписанный договор-основание')
                    if is_customer_work_act(side, document_type) and data.get('amount') not in (None, '', 0):
                        data = {**data, 'amount': checked_amount(data['amount'])}
                    data = {**data, 'basisContractDocumentId': basis}
                values = [data.get(key, defaults.get(key,'')) for key in fields]
                for index,key in enumerate(fields):
                    if key in ('docDate','letterDate'):
                        values[index] = values[index] or None
                    if key == 'basisContractDocumentId':
                        values[index] = values[index] or None
                    if key == 'amount':
                        values[index] = values[index] or 0
                columns = ['project_name',*fields.values(),actor_column,'company_id','project_id','created_by_user_id']
                values = [parent['name'],*values,actor.get('name',''),parent['companyId'],parent['id'],actor['id']]
                if table == 'project_documents':
                    columns.extend(('contract_version','revises_document_id'))
                    values.extend((contract_version,revises_document_id))
                cur.execute(f'INSERT INTO {table} (' + ','.join(columns) + ') VALUES ('
                            + ','.join(['%s']*len(values)) + ') RETURNING id',values)
                record_id = cur.fetchone()[0]
                if table == 'project_documents':
                    side = data.get('side', defaults.get('side'))
                    document_type = data.get('docType', '')
                    if is_customer_contract(side, document_type):
                        freeze_customer_contract_if_ready(cur, record_id, actor)
                    elif is_customer_work_act(side, document_type):
                        volumes = data.get('journalVolumes')
                        if str(document_type).casefold() == 'акт кс-2' and volumes:
                            occupy_ks2_volumes(cur, {
                                'id': record_id, 'company_id': parent['companyId'],
                                'project_id': parent['id'], 'project_name': parent['name'],
                                'doc_type': document_type,
                            }, volumes)
                        elif volumes:
                            raise HTTPException(409, 'Объёмы журнала можно закрепить только за КС-2')
                        freeze_customer_act_if_ready(cur, record_id, actor, confirmation=data)
                    lifecycle.after_create(cur, record_id, actor, data)
            return {'ok':True,'id':record_id}

        if table == 'project_documents':
            @app.put(path+'/{id}')
            def update_record(id: int, data: dict, _current_user: dict = Depends(authenticated), request: Request = None):
                scope = deps['record_scope']
                with scope.transaction(_current_user, request, write_roles, write=True) as (cur, actors):
                    scope.record(cur, actors[0], table, id, write_roles)
                    if actors[0].get('role') in TECHNICAL_READERS and 'amount' in data:
                        raise HTTPException(403, 'Нет права изменять сумму документа')
                    cur.execute('SELECT party_snapshot_json,side,doc_type,basis_contract_document_id FROM project_documents WHERE id=%s', (id,))
                    frozen = cur.fetchone()
                    if isinstance(frozen, dict):
                        frozen_snapshot = frozen.get('party_snapshot_json')
                        saved_side, saved_type = frozen.get('side'), frozen.get('doc_type')
                        saved_basis = frozen.get('basis_contract_document_id')
                    else:
                        frozen_snapshot = frozen[0] if frozen else None
                        saved_side = frozen[1] if frozen and len(frozen) > 1 else None
                        saved_type = frozen[2] if frozen and len(frozen) > 2 else None
                        saved_basis = frozen[3] if frozen and len(frozen) > 3 else None
                    protected = (set(fields) - {'notes'}) | {'ks2Documents','bothSignaturesVerified','verifiedScanUrl','journalVolumes'}
                    if frozen_snapshot is not None and any(key in data for key in protected):
                        legacy_contract_snapshot = (not saved_side and isinstance(frozen_snapshot, dict)
                                                    and frozen_snapshot.get('documentKind') != 'customerWorkAct')
                        detail = ('Стороны подписанного договора уже зафиксированы. Создайте новую версию документа'
                                  if is_customer_contract(saved_side, saved_type) or legacy_contract_snapshot
                                  else 'Подписанный документ и его стороны уже зафиксированы')
                        raise HTTPException(409, detail)
                    lifecycle.before_update(cur, id, actors[0], data)
                    target_side = data.get('side', saved_side)
                    target_type = data.get('docType', saved_type)
                    if is_customer_work_act(target_side, target_type) and 'amount' in data:
                        data = {**data, 'amount': checked_amount(data['amount'])}
                    if 'basisContractDocumentId' in data:
                        data = {**data, 'basisContractDocumentId': normalized_basis(data, target_side, target_type)}
                    elif saved_basis is not None and not is_customer_work_act(target_side, target_type):
                        data = {**data, 'basisContractDocumentId': None}
                    selected = [(column,(data[key] or None) if key in ('docDate','basisContractDocumentId') else data[key])
                                for key,column in fields.items() if key in data]
                    if selected:
                        cur.execute(f'UPDATE {table} SET '+','.join(column+'=%s' for column,_ in selected)
                                    +' WHERE id=%s',[value for _,value in selected]+[id])
                    side = data.get('side', saved_side)
                    document_type = data.get('docType', saved_type)
                    was_ks2 = (str(saved_side or '').casefold() == 'customer'
                               and str(saved_type or '').casefold() == 'акт кс-2')
                    is_ks2 = (str(side or '').casefold() == 'customer'
                              and str(document_type or '').casefold() == 'акт кс-2')
                    volumes_sent = 'journalVolumes' in data
                    volumes = data.get('journalVolumes')
                    if volumes_sent and volumes and not is_ks2:
                        raise HTTPException(409, 'Объёмы журнала можно закрепить только за КС-2')
                    if was_ks2 or (is_ks2 and volumes_sent):
                        cur.execute('''SELECT company_id,project_id,project_name,doc_type,side,sign_status
                            FROM project_documents WHERE id=%s''', (id,))
                        current = cur.fetchone()
                        current = current if isinstance(current, dict) else dict(zip(
                            ('company_id','project_id','project_name','doc_type','side','sign_status'), current))
                        cancelled = str(current.get('sign_status') or '') == 'Аннулирован'
                        if was_ks2 and (not is_ks2 or cancelled or (volumes_sent and not volumes)):
                            release_ks2_volumes(cur, current['company_id'], current['project_id'], id)
                        elif is_ks2 and volumes:
                            occupy_ks2_volumes(cur, {**current, 'id': id}, volumes)
                    if is_customer_contract(side, document_type):
                        freeze_customer_contract_if_ready(cur, id, actors[0])
                    elif is_customer_work_act(side, document_type):
                        freeze_customer_act_if_ready(cur, id, actors[0], confirmation=data)
                    lifecycle.after_update(cur, id, actors[0])
                return {'ok':True}

        if table == 'project_documents':
            @app.post(path+'/{id}/customer-sign')
            def customer_sign(id: int, data: dict, _current_user: dict = Depends(authenticated), request: Request = None):
                """Accept a customer's protected signed KS copy for director confirmation."""
                scope = deps['record_scope']
                with scope.transaction(_current_user, request, ('заказчик',), write=True) as (cur, actors):
                    if len(actors) != 1 or actors[0].get('role') != 'заказчик':
                        raise HTTPException(403, 'Подписать КС может только заказчик')
                    actor = actors[0]
                    scope.record(cur, actor, table, id, ('заказчик',))
                    file_id = data.get('fileId')
                    try:
                        file_id = int(file_id)
                    except (TypeError, ValueError):
                        raise HTTPException(422, 'Нужен защищённый файл подписанного КС')
                    if file_id <= 0:
                        raise HTTPException(422, 'Нужен защищённый файл подписанного КС')
                    cur.execute('''SELECT d.company_id,d.project_id,d.side,d.doc_type,d.sign_status,d.archived_at,
                                         p.client_id
                                    FROM project_documents d
                                    JOIN projects p ON p.id=d.project_id AND p.company_id=d.company_id
                                   WHERE d.id=%s FOR UPDATE''', (id,))
                    row = cur.fetchone()
                    row = row if isinstance(row, dict) else dict(zip(
                        ('company_id','project_id','side','doc_type','sign_status','archived_at','client_id'), row or ()))
                    if (not row or row.get('archived_at')
                            or row.get('side') != 'customer'
                            or str(row.get('doc_type') or '').casefold() not in ('акт кс-2','акт кс-3')
                            or str(row.get('sign_status') or '') not in ('Не подписан','На подписи')):
                        raise HTTPException(409, 'Этот КС уже подписан или недоступен для подписи')
                    cur.execute('''SELECT id FROM file_ownership
                                     WHERE id=%s AND company_id=%s AND project_id=%s
                                       AND uploaded_by_id=%s AND context='customer-request'
                                       AND COALESCE(deletion_status,'active')='active' FOR UPDATE''',
                                (file_id, row['company_id'], row['project_id'], actor.get('id')))
                    if not cur.fetchone():
                        raise HTTPException(403, 'Загрузите свой файл для выбранного объекта')
                    url = f'/tenant-files/{file_id}/content'
                    cur.execute("UPDATE project_documents SET scan_url=%s,sign_status='На подписи' WHERE id=%s",
                                (url, id))
                    cur.execute('UPDATE file_ownership SET retained_at=COALESCE(retained_at,NOW()) WHERE id=%s',
                                (file_id,))
                return {'ok': True, 'id': id, 'signStatus': 'На подписи'}

        @app.delete(path+'/{id}')
        def delete_record(id: int, _current_user: dict = Depends(authenticated), request: Request = None):
            scope = deps['record_scope']
            with scope.transaction(_current_user, request, write_roles, write=True) as (cur, actors):
                scope.record(cur, actors[0], table, id, write_roles)
                if table == 'project_documents':
                    cur.execute('SELECT party_snapshot_json FROM project_documents WHERE id=%s', (id,))
                    frozen = cur.fetchone()
                    frozen_snapshot = frozen.get('party_snapshot_json') if isinstance(frozen, dict) else (frozen[0] if frozen else None)
                    if frozen_snapshot is not None:
                        raise HTTPException(409, 'Подписанный документ хранится в истории и не удаляется')
                    lifecycle.before_delete(cur, id)
                    cur.execute('SELECT company_id,project_id,doc_type FROM project_documents WHERE id=%s', (id,))
                    current = cur.fetchone()
                    current = current if isinstance(current, dict) else dict(zip(
                        ('company_id','project_id','doc_type'), current or ()))
                    if str(current.get('doc_type') or '').casefold() == 'акт кс-2':
                        release_ks2_volumes(cur, current['company_id'], current['project_id'], id)
                if table == 'project_letters':
                    cur.execute('''SELECT correction_requested_at,corrected_by_letter_id,replaces_letter_id,
                                          delivery_status,published_at
                        FROM project_letters WHERE id=%s FOR UPDATE''',(id,))
                    history = cur.fetchone()
                    if history and (any(history[:3]) or history[4] is not None):
                        raise HTTPException(409, 'Отправленная версия должна храниться в истории переписки')
                cur.execute(f'UPDATE {table} SET {void_column}=%s WHERE id=%s',(void_value,id))
            return {'ok':True}

    register_kind('/project-documents','project_documents',DOCUMENT_FIELDS,'uploadedBy','uploaded_by',
                  {'side':'customer','signStatus':'Не подписан'},'sign_status','Аннулирован')
    register_kind('/project-letters','project_letters',LETTER_FIELDS,'author','author',
                  {'side':'customer','direction':'outgoing'},'status','Аннулировано')

    write_roles = tuple(r for r in default_write_roles if r != 'стройконтроль')

    def _owned_document(cur, actor, document_id, roles):
        deps['record_scope'].record(cur, actor, 'project_documents', document_id, roles)

    @app.get('/project-documents/review-queue')
    def review_queue(_current_user: dict = Depends(authenticated), request: Request = None):
        scope = deps['record_scope']
        with scope.transaction(_current_user, request, read_roles) as (cur, actors):
            if not lifecycle.schema_ready(cur):
                return []
            clauses, params = [], []
            for actor in actors:
                where, values = scope.visible([actor], read_roles)
                role = actor.get('role')
                returned = ("(r.review_status='Возвращён' AND r.archived_at IS NULL"
                            " AND (r.review_assignee_id=%s OR r.created_by_user_id=%s))")
                if role in lifecycle.APPROVERS:
                    where += (" AND r.archived_at IS NULL AND (r.review_status='На согласовании' OR "
                              + returned + ")")
                    values.extend([actor.get('id'), actor.get('id')])
                else:
                    where += " AND " + returned
                    values.extend([actor.get('id'), actor.get('id')])
                clauses.append('(' + where + ')')
                params.extend(values)
            where = '(' + (' OR '.join(clauses) or 'FALSE') + ')'
            cur.execute("""SELECT r.id,r.company_id,r.project_id,p.name,r.doc_type,r.number,r.review_status,
                                  r.review_reason,r.review_assignee_id,r.review_due_at,r.content_version,
                                  r.created_by_user_id,r.sign_status
                             FROM project_documents r
                             JOIN projects p ON p.id=r.project_id AND p.company_id=r.company_id
                            WHERE """ + where + " AND COALESCE(r.sign_status,'')<>'Аннулирован' ORDER BY r.id DESC",
                        params)
            rows = cur.fetchall()
        result = []
        for row in rows:
            item = dict(zip(('id','companyId','projectId','projectName','docType','number','reviewStatus',
                             'reviewReason','reviewAssigneeId','reviewDueAt','contentVersion',
                             'createdByUserId','signStatus'), row))
            item['reviewDueAt'] = str(item['reviewDueAt']) if item['reviewDueAt'] else ''
            result.append(item)
        return result

    @app.get('/project-documents/{id}/review-history')
    def review_history(id: int, _current_user: dict = Depends(authenticated), request: Request = None):
        # Internal project editors only. Decisions contain internal comments;
        # external cabinets are deliberately not readers of this history.
        history_roles = tuple(r for r in write_roles if r in (
            'директор', 'зам_директора', 'главный_инженер', 'прораб', 'сметчик'))
        scope = deps['record_scope']
        with scope.transaction(_current_user, request, history_roles) as (cur, actors):
            if len(actors) != 1 or (request and request.headers.get('x-company-mode') == 'all_companies'):
                raise HTTPException(404, 'Документ не найден в доступном объекте')
            where, params = scope.visible(actors, history_roles)
            cur.execute('''SELECT r.company_id,r.project_id FROM project_documents r
                JOIN projects p ON p.id=r.project_id AND p.company_id=r.company_id
                WHERE r.id=%s AND COALESCE(r.sign_status,'')<>'Аннулирован' AND ''' + where,
                (id, *params))
            owner = cur.fetchone()
            if not owner:
                raise HTTPException(404, 'Документ не найден в доступном объекте')
            company_id, project_id = owner
            cur.execute("SELECT to_regclass('public.project_document_reviews')")
            exists = cur.fetchone()
            if not exists or not exists[0]:
                return {'available': False, 'companyId': company_id, 'projectId': project_id, 'documentId': id, 'events': []}
            # Only resolve recorded actors, never an arbitrary assignee ID. Keep
            # the decision visible if the actor no longer belongs to the company.
            cur.execute('''SELECT r.id,r.content_version,r.actor_id,r.actor_role,r.decision,r.reason,
                       r.assignee_id,r.due_at,r.created_at,u.name
                FROM project_document_reviews r
                LEFT JOIN companies c ON c.id=r.company_id
                LEFT JOIN users u ON u.id=r.actor_id AND u.deleted_at IS NULL AND COALESCE(u.active,TRUE)
                    AND (u.platform_account_id IS NULL OR u.platform_account_id=c.platform_account_id)
                    AND (EXISTS (
                        SELECT 1 FROM user_company_roles m
                        WHERE m.user_id=u.id AND m.company_id=c.id AND COALESCE(m.active,TRUE)
                          AND (m.platform_account_id IS NULL OR m.platform_account_id=c.platform_account_id)
                    ) OR (u.company_id=c.id AND NOT EXISTS (
                        SELECT 1 FROM user_company_roles other WHERE other.user_id=u.id
                    )))
                WHERE r.company_id=%s AND r.project_id=%s AND r.document_id=%s ORDER BY r.id DESC''',
                (company_id, project_id, id))
            events = []
            for row in cur.fetchall():
                event = dict(zip(('id','contentVersion','actorId','actorRole','decision','reason',
                                  'assigneeId','dueAt','createdAt','actorName'), row))
                event['dueAt'] = str(event['dueAt']) if event['dueAt'] else ''
                event['createdAt'] = event['createdAt'].isoformat() if event['createdAt'] else ''
                events.append(event)
            return {'available': True, 'companyId': company_id, 'projectId': project_id, 'documentId': id, 'events': events}

    @app.post('/project-documents/{id}/submit')
    def submit_document(id: int, data: dict = None, _current_user: dict = Depends(authenticated), request: Request = None):
        scope = deps['record_scope']
        with scope.transaction(_current_user, request, write_roles, write=True) as (cur, actors):
            _owned_document(cur, actors[0], id, write_roles)
            return lifecycle.public_state(lifecycle.submit(cur, actors[0], id, data or {}))

    @app.post('/project-documents/{id}/review')
    def review_document(id: int, data: dict, _current_user: dict = Depends(authenticated), request: Request = None):
        scope = deps['record_scope']
        with scope.transaction(_current_user, request, tuple(lifecycle.APPROVERS), write=True) as (cur, actors):
            _owned_document(cur, actors[0], id, tuple(lifecycle.APPROVERS))
            return lifecycle.public_state(lifecycle.review(cur, actors[0], id, data or {}))

    @app.post('/project-documents/{id}/archive')
    def archive_document(id: int, data: dict = None, _current_user: dict = Depends(authenticated), request: Request = None):
        scope = deps['record_scope']
        with scope.transaction(_current_user, request, tuple(lifecycle.APPROVERS), write=True) as (cur, actors):
            _owned_document(cur, actors[0], id, tuple(lifecycle.APPROVERS))
            return lifecycle.public_state(lifecycle.archive(cur, actors[0], id, data or {}))
