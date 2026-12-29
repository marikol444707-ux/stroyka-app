"""Explicit, immutable M-4 header confirmation for an accepted receipt."""
import json
import re
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Optional

import psycopg2.extras
from fastapi import Depends, Header, HTTPException

from ..company_context.service import effective_company_actors
from ..supplier_offers.delivery_document import load_delivery_document_projections
from ..supplier_payments.partial_receipt_runtime import receipt_settlement_context


FINANCE_ROLES = ("директор", "зам_директора", "бухгалтер")
ACCEPTED = ("Принята", "К оплате", "Частично оплачена", "Оплачена")
FIELDS = ("companyId", "invoiceId", "name", "inn", "okpo")


def accepted_receipt_status(value):
    """Match the historical list projection (NULL/empty are accepted)."""
    return (value or "Принята") in ACCEPTED


def _text(value):
    return value.strip() if isinstance(value, str) else ""


def _okpo(value):
    value = _text(value)
    return value if re.fullmatch(r"[0-9]{8}(?:[0-9]{2})?", value) else ""


def _inn(value):
    value = _text(value)
    return value if re.fullmatch(r"[0-9]{10}(?:[0-9]{2})?", value) else ""


def _quantity(value):
    if not isinstance(value, (str, int, float, Decimal)) or isinstance(value, bool):
        return None
    try:
        number = Decimal(str(value).strip().replace(",", "."))
        if number.is_finite() and 0 <= number < 100000000 and number == number.quantize(Decimal(".000001")):
            return number
    except (InvalidOperation, ValueError):
        pass
    return None


def valid_receipt_lines(row):
    try:
        items = json.loads(row["items"]) if isinstance(row["items"], str) else row["items"]
    except (KeyError, ValueError, TypeError):
        return False
    if not isinstance(items, list) or not items:
        return False
    positive = False
    for line in items:
        if not isinstance(line, dict):
            return False
        qty = _quantity(line.get("quantity"))
        if (qty is None or not _text(line.get("name") or line.get("materialName"))
                or not _text(line.get("unit")) or line.get("conversionStatus") == "needs_review"
                or any(line.get(k) is not None and str(line[k]) != str(row["company_id"])
                       for k in ("companyId", "company_id"))
                or any(line.get(k) is not None and str(line[k]) != str(row["id"])
                       for k in ("invoiceId", "invoice_id"))):
            return False
        doc_qty = _quantity(line.get("documentQuantity"))
        if line.get("documentQuantity") is not None and doc_qty is None:
            return False
        if line.get("conversionStatus") == "confirmed" and (
                not _text(line.get("documentUnit")) or not doc_qty
                or not _quantity(line.get("packageContentQuantity"))):
            return False
        positive = positive or qty > 0
    return positive


def proposed_header(row, parties, profile):
    """Keep saved fields. Never supplement a conflicting historical identity."""
    parties = parties or {}
    buyer, consignee = parties.get("buyer") or {}, parties.get("consignee") or {}
    name = _text(buyer.get("fullName")) or _text(consignee.get("companyName"))
    old_inn = _text(buyer.get("inn"))
    okpo = _okpo(buyer.get("okpo"))
    if name and okpo:
        return None
    if not profile or profile.get("company_id") != row["company_id"]:
        return None
    full, short = _text(profile.get("full_name")), _text(profile.get("short_name"))
    inn = _inn(profile.get("inn"))
    if not inn or not (full or short):
        return None
    if old_inn and old_inn != inn:
        return None
    if not old_inn and name and name.casefold() not in (full.casefold(), short.casefold()):
        return None
    name, okpo = name or full or short, okpo or _okpo(profile.get("okpo"))
    if not okpo or len(name) > 1000:
        return None
    return dict(companyId=row["company_id"], invoiceId=row["id"], name=name, inn=inn, okpo=okpo)


def _saved_header(row):
    saved = row.get("receipt_order_header")
    if saved is None:
        return None
    if (not isinstance(saved, dict) or saved.get("companyId") != row["company_id"]
            or saved.get("invoiceId") != row["id"] or not _text(saved.get("name"))
            or not _inn(saved.get("inn")) or not _okpo(saved.get("okpo"))):
        raise HTTPException(409, "Сохранённая шапка М-4 требует сверки")
    return {key: saved[key] for key in FIELDS}


