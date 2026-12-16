"""Allocate real receipts only. A preview and its confirmation use the same locked inputs."""
from decimal import Decimal, ROUND_HALF_UP
from hashlib import sha256
import json
from uuid import UUID

from fastapi import HTTPException

from .act_payments import verified_statement
from .customer_act_storage import _contract
from .ks_collection import checked_amount


def installed(cur):
    cur.execute("SELECT to_regclass('public.customer_advance_entries') IS NOT NULL AS advances")
    return bool((cur.fetchone() or {}).get('advances'))


def credited_amount(cur, company, project, document):
    if not installed(cur):
        return Decimal(0)
    cur.execute("""SELECT COALESCE(sum(amount),0) AS applied FROM customer_advance_entries
                   WHERE company_id=%s AND project_id=%s AND document_id=%s""", (company, project, document))
    return cur.fetchone()['applied']


def guard_reversal(cur, company, payment):
    if installed(cur):
        cur.execute("""SELECT SUM(amount) AS active FROM customer_advance_entries
                       WHERE company_id=%s AND payment_id=%s""",(company,payment))
        if cur.fetchone()['active']:
            raise HTTPException(409, 'Сначала отмените зачёт аванса по КС-3. Деньги не изменены.')


def visible_entries(cur, rows):
    ids=[p['id'] for p in rows if p.get('company_id')]
    if not ids:
        return {}
    cur.execute("""SELECT e.* FROM customer_advance_entries e
                   WHERE e.payment_id=ANY(%s) AND e.reverses_id IS NULL
                     AND NOT EXISTS (SELECT 1 FROM customer_advance_entries x
                                     WHERE x.reverses_id=e.id AND x.company_id=e.company_id)
                   ORDER BY e.id""",(ids,))
    data={}
    for row in cur.fetchall():
        data.setdefault((row['company_id'],row['payment_id']),[]).append(dict(
            id=row['id'],projectId=row['project_id'],documentId=row['document_id'],
            contractId=row['contract_id'],rateBps=row['rate_bps'],amount=format(row['amount'],'.2f')))
    return data


def _hash(obj):
    return sha256(json.dumps(obj,sort_keys=True,default=str,separators=(',',':')).encode()).hexdigest()


def _payment(cur, company, name, key, package):
    # Only a company-verified receipt visible as incoming customer money.
    # Legacy names, comments or matching amounts alone never allocate a payment.
    cur.execute("""SELECT p.id,p.company_id,p.project_name,p.note,p.amount,p.date,p.added_by,p.work_package,
                    to_jsonb(p)->>'own_expense_id' AS own_expense,
                    to_jsonb(p)->>'expense_id' AS expense,
                    to_jsonb(p)->>'npd_receipt' AS performer
                  FROM project_payments p
                  WHERE p.company_id=%s AND p.company_scope_verified AND p.project_name=%s
                    AND p.id=%s AND COALESCE(p.work_package,'')=%s AND p.amount>0 FOR UPDATE""",
                (company,name,key,package))
    row=cur.fetchone()
    if not row:
        raise HTTPException(409,'Выберите поступление этой компании, объекта и пакета работ')
    label=str(row['note'] or '').strip().casefold().replace('ё','е')
    if (row['own_expense'] or row['expense'] or row['performer'] not in (None,'','false')
            or label.startswith(('оплата счета','оплата бригаде','возмещение','выплата исполнителю',
                                 'оплата исполнителю','сторно платежа #'))):
        raise HTTPException(409,'Для зачёта нужно поступление от заказчика')
    cur.execute("""SELECT EXISTS(SELECT 1 FROM customer_act_payments WHERE payment_id=%s)
                       OR EXISTS(SELECT 1 FROM project_payments p WHERE p.company_id=%s AND p.project_name=%s
                         AND COALESCE(p.work_package,'')=%s AND p.amount=%s AND p.note=%s) AS unavailable,
                   to_regclass('public.supplier_payment_operations') IS NOT NULL AS supplier,
                   to_regclass('public.tool_deduction_events') IS NOT NULL AS tools""",
                (key,company,name,package,-row['amount'],
                 f"Сторно платежа #{key}"+(': '+row['note'] if row['note'] else '')))
    flags=cur.fetchone()
    if flags['unavailable']:
        raise HTTPException(409,'Это поступление уже связано с КС или отменено')
    for flag,table in [('supplier','supplier_payment_operations'),('tools','tool_deduction_events')]:
        if flags[flag]:
            cur.execute(f'SELECT 1 FROM {table} WHERE company_id=%s AND project_payment_id=%s',(company,key))
            if cur.fetchone():
                raise HTTPException(409,'Движение связано с другой операцией')
    cur.execute("""SELECT 1 FROM project_payments WHERE id<>%s AND company_id=%s AND project_name=%s
                   AND COALESCE(work_package,'')=%s AND amount=%s AND COALESCE(note,'')=%s
                   AND date IS NOT DISTINCT FROM %s AND COALESCE(added_by,'')=%s LIMIT 1""",
                (key,company,name,package,row['amount'],row['note'] or '',row['date'],row['added_by'] or ''))
    if cur.fetchone():
        raise HTTPException(409,'Есть неразличимые поступления. Сверьте исходный платёж.')
    return row


