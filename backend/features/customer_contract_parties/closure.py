"""Director-only closing check for signed customer statements, by immutable IDs."""
from .act_payments import installed


def customer_statement_warnings(cur, company, project):
    if not installed(cur):
        return []
    # Only certified KS-3 statements have a reserved KS-2 set. Never infer a
    # settlement from the work total, a note, a matching amount or a legacy receipt.
    from .advances import installed as advances_installed
    allocated = """COALESCE((SELECT SUM(e.amount) FROM customer_advance_entries e
        WHERE e.company_id=d.company_id AND e.project_id=d.project_id AND e.document_id=d.id
          AND e.snapshot_hash=d.party_snapshot_hash),0)""" if advances_installed(cur) else "0"
    cur.execute(f"""
        WITH statements AS (
            SELECT d.id, ROUND(d.amount::numeric, 2) - {allocated} AS total, d.party_snapshot_hash AS digest,
                   EXISTS (SELECT 1 FROM customer_ks3_items i
                           WHERE i.company_id=d.company_id AND i.project_id=d.project_id
                             AND i.ks3_id=d.id) AS reviewed
              FROM project_documents d
             WHERE d.company_id=%s AND d.project_id=%s AND d.side='customer'
               AND d.doc_type='Акт КС-3' AND d.sign_status='Подписан'
        ), balances AS (
            SELECT s.id, s.reviewed, s.total - COALESCE(SUM(ROUND(p.amount::numeric, 2)), 0) AS remaining
              FROM statements s
              LEFT JOIN customer_act_payments k ON k.company_id=%s AND k.project_id=%s
                  AND k.document_id=s.id AND k.snapshot_hash=s.digest
              LEFT JOIN project_payments p ON p.company_id=k.company_id AND p.id=k.payment_id
             GROUP BY s.id, s.reviewed, s.total
        )
        SELECT count(*) FILTER (WHERE reviewed AND remaining>0) AS unpaid,
               sum(remaining) FILTER (WHERE reviewed AND remaining>0) AS balance,
               count(*) FILTER (WHERE NOT reviewed OR remaining IS NULL OR remaining<0) AS unverified
          FROM balances
    """, (company, project, company, project))
    row = cur.fetchone()
    warnings = []
    if row["unpaid"]:
        warnings.append({"code": "customerKs", "label": "Остаток по подтверждённым КС-3",
                         "count": row["unpaid"], "amount": format(row["balance"], ".2f")})
    if row["unverified"]:
        warnings.append({"code": "customerKsReview", "label": "КС-3 требуют сверки",
                         "count": row["unverified"]})
    return warnings
