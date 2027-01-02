"""Deterministic director summary: totals equal the sum of primary records."""
from __future__ import annotations

import json
from datetime import date, datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Iterable, Optional
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


TWOPLACES = Decimal("0.01")
CANCELLED_STATUSES = {
    "аннулирован",
    "аннулирована",
    "отменён",
    "отменен",
    "отменена",
    "удалён",
    "удален",
    "удалена",
}
SIGNED_ACT_STATUSES = {
    "подписан", "подписана", "утверждён", "утвержден", "подтверждён", "подтвержден",
    "частично оплачен", "оплачен частично", "оплачен", "оплачена",
}
DRAFT_ACT_STATUSES = {"новый", "черновик", "на проверке", "план"}
APPROVED_CHANGE_STATUSES = {"утверждено", "утверждён", "утвержден", "согласовано", "согласован"}
CASH_IN_KINDS = {"open", "deposit", "return", "transfer_in"}
CASH_OUT_KINDS = {"issue", "transfer_out"}

METRIC_KEYS = (
    "cash",
    "bank",
    "moneyTotal",
    "internalTransfers",
    "receivables",
    "payables",
    "overdueInvoices",
    "overdueActs",
    "overduePayouts",
    "budgetDeviation",
    "estimateDeviation",
    "deadlineOverdue",
    "overspend",
)


def money(value) -> Decimal:
    if value is None or value == "":
        return Decimal("0.00")
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, ValueError, TypeError):
        return Decimal("0.00")
    if not amount.is_finite():
        return Decimal("0.00")
    return amount.quantize(TWOPLACES, rounding=ROUND_HALF_UP)


def money_text(value) -> str:
    return format(money(value), "f")


def _quantity(value) -> Decimal:
    if value is None or value == "":
        return Decimal("0")
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, ValueError, TypeError):
        return Decimal("0")
    return amount if amount.is_finite() else Decimal("0")


def _as_date(value) -> Optional[date]:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value).strip()
    if not text:
        return None
    try:
        return date.fromisoformat(text[:10])
    except ValueError:
        return None


def _iso(value) -> str:
    parsed = _as_date(value)
    return parsed.isoformat() if parsed else (str(value)[:10] if value else "")


def _norm(value) -> str:
    return str(value or "").strip().casefold()


def _row(item) -> dict:
    if isinstance(item, dict):
        return item
    if hasattr(item, "keys"):
        return {key: item[key] for key in item.keys()}
    return {}


def table_exists(cur, name: str) -> bool:
    cur.execute("SELECT to_regclass(%s) AS rel", (name,))
    row = cur.fetchone()
    if row is None:
        return False
    rel = row["rel"] if isinstance(row, dict) or hasattr(row, "keys") else row[0]
    return bool(rel)


def column_exists(cur, table: str, column: str) -> bool:
    cur.execute(
        """SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name=%s AND column_name=%s""",
        (table, column),
    )
    return cur.fetchone() is not None


def _fetchall(cur, sql: str, params=()) -> list[dict]:
    cur.execute(sql, params)
    return [_row(item) for item in (cur.fetchall() or [])]


def _fetchone(cur, sql: str, params=()) -> Optional[dict]:
    cur.execute(sql, params)
    row = cur.fetchone()
    return _row(row) if row is not None else None


def _href(page, **extra):
    payload = {"page": page}
    payload.update({key: value for key, value in extra.items() if value not in (None, "")})
    return payload


def make_record(
    *,
    record_id,
    record_type,
    document_type,
    amount,
    status="",
    date_value="",
    title="",
    project_id=None,
    project_name="",
    actor="",
    basis="",
    previous="",
    href=None,
    extra=None,
) -> dict:
    item = {
        "id": record_id,
        "type": record_type,
        "documentType": document_type,
        "amount": money_text(amount),
        "status": str(status or ""),
        "date": _iso(date_value),
        "title": str(title or document_type or record_type),
        "projectId": int(project_id) if project_id not in (None, "") else None,
        "projectName": str(project_name or ""),
        "actor": str(actor or ""),
        "basis": str(basis or ""),
        "previous": str(previous or ""),
        "href": href or _href("dashboard"),
    }
    if extra:
        item.update(extra)
    return item


def _sum_records(records: Iterable[dict]) -> Decimal:
    total = Decimal("0.00")
    for item in records:
        total += money(item.get("amount"))
    return money(total)


def _company_row(cur, company_id: int) -> dict:
    if not table_exists(cur, "companies"):
        return {"id": company_id, "is_demo": False, "active": True}
    row = _fetchone(
        cur,
        """SELECT id, COALESCE(is_demo, FALSE) AS is_demo, COALESCE(active, TRUE) AS active,
                  to_jsonb(c)->>'display_timezone' AS display_timezone
             FROM companies c WHERE id=%s""",
        (company_id,),
    )
    return row or {}


def _company_today(company: dict) -> date:
    try:
        zone = ZoneInfo(company.get("display_timezone") or "Europe/Moscow")
    except (ZoneInfoNotFoundError, ValueError):
        zone = ZoneInfo("Europe/Moscow")
    return datetime.now(zone).date()


def _projects(cur, company_id: int, include_archived: bool) -> list[dict]:
    if not table_exists(cur, "projects"):
        return []
    archived_sql = "" if include_archived else " AND COALESCE(archived, FALSE) = FALSE"
    deleted_sql = " AND COALESCE(deleted, FALSE) = FALSE" if column_exists(cur, "projects", "deleted") else ""
    return _fetchall(
        cur,
        f"""SELECT id, name, client, status, budget, deadline,
                   COALESCE(archived, FALSE) AS archived, company_id
              FROM projects
             WHERE company_id=%s{archived_sql}{deleted_sql}
             ORDER BY id""",
        (company_id,),
    )