def _validated(body):
    keys={'companyId','projectId','paymentId','documentId','contractId','rateBps'}
    allowed=keys|{'projectName','contractHash','snapshotHash','workPackage','reverseId'}
    confirm={'confirmed','preview','commandId'}
    if (set(body)-allowed-confirm or
            any(type(body.get(k)) is not int or not 0<body[k]<=2147483647 for k in keys)
            or body['rateBps']>10000 or not isinstance(body.get('projectName'),str)
            or not isinstance(body.get('workPackage',''),str) or
            ('reverseId' in body and (type(body['reverseId']) is not int or not 0<body['reverseId']<2**63))):
        raise HTTPException(422,'Проверьте данные поступления и процент зачёта по договору')
    if not set(body)&confirm:
        return None
    try:
        if body.get('confirmed') is True and isinstance(body.get('preview'),str):
            return str(UUID(str(body.get('commandId'))))
    except ValueError:
        pass
    raise HTTPException(422,'Перед подтверждением получите расчёт зачёта')


def _money(amount):
    return format(amount,'.2f')


def credit(cur, body, current, company_header, mode_header, resolve):
    command=_validated(body)
    project,key,doc_id=body['projectId'],body['paymentId'],body['documentId']
    package=body.get('workPackage','').strip()
    if str(body['companyId'])!=str(company_header) or mode_header not in ('company',None):
        raise HTTPException(403,'Выберите одну компанию для зачёта аванса')
    company,actor=resolve(cur,current,body['projectName'],package,project_id=project,
        claimed_company_id=body['companyId'],x_company_id=company_header,x_company_mode=mode_header)
    if actor.get('role') not in ('директор','бухгалтер') or company!=body['companyId']:
        raise HTTPException(403,'Зачёт доступен директору и бухгалтеру выбранной компании')
    if not installed(cur):
        raise HTTPException(409,'Сначала обновите базу для зачёта авансов')
    name=actor['resolvedProjectName']
    signature=_hash(body)
    if command:
        cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))",(f'advance:{company}:{command}',))
        cur.execute("""SELECT id,recorded_by,command_hash,amount FROM customer_advance_entries
                       WHERE company_id=%s AND command_id=%s""",(company,command))
        old=cur.fetchone()
        if old:
            if old['recorded_by']!=actor['id'] or old['command_hash']!=signature:
                raise HTTPException(409,'Этот запрос уже проведён с другими данными')
            return dict(id=old['id'],amount=_money(old['amount']),duplicate=True)
    payment=_payment(cur,company,name,key,package)
    doc=verified_statement(cur,company,project,name,doc_id,body.get('snapshotHash'))
    saved=doc['party_snapshot_json']['contractBasis']
    contract=body['contractId']
    if (doc['archived'] or saved['documentId']!=contract or saved['partySnapshotHash']!=body.get('contractHash')):
        raise HTTPException(409,'Нужен действующий объект и тот же договор, что в КС-3')
    original,snap=_contract(cur,dict(company_id=company,project_id=project,client_id=doc['client_id'],
                                     basis_contract_document_id=contract))
    source=snap['source']
    cur.execute("""SELECT id FROM file_ownership WHERE id=%s AND company_id=%s AND project_id=%s
                   AND COALESCE(deletion_status,'active')='active' AND retained_at IS NOT NULL FOR SHARE""",
                (source['fileId'],company,project))
    if (not cur.fetchone() or original['party_snapshot_hash']!=body['contractHash']
            or original['scan_url']!=source['fileUrl']):
        raise HTTPException(409,'Проверьте подписанный договор и его версию')
    fingerprint=_hash(payment)
    cur.execute("""SELECT e.* FROM customer_advance_entries e
           WHERE e.company_id=%s AND (e.payment_id=%s OR e.contract_id=%s OR e.document_id=%s)
           AND e.reverses_id IS NULL AND NOT EXISTS (
               SELECT 1 FROM customer_advance_entries x WHERE x.reverses_id=e.id)
           ORDER BY e.id""",(company,key,contract,doc_id))
    rows=cur.fetchall()
    tied=[r for r in rows if r['payment_id']==key]
    rate=body['rateBps']
    if not tied and actor['role']!='директор':
        raise HTTPException(403,'Директор должен сверить платёж и процент с подписанным договором')
    if any(r['contract_id']!=contract or r['contract_hash']!=body['contractHash']
           or r['project_id']!=project or r['rate_bps']!=rate for r in rows):
        raise HTTPException(409,'Проверьте договор, процент и ранее проведённые зачёты')
    if any(r['payment_hash']!=fingerprint for r in tied):
        raise HTTPException(409,'Поступление изменилось. Сверьте исходный платёж.')
    cur.execute("""SELECT COALESCE(SUM(p.amount),0) paid FROM customer_act_payments k
                    JOIN project_payments p ON p.id=k.payment_id AND p.company_id=k.company_id
                    WHERE k.company_id=%s AND k.project_id=%s AND k.document_id=%s""",(company,project,doc_id))
    paid=Decimal(str(cur.fetchone()['paid']))
    total=checked_amount(doc['amount'])
    available=checked_amount(payment['amount'])-sum(r['amount'] for r in tied)
    prior=sum((r['amount'] for r in rows if r['document_id']==doc_id),Decimal(0))
    cap=(total*rate/10000).quantize(Decimal('.01'),rounding=ROUND_HALF_UP)
    remaining=total-paid-prior
    reverse=body.get('reverseId')
    if reverse:
        active=next((r for r in tied if r['id']==reverse and r['document_id']==doc_id),None)
        if not active:
            raise HTTPException(409,'Зачёт уже отменён или относится к другой справке')
        value=-active['amount']
    else:
        value=min(available,cap-prior,remaining)
        if value<=0 or paid<0:
            raise HTTPException(409,'Аванс исчерпан, КС-3 оплачена или процент зачёта уже выбран')
    view=dict(amount=_money(value),before=_money(remaining),after=_money(remaining-value),
              available=_money(available),unallocated=_money(available-value),limit=_money(cap),
              contractNumber=original['number'],statementNumber=doc['number'],paymentDate=str(payment['date'] or ''),
              received=_money(payment['amount']),rateBps=rate,paymentId=key)
    # A confirm page opened before an apply/undo pair must also be refreshed.
    cur.execute("""SELECT COALESCE(max(id),0) AS version FROM customer_advance_entries
                   WHERE company_id=%s AND (payment_id=%s OR contract_id=%s)""", (company,key,contract))
    version=cur.fetchone()['version']
    token=_hash([version,actor['id'],fingerprint,view,[r['id'] for r in rows],
                 {k:v for k,v in body.items() if k not in ('preview','confirmed','commandId')}])
    if not command:
        return dict(view,preview=token)
    if body['preview']!=token:
        raise HTTPException(409,'Суммы изменились. Рассчитайте зачёт заново.')
    cur.execute("""INSERT INTO customer_advance_entries
        (company_id,project_id,payment_id,payment_hash,contract_id,contract_hash,rate_bps,
         document_id,snapshot_hash,amount,reverses_id,command_id,command_hash,recorded_by)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
        (company,project,key,fingerprint,contract,body['contractHash'],rate,doc_id,
         body['snapshotHash'],value,reverse,command,signature,actor['id']))
    return dict(view,id=cur.fetchone()['id'])
