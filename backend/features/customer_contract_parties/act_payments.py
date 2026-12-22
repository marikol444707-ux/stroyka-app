"""Receipt allocation to a director-verified original. No bank or EDI action."""
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException

from .ks_collection import checked_amount, ks3_items
from .snapshot import contract_snapshot_digest
from .customer_act_storage import is_customer_work_act


def installed(cur):
    cur.execute("SELECT to_regclass('public.customer_act_payments') IS NOT NULL AS ks_ready")
    return bool((cur.fetchone() or {}).get("ks_ready"))


def verified_statement(cur, company, project, name, doc_id, expected_hash):
    cur.execute("""SELECT d.doc_type,d.side,d.sign_status,d.amount,d.number,d.scan_url,
                      d.party_snapshot_json,d.party_snapshot_hash,d.customer_client_id,p.client_id,p.archived
                   FROM project_documents d JOIN projects p ON p.company_id=d.company_id AND p.id=d.project_id
                   WHERE d.id=%s AND d.company_id=%s AND d.project_id=%s AND p.name=%s
                     AND NOT EXISTS (SELECT 1 FROM projects p2 WHERE p2.company_id=p.company_id
                         AND p2.name=p.name AND p2.id<>p.id) FOR UPDATE OF d,p""",
                (doc_id, company, project, name))
    doc = cur.fetchone()
    if not doc:
        raise HTTPException(404, "Документ КС не найден на выбранном объекте")
    if doc["doc_type"] != "Акт КС-3" or doc["side"] != "customer":
        raise HTTPException(409, "Поступление можно привязать только к КС-3 с подтверждёнными КС-2")
    snap = doc["party_snapshot_json"] or {}
    signer = snap.get("frozenBy") or {}
    source = snap.get("source") or {}
    if (not is_customer_work_act(doc["side"], doc["doc_type"])
            or doc["sign_status"] != "Подписан" or snap.get("documentKind") != "customerWorkAct"
            or snap.get("bothSignaturesVerified") is not True
            or signer.get("role") != "директор" or not signer.get("userId")
            or not doc["client_id"] or doc["client_id"] != doc["customer_client_id"]
            or (snap.get("document") or {}).get("id") != doc_id
            or (snap.get("document") or {}).get("documentType") != "Акт КС-3"
            or checked_amount(snap["document"].get("amount")) != checked_amount(doc["amount"])
            or (snap.get("project") or {}).get("id") != project
            or (snap.get("executor") or {}).get("companyId") != company
            or (snap.get("customer") or {}).get("clientId") != doc["client_id"]
            or contract_snapshot_digest(snap) != doc["party_snapshot_hash"]
            or expected_hash != doc["party_snapshot_hash"]
            or not source.get("fileId") or source.get("fileUrl") != doc["scan_url"]):
        raise HTTPException(409, "Для оплаты директор должен подтвердить обе подписи на актуальном экземпляре КС")
    cur.execute("""SELECT 1 FROM file_ownership WHERE id=%s AND company_id=%s AND project_id=%s
                   AND COALESCE(deletion_status,'active')='active' AND retained_at IS NOT NULL FOR SHARE""",
                (source["fileId"], company, project))
    if not cur.fetchone():
        raise HTTPException(409, "Оригинал КС недоступен. Проверьте вложение")
    ks3_items(cur, snap, snap.get("includedKs2"), reserve=False)
    return doc


def receipt_amount(amount):
    """Use the exact precision of project_payments before checking for a retry."""
    value = Decimal(str(amount))
    if (not value.is_finite() or not 0 < value < Decimal("1000000000000")
            or value != value.quantize(Decimal("0.01"))):
        raise HTTPException(422, "Проверьте сумму в рублях и копейках")
    return value


