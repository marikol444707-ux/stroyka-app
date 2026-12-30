"""Display-only supplier identity for already visible receipts without a supplier."""

_HISTORY_ROLES = {'директор', 'зам_директора', 'бухгалтер', 'снабженец', 'кладовщик', 'прораб'}

# Only stored document links qualify. The supplier invoice list may infer a
# warehouseInvoiceId from the request or delivery, neither of which is proof.
HISTORY_SQL = """
    SELECT w.id, w.company_id, si.id, si.supplier_id, si.work_package,
           (COALESCE(si.project_name, '') = ''
            OR si.project_name = COALESCE(NULLIF(w.project, ''), w.location)) AS in_project
      FROM unnest(%s::bigint[], %s::bigint[]) AS link(receipt_id, settlement_id)
      JOIN warehouse_invoices w ON w.id = link.receipt_id
      JOIN supplier_invoices si ON si.company_id = w.company_id
       AND (si.id = w.supplier_invoice_id OR si.id = link.settlement_id
            OR si.warehouse_invoice_id = w.id)
     WHERE w.supplier_id IS NULL
"""


def history_suppliers(cur, rows, settlements, actors, packages):
    """Return no prices, payment details, or bill IDs to the caller."""
    candidates = {}
    for row in rows:
        if len(row) < 34 or row[3] is not None or not row[33]:
            continue
        actor = actors.get(row[33])
        if not actor or actor.get('role') not in _HISTORY_ROLES:
            continue
        settlement = settlements.get(row[0], {}).get('settlementInvoiceId')
        candidates[row[0]] = (row[33], row[32], settlement)
    if not candidates:
        return {}
    cur.execute(HISTORY_SQL, (list(candidates), [r[2] for r in candidates.values()]))
    result = {}
    seen = set()
    for receipt_id, company, bill, supplier, package, in_project in cur.fetchall():
        if receipt_id in seen:
            result.pop(receipt_id, None)
            continue
        seen.add(receipt_id)
        owner, direct, settlement = candidates[receipt_id]
        if not in_project or company != owner or not supplier:
            continue
        if any(ref is not None and ref != bill for ref in (direct, settlement)):
            continue
        if packages and ((package or '').strip() or 'Основная') not in packages:
            continue
        result[receipt_id] = supplier
    return result
