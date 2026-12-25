"""Cash and liability are separate. The original invoice amount never changes."""
import os
from decimal import Decimal

from fastapi import HTTPException


def available(cur):
    cur.execute("SELECT to_regprocedure('supplier_invoice_credits(integer,integer)') IS NOT NULL AS ready")
    return cur.fetchone()['ready']


def main_reductions(cur, invoice_ids, company_ids):
    # Standalone receipts and their reciprocal invoices cannot be treated as
    # project-only payment roots. Only confirmed main-warehouse credits count.
    cur.execute("SELECT to_regclass('supplier_main_return_credits') IS NOT NULL AS ready")
    if not cur.fetchone()['ready']:
        return {}
    cur.execute("""SELECT t.company_id,t.supplier_invoice_id,sum(t.amount) AS amount
        FROM supplier_main_goods_returns t JOIN supplier_main_return_credits c
         ON c.return_id=t.id AND c.company_id=t.company_id AND c.supplier_invoice_id=t.supplier_invoice_id
        WHERE t.company_id=ANY(%s) AND t.supplier_invoice_id=ANY(%s)
        GROUP BY t.company_id,t.supplier_invoice_id""", (company_ids,invoice_ids))
    return {(t['company_id'],t['supplier_invoice_id']):t['amount'] for t in cur.fetchall()}


def credits(cur, company_id, invoice_id):
    if not available(cur):
        return Decimal(0)
    cur.execute('SELECT supplier_invoice_credits(%s,%s) AS amount',(company_id,invoice_id))
    return cur.fetchone()['amount'] + main_reductions(cur, [invoice_id], [company_id]).get((company_id,invoice_id), Decimal(0))


def cash_amount(kind, amount, original_kind=None):
    if kind=='credit' or (kind=='reversal' and original_kind=='credit'):
        return Decimal(0)
    if kind=='refund' or (kind=='reversal' and original_kind=='payment'):
        return -amount
    if kind=='payment' or (kind=='reversal' and original_kind=='refund'):
        return amount
    raise HTTPException(409,'Не определено направление операции')


def prepare(cur, documents, command, original, amount):
    extended=command['kind'] in ('refund','credit') or (original and original['kind'] in ('refund','credit'))
    if extended:
        if os.getenv('SUPPLIER_SETTLEMENTS_ENABLED')!='1':
            raise HTTPException(409,'Возвраты денег и корректировки пока отключены')
        if not available(cur):
            raise HTTPException(503,'Не установлена схема возвратов и корректировок')
        if len(documents)!=1 or documents[0]['kind']!='invoice':
            raise HTTPException(409,'Операция поддерживается только по самостоятельному счёту')
        cur.execute("SELECT id FROM supplier_payment_documents WHERE company_id=%s AND document_kind='invoice' AND document_id=%s",
                    (documents[0]['companyId'],documents[0]['id']))
        root=cur.fetchone()
        if not root:
            raise HTTPException(409,'Сначала зарегистрируйте счёт в журнале оплат')
        cur.execute('SELECT supplier_allocation_root(%s,%s)',(root['id'],documents[0]['companyId']))
    effective={}
    for doc in documents:
        reduction=credits(cur,doc['companyId'],doc['id']) if doc['kind']=='invoice' else Decimal(0)
        if command['kind']=='credit':
            reduction+=amount
        elif original and original['kind']=='credit':
            reduction-=amount
        if not 0<=reduction<=doc['amount']:
            raise HTTPException(409,'Корректировка превышает оставшуюся сумму счёта')
        effective[(doc['kind'],doc['id'])]=doc['amount']-reduction
    return effective


def projection(cur, doc, *, cancelled=False):
    from .obligation_registry import formatted_fields, recalculate
    reduction=credits(cur,doc['companyId'],doc['id']) if doc['kind']=='invoice' else Decimal(0)
    projected=recalculate(doc['amount'], doc['paidAmount'], reduction, cancelled=cancelled)
    return dict(**formatted_fields(projected),
                settlementsEnabled=os.getenv('SUPPLIER_SETTLEMENTS_ENABLED')=='1' and doc['kind']=='invoice' and available(cur))


def invoice_reductions(cur, rows):
    if not rows or not available(cur):
        return {}
    company_ids = list({row['company_id'] for row in rows})
    cur.execute('''SELECT company_id,document_id,sum(amount) AS amount FROM supplier_payment_operations o
        WHERE company_id=ANY(%s) AND document_kind='invoice' AND document_id=ANY(%s) AND kind='credit'
          AND NOT EXISTS(SELECT 1 FROM supplier_payment_operations r
                         WHERE r.company_id=o.company_id AND r.reverses_id=o.id)
        GROUP BY company_id,document_id''',(company_ids, [row['id'] for row in rows]))
    reductions = {(row['company_id'],row['document_id']):row['amount'] for row in cur.fetchall()}
    for key, amount in main_reductions(cur,[row['id'] for row in rows],company_ids).items():
        reductions[key] = reductions.get(key, Decimal(0)) + amount
    return reductions


def invoice_fields(row, reductions, paid=None):
    from .obligation_registry import is_cancelled, listed_fields, recalculate
    reduction=reductions.get((row['company_id'],row['id']), Decimal(0))
    paid_amount = paid if paid is not None else (row['paid_amount'] or Decimal(0))
    return listed_fields(recalculate(
        row['amount'], paid_amount, reduction, cancelled=is_cancelled(row.get('status'))))
