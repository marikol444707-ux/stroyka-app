"""Tax amount adapter for authorized, locked, invoice-owned receipt transactions."""
import os
from decimal import Decimal, ROUND_HALF_UP
from fastapi import HTTPException
from .receipt_tax import receipt_tax_slice


def require_vat_schema(cur):
    cur.execute("SELECT to_regclass('supplier_vat_guard_versions') IS NOT NULL AS ready")
    if not cur.fetchone()['ready']:
        raise HTTPException(503,'Не установлена схема НДС по строкам поступления')


def receipt_vat(cur, delivery, quantity, *, legacy_invoice_id=None):
    """Return None for legacy/no-tax receipts; never infer tax or a payer."""
    if os.getenv('SUPPLIER_PARTIAL_RECEIPTS_ENABLED')!='1':
        return None
    invoice_id=delivery.get('source_supplier_invoice_id')
    if not invoice_id:
        return None
    cur.execute('''SELECT i.vat_amount, EXISTS(SELECT 1 FROM supplier_invoice_line_specs s
        WHERE s.invoice_id=i.id AND s.company_id=i.company_id) AS has_spec, EXISTS(SELECT 1 FROM supplier_invoice_line_specs s
        WHERE s.invoice_id=i.id AND s.company_id=i.company_id AND s.source_payload->>'vatIncluded'='true') AS declared_tax
        FROM supplier_invoices i WHERE i.id=%s AND i.company_id=%s''',
                (invoice_id,delivery['company_id']))
    invoice=cur.fetchone()
    if not invoice or (not invoice['vat_amount'] and not invoice['declared_tax']):
        return None
    if not invoice['has_spec'] and legacy_invoice_id == invoice_id and delivery.get('offer_id'):
        # Only the verified legacy link may continue to whole_invoice_tax (#929).
        # That path still rejects an unverified multi-line split.
        return None
    if os.getenv('SUPPLIER_VAT_RECEIPTS_ENABLED')!='1':
        raise HTTPException(409,'Приёмка с НДС по строкам пока отключена')
    require_vat_schema(cur)
    cur.execute('SELECT supplier_allocation_lock(%s)',(delivery['company_id'],))
    cur.execute('''SELECT l.id,l.amount,l.vat_amount,l.unit_price FROM supplier_invoice_lines l
        JOIN supplier_invoice_line_specs s ON s.id=l.spec_id AND s.company_id=l.company_id
        JOIN supplier_payment_documents d ON d.document_kind='invoice' AND d.document_id=s.invoice_id AND d.company_id=s.company_id
        WHERE s.invoice_id=%s AND s.company_id=%s AND l.material_name=%s AND l.unit=%s
          AND l.work_package=%s AND l.unit_price=%s FOR UPDATE OF l''',
        (invoice_id,delivery['company_id'],delivery['material_name'],delivery['unit'],
         delivery.get('work_package') or '',delivery['price_per_unit']))
    lines=cur.fetchall()
    if len(lines)!=1:
        raise HTTPException(409,'Для приёмки НДС нужна подтверждённая строка нового счёта')
    line=lines[0]
    cur.execute('''SELECT COALESCE(sum(amount),0) AS amount, COALESCE(sum(vat_amount),0) AS vat
                   FROM supplier_receipt_line_proofs WHERE invoice_line_id=%s AND company_id=%s''',
                (line['id'], delivery['company_id']))
    history = cur.fetchone()
    previous = history['amount']
    # Never charge another line for a discrepancy in this line's prior receipts.
    if line['amount'] <= 0 or history['vat'] != (previous * line['vat_amount'] / line['amount']).quantize(
            Decimal('0.01'), rounding=ROUND_HALF_UP):
        raise HTTPException(409, 'Сверьте ранее принятый НДС по этой строке счёта')
    if delivery.get('quality_status') in ('Брак','Несоответствие'):
        previous=Decimal(0)
    try:
        return receipt_tax_slice(line_amount=line['amount'],line_vat_amount=line['vat_amount'],
            previous_amount=previous,received_amount=Decimal(str(quantity))*line['unit_price'])
    except ValueError:
        raise HTTPException(409,'НДС и сумма поступления не соответствуют строке счёта') from None


def whole_invoice_tax(cur, company_id, invoice_id, delivery, gross):
    """Only copy a whole document tax once. Never apportion across unverified lines."""
    cur.execute("""SELECT i.amount, i.vat_amount, i.warehouse_invoice_id, o.vat_included
                   FROM supplier_invoices i JOIN supplier_offers o
                     ON o.id=i.offer_id AND o.company_id=i.company_id AND o.supplier_id=i.supplier_id
                   WHERE i.company_id=%s AND i.id=%s AND i.offer_id=%s
                     AND i.request_id=%s AND i.supplier_id=%s
                     AND i.status NOT IN ('Черновик','Аннулирован') FOR UPDATE OF i""",
                (company_id, invoice_id, delivery['offer_id'], delivery.get('request_id'), delivery.get('supplier_id')))
    row = cur.fetchone()
    if not row:
        raise HTTPException(409, 'Сверьте поставщика, компанию, КП и счёт поставки')
    amount, tax, previous, included = (row[key] for key in
        ('amount','vat_amount','warehouse_invoice_id','vat_included')) if isinstance(row,dict) else row
    tax = Decimal(str(tax or 0))
    if not previous and (not tax or gross == Decimal(str(amount))):
        cur.execute('''SELECT 1 FROM warehouse_invoices w JOIN supply_deliveries d
                       ON d.id=w.supply_delivery_id AND d.company_id=w.company_id
                       WHERE d.company_id=%s AND d.offer_id=%s AND w.selected_action='supply_receipt_partial'
                       LIMIT 1''', (company_id, delivery['offer_id']))
        if cur.fetchone():
            raise HTTPException(409, 'По счёту уже были частичные поступления. Сверьте остаток и НДС.')
    if not tax:
        return ('НДС 0 ₽ по счёту' if included else 'Без НДС', gross, tax)
    if not previous and included is True and 0 < gross < Decimal(str(amount)):
        from .legacy_receipt_tax import partial_tax
        return partial_tax(cur, company_id, invoice_id, delivery, gross, Decimal(str(amount)), tax)
    if previous or Decimal(str(amount)) != gross or not 0 < tax <= gross or included is False:
        raise HTTPException(409, 'Требуется сверка НДС по строкам. Нельзя перенести налог всего счёта на часть поставки.')
    return 'НДС по счёту', gross - tax, tax
