"""Compare an incoming 1C file with project receipts. Only confirm one selected row."""
from collections import defaultdict
from datetime import date
from decimal import Decimal
from hashlib import sha256
import json
import re
from uuid import UUID

from fastapi import HTTPException

from ..customer_contract_parties import act_payments, advances
from .receipt_reversals import payout_label


def command_id(company, external):
    # Keep the exact UTF-8 / UUIDv8 key used by the first browser importer.
    key = bytearray(sha256(f"stroyka:1c:v1:{company}:{external}".encode()).digest()[:16])
    key[6] = (key[6] & 15) | 128
    key[8] = (key[8] & 63) | 128
    return str(UUID(bytes=bytes(key)))


def _id(value):
    return type(value) is int and 0 < value <= 2147483647


def _validated(body):
    data = body.get('file')
    if (not isinstance(data, dict) or data.get('schema') != 'stroyka.payments.v1'
            or data.get('currency') != 'RUB' or not _id(data.get('companyId'))
            or not _id(data.get('projectId')) or not isinstance(body.get('projectName'), str)
            or not isinstance(data.get('payments'), list) or not 1 <= len(data['payments']) <= 500):
        raise HTTPException(422, 'Проверьте файл оплат, компанию и объект')
    seen = set()
    for i, row in enumerate(data['payments'], 1):
        if (not isinstance(row, dict) or not _id(row.get('documentId'))
                or set(row) != {'documentId', 'snapshotHash', 'date', 'amount', 'externalId'}
                or any(not isinstance(row[k], str) for k in ('date','snapshotHash','externalId','amount'))
                or not re.fullmatch('[a-f0-9]{64}', row['snapshotHash'])
                or not re.fullmatch('[a-zA-Z0-9_.-]{1,80}', row['externalId'])
                or row['externalId'] in seen
                or not re.fullmatch(r'(0|[1-9][0-9]{0,11})\.[0-9]{2}', row['amount'])
                or Decimal(row['amount']) <= 0
                or not re.fullmatch('[0-9]{4}-[0-9]{2}-[0-9]{2}', row['date'])):
            raise HTTPException(422, f'Строка {i}. Проверьте номер, дату, сумму и версию КС-3')
        try:
            date.fromisoformat(row['date'])
        except ValueError:
            raise HTTPException(422, f'Строка {i}. Некорректная дата') from None
        seen.add(row['externalId'])
    return data


def _check(cur, company, project, name, actor, rows):
    docs = sorted({row['documentId'] for row in rows})
    cur.execute("""
        SELECT d.id,d.number,d.amount,d.party_snapshot_hash,
            COALESCE((SELECT sum(p.amount) FROM customer_act_payments k
                JOIN project_payments p ON p.id=k.payment_id AND p.company_id=k.company_id
                WHERE k.company_id=d.company_id AND k.project_id=d.project_id AND k.document_id=d.id),0) paid,
            COALESCE((SELECT sum(a.amount) FROM customer_advance_entries a
                WHERE a.company_id=d.company_id AND a.project_id=d.project_id AND a.document_id=d.id),0) credit
        FROM project_documents d JOIN projects obj ON obj.id=d.project_id AND obj.company_id=d.company_id
        WHERE d.company_id=%s AND d.project_id=%s AND obj.name=%s AND NOT COALESCE(obj.archived,false)
          AND d.id=ANY(%s) AND d.side='customer' AND d.doc_type='Акт КС-3' AND d.sign_status='Подписан'
          AND d.customer_client_id=obj.client_id AND NOT EXISTS (
              SELECT 1 FROM projects other WHERE other.company_id=obj.company_id
              AND other.name=obj.name AND other.id<>obj.id)
        """, (company, project, name, docs))
    statements = {d['id']: d for d in cur.fetchall()}
    if any(r['documentId'] not in statements or
           statements[r['documentId']]['party_snapshot_hash'] != r['snapshotHash'] for r in rows):
        raise HTTPException(409, 'Нет актуальной подписанной КС-3. Обновите документы и проверьте объект')

    commands = {r['externalId']: command_id(company, r['externalId']) for r in rows}
    cur.execute("""
        SELECT k.command_id::text AS key,k.payment_id,k.project_id,k.document_id,k.snapshot_hash,
               p.amount,p.date,p.note,rev.payment_id AS reversal
        FROM customer_act_payments k
        JOIN project_payments p ON p.company_id=k.company_id AND p.id=k.payment_id
        LEFT JOIN customer_act_payments rev ON rev.company_id=k.company_id AND rev.reverses_id=k.payment_id
        WHERE k.company_id=%s AND k.command_id=ANY(%s::uuid[])
        """, (company, list(commands.values())))
    previous = {p['key']:p for p in cur.fetchall()}
    # Equal amounts alone cannot identify a payment. Return candidate numbers only, never attach them.
    cur.execute("""
        SELECT p.id,p.date,p.amount,p.note
        FROM project_payments p
        LEFT JOIN customer_act_payments k ON k.company_id=p.company_id AND k.payment_id=p.id
        WHERE p.company_id=%s AND p.project_name=%s AND COALESCE(p.work_package,'')=''
          AND p.date::text=ANY(%s) AND p.amount>0 AND (k.project_id=%s OR
              (k.payment_id IS NULL AND p.company_scope_verified))
          AND NOT EXISTS (SELECT 1 FROM customer_act_payments rev
                          WHERE rev.company_id=p.company_id AND rev.reverses_id=p.id)
          AND NOT EXISTS (SELECT 1 FROM project_payments undo
              WHERE undo.company_id=p.company_id AND undo.project_name=p.project_name
                AND COALESCE(undo.work_package,'')='' AND undo.id>p.id AND undo.company_scope_verified
                AND undo.amount=-p.amount
                AND undo.note='Сторно платежа #' || p.id::text ||
                    CASE WHEN COALESCE(p.note,'')='' THEN '' ELSE ': ' || p.note END
                AND k.payment_id IS NULL)
        ORDER BY p.id
        """, (company, name, sorted({r['date'] for r in rows}), project))
    possible = defaultdict(list)
    for p in cur.fetchall():
        if not payout_label(p['note']):
            possible[str(p['date']), Decimal(str(p['amount']))].append(p['id'])

    result = []
    for row in rows:
        doc = statements[row['documentId']]
        ext = row['externalId']
        amount = Decimal(row['amount'])
        paid, credit = Decimal(str(doc['paid'])), Decimal(str(doc['credit']))
        left = Decimal(str(doc['amount'])) - paid - credit
        item = dict(externalId=ext, paid=format(paid,'.2f'), credited=format(credit,'.2f'),
                    remaining=format(left,'.2f'), matches=[])
        old = previous.get(commands[ext])
        if old:
            if (old['project_id'] != project or old['document_id'] != doc['id']
                    or old['snapshot_hash'] != row['snapshotHash'] or str(old['date']) != row['date']
                    or Decimal(str(old['amount'])) != amount
                    or old['note'] != f"Поступление по акту КС-3 №{doc['number'] or doc['id']} · 1С · {ext}"):
                item['state'] = 'conflict'
            else:
                item.update(state='reversed' if old['reversal'] else 'posted', paymentId=old['payment_id'])
        elif paid + credit < 0 or left < amount:
            item['state'] = 'excess'
        else:
            matches = possible[row['date'], amount]
            item.update(state='review' if matches else 'ready', matches=matches[:10], matchCount=len(matches))
            evidence = [company, project, actor['id'], row, item, matches]
            item['preview'] = sha256(json.dumps(evidence,sort_keys=True).encode()).hexdigest()
        result.append(item)
    return result