def _project_ids(projects: list[dict]) -> set[int]:
    return {int(item["id"]) for item in projects if item.get("id") is not None}


def _cash_balance(cur, company_id: int) -> tuple[Decimal, list[dict]]:
    records = []
    balance = Decimal("0.00")
    if table_exists(cur, "company_cash_events"):
        last = _fetchone(
            cur,
            """SELECT id, kind, amount, balance, note, actor_name, occurred_at, payment_id
                 FROM company_cash_events
                WHERE company_id=%s
                ORDER BY id DESC LIMIT 1""",
            (company_id,),
        )
        if last:
            balance = money(last.get("balance"))
        events = _fetchall(
            cur,
            """SELECT id, kind, amount, balance, note, actor_name, occurred_at, payment_id
                 FROM company_cash_events
                WHERE company_id=%s
                ORDER BY id""",
            (company_id,),
        )
        journal_total = Decimal("0.00")
        opened = False
        for event in events:
            kind = str(event.get("kind") or "")
            amount = money(event.get("amount"))
            if kind == "open":
                # A reopened shift carries the previous closing balance; counting
                # that opening again would double the cash remainder.
                signed = Decimal("0.00") if opened else amount
                journal_total = amount
                opened = True
            elif kind in CASH_IN_KINDS:
                signed = amount
                journal_total += amount
            elif kind in CASH_OUT_KINDS:
                signed = -amount
                journal_total -= amount
            else:
                signed = Decimal("0.00")
            records.append(make_record(
                record_id=event.get("id"),
                record_type="cash_event",
                document_type="Кассовая операция",
                amount=signed,
                status=kind,
                date_value=event.get("occurred_at"),
                title=f"Касса · {kind}",
                actor=event.get("actor_name"),
                basis=event.get("note"),
                previous=money_text(event.get("balance")),
                href=_href("accounting", tab="cash", documentId=event.get("id")),
            ))
        if events:
            balance = money(journal_total if opened or journal_total else balance)
    elif table_exists(cur, "company_money_accounts"):
        cash = _fetchone(
            cur,
            """SELECT id, name, kind, balance, opened
                 FROM company_money_accounts
                WHERE company_id=%s AND kind='cash'
                ORDER BY id LIMIT 1""",
            (company_id,),
        )
        if cash:
            balance = money(cash.get("balance"))
            records.append(make_record(
                record_id=cash.get("id"),
                record_type="money_account",
                document_type="Касса",
                amount=balance,
                status="открыта" if cash.get("opened") else "не открыта",
                title=cash.get("name") or "Касса",
                href=_href("accounting", tab="cash", documentId=cash.get("id")),
            ))
    if not records:
        records.append(make_record(
            record_id=0,
            record_type="money_account",
            document_type="Касса",
            amount=balance,
            status="нет операций",
            title="Касса",
            href=_href("accounting", tab="cash"),
        ))
    return money(balance), records


def _unposted_customer_receipts(cur, company_id: int) -> Decimal:
    if not table_exists(cur, "project_payments"):
        return Decimal("0.00")
    has_account = column_exists(cur, "project_payments", "money_account_code")
    account_sql = " AND COALESCE(money_account_code, '') = ''" if has_account else ""
    rows = _fetchall(
        cur,
        f"""SELECT id, amount, note
              FROM project_payments
             WHERE company_id=%s AND amount > 0{account_sql}
             ORDER BY id""",
        (company_id,),
    )
    reversed_ids = set()
    if table_exists(cur, "project_payments"):
        undos = _fetchall(
            cur,
            """SELECT note FROM project_payments
                WHERE company_id=%s AND amount < 0 AND note LIKE 'Сторно платежа #%%'""",
            (company_id,),
        )
        for row in undos:
            note = str(row.get("note") or "")
            digits = "".join(ch for ch in note.split("#", 1)[-1] if ch.isdigit() or ch == " ")
            number = digits.strip().split(" ")[0] if digits.strip() else ""
            if number.isdigit():
                reversed_ids.add(int(number))
    total = Decimal("0.00")
    for row in rows:
        note = str(row.get("note") or "").casefold().replace("ё", "е")
        if note.startswith(("оплата счета", "оплата бригаде", "возмещение", "выплата исполнителю", "оплата исполнителю", "сторно")):
            continue
        if int(row.get("id") or 0) in reversed_ids:
            continue
        total += money(row.get("amount"))
    return money(total)


def _bank_accounts(cur, company_id: int) -> tuple[Decimal, list[dict]]:
    records = []
    total = Decimal("0.00")
    if not table_exists(cur, "company_money_accounts"):
        records.append(make_record(
            record_id=0,
            record_type="money_account",
            document_type="Расчётный счёт",
            amount=0,
            status="нет счетов",
            title="Расчётный счёт",
            href=_href("accounting", tab="cash"),
        ))
        return total, records
    rows = _fetchall(
        cur,
        """SELECT id, code, name, kind, balance, opened
             FROM company_money_accounts
            WHERE company_id=%s AND kind <> 'cash'
            ORDER BY id""",
        (company_id,),
    )
    for account in rows:
        amount = money(account.get("balance"))
        total += amount
        records.append(make_record(
            record_id=account.get("id"),
            record_type="money_account",
            document_type="Банковский счёт",
            amount=amount,
            status="открыт" if account.get("opened") else "не открыт",
            title=account.get("name") or account.get("code") or "Счёт",
            href=_href("accounting", tab="cash", documentId=account.get("id")),
        ))
    if not records:
        records.append(make_record(
            record_id=0,
            record_type="money_account",
            document_type="Расчётный счёт",
            amount=0,
            status="нет счетов",
            title="Расчётный счёт",
            href=_href("accounting", tab="cash"),
        ))
    return money(total), records