def record_receipt(cur, data, actor, company, project, name, package, amount, day, note, author, *, from_exchange=False):
    doc_id = data.get("customerActDocumentId")
    if type(doc_id) is not int or doc_id <= 0 or type(project) is not int or project <= 0:
        raise HTTPException(422, "Выберите объект и документ КС")
    try:
        command = str(UUID(str(data.get("customerActPaymentKey"))))
    except ValueError:
        raise HTTPException(422, "Обновите форму платежа и повторите ввод") from None
    if not from_exchange and UUID(command).version == 8:
        raise HTTPException(409, "Обновите страницу и проверьте файл в разделе обмена с 1С")
    if not installed(cur):
        raise HTTPException(409, "Связь платежей с КС пока недоступна на этой версии базы")
    value = receipt_amount(amount)
    # Serialize postings before computing the remaining amount. Lock the exact
    # project and act and keep a matching idempotency key even for empty notes.
    cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))",
                (f"customer-ks:{company}:{command}",))
    doc = verified_statement(cur, company, project, name, doc_id, data.get("customerActSnapshotHash"))
    label = f"Поступление по акту {doc['doc_type'].split()[-1]} №{doc['number'] or doc_id}"
    memo = label + (" · " + str(note).strip() if str(note or "").strip() else "")
    cur.execute("""SELECT k.payment_id,k.document_id,k.project_id,k.recorded_by,p.amount,p.note,p.date,p.work_package
                   FROM customer_act_payments k JOIN project_payments p ON p.company_id=k.company_id AND p.id=k.payment_id
                   WHERE k.company_id=%s AND k.command_id=%s""", (company, command))
    previous = cur.fetchone()
    if previous:
        if (previous["document_id"],previous["project_id"],previous["recorded_by"],
                previous["amount"],previous["note"],previous["date"],previous["work_package"]) != (
                    doc_id,project,actor["id"],value,memo,day,package):
            raise HTTPException(409, "Эта операция уже проведена с другими реквизитами")
        cur.execute("""SELECT 1 FROM customer_act_payments
                       WHERE company_id=%s AND reverses_id=%s""", (company, previous["payment_id"]))
        if cur.fetchone():
            raise HTTPException(409, "Поступление по КС-3 отменено. Проверьте журнал перед новой оплатой.")
        return {"ok": True, "duplicate": True, "id": previous["payment_id"],
                "companyId": company, "customerActDocumentId": doc_id}
    cur.execute("""SELECT COALESCE(SUM(pp.amount),0) AS paid FROM customer_act_payments k
                   JOIN project_payments pp ON pp.company_id=k.company_id AND pp.id=k.payment_id
                   WHERE k.company_id=%s AND k.project_id=%s AND k.document_id=%s""",
                (company, project, doc_id))
    from .advances import credited_amount
    paid = Decimal(str(cur.fetchone()["paid"])) + credited_amount(cur, company, project, doc_id)
    limit = Decimal(str(doc["amount"] or 0))
    if paid < 0 or paid + value > limit:
        raise HTTPException(409, "Сумма превышает неоплаченный остаток по выбранной КС-3")
    cur.execute("""INSERT INTO project_payments(company_id,project_name,work_package,amount,note,date,added_by)
                   VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                (company,name,package,value,memo,day,author))
    payment = cur.fetchone()["id"]
    cur.execute("""INSERT INTO customer_act_payments
                   (payment_id,company_id,project_id,document_id,snapshot_hash,command_id,recorded_by)
                   VALUES(%s,%s,%s,%s,%s,%s,%s)""",
                (payment,company,project,doc_id,doc["party_snapshot_hash"],command,actor["id"]))
    return {"ok":True,"id":payment,"companyId":company,"customerActDocumentId":doc_id,
            "paidOnAct":paid+value,"remainingOnAct":limit-paid-value}


def original_link(cur, company, payment):
    if not installed(cur):
        return None
    cur.execute("""SELECT project_id,document_id,snapshot_hash,reverses_id FROM customer_act_payments
                   WHERE company_id=%s AND payment_id=%s FOR UPDATE""", (company,payment))
    link = cur.fetchone()
    if link and link["reverses_id"]:
        raise HTTPException(409, "Сторно КС нельзя сторнировать повторно. Внесите новое поступление")
    return link


def attach_reversal(cur, company, actor, link, payment, reversal):
    cur.execute("""INSERT INTO customer_act_payments
        (payment_id,company_id,project_id,document_id,snapshot_hash,reverses_id,recorded_by)
        VALUES(%s,%s,%s,%s,%s,%s,%s)""",
        (reversal,company,link["project_id"],link["document_id"],link["snapshot_hash"],payment,actor["id"]))
