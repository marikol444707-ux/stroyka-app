"""Partial legacy receipts for a verified single-position offer, under invoice lock."""
import json
from decimal import Decimal, DecimalException

from fastapi import HTTPException

from ..supplier_offers.shipments import line_key
from .receipt_tax import receipt_tax_slice

PARTIAL_ACTION = 'supply_receipt_partial'
PARTIAL_LABEL = 'НДС по части счёта'


def _check(ok):
    if not ok:
        raise ValueError()


def _rows(raw):
    if isinstance(raw, str):
        raw = json.loads(raw, parse_float=Decimal)
    _check(isinstance(raw, list) and len(raw) == 1 and isinstance(raw[0], dict))
    return raw[0]


def _amount(value):
    value = Decimal(str(value))
    _check(value.is_finite() and 0 < value < Decimal('1e12'))
    return value


def partial_tax(cur, company_id, invoice_id, delivery, gross, total, tax):
    """The legacy invoice has a tax total but no breakdown across materials."""
    cur.execute("""SELECT o.total_price, o.items_kp_json, r.material_name, r.quantity,
                   r.unit, r.work_package, COALESCE(to_jsonb(o)->>'awarded_items_json',r.items_json) AS items_json
              FROM supplier_offers o JOIN supply_requests r
                ON r.id=o.request_id AND r.company_id=o.company_id
             WHERE o.company_id=%s AND o.id=%s AND o.request_id=%s AND o.supplier_id=%s
               AND o.status='Утверждено' AND r.project=%s
               AND NOT EXISTS (SELECT 1 FROM supplier_invoices i WHERE i.company_id=o.company_id
                 AND i.offer_id=o.id AND i.id<>%s AND i.status NOT IN ('Черновик','Аннулирован'))
             FOR SHARE OF o,r""",
                (company_id, delivery['offer_id'], delivery['request_id'], delivery['supplier_id'],
                 delivery['project'], invoice_id))
    offer = cur.fetchone()
    try:
        _check(offer and _amount(offer['total_price']) == total)
        raw = offer['items_json']
        request = offer if raw in (None, '', '[]', []) else _rows(raw)
        quote = _rows(offer['items_kp_json'])
        key = line_key(delivery)
        _check(key[0] and key[1] and line_key(dict(request,
            workPackage=request.get('workPackage') or request.get('work_package') or offer['work_package'],
            unit=request.get('unit') or offer['unit'])) == line_key(quote) == key)
        quantity = _amount(delivery['planned_quantity'])
        price = _amount(delivery['price_per_unit'])
        _check(quantity == _amount(request['quantity']) == _amount(quote['quantity']))
        _check(price == _amount(quote['pricePerUnit']) and quantity * price == total)
        if 'totalPrice' in quote:
            _check(_amount(quote['totalPrice']) == total)
        _check(delivery.get('quality_status') not in ('Брак', 'Несоответствие'))
        received = _amount(delivery['received_quantity'])
        _check(received <= _amount(delivery['shipped_quantity']) <= quantity and received * price == gross)
        _check(delivery.get('source_supplier_invoice_id') in (None, invoice_id))

        # A missing receipt must never be treated as zero tax already consumed.
        cur.execute("""SELECT d.id, d.supplier_id, d.request_id, d.material_name, d.unit, d.work_package,
                       d.price_per_unit, d.received_quantity, w.selected_action, w.items,
                       w.total_with_vat, w.total_vat, w.total_base, w.status AS receipt_status,
                       w.supplier_id AS receipt_supplier, w.supply_request_id, w.project AS receipt_project
                  FROM supply_deliveries d LEFT JOIN warehouse_invoices w
                    ON w.supply_delivery_id=d.id AND w.company_id=d.company_id
                 WHERE d.company_id=%s AND d.offer_id=%s AND d.id<>%s
                   AND (d.received_at IS NOT NULL OR d.status IN ('Принято','Проблема'))
                   AND d.received_quantity>0 AND COALESCE(d.quality_status,'') NOT IN ('Брак','Несоответствие')
                 ORDER BY w.id""", (company_id, delivery['offer_id'], delivery['id']))
        before = Decimal(0)
        seen = set()
        for row in cur.fetchall():
            _check(row['id'] not in seen and row['selected_action'] == PARTIAL_ACTION
                   and row['receipt_status'] == 'Принята' and row['supplier_id'] == delivery['supplier_id']
                   and row['request_id'] == delivery['request_id'] and line_key(row) == key
                   and row['receipt_project'] == delivery['project'] and row['receipt_supplier'] == delivery['supplier_id']
                   and row['supply_request_id'] == delivery['request_id'])
            seen.add(row['id'])
            item = _rows(row['items'])
            _check(item['receiptSupplierInvoiceId'] == invoice_id and item['deliveryId'] == row['id'])
            amount = _amount(row['total_with_vat'])
            _check(_amount(row['price_per_unit']) == price and _amount(row['received_quantity']) * price == amount)
            expected = receipt_tax_slice(line_amount=total, line_vat_amount=tax,
                                         previous_amount=before, received_amount=amount)
            _check(Decimal(str(row['total_vat'])) == Decimal(expected['vatAmount'])
                   and Decimal(str(row['total_base'])) == Decimal(expected['baseAmount']))
            before += amount
        result = receipt_tax_slice(line_amount=total, line_vat_amount=tax,
                                   previous_amount=before, received_amount=gross)
        return PARTIAL_LABEL, Decimal(result['baseAmount']), Decimal(result['vatAmount'])
    except (ValueError, KeyError, TypeError, DecimalException, RecursionError):
        raise HTTPException(409, 'Требуется сверка НДС по строкам. Проверьте КП, счёт и предыдущие приёмки.') from None