def _internal_transfers(cur, company_id: int) -> tuple[Decimal, list[dict]]:
    records = []
    if not table_exists(cur, "company_money_transfers"):
        return Decimal("0.00"), records
    rows = _fetchall(
        cur,
        """SELECT t.id, t.amount, t.note, t.actor_name, t.occurred_at, t.company_total,
                  t.reverses_id, t.from_account_id, t.to_account_id
             FROM company_money_transfers t
            WHERE t.company_id=%s
            ORDER BY t.id""",
        (company_id,),
    )
    reversed_ids = {row.get("reverses_id") for row in rows if row.get("reverses_id")}
    for row in rows:
        if row.get("id") in reversed_ids or row.get("reverses_id"):
            contribution = Decimal("0.00")
            status = "сторно" if row.get("reverses_id") else "сторнирован"
        else:
            contribution = Decimal("0.00")
            status = "внутренний перевод"
        records.append(make_record(
            record_id=row.get("id"),
            record_type="money_transfer",
            document_type="Внутренний перевод",
            amount=contribution,
            status=status,
            date_value=row.get("occurred_at"),
            title=f"Перевод {money_text(row.get('amount'))}",
            actor=row.get("actor_name"),
            basis=row.get("note"),
            previous=money_text(row.get("company_total")),
            href=_href("accounting", tab="cash", documentId=row.get("id")),
            extra={"transferAmount": money_text(row.get("amount"))},
        ))
    return Decimal("0.00"), records


def _invoice_obligation_rows(cur, rows: list[dict]) -> dict:
    if not rows:
        return {}
    try:
        from backend.features.supplier_payments.obligation_registry import project_invoice_rows
    except ModuleNotFoundError:
        from features.supplier_payments.obligation_registry import project_invoice_rows
    return project_invoice_rows(cur, rows)


def _invoice_remaining(projection: dict) -> Decimal:
    remaining = money((projection or {}).get("remainingAmount"))
    return remaining if remaining > 0 else Decimal("0.00")


def _payables(cur, company_id: int, projects: list[dict], today: date) -> dict:
    records = []
    overdue = []
    if not table_exists(cur, "supplier_invoices"):
        return {"payables": records, "overdueInvoices": overdue}
    names = {str(item.get("name") or "") for item in projects}
    ids = _project_ids(projects)
    has_project_id = column_exists(cur, "supplier_invoices", "project_id")
    has_due = column_exists(cur, "supplier_invoices", "due_date")
    project_select = ", project_id" if has_project_id else ", NULL::int AS project_id"
    due_select = ", due_date" if has_due else ", NULL::date AS due_date"
    rows = _fetchall(
        cur,
        f"""SELECT id, company_id, supplier_name, project_name, invoice_number, invoice_date,
                   amount, paid_amount, status, paid_at{project_select}{due_select}
              FROM supplier_invoices
             WHERE company_id=%s
             ORDER BY id""",
        (company_id,),
    )
    projected = _invoice_obligation_rows(cur, rows)
    for row in rows:
        status = str(row.get("status") or "")
        if _norm(status) in CANCELLED_STATUSES:
            continue
        remaining = _invoice_remaining(projected.get((row.get("company_id"), row.get("id"))))
        if remaining <= 0:
            continue
        project_id = row.get("project_id")
        project_name = str(row.get("project_name") or "")
        if not _in_project_scope(project_id, project_name, ids, names, cur, company_id):
            continue
        record = make_record(
            record_id=row.get("id"),
            record_type="supplier_invoice",
            document_type="Счёт поставщика",
            amount=remaining,
            status=status,
            date_value=row.get("invoice_date"),
            title=f"Счёт {row.get('invoice_number') or row.get('id')} · {row.get('supplier_name') or 'поставщик'}",
            project_id=project_id,
            project_name=project_name,
            basis=row.get("supplier_name"),
            href=_href("accounting", tab="incoming", documentId=row.get("id"), projectId=project_id),
        )
        records.append(record)
        if _invoice_overdue(cur, company_id, row, today):
            overdue.append(dict(record, status=f"{status} · просрочен"))
    return {"payables": records, "overdueInvoices": overdue}


def _in_project_scope(project_id, project_name, ids, names, cur, company_id) -> bool:
    if project_id not in (None, ""):
        return int(project_id) in ids
    if project_name:
        if project_name in names:
            return True
        return _project_name_allowed(cur, company_id, project_name, ids)
    return True


def _invoice_overdue(cur, company_id, row, today) -> bool:
    due = _as_date(row.get("due_date") or row.get("payment_due"))
    if due:
        return due < today
    try:
        from backend.features.supplier_deal_parties.payment_deferral import (
            INVOICE_DEADLINE_SELECT,
            payment_deadline,
        )
    except ModuleNotFoundError:
        try:
            from features.supplier_deal_parties.payment_deferral import (
                INVOICE_DEADLINE_SELECT,
                payment_deadline,
            )
        except ModuleNotFoundError:
            return False
    if not table_exists(cur, "supplier_contract_versions"):
        return False
    try:
        found = _fetchone(
            cur,
            "SELECT invoice.* FROM (" + INVOICE_DEADLINE_SELECT + ") invoice WHERE invoice.invoice_id=%s AND invoice.company_id=%s",
            (row.get("id"), company_id),
        )
    except Exception:
        return False
    if not found:
        return False
    projection = payment_deadline(found, today)
    if not projection or projection.get("status") in {"waiting_acceptance", "paid", "cancelled", "review_required"}:
        return False
    return any(
        stage.get("remainingDays") is not None and int(stage.get("remainingDays")) < 0
        for stage in (projection.get("stages") or [])
    )


