"""Warehouse quantity and quality admission are independent results."""
from decimal import Decimal, InvalidOperation

from fastapi import HTTPException

REJECTED_RESULTS = ("Не соответствует", "Брак")


def _qty(value):
    try:
        number = Decimal(str(value or 0))
    except (InvalidOperation, ValueError, TypeError):
        return Decimal("0")
    return number if number.is_finite() and number > 0 else Decimal("0")


def _package(value):
    text = str(value or "").strip()
    return text or "Основная"


def inspection_admission(cur, *, company_id, project_id, material_name, unit, work_package, stock_qty):
    """Return usable quantity for issue/write-off of project stock.

    Unlinked legacy stock stays usable. A matching journal batch that is still
    waiting for incoming inspection, or rejected for quality, is not usable.
    """
    stock = _qty(stock_qty)
    name = str(material_name or "").strip()
    unit_key = str(unit or "").strip()
    package = _package(work_package)
    if not company_id or not project_id or not name:
        return {"stock": stock, "usable": stock, "pending": Decimal("0"), "rejected": Decimal("0"), "reason": ""}
    cur.execute("SELECT to_regclass('public.material_inspection_journal')")
    exists = cur.fetchone()
    table = exists[0] if not isinstance(exists, dict) else exists.get("to_regclass")
    if not table:
        return {"stock": stock, "usable": stock, "pending": Decimal("0"), "rejected": Decimal("0"), "reason": ""}
    cur.execute("""SELECT COUNT(*) FROM information_schema.columns
                   WHERE table_schema='public' AND table_name='material_inspection_journal'
                     AND column_name IN ('company_id','project_id')""")
    counted = cur.fetchone()
    present = counted[0] if not isinstance(counted, dict) else list(counted.values())[0]
    if int(present or 0) < 2:
        return {"stock": stock, "usable": stock, "pending": Decimal("0"), "rejected": Decimal("0"), "reason": ""}
    cur.execute(
        """SELECT quantity, inspected, visual_inspection_result, status
           FROM material_inspection_journal
           WHERE company_id=%s AND project_id=%s AND material_name=%s
             AND COALESCE(NULLIF(unit,''),'шт')=COALESCE(NULLIF(%s,''),'шт')
             AND COALESCE(NULLIF(work_package,''),'Основная')=%s
             AND COALESCE(status,'') <> 'Аннулирована'""",
        (company_id, project_id, name, unit_key or "шт", package),
    )
    pending = Decimal("0")
    rejected = Decimal("0")
    for row in cur.fetchall() or []:
        if isinstance(row, dict):
            quantity, inspected, result, status = row["quantity"], row["inspected"], row["visual_inspection_result"], row["status"]
        else:
            quantity, inspected, result, status = row
        if str(status or "") == "Аннулирована":
            continue
        qty = _qty(quantity)
        result_text = str(result or "").strip()
        if not inspected:
            pending += qty
        elif result_text in REJECTED_RESULTS:
            rejected += qty
    blocked = pending + rejected
    usable = stock - blocked
    if usable < 0:
        usable = Decimal("0")
    reason = ""
    if pending > 0 and usable < stock:
        reason = "Партия ждёт входного контроля и не выдаётся как пригодный материал"
    elif rejected > 0 and usable < stock:
        reason = "Партия отклонена по качеству и не выдаётся как пригодный материал"
    return {"stock": stock, "usable": usable, "pending": pending, "rejected": rejected, "reason": reason}


def assert_admitted_for_consumption(cur, *, company_id, project_id, material_name, unit,
                                    work_package, stock_qty, quantity, action="выдача"):
    admission = inspection_admission(
        cur, company_id=company_id, project_id=project_id, material_name=material_name,
        unit=unit, work_package=work_package, stock_qty=stock_qty,
    )
    requested = _qty(quantity)
    if requested <= admission["usable"]:
        return admission
    detail = admission["reason"] or "Недостаточно материала, допущенного входным контролем"
    if admission["usable"] > 0:
        detail += ". Доступно после контроля: " + str(admission["usable"])
    raise HTTPException(409, detail + " (" + action + ")")
