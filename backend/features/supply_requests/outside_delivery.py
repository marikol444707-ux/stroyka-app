"""Recognize a director's exact off-estimate order in the physical stock chain."""
import json
from decimal import Decimal

from fastapi import HTTPException

from ..supplier_offers.shipments import line_key, quantity


def _lines(raw):
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except ValueError:
            return []
    return raw if isinstance(raw, list) and all(isinstance(row, dict) for row in raw) else []


def _approved_amount(raw, key):
    # This marker is stripped on creation, set by check_lines and kept when
    # estimateControl is recomputed. A later change of estimate is not approval.
    matches = [line for line in _lines(raw) if line_key(line) == key]
    if not matches or any(line.get("outsideEstimate") is not True for line in matches):
        return Decimal(0)
    return sum((quantity(line.get("quantity")) for line in matches), Decimal(0))


def apply_receipt_decision(cur, delivery, item):
    """Only for the generated single-line invoice, after recording the actual quantity."""
    control = item.get("estimateControl") or {}
    if control.get("status") != "no_estimate_material":
        return False
    key = line_key(delivery)
    if not all(key) or line_key(item) != key or not delivery.get("company_id"):
        return False
    # The two legacy timestamps alone are set by several roles. Require the
    # matching company audit event of the actual decision, plus the chosen offer.
    cur.execute("""
        SELECT r.items_json, r.project_id
          FROM supply_requests r
          JOIN projects p ON p.company_id=r.company_id AND p.id=r.project_id AND p.name=r.project
          JOIN supplier_offers o ON o.company_id=r.company_id AND o.request_id=r.id
         WHERE r.company_id=%s AND r.id=%s AND r.project=%s
           AND r.status IN ('В пути','Частично поставлено','Проблема поставки')
           AND o.id=%s AND o.supplier_id=%s AND o.status='Утверждено'
           AND r.director_approved_at IS NOT NULL AND EXISTS (
               SELECT 1 FROM audit_log a
                WHERE a.company_id=r.company_id AND a.owner_scope='company'
                  AND a.entity_type='supply_request' AND a.entity_id=r.id
                  AND a.user_id=r.prorab_id AND a.user_role='директор'
                  AND a.action='approve_director')
         FOR SHARE OF r,o
    """, (delivery["company_id"], delivery.get("request_id"), delivery.get("project"),
          delivery.get("offer_id"), delivery.get("supplier_id")))
    order = cur.fetchone()
    if not order or delivery.get("project_id") not in (None, order["project_id"]):
        return False
    approved = _approved_amount(order["items_json"], key)
    current = quantity(item.get("quantity"))
    if not 0 < current <= approved:
        return False
    # Include this batch exactly once. Use all suppliers of this request.
    cur.execute("""
        SELECT id, material_name, unit, work_package, received_quantity
          FROM supply_deliveries
         WHERE company_id=%s AND request_id=%s AND received_at IS NOT NULL
           AND status IN ('Принято','Проблема')
    """, (delivery["company_id"], delivery["request_id"]))
    received = {row["id"]: quantity(row["received_quantity"]) for row in cur.fetchall()
                if line_key(row) == key}
    if received.get(delivery["id"]) != current or sum(received.values()) > approved:
        return False
    item["outsideEstimate"] = True
    control["receiptLockedByRequest"] = delivery["request_id"]
    control["outsideProjectId"] = order["project_id"]
    control["controlLabel"] = "Вне сметы по решению директора"
    return True


