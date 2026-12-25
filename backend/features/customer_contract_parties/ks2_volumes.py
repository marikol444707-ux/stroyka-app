"""Reserve accepted journal volume for one customer KS-2 in the same company."""
from decimal import Decimal, InvalidOperation

from fastapi import HTTPException


def _scalar(cur):
    row = cur.fetchone()
    if not row:
        return None
    if isinstance(row, dict):
        return next(iter(row.values()))
    if isinstance(row, (list, tuple)):
        return row[0]
    return row


def installed(cur):
    cur.execute("SELECT to_regclass('public.customer_ks2_volumes') IS NOT NULL")
    return bool(_scalar(cur))


def _quantity(raw):
    try:
        value = Decimal(str(raw))
        if value.is_finite() and value > 0 and value == value.quantize(Decimal("0.000001")):
            return value
    except (InvalidOperation, ValueError, TypeError):
        pass
    raise HTTPException(409, "Укажите положительный объём КС-2 с точностью до 6 знаков")


def _lock(cur, company, project):
    cur.execute(
        "SELECT pg_advisory_xact_lock(hashtextextended(%s,0))",
        (f"customer-ks2:{company}:{project}",),
    )


def occupy_ks2_volumes(cur, document, volumes):
    """Drafts occupy volume immediately. Cancelling the draft releases it."""
    if volumes is None:
        return None
    if str(document.get("doc_type") or "").casefold() != "акт кс-2":
        raise HTTPException(409, "Объёмы журнала можно закрепить только за КС-2")
    if not installed(cur):
        raise HTTPException(409, "Для учёта объёмов КС-2 требуется обновление базы")
    if not isinstance(volumes, list) or not volumes:
        raise HTTPException(409, "Укажите объёмы принятых работ для КС-2")
    company = int(document["company_id"])
    project = int(document["project_id"])
    ks2_id = int(document["id"])
    _lock(cur, company, project)
    requested = {}
    for item in volumes:
        if not isinstance(item, dict):
            raise HTTPException(409, "Проверьте строки объёма КС-2")
        journal_id = item.get("journalId")
        if type(journal_id) is not int or journal_id <= 0 or journal_id in requested:
            raise HTTPException(409, "Проверьте номера работ и исключите повтор строки журнала")
        requested[journal_id] = _quantity(item.get("quantity"))
    saved = []
    for journal_id, quantity in sorted(requested.items()):
        cur.execute(
            """SELECT id,company_id,project_id,project,status,quantity
                 FROM work_journal WHERE id=%s FOR UPDATE""",
            (journal_id,),
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(409, "Работа журнала не найдена")
        work = row if isinstance(row, dict) else dict(zip(
            ("id", "company_id", "project_id", "project", "status", "quantity"), row))
        work_project = work.get("project_id")
        same_project = (int(work_project) == project if work_project not in (None, "")
                        else str(work.get("project") or "").strip() == str(document.get("project_name") or "").strip())
        if int(work.get("company_id") or 0) != company or not same_project:
            raise HTTPException(403, "Работа журнала принадлежит другой компании или объекту")
        if str(work.get("status") or "") != "Подтверждено":
            raise HTTPException(409, "В КС-2 можно включить только подтверждённый объём этого объекта")
        accepted = Decimal(str(work["quantity"] or 0))
        cur.execute(
            """SELECT COALESCE(SUM(v.quantity),0)
                 FROM customer_ks2_volumes v
                 JOIN project_documents d ON d.id=v.ks2_id
                WHERE v.company_id=%s AND v.project_id=%s AND v.journal_id=%s
                  AND v.ks2_id<>%s AND COALESCE(d.sign_status,'')<>'Аннулирован'""",
            (company, project, journal_id, ks2_id),
        )
        occupied = Decimal(str(_scalar(cur) or 0))
        if occupied + quantity > accepted:
            raise HTTPException(409, "Этот объём уже включён в другую КС-2. Доступен только остаток")
        saved.append({"journalId": journal_id, "quantity": format(quantity.normalize(), "f")})
    cur.execute(
        "DELETE FROM customer_ks2_volumes WHERE company_id=%s AND project_id=%s AND ks2_id=%s",
        (company, project, ks2_id),
    )
    for item in saved:
        cur.execute(
            """INSERT INTO customer_ks2_volumes(company_id,project_id,ks2_id,journal_id,quantity)
               VALUES(%s,%s,%s,%s,%s)""",
            (company, project, ks2_id, item["journalId"], item["quantity"]),
        )
    return saved


def release_ks2_volumes(cur, company, project, ks2_id):
    if not installed(cur):
        return
    _lock(cur, company, project)
    cur.execute(
        "DELETE FROM customer_ks2_volumes WHERE company_id=%s AND project_id=%s AND ks2_id=%s",
        (company, project, ks2_id),
    )


def volumes_by_document(cur, company_ids):
    if not company_ids or not installed(cur):
        return {}
    cur.execute(
        """SELECT v.ks2_id,v.journal_id,v.quantity
             FROM customer_ks2_volumes v
             JOIN project_documents d ON d.id=v.ks2_id AND d.company_id=v.company_id
            WHERE v.company_id=ANY(%s) AND COALESCE(d.sign_status,'')<>'Аннулирован'
            ORDER BY v.ks2_id,v.journal_id""",
        (list(company_ids),),
    )
    grouped = {}
    for row in cur.fetchall():
        item = row if isinstance(row, dict) else dict(zip(("ks2_id", "journal_id", "quantity"), row))
        grouped.setdefault(int(item["ks2_id"]), []).append({
            "journalId": int(item["journal_id"]),
            "quantity": format(Decimal(str(item["quantity"])).normalize(), "f"),
        })
    return grouped