def _project_name_allowed(cur, company_id: int, project_name: str, allowed_ids: set[int]) -> bool:
    if not project_name or not table_exists(cur, "projects"):
        return True
    rows = _fetchall(
        cur,
        """SELECT id, COALESCE(archived, FALSE) AS archived
             FROM projects WHERE company_id=%s AND name=%s""",
        (company_id, project_name),
    )
    if not rows:
        return True
    return any(int(row["id"]) in allowed_ids for row in rows if row.get("id") is not None)


def _customer_receivables(cur, company_id: int, projects: list[dict], today: date) -> dict:
    records = []
    overdue = []
    if not table_exists(cur, "project_documents"):
        return {"receivables": records, "overdueActs": overdue}
    ids = _project_ids(projects)
    has_company = column_exists(cur, "project_documents", "company_id")
    has_project = column_exists(cur, "project_documents", "project_id")
    has_side = column_exists(cur, "project_documents", "side")
    if not has_company:
        return {"receivables": records, "overdueActs": overdue}
    project_select = "project_id" if has_project else "NULL::int AS project_id"
    side_select = ", side" if has_side else ", 'customer' AS side"
    rows = _fetchall(
        cur,
        f"""SELECT id, doc_type, number, doc_date, sign_status, amount, {project_select},
                   project_name, counterparty{side_select}
              FROM project_documents
             WHERE company_id=%s
             ORDER BY id""",
        (company_id,),
    )
    paid_by_doc = {}
    if table_exists(cur, "customer_act_payments") and table_exists(cur, "project_payments"):
        payments = _fetchall(
            cur,
            """SELECT cap.document_id, COALESCE(SUM(pp.amount),0) AS paid
                 FROM customer_act_payments cap
                 JOIN project_payments pp
                   ON pp.id=cap.payment_id AND pp.company_id=cap.company_id
                WHERE cap.company_id=%s
                GROUP BY cap.document_id""",
            (company_id,),
        )
        paid_by_doc = {row.get("document_id"): money(row.get("paid")) for row in payments}
    advanced_by_doc = {}
    if table_exists(cur, "customer_advance_entries"):
        advances = _fetchall(
            cur,
            """SELECT document_id, COALESCE(SUM(amount),0) AS applied
                 FROM customer_advance_entries
                WHERE company_id=%s
                GROUP BY document_id""",
            (company_id,),
        )
        advanced_by_doc = {row.get("document_id"): money(row.get("applied")) for row in advances}
    reviewed_ks3 = None
    if table_exists(cur, "customer_ks3_items"):
        reviewed_ks3 = {
            row.get("ks3_id")
            for row in _fetchall(
                cur,
                """SELECT DISTINCT ks3_id FROM customer_ks3_items WHERE company_id=%s""",
                (company_id,),
            )
        }
    names = {str(item.get("name") or "") for item in projects}
    for row in rows:
        doc_type = str(row.get("doc_type") or "")
        if "кс-3" not in _norm(doc_type):
            continue
        if has_side and _norm(row.get("side") or "customer") not in {"customer", "заказчик"}:
            continue
        if reviewed_ks3 is not None and row.get("id") not in reviewed_ks3:
            continue
        status = str(row.get("sign_status") or "")
        if _norm(status) in DRAFT_ACT_STATUSES or _norm(status) not in SIGNED_ACT_STATUSES:
            continue
        project_id = row.get("project_id")
        if not _in_project_scope(project_id, row.get("project_name"), ids, names, cur, company_id):
            continue
        paid = paid_by_doc.get(row.get("id"), Decimal("0.00"))
        advanced = advanced_by_doc.get(row.get("id"), Decimal("0.00"))
        remaining = money(row.get("amount")) - paid - advanced
        if remaining <= 0:
            continue
        record = make_record(
            record_id=row.get("id"),
            record_type="customer_act",
            document_type=doc_type or "Акт заказчика",
            amount=remaining,
            status=status,
            date_value=row.get("doc_date"),
            title=f"{doc_type or 'Акт'} {row.get('number') or row.get('id')}",
            project_id=project_id,
            project_name=row.get("project_name"),
            basis=row.get("counterparty"),
            href=_href("projects", tab="📁 Реестр", documentId=row.get("id"), projectId=project_id),
        )
        records.append(record)
        doc_date = _as_date(row.get("doc_date"))
        if doc_date and doc_date < today:
            overdue.append(dict(record))
    return {"receivables": records, "overdueActs": overdue}