def allow_invoice_issue(cur, *, company_id, project_id, invoice_id, line_index, line):
    """Require the actual receipt. Never use a client-supplied override or a name-only match."""
    if not invoice_id or line_index != 0 or (line.get("estimateControl") or {}).get("status") != "no_estimate_material":
        return False
    cur.execute("""
        SELECT w.items, d.id, d.request_id, d.material_name, d.work_package, d.unit, d.received_quantity
          FROM warehouse_invoices w
          JOIN supply_deliveries d ON d.id=w.supply_delivery_id AND d.company_id=w.company_id
              AND d.request_id=w.supply_request_id AND d.project=w.project
          JOIN supply_requests r ON r.company_id=d.company_id AND r.id=d.request_id
              AND r.project=d.project AND r.project_id=%s
         WHERE w.id=%s AND w.company_id=%s AND w.status='Принята'
           AND (to_jsonb(w)->>'project_id' IS NULL OR to_jsonb(w)->>'project_id'=r.project_id::text)
           AND (to_jsonb(d)->>'project_id' IS NULL OR to_jsonb(d)->>'project_id'=r.project_id::text)
           AND w.source_type='supply_delivery' AND w.source_id::text=d.id::text
           AND d.received_at IS NOT NULL AND d.status IN ('Принято','Проблема')
           AND d.quality_status NOT IN ('Брак','Несоответствие')
           AND r.status IN ('В пути','Частично поставлено','Проблема поставки','Поставлено')
         FOR UPDATE OF w
    """, (project_id, invoice_id, company_id))
    receipt = cur.fetchone()
    if not receipt or line_key(receipt) != line_key(line):
        return False
    rows = _lines(receipt["items"])
    if len(rows) != 1:
        return False
    source = rows[0]
    control = source.get("estimateControl") or {}
    if (source.get("outsideEstimate") is not True or line_key(source) != line_key(line)
            or source.get("deliveryId") != receipt["id"]
            or control.get("receiptLockedByRequest") != receipt["request_id"]
            or control.get("outsideProjectId") != project_id
            or quantity(source.get("quantity")) != quantity(receipt["received_quantity"])):
        return False
    # Only the server-linked returns of this receipt can restore its limit.
    cur.execute("""SELECT COALESCE(SUM(t.quantity::numeric),0) -
                   (SELECT COALESCE(SUM(h.quantity::numeric),0) FROM warehouse_history h
                     WHERE h.company_id=%s AND to_jsonb(h)->>'project_id'=%s
                       AND h.source_type='material_return_user' AND h.type='возврат от мастера'
                       AND h.source_invoice_id=%s AND h.source_invoice_line_index=0
                       AND h.material=%s AND h.unit=%s AND h.work_package=%s) AS issued
                   FROM material_transfers t
                   WHERE t.company_id=%s AND t.invoice_id=%s
                     AND COALESCE(t.status,'Активна')<>'Аннулирована'""",
                (company_id, str(project_id), invoice_id, line["materialName"],
                 line["unit"], line["workPackage"], company_id, invoice_id))
    issued = cur.fetchone()["issued"]
    if issued < 0 or issued + quantity(line["quantity"]) > quantity(source["quantity"]):
        raise HTTPException(409, "По строке накладной недостаточно материала для выдачи")
    return True


def _issues(cur, *, company_id, project_id, project, person_id, name, unit, package, issued):
    """Do not assign name-only, unsigned, unrelated or alias balances to a receipt."""
    if not issued or not person_id or not project_id:
        return []
    cur.execute("""
        SELECT t.invoice_id, t.invoice_line_index, SUM(t.quantity::numeric) AS total
          FROM material_transfers t
         WHERE t.company_id=%s AND t.project_id=%s AND t.project_name=%s AND t.to_user_id=%s
           AND t.material_name=%s AND t.unit=%s AND t.work_package=%s AND t.signed=TRUE
           AND COALESCE(t.status,'Активна')<>'Аннулирована'
         GROUP BY t.invoice_id,t.invoice_line_index ORDER BY t.invoice_id
    """, (company_id, project_id, project, person_id, name, unit, package))
    rows = cur.fetchall()
    if (any(not r["invoice_id"] or r["invoice_line_index"] != 0 or r["total"] <= 0 for r in rows)
            or abs(Decimal(str(issued)) - sum(r["total"] for r in rows)) > Decimal("1e-10")):
        return []
    return rows


def _receipt(cur, row, *, company_id, project_id, project, person_id, name, unit, package, issued):
    cur.execute("""
        SELECT w.items, w.supply_request_id, w.supply_delivery_id, w.number, w.date, w.supplier_name
          FROM warehouse_invoices w WHERE w.company_id=%s AND w.id=%s
           AND w.project=%s AND to_jsonb(w)->>'project_id'=%s AND w.status='Принята'
           AND w.warehouse_target='object'
           AND w.source_type='supply_delivery' AND w.source_id::text=w.supply_delivery_id::text
    """, (company_id, row["invoice_id"], project, str(project_id)))
    invoice = cur.fetchone()
    lines = _lines(invoice["items"]) if invoice else []
    if (len(lines) != 1 or not invoice["supply_request_id"] or not invoice["supply_delivery_id"]
            or lines[0].get("deliveryId") != invoice["supply_delivery_id"]
            or line_key(lines[0]) != line_key(dict(name=name, unit=unit, workPackage=package))):
        return None
    if lines[0].get("outsideEstimate") is True:
        facts = lines[0].get("estimateControl") or {}
        if (facts.get("outsideProjectId") != project_id
                or facts.get("receiptLockedByRequest") != invoice["supply_request_id"]):
            return None
    else:
        # A signed issue from a normal order can restore its exact source only if
        # the payment ledger independently proves this receipt and invoice line.
        cur.execute("SELECT to_regclass('supplier_receipt_line_proofs') IS NOT NULL AS ready")
        if not cur.fetchone()["ready"]:
            return None
        cur.execute("""SELECT 1 FROM supplier_payment_receipt_relations r
            JOIN supply_deliveries d ON d.id=r.source_delivery_id AND d.company_id=r.company_id
            JOIN supplier_receipt_line_proofs pr ON pr.company_id=r.company_id AND pr.receipt_relation_id=r.id
            JOIN supplier_invoice_lines l ON l.id=pr.invoice_line_id AND l.company_id=r.company_id
            JOIN supplier_invoice_line_specs s ON s.id=l.spec_id AND s.company_id=l.company_id
                AND s.invoice_id=d.source_supplier_invoice_id
            WHERE r.company_id=%s AND r.warehouse_invoice_id=%s AND r.source_delivery_id=%s
              AND d.request_id=%s AND d.project_id=%s AND d.project=%s
              AND d.status='Принято' AND d.quality_status='Принято'
              AND l.material_name=%s AND l.unit=%s AND l.work_package=%s
              AND pr.quantity=d.received_quantity::numeric AND pr.amount=r.amount""",
            (company_id, row["invoice_id"], invoice["supply_delivery_id"], invoice["supply_request_id"],
             project_id, project, name, unit, package))
        if not cur.fetchone():
            return None
    return invoice


