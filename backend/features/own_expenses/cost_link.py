"""Explicit links from a personal receipt to an already posted cost.

A personal receipt is a second view of the same purchase only when finance
selects the original expense or warehouse receipt. Matching amounts alone
never join two records.
"""

from collections.abc import Mapping

from fastapi import HTTPException


def _positive_int(value):
    return value if type(value) is int and value > 0 else None


def _row_value(row, key, index):
    if isinstance(row, Mapping):
        return row.get(key)
    if isinstance(row, (list, tuple)) and len(row) > index:
        return row[index]
    return None


def requested_links(data):
    if not isinstance(data, Mapping):
        return None, None
    expense_id = data.get("linkedExpenseId", data.get("linked_expense_id"))
    invoice_id = data.get(
        "linkedWarehouseInvoiceId", data.get("linked_warehouse_invoice_id")
    )
    if expense_id in ("", None):
        expense_id = None
    if invoice_id in ("", None):
        invoice_id = None
    if expense_id is not None:
        expense_id = _positive_int(expense_id)
        if expense_id is None:
            raise HTTPException(400, "linkedExpenseId invalid")
    if invoice_id is not None:
        invoice_id = _positive_int(invoice_id)
        if invoice_id is None:
            raise HTTPException(400, "linkedWarehouseInvoiceId invalid")
    if expense_id is not None and invoice_id is not None:
        raise HTTPException(400, "Свяжите чек либо с расходом, либо с приходом материала")
    return expense_id, invoice_id


def _same_amount(left, right):
    from decimal import Decimal, InvalidOperation

    try:
        return Decimal(str(left)) == Decimal(str(right))
    except (InvalidOperation, ValueError, TypeError):
        return False


def exact_direct_expense(
    cur, company_id, expense_id, project_id, amount, current_own_expense_id=None
):
    cur.execute(
        """SELECT id,project_id,amount,source,own_expense_id
             FROM public.expenses
            WHERE id=%s AND company_id=%s
              AND company_scope_verified IS TRUE
            FOR UPDATE""",
        (expense_id, company_id),
    )
    row = cur.fetchone()
    resolved_id = _positive_int(_row_value(row, "id", 0))
    if resolved_id is None:
        raise HTTPException(404, "Исходный расход не найден в выбранной компании")
    source = str(_row_value(row, "source", 3) or "")
    own_expense_id = _positive_int(_row_value(row, "own_expense_id", 4))
    if source == "own_expense" or own_expense_id is not None:
        raise HTTPException(409, "Нельзя связать чек с зеркалом другой личной траты")
    expense_project = _positive_int(_row_value(row, "project_id", 1))
    if project_id is not None and expense_project != project_id:
        raise HTTPException(409, "Исходный расход относится к другому объекту")
    if not _same_amount(_row_value(row, "amount", 2), amount):
        raise HTTPException(409, "Сумма чека не совпадает с исходным расходом")
    cur.execute(
        """SELECT id FROM public.own_expenses
            WHERE company_id=%s AND company_scope_verified IS TRUE
              AND linked_expense_id=%s
              AND (%s::int IS NULL OR id<>%s)
            LIMIT 2
            FOR UPDATE""",
        (company_id, expense_id, current_own_expense_id, current_own_expense_id),
    )
    taken = list(cur.fetchall() or [])
    if taken:
        raise HTTPException(409, "Этот расход уже связан с другим чеком")
    return resolved_id


def exact_warehouse_invoice(
    cur, company_id, invoice_id, project, amount, current_own_expense_id=None
):
    cur.execute(
        """SELECT EXISTS (
               SELECT 1 FROM information_schema.columns
                WHERE table_schema='public' AND table_name='warehouse_invoices'
                  AND column_name='project_id'
           ) AS ready"""
    )
    has_project_id = bool(_row_value(cur.fetchone(), "ready", 0))
    project_column = "project_id" if has_project_id else "NULL::integer AS project_id"
    cur.execute(
        f"""SELECT id,{project_column},project,total_with_vat,status
             FROM public.warehouse_invoices
            WHERE id=%s AND company_id=%s
            FOR UPDATE""",
        (invoice_id, company_id),
    )
    row = cur.fetchone()
    resolved_id = _positive_int(_row_value(row, "id", 0))
    if resolved_id is None:
        raise HTTPException(404, "Приход материала не найден в выбранной компании")
    invoice_project_id = _positive_int(_row_value(row, "project_id", 1))
    invoice_project = str(_row_value(row, "project", 2) or "").strip()
    if project:
        if invoice_project_id is not None and invoice_project_id != project["id"]:
            raise HTTPException(409, "Приход материала относится к другому объекту")
        if invoice_project_id is None and invoice_project and invoice_project != project["name"]:
            raise HTTPException(409, "Приход материала относится к другому объекту")
    status = str(_row_value(row, "status", 4) or "").strip()
    if status in ("Аннулирована", "Отклонено", "Отклонена"):
        raise HTTPException(409, "Аннулированный приход материала нельзя связать с чеком")
    if not _same_amount(_row_value(row, "total_with_vat", 3), amount):
        raise HTTPException(409, "Сумма чека не совпадает с приходом материала")
    cur.execute(
        """SELECT id FROM public.own_expenses
            WHERE company_id=%s AND company_scope_verified IS TRUE
              AND linked_warehouse_invoice_id=%s
              AND (%s::int IS NULL OR id<>%s)
            LIMIT 2
            FOR UPDATE""",
        (company_id, invoice_id, current_own_expense_id, current_own_expense_id),
    )
    if cur.fetchall():
        raise HTTPException(409, "Этот приход уже связан с другим чеком")
    return resolved_id


def drop_own_expense_mirror(cur, company_id, own_expense_id):
    cur.execute(
        """DELETE FROM public.expenses
            WHERE own_expense_id=%s AND company_id=%s
              AND company_scope_verified IS TRUE""",
        (own_expense_id, company_id),
    )


def store_cost_link(
    cur,
    *,
    company_id,
    own_expense_id,
    linked_expense_id,
    linked_warehouse_invoice_id,
):
    drop_own_expense_mirror(cur, company_id, own_expense_id)
    cur.execute(
        """UPDATE public.own_expenses
              SET linked_expense_id=%s,
                  linked_warehouse_invoice_id=%s,
                  expense_id=%s
            WHERE id=%s AND company_id=%s
              AND company_scope_verified IS TRUE""",
        (
            linked_expense_id,
            linked_warehouse_invoice_id,
            linked_expense_id,
            own_expense_id,
            company_id,
        ),
    )