def _performer_acts_overdue(cur, company_id: int, projects: list[dict], today: date) -> list[dict]:
    records = []
    if not table_exists(cur, "interim_acts"):
        return records
    ids = _project_ids(projects)
    names = {str(item.get("name") or ""): item for item in projects}
    has_project = column_exists(cur, "interim_acts", "project_id")
    project_select = ", project_id" if has_project else ", NULL::int AS project_id"
    rows = _fetchall(
        cur,
        f"""SELECT id, master_name, project, work_package, period_end, total_amount,
                   paid_amount, status{project_select}
              FROM interim_acts
             WHERE company_id=%s
             ORDER BY id""",
        (company_id,),
    )
    for row in rows:
        status = str(row.get("status") or "")
        if _norm(status) in DRAFT_ACT_STATUSES or _norm(status) in CANCELLED_STATUSES:
            continue
        if _norm(status) not in SIGNED_ACT_STATUSES:
            continue
        remaining = money(row.get("total_amount")) - money(row.get("paid_amount"))
        if remaining <= 0:
            continue
        project_id = row.get("project_id")
        project_name = str(row.get("project") or "")
        if not _in_project_scope(project_id, project_name, ids, set(names), cur, company_id):
            continue
        period_end = _as_date(row.get("period_end"))
        if not period_end or period_end >= today:
            continue
        records.append(make_record(
            record_id=row.get("id"),
            record_type="interim_act",
            document_type="Акт исполнителя",
            amount=remaining,
            status=status,
            date_value=row.get("period_end"),
            title=f"Акт {row.get('id')} · {row.get('master_name') or 'исполнитель'}",
            project_id=project_id or (names.get(project_name) or {}).get("id"),
            project_name=project_name,
            href=_href("accounting", tab="acts", documentId=row.get("id"), projectId=project_id),
        ))
    return records


def _overdue_payouts(cur, company_id: int, projects: list[dict], today: date) -> list[dict]:
    records = []
    ids = _project_ids(projects)
    if table_exists(cur, "brigade_contracts"):
        paid_map = {}
        if table_exists(cur, "brigade_payments"):
            paid_rows = _fetchall(
                cur,
                """SELECT contract_id, COALESCE(SUM(amount),0) AS paid
                     FROM brigade_payments
                    WHERE company_id=%s
                    GROUP BY contract_id""",
                (company_id,),
            )
            paid_map = {row.get("contract_id"): money(row.get("paid")) for row in paid_rows}
        has_paid = column_exists(cur, "brigade_contracts", "paid_amount")
        paid_select = ", paid_amount" if has_paid else ", 0 AS paid_amount"
        rows = _fetchall(
            cur,
            f"""SELECT id, project_id, project_name, brigade_name, total_amount, status, signed_at
                       {paid_select}
                  FROM brigade_contracts
                 WHERE company_id=%s
                 ORDER BY id""",
            (company_id,),
        )
        for row in rows:
            status = str(row.get("status") or "")
            if _norm(status) in CANCELLED_STATUSES or _norm(status) in DRAFT_ACT_STATUSES:
                continue
            project_id = row.get("project_id")
            if not _in_project_scope(project_id, row.get("project_name"), ids, {}, cur, company_id):
                continue
            paid = paid_map.get(row.get("id"), money(row.get("paid_amount")))
            remaining = money(row.get("total_amount")) - paid
            if remaining <= 0:
                continue
            signed_at = _as_date(row.get("signed_at"))
            if signed_at and signed_at >= today:
                continue
            if not signed_at:
                continue
            records.append(make_record(
                record_id=row.get("id"),
                record_type="brigade_contract",
                document_type="Выплата бригаде",
                amount=remaining,
                status=status,
                date_value=row.get("signed_at"),
                title=f"Бригада {row.get('brigade_name') or row.get('id')}",
                project_id=project_id,
                project_name=row.get("project_name"),
                href=_href("accounting", tab="contracts", documentId=row.get("id"), projectId=project_id),
            ))
    if table_exists(cur, "own_expenses") and column_exists(cur, "own_expenses", "company_id"):
        rows = _fetchall(
            cur,
            """SELECT id, employee_name, project_name, amount, status, date, description
                 FROM own_expenses
                WHERE company_id=%s AND status='Ожидает'
                ORDER BY id""",
            (company_id,),
        )
        for row in rows:
            expense_date = _as_date(row.get("date"))
            if expense_date and expense_date >= today:
                continue
            records.append(make_record(
                record_id=row.get("id"),
                record_type="own_expense",
                document_type="Возмещение сотруднику",
                amount=row.get("amount"),
                status=row.get("status"),
                date_value=row.get("date"),
                title=f"Трата {row.get('employee_name') or row.get('id')}",
                project_name=row.get("project_name"),
                basis=row.get("description"),
                href=_href("myexpenses", documentId=row.get("id")),
            ))
    return records


def _estimate_total(sections_json) -> Decimal:
    if not sections_json:
        return Decimal("0.00")
    try:
        sections = json.loads(sections_json) if isinstance(sections_json, str) else sections_json
    except (TypeError, ValueError, json.JSONDecodeError):
        return Decimal("0.00")
    total = Decimal("0.00")
    for section in sections or []:
        for item in (section or {}).get("items") or []:
            qty = _quantity(item.get("quantity") or 0)
            if item.get("lineTotal") or item.get("currentTotal") or item.get("total"):
                total += money(item.get("lineTotal") or item.get("currentTotal") or item.get("total"))
                continue
            work = money(item.get("priceWork") or item.get("price") or 0)
            material = money(item.get("priceMaterial") or 0)
            total += money(qty * (work + material) if qty else (work + material))
    return money(total)


