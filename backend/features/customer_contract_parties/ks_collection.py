"""One KS-3 for a reviewed set of KS-2 originals in the same project/contract."""
from decimal import Decimal, InvalidOperation

from fastapi import HTTPException

from .snapshot import contract_snapshot_digest


def _scalar(cur):
    row = cur.fetchone()
    if not row:
        return None
    return next(iter(row.values())) if isinstance(row, dict) else row[0]


def checked_amount(raw):
    try:
        value = Decimal(str(raw))
        if (value.is_finite() and 0 < value < Decimal("1000000000000")
                and value == value.quantize(Decimal("0.01"))):
            return value
    except (InvalidOperation, ValueError):
        pass
    raise HTTPException(409, "Укажите положительную сумму КС за период с точностью до копейки")


def ks3_items(cur, ks3, items, *, reserve):
    """The parent writer holds the project and KS-3 locks until commit."""
    if not isinstance(items, list) or not items:
        raise HTTPException(409, "Включите в КС-3 хотя бы один подтверждённый акт КС-2")
    requested = {}
    for item in items:
        key = item.get("documentId") if isinstance(item, dict) else None
        if type(key) is not int or not 0 < key <= 2147483647 or key in requested:
            raise HTTPException(409, "Проверьте номера КС-2 и исключите повторный выбор акта")
        requested[key] = item.get("partySnapshotHash")
    cur.execute("SELECT to_regclass('public.customer_ks3_items') IS NOT NULL")
    if not _scalar(cur):
        raise HTTPException(409, "Для комплекта КС требуется обновление базы")
    company = ks3["executor"]["companyId"]
    project = ks3["project"]["id"]
    client = ks3["customer"]["clientId"]
    parent = ks3["document"]["id"]
    contract = ks3["contractBasis"]
    # Re-read reviewed originals in a stable order. No matching by names or totals.
    cur.execute("""
        SELECT d.id,d.party_snapshot_json,d.party_snapshot_hash,d.amount,d.number,d.doc_date,
               f.id AS file_id,d.scan_url
          FROM project_documents d
          JOIN file_ownership f ON f.project_id=d.project_id AND f.company_id=d.company_id
              AND d.scan_url='/tenant-files/'||f.id::text||'/content'
              AND COALESCE(f.deletion_status,'active')='active' AND f.retained_at IS NOT NULL
         WHERE d.company_id=%s AND d.project_id=%s AND d.customer_client_id=%s
           AND d.side='customer' AND d.doc_type='Акт КС-2' AND d.sign_status='Подписан'
           AND d.basis_contract_document_id=%s AND d.id=ANY(%s)
         ORDER BY d.id FOR SHARE OF d,f
    """, (company, project, client, contract["documentId"], sorted(requested)))
    fields = ("id","party_snapshot_json","party_snapshot_hash","amount","number","doc_date","file_id","scan_url")
    rows = [r if isinstance(r, dict) else dict(zip(fields, r)) for r in cur.fetchall()]
    if len(rows) != len(requested):
        raise HTTPException(409, "Нужны подтверждённые КС-2 по тому же объекту и договору")
    originals = {ks3["source"]["fileId"]}
    result = []
    total = Decimal(0)
    for row in rows:
        digest = row["party_snapshot_hash"]
        snap = row["party_snapshot_json"] or {}
        reviewer = snap.get("frozenBy") or {}
        doc = snap.get("document") or {}
        source = snap.get("source") or {}
        amount = checked_amount(row["amount"])
        if (digest != requested[row["id"]] or contract_snapshot_digest(snap) != digest
                or snap.get("documentKind") != "customerWorkAct" or snap.get("bothSignaturesVerified") is not True
                or reviewer.get("role") != "директор" or not reviewer.get("userId")
                or (snap.get("executor") or {}).get("companyId") != company
                or (snap.get("project") or {}).get("id") != project
                or (snap.get("customer") or {}).get("clientId") != client
                or snap.get("contractBasis") != contract or doc.get("id") != row["id"]
                or doc.get("documentType") != "Акт КС-2" or checked_amount(doc.get("amount")) != amount
                or source.get("fileId") != row["file_id"] or source.get("fileUrl") != row["scan_url"]
                or row["file_id"] in originals):
            raise HTTPException(409, "Проверьте версии, файлы и подтверждение подписей на КС-2")
        originals.add(row["file_id"])
        total += amount
        result.append({"documentId": row["id"], "partySnapshotHash": digest, "fileId": row["file_id"],
                       "number": row["number"] or "", "date": str(row["doc_date"] or ""),
                       "amount": format(amount, ".2f")})
    if total != checked_amount(ks3["document"].get("amount")):
        raise HTTPException(409, "Сумма КС-3 за период должна совпадать с суммой выбранных КС-2")
    if reserve:
        for item in result:
            cur.execute("""
                INSERT INTO customer_ks3_items (company_id,project_id,ks3_id,ks2_id,ks2_hash,ks2_file_id)
                VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING ks2_id
            """, (company, project, parent, item["documentId"], item["partySnapshotHash"], item["fileId"]))
            if not _scalar(cur):
                raise HTTPException(409, "Этот акт КС-2 или его оригинал уже включён в другую КС-3")
    else:
        cur.execute("""SELECT ks2_id,ks2_hash,ks2_file_id FROM customer_ks3_items
                        WHERE company_id=%s AND project_id=%s AND ks3_id=%s ORDER BY ks2_id FOR SHARE""",
                    (company, project, parent))
        actual = [(r["ks2_id"], r["ks2_hash"], r["ks2_file_id"]) if isinstance(r, dict) else tuple(r)
                  for r in cur.fetchall()]
        expected = [(item["documentId"], item["partySnapshotHash"], item["fileId"]) for item in result]
        if result != items or actual != expected:
            raise HTTPException(409, "Изменился состав КС-3. Проверьте комплект перед оплатой")
    return result
