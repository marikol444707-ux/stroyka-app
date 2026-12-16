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
    # A name-only return cannot replenish the limit of one specific receipt.
    cur.execute("""SELECT COALESCE(SUM(quantity::numeric),0) AS issued
                   FROM material_transfers
                   WHERE company_id=%s AND invoice_id=%s
                     AND COALESCE(status,'Активна')<>'Аннулирована'""", (company_id, invoice_id))
    if cur.fetchone()["issued"] + quantity(line["quantity"]) > quantity(source["quantity"]):
        raise HTTPException(409, "По строке накладной недостаточно материала для выдачи")
    return True