def register_receipt_order_header_routes(router, deps):
    get_db = deps["get_db"]
    get_current_user = deps["get_current_user"]
    resolve_context = deps["_resolve_work_company_context"]
    accounting_required = deps["warehouse_invoice_accounting_required"]

    def handle(invoice_id, user, company_header, mode_header, expected=None, *, save=False):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            context = resolve_context(cur, user, None, "write" if save else "read",
                                      x_company_id=company_header, x_company_mode=mode_header)
            actors = effective_company_actors(user, context)
            company_id = context.get("companyId")
            if (context.get("mode") != "company" or type(company_id) is not int or company_id <= 0
                    or len(actors) != 1 or actors[0].get("companyId") != company_id
                    or actors[0].get("role") not in FINANCE_ROLES):
                raise HTTPException(403, "Выберите компанию с доступом к бухгалтерским документам")
            # Lock the exact receipt on confirmation; never locate it by name.
            cur.execute("""SELECT id,company_id,status,items,project,location,selected_action,
                                  warehouse_target,supplier_id,supplier_name,supply_delivery_id,receipt_order_header
                           FROM warehouse_invoices WHERE id=%s AND company_id=%s"""
                        + (" FOR UPDATE" if save else ""), (invoice_id, company_id))
            row = cur.fetchone()
            if not row:
                raise HTTPException(404, "Приход не найден")
            if not accepted_receipt_status(row["status"]) or not accounting_required(row) or not valid_receipt_lines(row):
                raise HTTPException(409, "Нет подтверждённого бухгалтерского прихода для М-4")
            with conn.cursor() as settlement_cur:
                if receipt_settlement_context(settlement_cur, [invoice_id]).get(invoice_id, {}).get("receiptAccepted") is False:
                    raise HTTPException(409, "Приход требует сверки качества")
            parties = None
            if row.get("supply_delivery_id"):
                parties = load_delivery_document_projections(cur, [row["supply_delivery_id"]], strict=False).get(row["supply_delivery_id"])
                if not parties or parties.get("companyId") != company_id or parties.get("reviewRequired"):
                    raise HTTPException(409, "Требуется сверка сторон исходного документа")
            saved = _saved_header(row)
            if saved is not None:
                # Retry after an uncertain response has the same result. No overwrite.
                if save and expected != saved:
                    raise HTTPException(409, "Шапка М-4 уже закреплена. Откройте её повторно")
                return {"snapshot": saved, "proposal": None}
            cur.execute("""SELECT company_id,full_name,short_name,inn,okpo
                           FROM company_requisites WHERE company_id=%s ORDER BY id LIMIT 2"""
                        + (" FOR SHARE" if save else ""), (company_id,))
            profiles = cur.fetchall()
            proposal = proposed_header(row, parties, profiles[0] if len(profiles) == 1 else None)
            if not save:
                return {"snapshot": None, "proposal": proposal}
            if not proposal or expected != proposal:
                raise HTTPException(409, "Реквизиты изменились или не подтверждены. Откройте форму заново")
            cur.execute("""UPDATE warehouse_invoices SET receipt_order_header=%s
                           WHERE id=%s AND company_id=%s AND receipt_order_header IS NULL""",
                        (psycopg2.extras.Json({**proposal, "reviewedBy": actors[0].get("id"),
                                             "reviewedAt": datetime.now(timezone.utc).isoformat()}), invoice_id, company_id))
            if cur.rowcount != 1:
                raise HTTPException(409, "Шапка М-4 уже закреплена. Откройте её повторно")
            conn.commit()
            return {"snapshot": proposal, "proposal": None}
        except psycopg2.errors.UndefinedColumn as exc:
            conn.rollback()
            raise HTTPException(503, "Закрепление шапки М-4 пока недоступно") from exc
        finally:
            # Read-only and failed operations release all locks; committed writes are unaffected.
            conn.rollback()
            cur.close()
            conn.close()

    @router.get("/warehouse-invoices/{id}/receipt-order-header")
    def read_header(
        id: int,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        return handle(id, current_user, x_company_id, x_company_mode)

    @router.post("/warehouse-invoices/{id}/receipt-order-header")
    def confirm_header(
        id: int, data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        if data.get("confirm") is not True or not isinstance(data.get("expected"), dict):
            raise HTTPException(422, "Подтвердите просмотренные реквизиты М-4")
        return handle(id, current_user, x_company_id, x_company_mode, data["expected"], save=True)
