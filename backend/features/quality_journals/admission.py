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


def _cell(row, key, index):
    if isinstance(row, dict):
        return row[key]
    return row[index]


def _column_count(cur, names):
    cur.execute(
        """SELECT COUNT(*) FROM information_schema.columns
           WHERE table_schema='public' AND table_name='material_inspection_journal'
             AND column_name = ANY(%s)""",
        (list(names),),
    )
    counted = cur.fetchone()
    present = counted[0] if not isinstance(counted, dict) else list(counted.values())[0]
    return int(present or 0)


def _journal_ready(cur):
    cur.execute("SELECT to_regclass('public.material_inspection_journal')")
    exists = cur.fetchone()
    table = exists[0] if not isinstance(exists, dict) else exists.get("to_regclass")
    if not table:
        return False
    return _column_count(cur, ("company_id", "project_id")) >= 2


def _has_remaining_column(cur):
    return _column_count(cur, ("remaining_quantity",)) == 1


def _amount_sql(cur):
    if _has_remaining_column(cur):
        return "COALESCE(remaining_quantity, quantity)"
    return "quantity"


def inspection_admission(cur, *, company_id, project_id, material_name, unit, work_package, stock_qty):
    """Return usable quantity for issue/write-off of project stock.

    Unlinked legacy stock stays usable. A matching journal batch that is still
    waiting for incoming inspection, or rejected for quality, is not usable.
    Rejected quantity already written off is taken from remaining_quantity.
    """
    stock = _qty(stock_qty)
    name = str(material_name or "").strip()
    unit_key = str(unit or "").strip()
    package = _package(work_package)
    empty = {"stock": stock, "usable": stock, "pending": Decimal("0"), "rejected": Decimal("0"), "reason": ""}
    if not company_id or not project_id or not name:
        return empty
    if not _journal_ready(cur):
        return empty
    amount_sql = _amount_sql(cur)
    cur.execute(
        f"""SELECT {amount_sql} AS quantity, inspected, visual_inspection_result, status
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
        quantity = _cell(row, "quantity", 0)
        inspected = _cell(row, "inspected", 1)
        result = _cell(row, "visual_inspection_result", 2)
        status = _cell(row, "status", 3)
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


def _rejected_rows(cur, *, company_id, project_id, material_name, unit, work_package):
    amount_sql = _amount_sql(cur)
    cur.execute(
        f"""SELECT id, quantity, {amount_sql} AS remaining
            FROM material_inspection_journal
            WHERE company_id=%s AND project_id=%s AND material_name=%s
              AND COALESCE(NULLIF(unit,''),'шт')=COALESCE(NULLIF(%s,''),'шт')
              AND COALESCE(NULLIF(work_package,''),'Основная')=%s
              AND COALESCE(status,'') <> 'Аннулирована'
              AND inspected IS TRUE
              AND COALESCE(visual_inspection_result,'') IN %s
            ORDER BY id
            FOR UPDATE""",
        (company_id, project_id, material_name, unit or "шт", _package(work_package), REJECTED_RESULTS),
    )
    return cur.fetchall() or []


def consume_rejected_remaining(cur, *, company_id, project_id, material_name, unit,
                               work_package, quantity):
    """Reduce remaining rejected quantity after defect disposal."""
    need = _qty(quantity)
    if need <= 0 or not _journal_ready(cur) or not _has_remaining_column(cur):
        return
    for row in _rejected_rows(
        cur, company_id=company_id, project_id=project_id, material_name=material_name,
        unit=unit, work_package=work_package,
    ):
        if need <= 0:
            break
        row_id = _cell(row, "id", 0)
        remaining = _qty(_cell(row, "remaining", 2))
        take = remaining if remaining < need else need
        if take <= 0:
            continue
        cur.execute(
            """UPDATE material_inspection_journal
               SET remaining_quantity=%s WHERE id=%s AND company_id=%s""",
            (remaining - take, row_id, company_id),
        )
        need -= take


def restore_rejected_remaining(cur, *, company_id, project_id, material_name, unit,
                               work_package, quantity):
    """Put disposed rejected quantity back after a write-off reversal."""
    need = _qty(quantity)
    if need <= 0 or not _journal_ready(cur) or not _has_remaining_column(cur):
        return
    for row in _rejected_rows(
        cur, company_id=company_id, project_id=project_id, material_name=material_name,
        unit=unit, work_package=work_package,
    ):
        if need <= 0:
            break
        row_id = _cell(row, "id", 0)
        original = _qty(_cell(row, "quantity", 1))
        remaining = _qty(_cell(row, "remaining", 2))
        gap = original - remaining
        if gap <= 0:
            continue
        give = gap if gap < need else need
        cur.execute(
            """UPDATE material_inspection_journal
               SET remaining_quantity=%s WHERE id=%s AND company_id=%s""",
            (remaining + give, row_id, company_id),
        )
        need -= give