def return_source(cur, **scope):
    """Older clients can restore a limit only when every signed issue has one source."""
    rows = _issues(cur, **scope)
    if len(rows) == 1 and _receipt(cur, rows[0], **scope):
        return rows[0]["invoice_id"]
    return None


def return_options(cur, *, available, **scope):
    """Per-person ceilings. The combined return must also fit the personal balance."""
    rows = _issues(cur, **scope)
    if not rows:
        return []
    cur.execute("""SELECT source_invoice_id AS invoice_id, SUM(quantity::numeric) AS restored
        FROM warehouse_history
        WHERE company_id=%(company_id)s AND to_jsonb(warehouse_history)->>'project_id'=%(project_id)s::text
          AND source_type='material_return_user' AND source_id=%(person_id)s
          AND type='возврат от мастера' AND source_invoice_line_index=0
          AND material=%(name)s AND unit=%(unit)s AND work_package=%(package)s
        GROUP BY source_invoice_id""", scope)
    restored = {r["invoice_id"]: r["restored"] for r in cur.fetchall()}
    # Only explicitly assigned consumption can reduce a particular source.
    # Original entries and signed correction deltas share one immutable identity.
    cur.execute("SELECT to_regclass('work_material_entries') IS NOT NULL AS ready")
    consumed = {}
    if cur.fetchone()["ready"]:
        cur.execute("""SELECT e.identity_snapshot->'receipt'->>'invoiceId' AS invoice_id,
                              SUM(e.quantity) AS used
            FROM work_material_entries e JOIN work_material_accounts a
              ON a.company_id=e.company_id AND a.journal_id=e.journal_id
            WHERE a.company_id=%(company_id)s AND a.project_id=%(project_id)s AND a.actor_id=%(person_id)s
              AND e.source='personal' AND e.identity_snapshot ? 'receipt'
              AND e.material_name=%(name)s AND e.unit=%(unit)s AND e.work_package=%(package)s
            GROUP BY e.identity_snapshot->'receipt'->>'invoiceId'""", scope)
        consumed = {r["invoice_id"]: r["used"] for r in cur.fetchall()}
    options = []
    for row in rows:
        receipt = _receipt(cur, row, **scope)
        if not receipt:
            return []
        previous = restored.get(row["invoice_id"], Decimal(0))
        spent = consumed.get(str(row["invoice_id"]), Decimal(0))
        if previous < 0 or spent < 0 or previous + spent > row["total"]:
            raise HTTPException(409, "Требуется сверка возвратов по накладной")
        left = min(row["total"] - previous - spent, Decimal(str(available)))
        if left > 0:
            options.append(dict(invoiceId=row["invoice_id"], number=receipt["number"],
                                date=str(receipt["date"] or ""), supplier=receipt["supplier_name"],
                                available=str(left), returned=str(previous)))
    return options


def selected_returns(data, options, total):
    return checked_parts(data["returnSources"], data.get("confirmed"), options, total)


def checked_parts(rows, confirmed, options, total):
    """Validate every split before any stock write, including a stale or repeated submission."""
    from decimal import InvalidOperation
    if not isinstance(rows, list) or not rows or confirmed is not True:
        raise HTTPException(400, "Подтвердите количество по выбранным накладным")
    remaining = {option["invoiceId"]: option for option in options}
    result = []
    for row in rows:
        if not isinstance(row, dict) or type(row.get("invoiceId")) is not int:
            raise HTTPException(400, "Укажите накладную")
        option = remaining.pop(row["invoiceId"], None)
        if not option or row.get("expectedReturned") != option["returned"]:
            raise HTTPException(409, "Партия недоступна или уже изменена. Обновите остаток")
        try:
            amount = Decimal(str(row.get("quantity")))
            if not amount.is_finite() or amount <= 0 or amount != amount.quantize(Decimal("0.000001")):
                raise ValueError()
        except (InvalidOperation, ValueError):
            raise HTTPException(400, "Проверьте количество по накладной") from None
        if amount > Decimal(option["available"]):
            raise HTTPException(409, "Превышен личный остаток по выбранной накладной")
        result.append((row["invoiceId"], amount))
    if sum(qty for _, qty in result) != Decimal(str(total)):
        raise HTTPException(400, "Количество по накладным не совпадает с итогом")
    return result