def _project_spend(cur, company_id: int, project: dict) -> tuple[Decimal, list[dict]]:
    records = []
    total = Decimal("0.00")
    project_id = project.get("id")
    project_name = str(project.get("name") or "")
    if table_exists(cur, "expenses"):
        rows = _fetchall(
            cur,
            """SELECT id, amount, date, note, category, added_by, project, project_id, source, own_expense_id
                 FROM expenses
                WHERE company_id=%s
                  AND (project_id=%s OR (project_id IS NULL AND project=%s))
                ORDER BY id""",
            (company_id, project_id, project_name),
        )
        for row in rows:
            if row.get("own_expense_id") or str(row.get("source") or "") == "own_expense":
                continue
            amount = money(row.get("amount"))
            total += amount
            records.append(make_record(
                record_id=row.get("id"),
                record_type="expense",
                document_type="Расход объекта",
                amount=amount,
                status=row.get("category") or "",
                date_value=row.get("date"),
                title=row.get("note") or f"Расход {row.get('id')}",
                project_id=project_id,
                project_name=project_name,
                actor=row.get("added_by"),
                basis=row.get("note"),
                href=_href("accounting", tab="payments", documentId=row.get("id"), projectId=project_id),
            ))
    if table_exists(cur, "work_journal"):
        has_project = column_exists(cur, "work_journal", "project_id")
        project_clause = "(project_id=%s OR (project_id IS NULL AND project=%s))" if has_project else "project=%s"
        params = (company_id, project_id, project_name) if has_project else (company_id, project_name)
        rows = _fetchall(
            cur,
            f"""SELECT id, execution_total, total, date, description, status, confirmed_by, project
                      {', project_id' if has_project else ', NULL::int AS project_id'}
                 FROM work_journal
                WHERE company_id=%s AND {project_clause}
                ORDER BY id""",
            params,
        )
        labor = Decimal("0.00")
        labor_records = []
        for row in rows:
            if _norm(row.get("status")) != "подтверждено":
                continue
            amount = money(row.get("execution_total") if row.get("execution_total") not in (None, "") else row.get("total"))
            labor += amount
            labor_records.append(make_record(
                record_id=row.get("id"),
                record_type="work_journal",
                document_type="Подтверждённая работа",
                amount=amount,
                status=row.get("status") or "",
                date_value=row.get("date"),
                title=row.get("description") or f"Работа {row.get('id')}",
                project_id=project_id,
                project_name=project_name,
                actor=row.get("confirmed_by"),
                href=_href("projects", tab="Производство работ", documentId=row.get("id"), projectId=project_id),
            ))
        total += labor
        records.extend(labor_records)
    if table_exists(cur, "warehouse_invoices"):
        rows = _fetchall(
            cur,
            """SELECT id, total_with_vat, date, number, status, supplier_name, project
                 FROM warehouse_invoices
                WHERE company_id=%s AND project=%s
                ORDER BY id""",
            (company_id, project_name),
        )
        for row in rows:
            if _norm(row.get("status")) in CANCELLED_STATUSES:
                continue
            amount = money(row.get("total_with_vat"))
            total += amount
            records.append(make_record(
                record_id=row.get("id"),
                record_type="warehouse_invoice",
                document_type="Поставка материалов",
                amount=amount,
                status=row.get("status") or "",
                date_value=row.get("date"),
                title=f"Накладная {row.get('number') or row.get('id')}",
                project_id=project_id,
                project_name=project_name,
                basis=row.get("supplier_name"),
                href=_href("warehouse", documentId=row.get("id"), projectId=project_id),
            ))
    if table_exists(cur, "accountable_payments"):
        has_project = column_exists(cur, "accountable_payments", "project_id")
        project_clause = "(project_id=%s OR (project_id IS NULL AND project_name=%s))" if has_project else "project_name=%s"
        params = (company_id, project_id, project_name) if has_project else (company_id, project_name)
        company_clause = "company_id=%s AND " if column_exists(cur, "accountable_payments", "company_id") else ""
        if not company_clause:
            params = params[1:]
        rows = _fetchall(
            cur,
            f"""SELECT id, spent_amount, date, purpose, given_to, project_name, status
                 FROM accountable_payments
                WHERE {company_clause}{project_clause}
                ORDER BY id""",
            params,
        )
        for row in rows:
            amount = money(row.get("spent_amount"))
            if amount <= 0:
                continue
            total += amount
            records.append(make_record(
                record_id=row.get("id"),
                record_type="accountable_payment",
                document_type="Подотчёт",
                amount=amount,
                status=row.get("status") or "",
                date_value=row.get("date"),
                title=row.get("purpose") or f"Выдача {row.get('id')}",
                project_id=project_id,
                project_name=project_name,
                actor=row.get("given_to"),
                href=_href("accounting", tab="expenses", documentId=row.get("id"), projectId=project_id),
            ))
    return money(total), records


