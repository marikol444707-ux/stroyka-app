"""Read the exact reversal pair emitted by the legacy project-payment writer."""

from fastapi import HTTPException


def reversal_note(payment_id, note):
    return f"Сторно платежа #{payment_id}" + (f": {note}" if note else "")


def payout_label(note):
    return str(note or "").strip().casefold().replace("ё", "е").startswith((
        "оплата счета", "оплата бригаде", "возмещение", "выплата исполнителю",
        "оплата исполнителю", "сторно платежа #"))


def act_receipt_reversals(rows):
    """Use the stored KS link only when both sides are in this actor's result."""
    def key(row, payment_id):
        return (row["company_id"], row["ks_project_id"], row["ks_id"],
                row.get("work_package") or "", payment_id)

    linked = [r for r in rows if r.get("company_id") and r.get("ks_id") and r.get("ks_project_id")]
    receipts = {key(r, r["id"]): r["amount"] for r in linked
                if not r.get("ks_cancelled_id") and r["amount"] > 0}
    return {r["ks_cancelled_id"]: r["id"] for r in linked if r.get("ks_cancelled_id")
            and receipts.get(key(r, r["ks_cancelled_id"])) == -r["amount"]}


def receipt_reversals(rows):
    return _pairs(rows, lambda note: not payout_label(note))


def brigade_reversals(rows):
    # Legacy cancellation removes the brigade row. Only pair the two surviving
    # project entries when the entire generated reference and scope agree.
    return _pairs(rows, lambda note: note.startswith("Оплата бригаде "))


def _pairs(rows, accepts_original):
    """Pair already authorized rows without changing the ledger or assigning an act.

    The exact generated reference includes the original primary key and full
    memo. Neither a negative amount nor a prefix alone identifies a reversal.
    """
    receipts, cancellations = {}, {}
    for row in rows:
        if not row.get("verified_owner") or any(row.get(k) is not None for k in (
            "ks_id", "operation_id", "tool_event_id", "own_expense_id", "expense_id"
        )) or row.get("npd_receipt") not in (None, False):
            continue
        scope = (row["company_id"], row["project_name"], row.get("work_package") or "")
        amount, note = row.get("amount") or 0, row.get("note") or ""
        if amount > 0 and accepts_original(note):
            receipts[scope, amount, reversal_note(row["id"], note)] = row["id"]
        elif amount < 0 and note.startswith("Сторно платежа #"):
            cancellations.setdefault((scope, -amount, note), []).append(row["id"])
    return {receipts[key]: ids[0] for key, ids in cancellations.items()
            if key in receipts and len(ids) == 1 and ids[0] > receipts[key]}


def reject_cancelled_duplicate(cur, company, project, package, payment, amount, note):
    # A retry must neither recreate money nor report a cancelled receipt as active.
    cur.execute("""SELECT id FROM project_payments
                   WHERE company_id=%s AND project_name=%s AND COALESCE(work_package,'')=%s
                     AND id>%s AND amount=-%s::numeric AND note=%s AND company_scope_verified
                   LIMIT 1""", (company, project, package, payment, amount, reversal_note(payment, note)))
    if cur.fetchone():
        raise HTTPException(409, 'Прежнее поступление отменено. Для нового укажите другой номер или комментарий.')


def reject_nested_reversal(cur, company, project, package, payment, amount, note):
    if amount >= 0 or not note.startswith("Сторно платежа #"):
        return
    cur.execute("""SELECT note FROM project_payments
                   WHERE company_id=%s AND project_name=%s AND COALESCE(work_package,'')=%s
                     AND id<%s AND amount=%s AND company_scope_verified
                     AND 'Сторно платежа #' || id::text ||
                         CASE WHEN COALESCE(note,'')='' THEN '' ELSE ': ' || note END = %s""",
                (company, project, package, payment, -amount, note))
    original = cur.fetchone()
    if original and (original["note"] or "").startswith("Оплата бригаде "):
        raise HTTPException(409, 'Сторно выплаты бригаде нельзя отменить повторно')
    if original and not payout_label(original["note"]):
        raise HTTPException(409, 'Сторно поступления нельзя отменить повторно. Внесите новое поступление.')
