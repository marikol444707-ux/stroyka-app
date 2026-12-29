"""Supplier reliability from this company's dated, received deliveries."""
from decimal import Decimal, ROUND_HALF_UP


# The delivery, quote and request must all belong to the same company.
# The delivery date promised in the quote runs from its selection. A delivery
# without a selection before shipment/receipt cannot establish a deadline.
DELIVERY_HISTORY_SQL = """
    SELECT history.supplier_id, COUNT(*) AS sample_size,
           COUNT(*) FILTER (WHERE history.on_time) AS on_time_count,
           COUNT(*) FILTER (WHERE history.has_claim) AS claim_count,
           COUNT(*) FILTER (WHERE history.on_time AND NOT history.has_claim) AS successful_count
    FROM (
        SELECT d.supplier_id,
               d.received_at::date <= choice.chosen_at::date + o.delivery_days AS on_time,
               EXISTS (
                   SELECT 1 FROM supply_claims c
                   WHERE c.delivery_id=d.id AND c.offer_id=d.offer_id
                     AND c.request_id=d.request_id AND c.supplier_id=d.supplier_id
                     AND c.project=d.project
                     AND COALESCE(c.work_package,'')=COALESCE(d.work_package,'')
               ) AS has_claim
        FROM supply_deliveries d
        JOIN supplier_offers o ON o.id=d.offer_id AND o.company_id=d.company_id
                              AND o.supplier_id=d.supplier_id AND o.request_id=d.request_id
        JOIN supply_requests r ON r.id=d.request_id AND r.company_id=d.company_id
                              AND r.project=d.project
        JOIN LATERAL (
            SELECT MAX(e.created_at) AS chosen_at FROM supplier_offer_events e
            WHERE e.offer_id=o.id AND e.event_type='selected'
              AND e.created_at <= LEAST(COALESCE(d.shipped_at, d.received_at), d.received_at)
        ) choice ON choice.chosen_at IS NOT NULL
        WHERE d.company_id=%s AND d.supplier_id=ANY(%s)
          AND d.received_at IS NOT NULL AND o.delivery_days>=0
    ) history
    GROUP BY history.supplier_id
"""


def load_supplier_reliability(cursor, company_id, supplier_ids):
    ids = sorted({supplier_id for supplier_id in supplier_ids if supplier_id is not None})
    if not ids:
        return {}
    cursor.execute(DELIVERY_HISTORY_SQL, (company_id, ids))
    reliability = {}
    for row in cursor.fetchall():
        sample_size = row["sample_size"]
        score = (Decimal(5) * row["successful_count"] / sample_size).quantize(
            Decimal("0.1"), rounding=ROUND_HALF_UP,
        )
        reliability[row["supplier_id"]] = {
            "score": float(score),
            "sampleSize": sample_size,
            "onTimeCount": row["on_time_count"],
            "withClaimsCount": row["claim_count"],
        }
    return reliability