def _deviations(cur, company_id: int, projects: list[dict], today: date) -> dict:
    budget_records = []
    estimate_records = []
    deadline_records = []
    overspend_records = []
    estimates_by_project = {}
    if table_exists(cur, "estimates"):
        estimate_rows = _fetchall(
            cur,
            """SELECT id, project_id, project_name, name, version, status, sections_json, created_at
                 FROM estimates
                WHERE company_id=%s
                ORDER BY id""",
            (company_id,),
        )
        for row in estimate_rows:
            if _norm(row.get("status")) not in {"активная", "согласована", "согласовано"}:
                continue
            key = row.get("project_id") or row.get("project_name")
            estimates_by_project.setdefault(key, []).append(row)
    for project in projects:
        project_id = project.get("id")
        plan = money(project.get("budget"))
        spent, spend_rows = _project_spend(cur, company_id, project)
        difference = money(plan - spent)
        budget_records.append(make_record(
            record_id=project_id,
            record_type="project",
            document_type="Отклонение бюджета",
            amount=difference,
            status=project.get("status") or "",
            date_value=project.get("deadline"),
            title=project.get("name") or f"Объект {project_id}",
            project_id=project_id,
            project_name=project.get("name"),
            basis=f"бюджет {money_text(plan)} · расходы {money_text(spent)}",
            href=_href("projects", tab="Финансы", projectId=project_id),
            extra={"plan": money_text(plan), "fact": money_text(spent), "spendRecords": spend_rows},
        ))
        estimate_rows = estimates_by_project.get(project_id) or estimates_by_project.get(project.get("name")) or []
        estimate_total = Decimal("0.00")
        for estimate in estimate_rows:
            estimate_total += _estimate_total(estimate.get("sections_json"))
        estimate_diff = money(estimate_total - plan)
        if estimate_rows:
            first = estimate_rows[0]
            estimate_records.append(make_record(
                record_id=first.get("id"),
                record_type="estimate",
                document_type="Отклонение сметы",
                amount=estimate_diff,
                status=first.get("status") or "",
                date_value=first.get("created_at"),
                title=f"{project.get('name')} · {first.get('name') or 'смета'}",
                project_id=project_id,
                project_name=project.get("name"),
                basis=f"смета {money_text(estimate_total)} · бюджет {money_text(plan)}",
                previous=str(first.get("version") or ""),
                href=_href("projects", tab="Смета", projectId=project_id, documentId=first.get("id")),
            ))
        deadline = _as_date(project.get("deadline"))
        if deadline and deadline < today and _norm(project.get("status")) not in {"завершён", "завершен", "сдан"}:
            deadline_records.append(make_record(
                record_id=project_id,
                record_type="project",
                document_type="Просроченный срок",
                amount=0,
                status=project.get("status") or "",
                date_value=project.get("deadline"),
                title=project.get("name") or f"Объект {project_id}",
                project_id=project_id,
                project_name=project.get("name"),
                href=_href("projects", tab="Общее", projectId=project_id),
            ))
        if spent > plan and plan >= 0:
            overspend_records.append(make_record(
                record_id=project_id,
                record_type="project",
                document_type="Перерасход",
                amount=money(spent - plan),
                status=project.get("status") or "",
                date_value=project.get("deadline"),
                title=project.get("name") or f"Объект {project_id}",
                project_id=project_id,
                project_name=project.get("name"),
                basis=f"план {money_text(plan)} · факт {money_text(spent)}",
                href=_href("projects", tab="Финансы", projectId=project_id),
            ))
    return {
        "budgetDeviation": budget_records,
        "estimateDeviation": estimate_records,
        "deadlineOverdue": deadline_records,
        "overspend": overspend_records,
    }


def _history_records(cur, company_id: int) -> list[dict]:
    if not table_exists(cur, "audit_log"):
        return []
    actor_col = "user_name" if column_exists(cur, "audit_log", "user_name") else (
        "actor_name" if column_exists(cur, "audit_log", "actor_name") else None
    )
    details_col = "description" if column_exists(cur, "audit_log", "description") else (
        "details" if column_exists(cur, "audit_log", "details") else (
            "detail" if column_exists(cur, "audit_log", "detail") else None
        )
    )
    action_col = "action" if column_exists(cur, "audit_log", "action") else "event"
    created_col = "created_at" if column_exists(cur, "audit_log", "created_at") else "occurred_at"
    select_actor = f", {actor_col} AS actor" if actor_col else ", '' AS actor"
    select_details = f", {details_col} AS details" if details_col else ", '' AS details"
    rows = _fetchall(
        cur,
        f"""SELECT id, {action_col} AS action, {created_col} AS created_at
                   {select_actor}{select_details}
              FROM audit_log
             WHERE company_id=%s
             ORDER BY id DESC
             LIMIT 20""",
        (company_id,),
    )
    records = []
    for row in rows:
        records.append(make_record(
            record_id=row.get("id"),
            record_type="audit_event",
            document_type="История изменений",
            amount=0,
            status=row.get("action") or row.get("event") or "",
            date_value=row.get("created_at") or row.get("occurred_at"),
            title=str(row.get("action") or row.get("event") or f"Событие {row.get('id')}"),
            actor=row.get("actor") or row.get("user_name") or row.get("actor_name"),
            basis=row.get("details") or row.get("description") or row.get("detail"),
            href=_href("activitylog", documentId=row.get("id")),
        ))
    return records


def collect_records(cur, company_id: int, *, include_archived=False, today=None) -> dict[str, list[dict]]:
    if today is None:
        today = _company_today(_company_row(cur, company_id))
    projects = _projects(cur, company_id, include_archived)
    cash_total, cash_records = _cash_balance(cur, company_id)
    bank_total, bank_records = _bank_accounts(cur, company_id)
    unposted = _unposted_customer_receipts(cur, company_id)
    if unposted:
        bank_total = money(bank_total + unposted)
        bank_records.append(make_record(
            record_id=0,
            record_type="money_account",
            document_type="Расчётный счёт",
            amount=unposted,
            status="поступления без разноски",
            title="Поступления от заказчика",
            href=_href("accounting", tab="payments"),
        ))
    transfer_total, transfer_records = _internal_transfers(cur, company_id)
    money_records = []
    money_records.append(make_record(
        record_id=f"cash-{company_id}",
        record_type="money_account",
        document_type="Касса",
        amount=cash_total,
        status="остаток",
        title="Касса",
        href=_href("accounting", tab="cash"),
    ))
    for account in bank_records:
        if account.get("id") == 0 and money(account.get("amount")) == 0 and not table_exists(cur, "company_money_accounts"):
            continue
        money_records.append(account)
    payables = _payables(cur, company_id, projects, today)
    receivables = _customer_receivables(cur, company_id, projects, today)
    overdue_acts = list(receivables["overdueActs"]) + _performer_acts_overdue(cur, company_id, projects, today)
    deviations = _deviations(cur, company_id, projects, today)
    return {
        "cash": cash_records,
        "bank": bank_records,
        "moneyTotal": money_records,
        "internalTransfers": transfer_records,
        "receivables": receivables["receivables"],
        "payables": payables["payables"],
        "overdueInvoices": payables["overdueInvoices"],
        "overdueActs": overdue_acts,
        "overduePayouts": _overdue_payouts(cur, company_id, projects, today),
        "budgetDeviation": deviations["budgetDeviation"],
        "estimateDeviation": deviations["estimateDeviation"],
        "deadlineOverdue": deviations["deadlineOverdue"],
        "overspend": deviations["overspend"],
        "history": _history_records(cur, company_id),
        "_cashTotal": cash_total,
        "_bankTotal": bank_total,
        "_transferTotal": transfer_total,
        "_projects": projects,
    }


