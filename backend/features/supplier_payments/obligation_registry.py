"""Unified supplier obligation remainder from primary invoice and journal rows.

The stored invoice paid_amount is a projection. The remainder used by lists,
payment cards and cancellations is always rebuilt from the original amount,
unreversed credits and, when the payment ledger is present, opening paid plus
journal impacts.
"""
from decimal import Decimal, InvalidOperation

from fastapi import HTTPException


TWOPLACES = Decimal('0.01')
CANCELLED_STATUSES = frozenset(('Аннулирован', 'Аннулирована'))
CASH_KINDS = frozenset(('payment', 'refund', 'credit', 'reversal'))


def money(value):
    try:
        amount = Decimal(str(value if value is not None else 0))
    except (InvalidOperation, ValueError, TypeError):
        raise HTTPException(409, 'Суммы обязательства требуют проверки')
    if not amount.is_finite():
        raise HTTPException(409, 'Суммы обязательства требуют проверки')
    return amount.quantize(TWOPLACES)


def is_cancelled(status):
    return (status or '') in CANCELLED_STATUSES


def recalculate(amount, paid, credits, *, cancelled=False):
    original = money(amount)
    paid_amount = money(paid)
    credit_amount = money(credits)
    if original < 0 or paid_amount < 0 or credit_amount < 0:
        raise HTTPException(409, 'Суммы обязательства требуют проверки')
    if credit_amount > original:
        raise HTTPException(409, 'Корректировка превышает сумму счёта')
    effective = original - credit_amount
    remaining = Decimal('0.00') if cancelled else max(Decimal('0.00'), effective - paid_amount)
    overpaid = Decimal('0.00') if cancelled else max(Decimal('0.00'), paid_amount - effective)
    return dict(
        amount=original,
        paidAmount=paid_amount,
        creditAmount=credit_amount,
        effectiveAmount=effective,
        remainingAmount=remaining,
        overpaidAmount=overpaid,
        cancelled=bool(cancelled),
    )


def cash_delta(kind, amount, original_kind=None):
    value = money(amount)
    if kind == 'credit' or (kind == 'reversal' and original_kind == 'credit'):
        return Decimal('0.00')
    if kind == 'refund' or (kind == 'reversal' and original_kind == 'payment'):
        return -value
    if kind == 'payment' or (kind == 'reversal' and original_kind == 'refund'):
        return value
    raise HTTPException(409, 'Не определено направление операции')


def independent_from_operations(amount, opening_paid, operations, extra_credits=0, *, cancelled=False):
    """Rebuild paid and credits from the immutable operation list.

    Reversed credits do not reduce the invoice. Cash uses every payment, refund
    and reversal, including a later undo of the same UUID-backed operation.
    """
    rows = list(operations or [])
    by_id = {row['id']: row for row in rows}
    reversed_ids = {row.get('reverses_id') for row in rows if row.get('kind') == 'reversal'}
    credits = money(extra_credits)
    paid = money(opening_paid)
    for row in rows:
        kind = row.get('kind')
        if kind not in CASH_KINDS:
            raise HTTPException(409, 'Неизвестная операция обязательства')
        original_kind = None
        if kind == 'reversal':
            original = by_id.get(row.get('reverses_id'))
            if not original:
                raise HTTPException(409, 'Сторно без исходной операции')
            original_kind = original.get('kind')
        paid += cash_delta(kind, row.get('amount'), original_kind)
        if kind == 'credit' and row.get('id') not in reversed_ids:
            credits += money(row.get('amount'))
    if paid < 0:
        raise HTTPException(409, 'Журнал оплат дал отрицательную оплату')
    return recalculate(amount, paid, credits, cancelled=cancelled)


def listed_fields(projection):
    return dict(
        paidAmount=float(projection['paidAmount']),
        creditAmount=float(projection['creditAmount']),
        effectiveAmount=float(projection['effectiveAmount']),
        remainingAmount=float(projection['remainingAmount']),
        overpaidAmount=float(projection['overpaidAmount']),
    )


def formatted_fields(projection):
    return dict(
        creditAmount=format(projection['creditAmount'], '.2f'),
        effectiveAmount=format(projection['effectiveAmount'], '.2f'),
        remainingAmount=format(projection['remainingAmount'], '.2f'),
        overpaidAmount=format(projection['overpaidAmount'], '.2f'),
    )


def _ledger_ready(cur):
    cur.execute("""SELECT to_regclass('public.supplier_payment_documents') IS NOT NULL
        AND to_regclass('public.supplier_payment_impacts') IS NOT NULL AS ready""")
    row = cur.fetchone()
    return bool(row['ready'] if isinstance(row, dict) else row[0])


def ledger_paid_amounts(cur, rows):
    if not rows or not _ledger_ready(cur):
        return {}
    invoice_ids = [row['id'] for row in rows]
    company_ids = list({row['company_id'] for row in rows})
    cur.execute("""SELECT d.company_id, d.document_id,
            d.opening_paid + COALESCE(SUM(i.delta), 0) AS paid
        FROM supplier_payment_documents d
        LEFT JOIN supplier_payment_impacts i
          ON i.document_record_id=d.id AND i.company_id=d.company_id
        WHERE d.document_kind='invoice'
          AND d.company_id=ANY(%s) AND d.document_id=ANY(%s)
        GROUP BY d.company_id, d.document_id, d.opening_paid""",
                (company_ids, invoice_ids))
    return {(row['company_id'], row['document_id']): money(row['paid']) for row in cur.fetchall()}


def project_invoice_rows(cur, rows):
    """Return independent remainder fields for each listed supplier invoice."""
    from . import settlements
    reductions = settlements.invoice_reductions(cur, rows)
    ledger_paid = ledger_paid_amounts(cur, rows)
    projected = {}
    for row in rows:
        key = (row['company_id'], row['id'])
        paid = ledger_paid.get(key, money(row.get('paid_amount') or 0))
        credits = reductions.get(key, Decimal('0'))
        projected[key] = recalculate(
            row.get('amount') or 0, paid, credits,
            cancelled=is_cancelled(row.get('status')),
        )
    return projected


def invoice_obligation(cur, company_id, invoice_id):
    cur.execute("""SELECT id, company_id, amount, paid_amount, status
        FROM supplier_invoices WHERE id=%s AND company_id=%s""", (invoice_id, company_id))
    row = cur.fetchone()
    if not row:
        raise HTTPException(404, 'Счёт не найден')
    return project_invoice_rows(cur, [row])[(company_id, invoice_id)]


def require_voidable(projection):
    if projection['cancelled']:
        return
    if projection['paidAmount'] > 0:
        raise HTTPException(409, 'Сначала отмените оплаты по счёту')
    if projection['creditAmount'] > 0:
        raise HTTPException(409, 'Сначала отмените корректировки по счёту')