def reconciliation_summary(rows):
    """Classify a preview: new rows, already posted duplicates, and errors."""
    summary = dict(new=0, posted=0, skipped=0, errors=0, confirmed=0)
    for row in rows:
        state = row.get('state')
        if state in ('ready', 'review'):
            summary['new'] += 1
        elif state == 'posted':
            summary['posted'] += 1
            summary['skipped'] += 1
            summary['confirmed'] += 1
        else:
            summary['errors'] += 1
    return summary


def exchange(cur, body, current, company_header, mode_header, resolve):
    data = _validated(body)
    company, project, rows = data['companyId'], data['projectId'], data['payments']
    if str(company) != company_header or mode_header != 'company':
        raise HTTPException(403, 'Выберите одну компанию для обмена')
    cid, actor = resolve(cur, current, body['projectName'], '', project_id=project,
                         claimed_company_id=company, x_company_id=company_header, x_company_mode=mode_header)
    if cid != company or actor.get('role') != 'бухгалтер':
        raise HTTPException(403, 'Сверку оплат из 1С проводит бухгалтер выбранной компании')
    if not act_payments.installed(cur) or not advances.installed(cur):
        raise HTTPException(409, 'Для сверки оплат требуется обновить базу')
    name = actor['resolvedProjectName']
    if body.get('action') == 'preview':
        checked = _check(cur,company,project,name,actor,rows)
        return dict(companyId=company, projectId=project, rows=checked,
                    summary=reconciliation_summary(checked), autoSync=False)
    if (body.get('action') != 'confirm' or len(rows) != 1 or body.get('confirmed') is not True
            or not isinstance(body.get('preview'),str) or len(body['preview']) != 64):
        raise HTTPException(422, 'Подтвердите одну проверенную строку')

    row = rows[0]
    ext = row['externalId']
    command = command_id(company, ext)
    # Use the same locks as the existing KS writer. Recheck after all earlier postings commit.
    cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (f"customer-ks:{company}:{command}",))
    cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (f"project-payments:{company}",))
    cur.execute("""SELECT d.id FROM project_documents d JOIN projects p
                   ON p.id=d.project_id AND p.company_id=d.company_id
                   WHERE d.id=%s AND d.project_id=%s AND d.company_id=%s FOR UPDATE OF d,p""",
                (row['documentId'], project, company))
    check = _check(cur, company, project, name, actor, rows)[0]
    if check['state'] == 'posted':
        return dict(ok=True, duplicate=True, companyId=company, customerActDocumentId=row['documentId'],
                    id=check['paymentId'])
    if check.get('preview') != body['preview']:
        raise HTTPException(409, 'Данные изменились. Повторите сверку файла')
    if check['state'] == 'review' and body.get('distinctPayment') is not True:
        raise HTTPException(409, 'Сверьте совпадения с выпиской и подтвердите отдельное поступление')
    receipt = dict(customerActDocumentId=row['documentId'], customerActSnapshotHash=row['snapshotHash'],
                   customerActPaymentKey=command)
    return act_payments.record_receipt(cur, receipt, actor, company, project, name, '',
                                       Decimal(row['amount']), row['date'], '1С · '+ext,
                                       actor.get('name') or '', from_exchange=True)