def metric_total(metric: str, records: list[dict], collected: dict) -> Decimal:
    if metric == "cash":
        return money(collected.get("_cashTotal"))
    if metric == "bank":
        return money(collected.get("_bankTotal"))
    if metric == "moneyTotal":
        return money(money(collected.get("_cashTotal")) + money(collected.get("_bankTotal")))
    if metric == "internalTransfers":
        return Decimal("0.00")
    if metric == "deadlineOverdue":
        return Decimal(len(records))
    return _sum_records(records)


def build_summary(cur, company_id: int, *, include_archived=False, today=None) -> dict:
    company = _company_row(cur, company_id)
    if not company:
        return {"available": False, "reason": "company_not_found"}
    # Take one business date for the header and all time-sensitive metrics.
    if today is None:
        today = _company_today(company)
    collected = collect_records(cur, company_id, include_archived=include_archived, today=today)
    metrics = []
    labels = {
        "cash": "Касса",
        "bank": "Банковские счета",
        "moneyTotal": "Общий остаток",
        "internalTransfers": "Внутренние переводы",
        "receivables": "Дебиторка",
        "payables": "Кредиторка",
        "overdueInvoices": "Просроченные счета",
        "overdueActs": "Просроченные акты",
        "overduePayouts": "Просроченные выплаты",
        "budgetDeviation": "Отклонение бюджета",
        "estimateDeviation": "Отклонение сметы",
        "deadlineOverdue": "Просроченные сроки",
        "overspend": "Перерасход",
    }
    groups = {
        "cash": "balances",
        "bank": "balances",
        "moneyTotal": "balances",
        "internalTransfers": "balances",
        "receivables": "obligations",
        "payables": "obligations",
        "overdueInvoices": "obligations",
        "overdueActs": "obligations",
        "overduePayouts": "obligations",
        "budgetDeviation": "deviations",
        "estimateDeviation": "deviations",
        "deadlineOverdue": "deviations",
        "overspend": "deviations",
    }
    for key in METRIC_KEYS:
        records = collected.get(key) or []
        total = metric_total(key, records, collected)
        metrics.append({
            "key": key,
            "group": groups[key],
            "label": labels[key],
            "amount": money_text(total) if key != "deadlineOverdue" else str(int(total)),
            "count": len([item for item in records if item.get("id") not in (0, "0")]),
            "unit": "count" if key == "deadlineOverdue" else "RUB",
        })
    return {
        "available": True,
        "companyId": company_id,
        "includeArchived": bool(include_archived),
        "isDemo": bool(company.get("is_demo")),
        "generatedOn": today.isoformat(),
        "metrics": metrics,
        "historyCount": len(collected.get("history") or []),
        "checks": {
            "cashMatchesJournal": money_text(collected.get("_cashTotal")),
            "moneyTotal": money_text(money(collected.get("_cashTotal")) + money(collected.get("_bankTotal"))),
            "internalTransfersNet": "0.00",
            "payablesMatchRecords": money_text(_sum_records(collected["payables"])),
            "receivablesMatchRecords": money_text(_sum_records(collected["receivables"])),
            "budgetDeviationMatchRecords": money_text(_sum_records(collected["budgetDeviation"])),
        },
    }


def records_for_metric(cur, company_id: int, metric: str, *, include_archived=False, today=None) -> dict:
    if metric not in METRIC_KEYS and metric != "history":
        raise ValueError("unknown_metric")
    collected = collect_records(cur, company_id, include_archived=include_archived, today=today)
    records = collected.get(metric) or []
    if metric == "history":
        total = Decimal(len(records))
        unit = "count"
        amount = str(int(total))
    else:
        total = metric_total(metric, records, collected)
        unit = "count" if metric == "deadlineOverdue" else "RUB"
        amount = str(int(total)) if metric == "deadlineOverdue" else money_text(total)
    public_records = []
    for item in records:
        public = dict(item)
        public.pop("spendRecords", None)
        public_records.append(public)
    if metric in {"deadlineOverdue", "history"}:
        record_sum = str(len(public_records))
    elif metric == "cash":
        record_sum = money_text(_sum_records(public_records))
        if not public_records:
            record_sum = money_text(collected.get("_cashTotal"))
    elif metric == "internalTransfers":
        record_sum = "0.00"
    else:
        record_sum = money_text(_sum_records(public_records))
    return {
        "companyId": company_id,
        "metric": metric,
        "amount": amount,
        "recordSum": record_sum,
        "matched": amount == record_sum,
        "unit": unit,
        "count": len(public_records),
        "records": public_records,
        "includeArchived": bool(include_archived),
    }
