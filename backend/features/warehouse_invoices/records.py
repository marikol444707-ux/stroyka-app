"""Invoice totals, duplicate search, and warehouse-invoice create/sync.

Moved verbatim from backend/main.py. main.py re-exports these names so existing
callers, registrations and tests keep working. Names that still live in main.py
are installed by bind_main_dependencies before any call. Those call wrappers
read main.py's current function, so a test that replaces a helper on main.py is
still the one that runs. The same lookup is used for the helpers tests replace
on main.py: the invoice link columns, the warehouse accounting columns, and the
supply invoice lookup. This module does not import backend.main.
"""

from ..warehouse_history.clock import movement_timestamp
from ..supply_runtime_schema import schema_ready
from fastapi import HTTPException
import json
import re
import psycopg2


# Filled by bind_main_dependencies. The names stay so the moved bodies are unchanged.
FINANCE_ROLES = None
MAIN_WAREHOUSE_WRITE_ROLES = None
PACKAGE_LIMIT_ROLES = None
PHYSICAL_RECEIPT_ROLES = None
PROJECT_WAREHOUSE_INVOICE_OVERRIDE_ROLES = None
WAREHOUSE_ROLES = None
WarehouseReceiptPolicyError = None
_apply_material_alias_to_invoice_item = None
_attach_supply_estimate_control = None
_canonicalize_invoice_items_from_estimate_control = None
_detect_cable_info = None
_enforce_supply_estimate_control = None
_ensure_cable_journal_row = None
_ensure_material_inspection_row = None
_float_or_zero = None
_journal_item_key = None
_json_list_or_empty = None
_lock_legacy_supply_writer = None
_lock_payment_document_writer = None
_norm_base_unit = None
_norm_key_text = None
_normalize_supplier_name_key = None
_payment_ledger_available = None
_positive_int_or_none = None
_project_company_id = None


class _LiveMapping:
    """Dict that still lives in main.py. Keys are read from the current dict."""

    def __init__(self):
        self._read = None

    def _bind_reader(self, read):
        self._read = read

    def _mapping(self):
        return self._read()

    def __getitem__(self, key):
        return self._mapping()[key]

    def __iter__(self):
        return iter(self._mapping())

    def __len__(self):
        return len(self._mapping())

    def __contains__(self, key):
        return key in self._mapping()

    def get(self, key, default=None):
        return self._mapping().get(key, default)

    def keys(self):
        return self._mapping().keys()

    def items(self):
        return self._mapping().items()

    def values(self):
        return self._mapping().values()

    def copy(self):
        return dict(self._mapping())


_receipt_workflow_deps = _LiveMapping()
_remember_supplier_alias = None
_require_unmanaged_payment_document = None
_resolve_work_company_context = None
_row_get = None
_run_project_ai_control_safely = None
_sql_norm_unit = None
_supplier_backfill_review_state = None
_supplier_extract_requisites = None
_supply_work_package = None
build_internal_receipt_number = None
build_invoice_number_lookup_keys = None
build_supplier_invoice_lock_keys = None
build_warehouse_invoice_lock_keys = None
effective_company_actors = None
get_db = None
has_legal_supplier_identity = None
match_supplier_invoice_duplicate = None
match_warehouse_invoice_duplicate = None
normalize_invoice_date = None
require_project_or_warehouse_access = None
resolve_warehouse_receipt_policy = None
supplier_related_ids = None
user_package_names = None
warehouse_invoice_accounting_required = None

def bind_main_dependencies(**deps):
    namespace = globals()
    for name, value in deps.items():
        existing = namespace.get(name)
        bind_reader = getattr(existing, "_bind_reader", None)
        if callable(bind_reader):
            bind_reader(value)
        else:
            namespace[name] = value


def _invoice_number_value(value) -> float:
    """Parse money/quantity from invoice OCR without turning units like 'м2' into 2."""
    if value is None:
        return 0.0
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip()
    if not text:
        return 0.0
    text = (
        text.replace("\xa0", " ")
        .replace("₽", "")
        .replace("руб.", "")
        .replace("руб", "")
        .replace("Р", "")
    )
    match = re.search(r"-?\d[\d\s.,]*", text)
    if not match:
        return 0.0
    raw = match.group(0).replace(" ", "")
    if "," in raw and "." in raw:
        if raw.rfind(",") > raw.rfind("."):
            raw = raw.replace(".", "").replace(",", ".")
        else:
            raw = raw.replace(",", "")
    else:
        raw = raw.replace(",", ".")
    try:
        return float(raw)
    except Exception:
        return 0.0

def _invoice_vat_rate(payload: dict) -> float:
    document = payload.get("document") if isinstance(payload.get("document"), dict) else {}
    vat_label = str(
        payload.get("vat")
        or payload.get("vatType")
        or payload.get("tax")
        or document.get("vat")
        or ""
    ).lower()
    rate = _invoice_number_value(
        payload.get("vatRate")
        or payload.get("vat_rate")
        or payload.get("vatPercent")
        or payload.get("vat_percent")
        or document.get("vatRate")
        or document.get("vat_rate")
    )
    if rate:
        return rate
    if "22" in vat_label:
        return 22
    if "20" in vat_label:
        return 20
    if "10" in vat_label:
        return 10
    return 0

def _normalize_invoice_totals_payload(payload: dict) -> dict:
    payload = dict(payload or {})
    totals = payload.get("totals") if isinstance(payload.get("totals"), dict) else {}
    document = payload.get("document") if isinstance(payload.get("document"), dict) else {}

    normalized_items = []
    raw_items = payload.get("items") or payload.get("positions") or []
    if not isinstance(raw_items, list):
        raw_items = []
    for idx, raw_item in enumerate(raw_items[:500], start=1):
        if not isinstance(raw_item, dict):
            continue
        item = dict(raw_item)
        qty = _invoice_number_value(item.get("quantity") or item.get("qty"))
        price = _invoice_number_value(
            item.get("priceWithVat")
            or item.get("price_with_vat")
            or item.get("price")
            or item.get("unitPrice")
            or item.get("unit_price")
        )
        line_total = _invoice_number_value(
            item.get("lineTotalWithVat")
            or item.get("line_total_with_vat")
            or item.get("lineTotal")
            or item.get("line_total")
            or item.get("total")
            or item.get("amount")
            or item.get("sum")
        )
        if not line_total and qty and price:
            line_total = round(qty * price, 2)
        if not price and qty and line_total:
            price = round(line_total / qty, 4)
        item["row"] = item.get("row") or idx
        item["name"] = str(item.get("name") or item.get("title") or item.get("materialName") or "").strip()
        item["quantity"] = qty
        item["unit"] = _norm_base_unit(item.get("unit") or "шт") or "шт"
        item["price"] = price
        item["lineTotal"] = line_total
        normalized_items.append(item)

    items_total = round(sum(_invoice_number_value(item.get("lineTotal")) for item in normalized_items), 2)
    total_base = _invoice_number_value(
        payload.get("totalBase")
        or payload.get("total_base")
        or payload.get("totalWithoutVat")
        or payload.get("total_without_vat")
        or totals.get("totalBase")
        or totals.get("total_base")
        or totals.get("totalWithoutVat")
        or totals.get("total_without_vat")
    )
    total_vat = _invoice_number_value(
        payload.get("totalVat")
        or payload.get("total_vat")
        or payload.get("vatAmount")
        or payload.get("vat_amount")
        or totals.get("totalVat")
        or totals.get("total_vat")
        or totals.get("vatAmount")
        or totals.get("vat_amount")
    )
    total_with_vat = _invoice_number_value(
        payload.get("totalWithVat")
        or payload.get("total_with_vat")
        or payload.get("grandTotal")
        or payload.get("grand_total")
        or payload.get("total")
        or payload.get("amount")
        or totals.get("totalWithVat")
        or totals.get("total_with_vat")
        or totals.get("grandTotal")
        or totals.get("grand_total")
        or totals.get("total")
        or totals.get("amount")
    )
    if not total_with_vat and items_total:
        total_with_vat = items_total
    if not total_with_vat and total_base and total_vat:
        total_with_vat = round(total_base + total_vat, 2)

    vat_label = str(payload.get("vat") or payload.get("tax") or document.get("vat") or "").strip()
    vat_label_lower = vat_label.lower()
    vat_rate = _invoice_vat_rate(payload)
    no_vat = "без" in vat_label_lower and "ндс" in vat_label_lower
    if no_vat:
        total_vat = 0
        if total_with_vat and not total_base:
            total_base = total_with_vat
    elif total_with_vat and total_vat and not total_base:
        total_base = round(total_with_vat - total_vat, 2)
    elif total_with_vat and total_base and not total_vat:
        total_vat = round(max(0, total_with_vat - total_base), 2)
    elif total_with_vat and vat_rate and not total_base and not total_vat:
        total_base = round(total_with_vat / (1 + vat_rate / 100), 2)
        total_vat = round(total_with_vat - total_base, 2)
    elif total_base and vat_rate and not total_vat and not total_with_vat:
        total_vat = round(total_base * vat_rate / 100, 2)
        total_with_vat = round(total_base + total_vat, 2)

    if not vat_label:
        vat_label = "Без НДС" if not vat_rate and not total_vat else f"С НДС {int(vat_rate or 20)}%"
    payload["items"] = normalized_items
    payload["totalBase"] = round(total_base, 2)
    payload["totalVat"] = round(total_vat, 2)
    payload["totalWithVat"] = round(total_with_vat, 2)
    payload["vat"] = vat_label
    return payload

def _warehouse_invoice_item_signature(item: dict) -> str:
    item = item or {}
    name = _norm_key_text(item.get("name") or item.get("materialName") or item.get("material_name") or "")
    unit = _norm_key_text(item.get("unit") or item.get("unitName") or item.get("unit_name") or "")
    qty = _float_or_zero(item.get("quantity"))
    price = _float_or_zero(item.get("price") or item.get("pricePerUnit") or item.get("price_per_unit"))
    line_total = _float_or_zero(item.get("lineTotal") or item.get("line_total") or item.get("total") or item.get("totalBase"))
    if line_total <= 0 and qty and price:
        line_total = qty * price
    return "|".join([name, unit, f"{qty:.4f}", f"{price:.2f}", f"{line_total:.2f}"])

def _warehouse_invoice_items_signature(items) -> str:
    signatures = [
        _warehouse_invoice_item_signature(item)
        for item in (items or [])
        if isinstance(item, dict)
    ]
    return "||".join(sorted(sig for sig in signatures if sig.strip("|")))

def _find_existing_warehouse_invoice_duplicate(cur, *, company_id, invoice_number, invoice_date, supplier_id, supplier_name, total_with_vat, items):
    # Do NOT default missing company_id to 1. Treat absence of company_id as unknown
    # to avoid accidental cross-tenant matching. If company_id is not provided,
    # return no duplicate (do not map NULL->1). This prevents mixing tenant data.
    company_id = _positive_int_or_none(company_id)
    if company_id is None:
        return None
    supplier_id = _positive_int_or_none(supplier_id)
    supplier_name_key = _normalize_supplier_name_key(supplier_name or "")
    input_total = _float_or_zero(total_with_vat)
    input_signature = _warehouse_invoice_items_signature(items)
    invoice_number_lookup_keys = list(build_invoice_number_lookup_keys(invoice_number))
    supplier_scope_ids = set(supplier_related_ids(cur, supplier_id)) if supplier_id else set()

    cur.execute(
        """
        SELECT id,supplier_id,supplier_name,total_with_vat,total_base,items,location,project,number,date
          FROM warehouse_invoices
         WHERE COALESCE(status,'Принята') <> 'Аннулирована'
           AND company_id=%s
           AND (
                COALESCE(date::text,'')=COALESCE(%s::text,'')
                OR regexp_replace(upper(COALESCE(number,'')), '[^[:alnum:]]', '', 'g')=ANY(%s)
           )
         ORDER BY id DESC
        """,
        (company_id, invoice_date, invoice_number_lookup_keys),
    )
    candidates = cur.fetchall() or []
    for candidate in candidates:
        candidate_supplier_id = _positive_int_or_none(_row_get(candidate, "supplier_id", 1))
        candidate_supplier_key = _normalize_supplier_name_key(_row_get(candidate, "supplier_name", 2, "") or "")
        same_supplier = bool(
            (supplier_scope_ids and candidate_supplier_id in supplier_scope_ids)
            or (supplier_name_key and candidate_supplier_key and supplier_name_key == candidate_supplier_key)
        )
        candidate_total = _float_or_zero(_row_get(candidate, "total_with_vat", 3) or _row_get(candidate, "total_base", 4))
        candidate_signature = _warehouse_invoice_items_signature(_json_list_or_empty(_row_get(candidate, "items", 5)))
        match = match_warehouse_invoice_duplicate(
            incoming_number=invoice_number,
            incoming_date=invoice_date,
            incoming_total=input_total,
            incoming_items_signature=input_signature,
            candidate_number=_row_get(candidate, "number", 8, ""),
            candidate_date=_row_get(candidate, "date", 9),
            candidate_total=candidate_total,
            candidate_items_signature=candidate_signature,
            same_supplier=same_supplier,
        )
        if match:
            return {
                "id": _row_get(candidate, "id", 0),
                "supplierName": _row_get(candidate, "supplier_name", 2, "") or "",
                "totalWithVat": candidate_total,
                "match": match,
            }
    return None

def _find_existing_supplier_invoice_duplicate(cur, *, company_id, invoice_number, invoice_date, project_name, supplier_id=None, supplier_name="", amount=0, warehouse_invoice_id=None, request_id=None, offer_id=None, original_draft_id=None):
    # Do NOT default missing company_id to 1. Treat absence of company_id as unknown
    # to avoid accidental cross-tenant matching. If company_id is not provided,
    # return no duplicate (do not map NULL->1). This prevents mixing tenant data.
    company_id = _positive_int_or_none(company_id)
    if company_id is None:
        return None
    warehouse_invoice_id = _positive_int_or_none(warehouse_invoice_id)
    supplier_id = _positive_int_or_none(supplier_id)
    supplier_name_key = _normalize_supplier_name_key(supplier_name or "")
    supplier_scope_ids = set(supplier_related_ids(cur, supplier_id)) if supplier_id else set()
    supplier_identity = (
        "ids:" + ",".join(str(value) for value in sorted(supplier_scope_ids))
        if supplier_scope_ids
        else "name:" + supplier_name_key if supplier_name_key else ""
    )
    request_id = _positive_int_or_none(request_id)
    offer_id = _positive_int_or_none(offer_id)
    invoice_date_key = normalize_invoice_date(invoice_date)
    invoice_number_lookup_keys = list(build_invoice_number_lookup_keys(invoice_number))
    for duplicate_lock_key in build_supplier_invoice_lock_keys(
        company_id=company_id,
        invoice_number=invoice_number,
        invoice_date=invoice_date,
        supplier_identity=supplier_identity,
        offer_id=offer_id,
        request_id=request_id,
        warehouse_invoice_id=warehouse_invoice_id,
    ):
        cur.execute(
            "SELECT pg_advisory_xact_lock(hashtext(%s))",
            (duplicate_lock_key,),
        )

    if warehouse_invoice_id:
        cur.execute(
            """
            SELECT id, warehouse_invoice_id, supplier_id, supplier_name, amount
              FROM supplier_invoices
             WHERE COALESCE(status,'') <> 'Аннулирован'
               AND company_id=%s
               AND warehouse_invoice_id=%s
             ORDER BY id DESC
             LIMIT 1
            """,
            (company_id, warehouse_invoice_id),
        )
        row = cur.fetchone()
        if row:
            return {
                "id": _row_get(row, "id", 0),
                "warehouseInvoiceId": _row_get(row, "warehouse_invoice_id", 1),
                "supplierName": _row_get(row, "supplier_name", 3, "") or "",
                "amount": _float_or_zero(_row_get(row, "amount", 4)),
                "match": "warehouse_invoice_id",
            }

    if not invoice_number_lookup_keys or not invoice_date_key:
        return None

    cur.execute(
        """
        SELECT id, warehouse_invoice_id, supplier_id, supplier_name, amount,
               request_id, offer_id, invoice_number, invoice_date
          FROM supplier_invoices
         WHERE COALESCE(status,'') <> 'Аннулирован'
           AND company_id=%s
           AND regexp_replace(upper(COALESCE(invoice_number,'')), '[^[:alnum:]]', '', 'g')=ANY(%s::text[])
           AND COALESCE(invoice_date::text,'')=COALESCE(%s::text,'')
         ORDER BY id DESC
        """,
        (company_id, invoice_number_lookup_keys, invoice_date_key),
    )
    for candidate in cur.fetchall() or []:
        candidate_id = _row_get(candidate, "id", 0)
        # The issuing route locked and validated this specific, unissued draft.
        # Continue looking for a real duplicate, including on another offer.
        if original_draft_id and candidate_id == original_draft_id:
            continue
        candidate_warehouse_id = _positive_int_or_none(_row_get(candidate, "warehouse_invoice_id", 1))
        candidate_supplier_id = _positive_int_or_none(_row_get(candidate, "supplier_id", 2))
        candidate_supplier_key = _normalize_supplier_name_key(_row_get(candidate, "supplier_name", 3, "") or "")
        candidate_amount = _float_or_zero(_row_get(candidate, "amount", 4))
        candidate_request_id = _positive_int_or_none(_row_get(candidate, "request_id", 5))
        candidate_offer_id = _positive_int_or_none(_row_get(candidate, "offer_id", 6))
        same_supplier = bool(
            (supplier_scope_ids and candidate_supplier_id in supplier_scope_ids)
            or (supplier_name_key and candidate_supplier_key and supplier_name_key == candidate_supplier_key)
        )
        match = match_supplier_invoice_duplicate(
            incoming_number=invoice_number,
            incoming_date=invoice_date,
            candidate_number=_row_get(candidate, "invoice_number", 7, ""),
            candidate_date=_row_get(candidate, "invoice_date", 8),
            same_supplier=same_supplier,
            same_offer=bool(
                offer_id and candidate_offer_id and offer_id == candidate_offer_id
            ),
            same_request=bool(
                request_id
                and candidate_request_id
                and request_id == candidate_request_id
            ),
        )
        if match:
            return {
                "id": candidate_id,
                "warehouseInvoiceId": candidate_warehouse_id,
                "supplierName": _row_get(candidate, "supplier_name", 3, "") or "",
                "amount": candidate_amount,
                "match": match,
            }
    return None

def _supplier_invoice_duplicate_score(row) -> int:
    status = str(_row_get(row, "status", default="") or "")
    score = 0
    if _float_or_zero(_row_get(row, "paid_amount", default=0)) > 0:
        score += 100
    if status in ("Оплачен", "Частично оплачен", "Оплачена", "Частично оплачена"):
        score += 70
    elif status in ("Утверждён", "Утвержден", "К оплате"):
        score += 30
    if _positive_int_or_none(_row_get(row, "warehouse_invoice_id")):
        score += 25
    if _positive_int_or_none(_row_get(row, "offer_id")):
        score += 15
    if _positive_int_or_none(_row_get(row, "request_id")):
        score += 12
    if str(_row_get(row, "file_url", default="") or "").strip():
        score += 5
    if str(_row_get(row, "photo_url", default="") or "").strip():
        score += 5
    return score

def _supplier_invoice_duplicate_summary(row) -> dict:
    return {
        "id": _row_get(row, "id"),
        "supplierId": _row_get(row, "supplier_id"),
        "supplierName": _row_get(row, "supplier_name", default="") or "",
        "invoiceNumber": _row_get(row, "invoice_number", default="") or "",
        "invoiceDate": str(_row_get(row, "invoice_date", default="") or ""),
        "projectName": _row_get(row, "project_name", default="") or "",
        "amount": _float_or_zero(_row_get(row, "amount", default=0)),
        "paidAmount": _float_or_zero(_row_get(row, "paid_amount", default=0)),
        "status": _row_get(row, "status", default="") or "",
        "warehouseInvoiceId": _row_get(row, "warehouse_invoice_id"),
        "offerId": _row_get(row, "offer_id"),
        "requestId": _row_get(row, "request_id"),
    }

def _supplier_invoice_duplicate_group_safety(cur, rows) -> dict:
    if len(rows or []) < 2:
        return {"safe": False, "reason": "В группе меньше двух документов"}
    amounts = {round(_float_or_zero(_row_get(row, "amount", default=0)), 2) for row in rows}
    if len(amounts) > 1:
        return {"safe": False, "reason": "В группе разные суммы счетов"}

    paid_rows = [
        row for row in rows
        if _float_or_zero(_row_get(row, "paid_amount", default=0)) > 0
        or str(_row_get(row, "status", default="") or "") in ("Оплачен", "Частично оплачен", "Оплачена", "Частично оплачена")
    ]
    if len(paid_rows) > 1:
        return {"safe": False, "reason": "В группе несколько документов с оплатой или оплаченным статусом"}

    supplier_ids = [
        _positive_int_or_none(_row_get(row, "supplier_id"))
        for row in rows
        if _positive_int_or_none(_row_get(row, "supplier_id"))
    ]
    supplier_keys = {
        _normalize_supplier_name_key(_row_get(row, "supplier_name", default="") or "")
        for row in rows
        if _normalize_supplier_name_key(_row_get(row, "supplier_name", default="") or "")
    }
    same_supplier = False
    if supplier_ids:
        related = set(supplier_related_ids(cur, supplier_ids[0]) or [supplier_ids[0]])
        same_supplier = all(supplier_id in related for supplier_id in supplier_ids)
        if not same_supplier and len(supplier_keys) <= 1:
            same_supplier = True
    else:
        same_supplier = len(supplier_keys) <= 1

    request_ids = {
        _positive_int_or_none(_row_get(row, "request_id"))
        for row in rows
        if _positive_int_or_none(_row_get(row, "request_id"))
    }
    offer_ids = {
        _positive_int_or_none(_row_get(row, "offer_id"))
        for row in rows
        if _positive_int_or_none(_row_get(row, "offer_id"))
    }
    same_chain = (len(request_ids) <= 1 and len(offer_ids) <= 1 and (bool(request_ids) or bool(offer_ids)))

    if not same_supplier and not same_chain:
        return {"safe": False, "reason": "Поставщик/цепочка не совпадают уверенно, нужна ручная сверка"}
    return {"safe": True, "reason": ""}

def _pick_supplier_invoice_canonical(rows):
    ordered = sorted(
        rows or [],
        key=lambda row: (-_supplier_invoice_duplicate_score(row), int(_row_get(row, "id", default=0) or 0)),
    )
    return ordered[0] if ordered else None

WAREHOUSE_INVOICE_ACCOUNTING_STATUSES = {
    "Нет фото",
    "На проверке",
    "Нужно уточнение",
    "К оплате",
    "Частично оплачена",
    "Оплачена",
    "Отклонена",
}

def _ensure_warehouse_invoice_accounting_columns(cur):
    if schema_ready(cur, {"warehouse_invoices": (
        "accounting_status", "accounting_comment", "accounting_updated_by",
        "accounting_updated_at", "paid_amount", "paid_at", "paid_by",
    )}):
        return
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS accounting_status VARCHAR(100)")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS accounting_comment TEXT")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS accounting_updated_by VARCHAR(255)")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS accounting_updated_at TIMESTAMP")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS paid_amount NUMERIC(14,2) DEFAULT 0")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS paid_at VARCHAR(50)")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS paid_by VARCHAR(255)")

def _ensure_invoice_document_link_columns(cur):
    if schema_ready(cur, {
        "supplier_invoices": ("company_id", "warehouse_invoice_id"),
        "warehouse_invoices": ("company_id", "supplier_invoice_id"),
    }):
        return
    cur.execute("ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS company_id INT")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS company_id INT")
    cur.execute("ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS warehouse_invoice_id INT")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS supplier_invoice_id INT")

def _find_supplier_invoice_for_supply(cur, request_id=None, offer_id=None, delivery=None):
    delivery = delivery or {}
    source_id = delivery.get('source_supplier_invoice_id')
    if source_id is not None or delivery.get('contract_version_id') is not None:
        # A frozen shipment must never be rebound to a newer invoice on receipt.
        cur.execute("""SELECT id FROM supplier_invoices
                       WHERE id=%s AND company_id=%s AND supplier_id=%s
                         AND request_id=%s AND offer_id=%s AND contract_version_id=%s
                         AND project_name=%s
                         AND COALESCE(NULLIF(work_package,''),'Основная')=%s
                         AND COALESCE(status,'') <> 'Аннулирован'
                       FOR SHARE""",
                    (source_id, delivery.get('company_id'), delivery.get('supplier_id'),
                     delivery.get('request_id'), delivery.get('offer_id'),
                     delivery.get('contract_version_id'), delivery.get('project'),
                     delivery.get('work_package') or 'Основная'))
        row = cur.fetchone()
        if not row:
            raise HTTPException(409, 'Исходный счёт поставки не найден или связь документов нарушена')
        return _row_get(row, 'id', 0)
    offer_id = int(offer_id or 0)
    request_id = int(request_id or 0)
    if offer_id:
        cur.execute("""SELECT id FROM supplier_invoices
                       WHERE offer_id=%s AND COALESCE(status,'') <> 'Аннулирован'
                       ORDER BY id DESC LIMIT 1""", (offer_id,))
        row = cur.fetchone()
        invoice_id = _row_get(row, "id", 0)
        if invoice_id:
            return invoice_id
    if request_id:
        cur.execute("""SELECT id FROM supplier_invoices
                       WHERE request_id=%s AND COALESCE(status,'') <> 'Аннулирован'
                       ORDER BY id DESC LIMIT 1""", (request_id,))
        row = cur.fetchone()
        return _row_get(row, "id", 0)
    return None

def _supplier_invoice_template_key(value: str) -> str:
    return _normalize_supplier_name_key(value or "")

def _supplier_invoice_template_json(value, fallback):
    if isinstance(value, (dict, list)):
        return value
    if not value:
        return fallback
    try:
        return json.loads(value)
    except Exception:
        return fallback

def _supplier_invoice_template_row(row):
    if not row:
        return None
    return {
        "id": row["id"],
        "supplierId": row.get("supplier_id") or 0,
        "supplierKey": row.get("supplier_key") or "",
        "supplierName": row.get("supplier_name") or "",
        "templateName": row.get("template_name") or "",
        "documentType": row.get("document_type") or "",
        "matchKeywords": _supplier_invoice_template_json(row.get("match_keywords"), []),
        "columnMap": _supplier_invoice_template_json(row.get("column_map"), {}),
        "sample": _supplier_invoice_template_json(row.get("sample_json"), {}),
        "active": bool(row.get("active", True)),
        "usageCount": int(row.get("usage_count") or 0),
        "lastUsedAt": str(row.get("last_used_at")) if row.get("last_used_at") else "",
        "updatedBy": row.get("updated_by") or "",
        "updatedAt": str(row.get("updated_at")) if row.get("updated_at") else "",
        "createdAt": str(row.get("created_at")) if row.get("created_at") else "",
    }

def _scan_invoice_supplier_name(payload: dict) -> str:
    payload = payload or {}
    for key in ("supplier", "supplierName", "supplier_name", "seller", "shipper", "consignor", "sender"):
        text = str(payload.get(key) or "").strip()
        if text:
            return text
    document = payload.get("document") if isinstance(payload.get("document"), dict) else {}
    for key in ("supplier", "supplierName", "seller"):
        text = str(document.get(key) or "").strip()
        if text:
            return text
    return ""

def _find_supplier_invoice_template(cur, payload: dict, company_id: int, supplier_id: int):
    document_type = str(payload.get("documentType") or payload.get("document_type") or "").strip()
    cur.execute("""SELECT * FROM supplier_invoice_templates
                   WHERE active=TRUE AND company_id=%s AND supplier_id=%s AND document_type=%s
                   ORDER BY updated_at DESC, id DESC LIMIT 1""", (company_id, supplier_id, document_type))
    row = cur.fetchone()
    return ({"row": row} if row else None), _scan_invoice_supplier_name(payload)

def _create_warehouse_invoice_record(data: dict, current_user: dict, *, x_company_id=None, x_company_mode=None, receipt_admission=True):
    import json as j
    try:
        from backend.features.quality_journals.invoice_receipt import invoice_quality_enabled, create_invoice_quality
    except ModuleNotFoundError:
        from features.quality_journals.invoice_receipt import invoice_quality_enabled, create_invoice_quality
    owned_quality = invoice_quality_enabled()
    resolved_receipt_project = None
    target_location = (data.get("location") or "").strip()
    target_project = (data.get("project") or "").strip() or (target_location if target_location and target_location != "Основной склад" else "")
    def _invoice_float(value, default=0.0):
        try:
            return float(str(value).replace(" ", "").replace(",", "."))
        except Exception:
            return default

    conn = get_db()
    cur = conn.cursor()
    conn.autocommit = False
    accounting_link = None
    try:
        try:
            from backend.features.material_traceability.guards import lock_distribution_compatible_stock
        except ModuleNotFoundError:
            from features.material_traceability.guards import lock_distribution_compatible_stock
        # Must precede even schema preparation and project lookups: a receipt
        # DDL lock followed by stock access reverses distribution's lock order.
        lock_distribution_compatible_stock(cur)
        ledger_present = _payment_ledger_available(cur)
        if not ledger_present:
            _lock_legacy_supply_writer(cur)
            _ensure_invoice_document_link_columns(cur)
            _ensure_warehouse_invoice_accounting_columns(cur)
        source_type = (data.get("sourceType") or "").strip()
        source_id = data.get("sourceId") or None
        supply_delivery_id = data.get("supplyDeliveryId") or None
        supply_request_id = data.get("supplyRequestId") or None
        supplier_invoice_id = int(data.get("supplierInvoiceId") or data.get("supplier_invoice_id") or 0) or None
        supplier_invoice_company_id = None
        if supplier_invoice_id:
            cur.execute("""SELECT project_name, warehouse_invoice_id, company_id
                           FROM supplier_invoices
                           WHERE id=%s AND COALESCE(status,'') <> 'Аннулирован'""", (supplier_invoice_id,))
            supplier_invoice_row = cur.fetchone()
            if not supplier_invoice_row:
                raise HTTPException(status_code=404, detail="Счёт поставщика для связи не найден")
            supplier_invoice_project = (_row_get(supplier_invoice_row, "project_name", 0, "") or "").strip()
            supplier_invoice_warehouse_id = _row_get(supplier_invoice_row, "warehouse_invoice_id", 1)
            supplier_invoice_company_id = _row_get(supplier_invoice_row, "company_id", 2)
            if supplier_invoice_project and target_project and supplier_invoice_project != target_project:
                raise HTTPException(status_code=400, detail="Счёт поставщика относится к другому объекту")
            if supplier_invoice_warehouse_id:
                raise HTTPException(status_code=409, detail="Счёт поставщика уже связан с другой складской накладной")
        if supply_delivery_id or source_type == "supply_delivery":
            raise HTTPException(status_code=400, detail="Накладная по поставке создаётся автоматически при приёмке поставки. Ручное создание отключено, чтобы не задвоить склад.")
        if target_project:
            source_type = source_type or "manual_project_invoice"
        else:
            source_type = source_type or "manual_main_invoice"
        claimed_company_id = _positive_int_or_none(data.get("companyId") or data.get("company_id"))
        project_company_id = None if owned_quality else _positive_int_or_none(_project_company_id(cur, target_project or target_location))
        request_company_id = None
        if supply_request_id:
            cur.execute("SELECT company_id FROM supply_requests WHERE id=%s", (supply_request_id,))
            request_company_id = _positive_int_or_none(_row_get(cur.fetchone(), "company_id", 0))
        resource_company_ids = {
            value for value in (
                _positive_int_or_none(supplier_invoice_company_id),
                request_company_id,
                project_company_id,
            ) if value
        }
        if len(resource_company_ids) > 1:
            raise HTTPException(status_code=409, detail="Связанные документы накладной относятся к разным компаниям")
        resource_company_id = next(iter(resource_company_ids), None)
        if claimed_company_id and resource_company_id and claimed_company_id != resource_company_id:
            raise HTTPException(status_code=409, detail="companyId не совпадает с компанией объекта или связанного документа")
        scope_cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            company_context = _resolve_work_company_context(
                scope_cur,
                current_user,
                resource_company_id or claimed_company_id,
                "write",
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
            )
        finally:
            scope_cur.close()
        company_id = int(company_context.get("companyId") or 0)
        actors = effective_company_actors(current_user, company_context)
        actor = actors[0] if len(actors) == 1 else {}
        if company_id <= 0 or not actor:
            raise HTTPException(status_code=409, detail="Компания складской накладной не определена")
        if (actor.get("role") or "") not in (PHYSICAL_RECEIPT_ROLES if receipt_admission else WAREHOUSE_ROLES):
            raise HTTPException(status_code=403, detail="Роль в выбранной компании не позволяет принимать складские накладные")
        current_user = actor
        if receipt_admission:
            try:
                from backend.features.warehouse_receipts.admission import require_standalone_receipt
            except ModuleNotFoundError:
                from features.warehouse_receipts.admission import require_standalone_receipt
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as receipt_cur:
                receipt_admission_result = require_standalone_receipt(receipt_cur, {**data, 'companyId': company_id, 'project': target_project}, current_user,
                    {'x_company_id': x_company_id, 'x_company_mode': x_company_mode}, _receipt_workflow_deps)
            original_urls = receipt_admission_result['originalUrls']
            data = {**data, 'photos': original_urls, 'photoUrls': original_urls,
                    'photoUrl': original_urls[0] if original_urls else '', 'pagesCount': len(original_urls)}
        if ledger_present:
            # Stock-table locks and physical-document serialization precede
            # company serialization; project row locks are acquired afterward.
            cur.execute('SELECT pg_advisory_xact_lock(%s,%s)', (1735289201, company_id))
        if target_project:
            try:
                from backend.features.project_access.service import resolve_project_parent
            except ModuleNotFoundError:
                from features.project_access.service import resolve_project_parent
            # A display name must not choose a tenant. Stock still uses names,
            # so require one unambiguous project inside the resolved company.
            resolved_receipt_project = resolve_project_parent(cur, actor, project_name=target_project, for_update=owned_quality)
        try:
            receipt_policy = resolve_warehouse_receipt_policy(
                data,
                target_project=target_project,
                role=current_user.get("role") or "",
            )
        except WarehouseReceiptPolicyError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc))
        inventory_only = bool(receipt_policy.get("inventoryOnly"))
        accounting_required = bool(receipt_policy.get("accountingRequired"))
        if inventory_only:
            source_type = "manual_main_receipt"
            data["supplierId"] = None
            data["supplierName"] = ""
            data["supplier"] = ""
            data["syncSupplierInvoice"] = False
        if target_project:
            require_project_or_warehouse_access(current_user, target_project)
        if supplier_invoice_id and current_user.get("role") not in FINANCE_ROLES:
            raise HTTPException(status_code=403, detail="Связать накладную со счётом поставщика может только бухгалтерия или руководство выбранной компании")
        if supplier_invoice_id and ledger_present:
            cur.execute('SELECT company_id,warehouse_invoice_id,status FROM supplier_invoices WHERE id=%s FOR UPDATE', (supplier_invoice_id,))
            live_invoice = cur.fetchone()
            if not live_invoice or live_invoice[0] != company_id or live_invoice[1] or live_invoice[2] == 'Аннулирован':
                raise HTTPException(409, 'Связь счёта изменилась. Повторите проверку документов')
            _require_unmanaged_payment_document(cur, 'invoice', supplier_invoice_id)
        if not target_project and current_user.get("role") not in MAIN_WAREHOUSE_WRITE_ROLES:
            raise HTTPException(
                status_code=403,
                detail="Ручную приходную накладную на основной склад может принять директор, замдиректора, снабженец или кладовщик. Прораб принимает накладные только на закреплённый объект.",
            )
        if supply_delivery_id:
            cur.execute("""SELECT id FROM warehouse_invoices
                           WHERE COALESCE(status,'Принята') <> 'Аннулирована'
                             AND supply_delivery_id=%s
                           LIMIT 1""", (supply_delivery_id,))
            if cur.fetchone():
                raise HTTPException(status_code=409, detail="По этой поставке накладная уже принята")
        if source_type and source_id:
            cur.execute("""SELECT id FROM warehouse_invoices
                           WHERE COALESCE(status,'Принята') <> 'Аннулирована'
                             AND company_id=%s
                             AND source_type=%s AND source_id=%s
                           LIMIT 1""", (company_id, source_type, source_id))
            if cur.fetchone():
                raise HTTPException(status_code=409, detail="По этому источнику накладная уже принята")
        invoice_number = (data.get("number") or "").strip()
        if inventory_only and not invoice_number:
            invoice_number = build_internal_receipt_number()
            data["number"] = invoice_number
        invoice_date = data.get("date") or None
        supplier_name = (data.get("supplierName") or "").strip()
        supplier_lookup_payload = {
            **(data or {}),
            "supplierName": supplier_name or data.get("supplier") or "",
            "supplier": data.get("supplier") or supplier_name,
        }
        from backend.features.supplier_invoice_templates.scope import receipt_supplier
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as supplier_cur:
            matched_supplier = None if inventory_only else receipt_supplier(supplier_cur, company_id, supplier_lookup_payload)
        if matched_supplier:
            data["supplierId"] = matched_supplier["id"]
            data["supplierName"] = matched_supplier["name"] or supplier_name
            supplier_name = data["supplierName"]
        if invoice_number:
            cur.execute("""SELECT id FROM warehouse_invoices
                           WHERE COALESCE(status,'Принята') <> 'Аннулирована'
                             AND company_id=%s
                             AND number=%s
                             AND COALESCE(date::text,'')=COALESCE(%s::text,'')
                             AND COALESCE(supplier_name,'')=%s
                             AND COALESCE(location,'')=%s
                           LIMIT 1""",
                        (company_id, invoice_number, invoice_date, supplier_name, target_location))
            duplicate = cur.fetchone()
            if duplicate:
                raise HTTPException(
                    status_code=409,
                    detail="Эта накладная уже есть в базе. Повторная загрузка отменена. Если в документе есть исправление, сначала аннулируйте старую накладную.",
                )
        items_list = data.get("items", []) or []
        if not isinstance(items_list, list):
            items_list = []
        normalized_invoice_items = []
        for raw_item in items_list:
            if not isinstance(raw_item, dict):
                continue
            item = dict(raw_item)
            item["workPackage"] = _supply_work_package(item.get("workPackage") or item.get("work_package") or data.get("workPackage") or data.get("work_package"))
            if target_project:
                item = _apply_material_alias_to_invoice_item(cur, target_project, item,
                    company_id=company_id, project_id=resolved_receipt_project['id'])
            normalized_invoice_items.append(item)
        items_list = normalized_invoice_items
        try:
            from backend.features.material_packaging import normalize_invoice_packaging_items
        except ModuleNotFoundError:
            from features.material_packaging import normalize_invoice_packaging_items
        try:
            from backend.features.material_traceability.receipt_lots import (
                create_receipt_lot,
                ensure_receipt_lot_schema,
            )
        except ModuleNotFoundError:
            from features.material_traceability.receipt_lots import (
                create_receipt_lot,
                ensure_receipt_lot_schema,
            )
        items_list = normalize_invoice_packaging_items(
            cur,
            items_list,
            company_id=company_id,
            supplier_id=data.get("supplierId") or data.get("supplier_id"),
        )
        if target_project:
            items_list = _attach_supply_estimate_control(
                cur,
                target_project,
                items_list,
                company_id=company_id,
            )
            items_list = _canonicalize_invoice_items_from_estimate_control(items_list)
            manual_project_invoice_override = (
                target_project
                and source_type.endswith("_project_invoice")
                and current_user.get("role") in PROJECT_WAREHOUSE_INVOICE_OVERRIDE_ROLES
            )
            _enforce_supply_estimate_control(
                items_list,
                source="накладная",
                allow_manual_project_override=manual_project_invoice_override,
                override_by=current_user.get("name") or current_user.get("email") or "",
            )
        photo_urls = data.get("photos") or data.get("photoUrls") or []
        if isinstance(photo_urls, str):
            try:
                photo_urls = j.loads(photo_urls)
            except Exception:
                photo_urls = [x.strip() for x in photo_urls.split(",") if x.strip()]
        if not isinstance(photo_urls, list):
            photo_urls = []
        photo_urls = [str(x).strip() for x in photo_urls if str(x or "").strip()]
        first_photo_url = (data.get("photoUrl") or (photo_urls[0] if photo_urls else "") or "").strip()
        if first_photo_url and first_photo_url not in photo_urls:
            photo_urls.insert(0, first_photo_url)
        pages_count = (len(photo_urls) if receipt_admission else
                       int(data.get("pagesCount") or data.get("pages_count") or len(photo_urls) or 1))
        warehouse_target = str(data.get("warehouseTarget") or data.get("warehouse_target") or ("object" if target_project else "main")).strip()
        warehouse_target = warehouse_target if warehouse_target in {"main", "object"} else ("object" if target_project else "main")
        selected_action = receipt_policy.get("selectedAction") or "receive_to_warehouse"
        material_match = data.get("materialMatch") or data.get("material_match") or []
        if isinstance(material_match, str):
            try:
                material_match = j.loads(material_match)
            except Exception:
                material_match = []
        if not isinstance(material_match, list):
            material_match = []
        normalized_invoice = _normalize_invoice_totals_payload({**data, "items": items_list})
        if source_type.startswith("scan_"):
            from backend.features.supplier_invoice_templates.amounts import scan_amount_errors
            amount_errors = scan_amount_errors(normalized_invoice)
            if amount_errors:
                raise HTTPException(422, "; ".join(amount_errors))
        items_list = normalized_invoice.get("items") or items_list
        from ..warehouse_receipts.discrepancies import apply_discrepancies
        apply_discrepancies(items_list)
        invoice_vat = normalized_invoice.get("vat") or data.get("vat") or "Без НДС"
        total_base = normalized_invoice.get("totalBase", 0)
        total_vat = normalized_invoice.get("totalVat", 0)
        total_with_vat = normalized_invoice.get("totalWithVat", 0)
        invoice_items_signature = _warehouse_invoice_items_signature(items_list)
        for duplicate_lock_key in build_warehouse_invoice_lock_keys(
            company_id=company_id,
            invoice_number=invoice_number,
            invoice_date=invoice_date,
            total_with_vat=total_with_vat,
            items_signature=invoice_items_signature,
        ):
            cur.execute(
                "SELECT pg_advisory_xact_lock(hashtext(%s))",
                (duplicate_lock_key,),
            )
        broad_duplicate = _find_existing_warehouse_invoice_duplicate(
            cur,
            company_id=company_id,
            invoice_number=invoice_number,
            invoice_date=invoice_date,
            supplier_id=data.get("supplierId") or data.get("supplier_id"),
            supplier_name=data.get("supplierName") or supplier_name,
            total_with_vat=total_with_vat,
            items=items_list,
        )
        if broad_duplicate:
            duplicate_supplier = (broad_duplicate.get("supplierName") or "поставщик не указан").strip()
            raise HTTPException(
                status_code=409,
                detail=(
                    "Эта накладная уже есть в базе, поэтому повторная загрузка отменена: "
                    + "№" + str(invoice_number)
                    + (" от " + str(invoice_date) if invoice_date else "")
                    + (" · " + duplicate_supplier if duplicate_supplier else "")
                    + ". Если в документе есть исправление, сначала аннулируйте старую накладную."
                ),
            )
        cur.execute("""INSERT INTO warehouse_invoices
                       (company_id,number,date,supplier_id,supplier_name,accepted_by,location,project,vat,items,
                        total_base,total_vat,total_with_vat,status,added_by,photo_url,
                        source_type,source_id,supply_delivery_id,supply_request_id,photo_urls,pages_count,
                        warehouse_target,selected_action,material_match_json,supplier_invoice_id)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                       RETURNING id""",
            (company_id,data.get("number",""),data.get("date") or None,data.get("supplierId") or None,data.get("supplierName",""),data.get("acceptedBy",""),target_location,target_project,invoice_vat,j.dumps(items_list,ensure_ascii=False),total_base,total_vat,total_with_vat,data.get("status","Принята"),data.get("addedBy",""),first_photo_url,source_type,source_id,supply_delivery_id,supply_request_id,j.dumps(photo_urls,ensure_ascii=False),pages_count,warehouse_target,selected_action,j.dumps(material_match,ensure_ascii=False),supplier_invoice_id))
        invoice_id = cur.fetchone()[0]
        # A few long-lived database schemas have an INSERT-side normalizer. Verify
        # that it did not drop the source lines before stock/history derives from them.
        if items_list:
            cur.execute("SELECT items FROM warehouse_invoices WHERE id=%s FOR UPDATE", (invoice_id,))
            stored_invoice_items = _json_list_or_empty(_row_get(cur.fetchone(), "items", 0, ""))
            if not stored_invoice_items:
                cur.execute(
                    "UPDATE warehouse_invoices SET items=%s WHERE id=%s",
                    (j.dumps(items_list, ensure_ascii=False), invoice_id),
                )
                cur.execute("SELECT items FROM warehouse_invoices WHERE id=%s", (invoice_id,))
                stored_invoice_items = _json_list_or_empty(_row_get(cur.fetchone(), "items", 0, ""))
                if not stored_invoice_items:
                    raise HTTPException(
                        status_code=500,
                        detail="Не удалось сохранить строки накладной; приход отменён до изменения остатков",
                    )
        ensure_receipt_lot_schema(cur)
        project_id = None
        if target_project and owned_quality:
            project_id = resolved_receipt_project['id']
            cur.execute('UPDATE warehouse_invoices SET project_id=%s WHERE id=%s AND company_id=%s',
                        (project_id, invoice_id, company_id))
        elif target_project:
            cur.execute("SELECT id FROM projects WHERE name=%s AND company_id=%s ORDER BY id LIMIT 1", (target_project, company_id))
            project_row = cur.fetchone()
            project_id = _positive_int_or_none(_row_get(project_row, "id", 0))
        if supplier_invoice_id:
            cur.execute("UPDATE supplier_invoices SET company_id=%s, warehouse_invoice_id=%s WHERE id=%s", (company_id, invoice_id, supplier_invoice_id))

        sup = data.get("supplierName","")
        rcv_date = data.get("date") or None
        accepted_by = data.get("acceptedBy") or data.get("addedBy") or current_user.get("name","")
        date_time = movement_timestamp()
        inspections_added = 0
        cables_added = 0
        stock_rows_added = 0
        history_added = 0
        lot_rows_added = 0
        restricted_packages = user_package_names(current_user) if current_user.get("role") in PACKAGE_LIMIT_ROLES else []

        for item_index, it in enumerate(items_list):
            name = (it.get("name") or "").strip()
            qty = _invoice_float(it.get("quantity"), 0)
            if not name or qty <= 0:
                continue
            unit = _norm_base_unit(it.get("unit") or "шт") or "шт"
            it["unit"] = unit
            price = _invoice_float(it.get("price"), 0)
            category = (it.get("category") or "").strip()
            work_package = _supply_work_package(it.get("workPackage") or it.get("work_package") or data.get("workPackage") or data.get("work_package"))
            it["workPackage"] = work_package
            if restricted_packages and work_package not in restricted_packages:
                raise HTTPException(status_code=403, detail="Нет доступа к разделу сметы накладной: " + work_package)

            if target_project:
                cur.execute(f"""SELECT id FROM materials
                               WHERE LOWER(name)=LOWER(%s)
                                 AND project=%s
                                 AND company_id=%s
                                 AND COALESCE(NULLIF(work_package,''),'Основная')=%s
                                 AND {_sql_norm_unit('unit')}=%s
                               ORDER BY id LIMIT 1 FOR UPDATE""",
                            (name, target_project, company_id, work_package, unit))
                row = cur.fetchone()
                if row:
                    cur.execute("""UPDATE materials
                                   SET quantity=COALESCE(quantity,0)+%s,
                                       unit=COALESCE(NULLIF(%s,''), unit),
                                       price=CASE WHEN %s > 0 THEN %s ELSE price END,
                                       category=COALESCE(NULLIF(%s,''), category)
                                   WHERE id=%s""",
                                (qty, unit, price, price, category, row[0]))
                else:
                    cur.execute("""INSERT INTO materials
                                      (name,unit,quantity,price,min_quantity,project,category,work_package,company_id)
                                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                                (name, unit, qty, price, 0, target_project, category, work_package, company_id))
                history_project = target_project
            else:
                cur.execute(f"""SELECT id FROM warehouse_main
                               WHERE LOWER(name)=LOWER(%s)
                                 AND company_id=%s
                                 AND {_sql_norm_unit('unit')}=%s
                               ORDER BY id LIMIT 1 FOR UPDATE""", (name, company_id, unit))
                row = cur.fetchone()
                if row:
                    cur.execute("""UPDATE warehouse_main
                                   SET quantity=COALESCE(quantity,0)+%s,
                                       unit=COALESCE(NULLIF(%s,''), unit),
                                       price=CASE WHEN %s > 0 THEN %s ELSE price END,
                                       category=COALESCE(NULLIF(%s,''), category)
                                   WHERE id=%s""",
                                (qty, unit, price, price, category, row[0]))
                else:
                    cur.execute("""INSERT INTO warehouse_main
                                      (name,unit,quantity,price,min_quantity,category,company_id)
                                   VALUES (%s,%s,%s,%s,%s,%s,%s)""",
                                (name, unit, qty, price, 0, category, company_id))
                history_project = "Основной склад"

            stock_rows_added += 1
            cur.execute("""INSERT INTO warehouse_history
                              (company_id,material,type,quantity,unit,date,project,issued_by,work_package,date_time,
                               source_type,source_id,source_invoice_id,source_invoice_line_index)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                        (company_id, name, "приход", qty, unit, rcv_date, history_project, current_user.get("name") or accepted_by, work_package, date_time,
                         source_type or "warehouse_invoice", invoice_id, invoice_id, item_index))
            receipt_history_id = cur.fetchone()[0]
            if owned_quality and target_project:
                cur.execute('UPDATE warehouse_history SET project_id=%s WHERE id=%s AND company_id=%s',
                            (project_id, receipt_history_id, company_id))
            history_added += 1
            if create_receipt_lot(
                cur,
                company_id=company_id,
                project_id=project_id,
                project_name=target_project,
                warehouse_location=history_project,
                warehouse_target=warehouse_target,
                warehouse_invoice_id=invoice_id,
                invoice_line_index=item_index,
                material_name=name,
                document_quantity=it.get("documentQuantity", qty),
                document_unit=it.get("documentUnit") or unit,
                received_quantity=qty,
                unit=unit,
                created_by=accepted_by,
            ):
                lot_rows_added += 1

            if target_project:
                if owned_quality:
                    quality = create_invoice_quality(cur, company_id=company_id, project_id=project_id,
                        invoice_id=invoice_id, line_index=item_index, name=name, quantity=qty, unit=unit,
                        work_package=work_package, cable_info=_detect_cable_info(name))
                    inspections_added += quality['inspections']
                    cables_added += quality['cables']
                    continue
                source_item_key = _journal_item_key(name, unit, qty, work_package, item_index)
                if _ensure_material_inspection_row(
                    cur,
                    project=target_project,
                    company_id=company_id,
                    material_name=name,
                    qty=qty,
                    unit=unit,
                    supplier=sup,
                    received_at=rcv_date,
                    invoice_id=invoice_id,
                    work_package=work_package,
                    source_type=source_type or "warehouse_invoice",
                    source_id=invoice_id,
                    source_item_key=source_item_key,
                ):
                    inspections_added += 1
                if _ensure_cable_journal_row(
                    cur,
                    project=target_project,
                    company_id=company_id,
                    cable_brand=name,
                    qty=qty,
                    supplier=sup,
                    received_at=rcv_date,
                    invoice_id=invoice_id,
                    work_package=work_package,
                    source_type=source_type or "warehouse_invoice",
                    source_id=invoice_id,
                    source_item_key=source_item_key,
                ):
                    cables_added += 1

        if accounting_required and data.get("syncSupplierInvoice") is not False and data.get("sync_supplier_invoice") is not False:
            # Accounting is part of receipt creation: failure must also roll
            # back stock, history, journals and any supplier enrichment.
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as accounting_cur:
                accounting_link = _sync_supplier_invoice_from_warehouse_in_transaction(
                    accounting_cur, invoice_id, data, current_user)
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close(); conn.close()
    _run_project_ai_control_safely(target_project, "warehouse_invoice:create", company_id)
    result = {
        "id": invoice_id,
        "ok": True,
        "number": invoice_number,
        "inventoryOnly": inventory_only,
        "accountingRequired": accounting_required,
        "stockRowsAdded": stock_rows_added,
        "historyAdded": history_added,
        "receiptLotsAdded": lot_rows_added,
        "inspectionsAdded": inspections_added,
        "cablesAdded": cables_added,
    }
    if accounting_link:
        result["supplierInvoiceId"] = accounting_link.get("id")
        result["accountingStatus"] = accounting_link.get("accountingStatus") or "На проверке"
        result["supplierId"] = accounting_link.get("supplierId")
        result["supplierName"] = accounting_link.get("supplierName")
    return result


def _sync_supplier_invoice_from_warehouse(warehouse_invoice_id: int, payload: dict = None, actor: dict = None):
    """Own a transaction for backfill callers; receipt creation uses the worker."""
    conn = get_db()
    conn.autocommit = False
    try:
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            if not _payment_ledger_available(cur):
                _ensure_warehouse_invoice_accounting_columns(cur)
                _ensure_invoice_document_link_columns(cur)
            result = _sync_supplier_invoice_from_warehouse_in_transaction(cur, warehouse_invoice_id, payload, actor)
        conn.commit()
        return result
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _sync_supplier_invoice_from_warehouse_in_transaction(cur, warehouse_invoice_id, payload=None, actor=None):
    """Caller owns transaction and schema preparation; no lifecycle or postcommit effects."""
    if cur.connection.autocommit:
        raise RuntimeError('Accounting sync requires an explicit transaction')
    payload = payload or {}
    actor = actor or {}
    review_uncertain_supplier_match = bool(
        payload.get("reviewUncertainSupplierMatch")
        or payload.get("review_uncertain_supplier_match")
        or payload.get("backfillReview")
        or payload.get("backfill_review")
    )
    ledger_present = _payment_ledger_available(cur)
    if ledger_present:
        _lock_payment_document_writer(cur, 'warehouse', warehouse_invoice_id)
    cur.execute(
        """
        SELECT id,number,date,supplier_id,supplier_name,location,project,items,
               total_base,total_vat,total_with_vat,photo_url,photo_urls,
               supplier_invoice_id,source_type,company_id,to_jsonb(warehouse_invoices)->>'selected_action' AS selected_action
          FROM warehouse_invoices
         WHERE id=%s AND COALESCE(status,'Принята') <> 'Аннулирована'
         FOR UPDATE
        """,
        (warehouse_invoice_id,),
    )
    warehouse_invoice = cur.fetchone()
    if not warehouse_invoice:
        raise HTTPException(status_code=404, detail="Складская накладная для бухгалтерии не найдена")
    company_id = _positive_int_or_none(warehouse_invoice.get('company_id'))
    if not company_id:
        raise HTTPException(409, 'Компания складской накладной требует сверки')
    for key in ('companyId', 'company_id'):
        if key in payload and _positive_int_or_none(payload[key]) != company_id:
            raise HTTPException(409, 'Компания запроса не совпадает с компанией накладной')
    if ledger_present:
        _require_unmanaged_payment_document(cur, 'warehouse', warehouse_invoice_id)
    if warehouse_invoice.get('selected_action') == 'supply_receipt_partial':
        raise HTTPException(409, 'Частичное поступление уже относится к счёту поставщика')
    existing_supplier_invoice_id = warehouse_invoice.get("supplier_invoice_id")
    if existing_supplier_invoice_id and warehouse_invoice_accounting_required(warehouse_invoice):
        existing_link = _lock_warehouse_sync_candidate(cur, existing_supplier_invoice_id, company_id,
                                                     warehouse_invoice_id, ledger_present)
        if existing_link.get('warehouse_invoice_id') != warehouse_invoice_id:
            raise HTTPException(409, 'Обратная связь счёта и накладной требует сверки')
        from backend.features.supplier_access.company_merge import document_relationship
        document_relationship(cur, warehouse_invoice.get("supplier_id"), company_id)
        return {"id": existing_supplier_invoice_id, "ok": True, "alreadyExists": True}
    if not warehouse_invoice_accounting_required(warehouse_invoice):
        raise HTTPException(
            status_code=409,
            detail="Приход на основной склад без поставщика не создаёт первичку и задолженность",
        )

    items = _json_list_or_empty(warehouse_invoice.get("items"))
    first_item = items[0] if items and isinstance(items[0], dict) else {}
    project_name = (
        warehouse_invoice.get("project")
        or (warehouse_invoice.get("location") if warehouse_invoice.get("location") != "Основной склад" else "")
        or ""
    )
    supplier_name = (
        payload.get("supplierName")
        or payload.get("supplier")
        or warehouse_invoice.get("supplier_name")
        or ""
    ).strip()
    supplier_payload = {
        **payload,
        "supplierName": supplier_name,
        "supplier": payload.get("supplier") or supplier_name,
        "sourceType": "max_invoice" if str(warehouse_invoice.get("source_type") or "").startswith("max_") else "warehouse_invoice",
        "sourceDetail": "Создано/обновлено из складской накладной #" + str(warehouse_invoice_id),
    }
    if warehouse_invoice.get("supplier_id") and not (supplier_payload.get("supplierId") or supplier_payload.get("supplier_id")):
        supplier_payload["supplierId"] = warehouse_invoice.get("supplier_id")

    supplier_id = warehouse_invoice.get("supplier_id")
    legal_supplier_identity = has_legal_supplier_identity(supplier_payload)
    if legal_supplier_identity and not supplier_id:
        identity_requisites = _supplier_extract_requisites(supplier_payload)
        for identity in sorted({identity_requisites.get(key, "") for key in ("inn", "ogrn")} - {""}):
            cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", ("supplier-legal:" + identity,))
    from backend.features.supplier_invoice_templates.scope import receipt_supplier
    matched_supplier = receipt_supplier(cur, company_id, supplier_payload)
    created_supplier = False
    if matched_supplier:
        supplier_id = matched_supplier["id"]
        supplier_name = matched_supplier["name"] or supplier_name
    elif supplier_name:
        req = _supplier_extract_requisites(supplier_payload)
        if legal_supplier_identity:
            cur.execute(
                """
                INSERT INTO suppliers
                    (name,phone,email,specialization,category,rating,status,
                     inn,kpp,ogrn,notes,source_type,source_detail)
                VALUES (%s,'','','','Материалы',5.0,'На проверке',%s,%s,%s,%s,%s,%s)
                RETURNING id,name
                """,
                (
                    supplier_name,
                    req.get("inn") or "",
                    req.get("kpp") or "",
                    req.get("ogrn") or "",
                    "Создано из складской накладной #" + str(warehouse_invoice_id),
                    supplier_payload["sourceType"],
                    supplier_payload["sourceDetail"],
                ),
            )
            supplier_row = cur.fetchone()
            supplier_id = supplier_row.get("id")
            supplier_name = supplier_row.get("name") or supplier_name
            created_supplier = True
            _remember_supplier_alias(cur, supplier_id, supplier_payload, source="warehouse_accounting")

    from backend.features.supplier_access.company_merge import document_relationship
    document_relationship(cur, supplier_id, company_id)

    review_state = {"needsReview": False, "reviewReason": "", "accountingStatus": "На проверке", "supplierInvoiceStatus": "На утверждении"}
    if review_uncertain_supplier_match or (supplier_name and not supplier_id):
        review_state = _supplier_backfill_review_state(
            cur,
            warehouse_invoice,
            supplier_payload,
            supplier_id=supplier_id,
            matched_supplier=matched_supplier,
            created_supplier=created_supplier,
        )
    supplier_invoice_status = review_state.get("supplierInvoiceStatus") or "На утверждении"
    accounting_status = review_state.get("accountingStatus") or "На проверке"
    accounting_comment = (
        "Нужно уточнение: " + review_state.get("reviewReason")
        if review_state.get("needsReview") and review_state.get("reviewReason")
        else "Первичка создана автоматически из складской накладной. Проверить реквизиты, сумму и фото перед оплатой."
    )

    invoice_number = str(payload.get("invoiceNumber") or payload.get("number") or warehouse_invoice.get("number") or "").strip()
    invoice_date = payload.get("invoiceDate") or payload.get("date") or warehouse_invoice.get("date") or None
    amount = _float_or_zero(payload.get("amount") or payload.get("totalWithVat") or warehouse_invoice.get("total_with_vat") or warehouse_invoice.get("total_base"))
    vat_amount = _float_or_zero(payload.get("vatAmount") or payload.get("totalVat") or warehouse_invoice.get("total_vat"))
    work_package = (
        payload.get("workPackage")
        or payload.get("work_package")
        or first_item.get("workPackage")
        or first_item.get("work_package")
        or ""
    )
    material_name = payload.get("materialName") or first_item.get("name") or ""
    photo_urls = _json_list_or_empty(warehouse_invoice.get("photo_urls"))
    photo_url = payload.get("photoUrl") or warehouse_invoice.get("photo_url") or (photo_urls[0] if photo_urls else "")
    file_url = payload.get("fileUrl") or payload.get("file_url") or ""
    description = payload.get("description") or (
        "Первичка по складской накладной #" + str(warehouse_invoice_id)
        + (" из MAX" if str(warehouse_invoice.get("source_type") or "").startswith("max_") else "")
    )

    duplicate_invoice = _find_existing_supplier_invoice_duplicate(
        cur,
        company_id=company_id,
        invoice_number=invoice_number,
        invoice_date=invoice_date,
        project_name=project_name,
        supplier_id=supplier_id,
        supplier_name=supplier_name,
        amount=amount,
        warehouse_invoice_id=warehouse_invoice_id,
    )
    if duplicate_invoice:
        supplier_invoice_id = duplicate_invoice.get("id")
        live_candidate = _lock_warehouse_sync_candidate(cur, supplier_invoice_id, company_id,
                                                      warehouse_invoice_id, ledger_present)
        linked_warehouse_id = live_candidate.get('warehouse_invoice_id')
        if not linked_warehouse_id:
            cur.execute(
                """
                UPDATE supplier_invoices
                   SET company_id=%s,
                       warehouse_invoice_id=%s,
                       supplier_id=COALESCE(supplier_id,%s),
                       supplier_name=COALESCE(NULLIF(supplier_name,''),%s),
                       status=CASE WHEN %s THEN %s ELSE status END
                 WHERE id=%s
                """,
                (company_id, warehouse_invoice_id, supplier_id, supplier_name, bool(review_state.get("needsReview")), supplier_invoice_status, supplier_invoice_id),
            )
        else:
            cur.execute(
                """
                UPDATE supplier_invoices
                   SET company_id=%s,
                       supplier_id=COALESCE(supplier_id,%s),
                       supplier_name=COALESCE(NULLIF(supplier_name,''),%s),
                       status=CASE WHEN %s THEN %s ELSE status END
                 WHERE id=%s
                """,
                (company_id, supplier_id, supplier_name, bool(review_state.get("needsReview")), supplier_invoice_status, supplier_invoice_id),
            )
        actor_name = actor.get("name") or actor.get("email") or "MAX"
        cur.execute(
            """
            UPDATE warehouse_invoices
               SET company_id=%s,
                   supplier_invoice_id=%s,
                   supplier_id=COALESCE(supplier_id,%s),
                   supplier_name=COALESCE(NULLIF(supplier_name,''),%s),
                   accounting_status=CASE WHEN %s THEN %s ELSE COALESCE(NULLIF(accounting_status,''),'На проверке') END,
                   accounting_comment=COALESCE(NULLIF(accounting_comment,''),'Первичка связана с уже существующим счетом поставщика без создания дубля.'),
                   accounting_updated_by=%s,
                   accounting_updated_at=NOW()
             WHERE id=%s
            """,
            (
                company_id,
                supplier_invoice_id,
                supplier_id,
                supplier_name,
                bool(review_state.get("needsReview")),
                accounting_status,
                actor_name,
                warehouse_invoice_id,
            ),
        )
        return {
            "id": supplier_invoice_id,
            "ok": True,
            "alreadyExists": True,
            "duplicateDocument": True,
            "supplierId": supplier_id,
            "supplierName": supplier_name,
            "warehouseInvoiceId": warehouse_invoice_id,
            "accountingStatus": accounting_status,
            "needsReview": bool(review_state.get("needsReview")),
            "reviewReason": review_state.get("reviewReason") or "",
        }

    supplier_invoice_id = None
    if invoice_number and (supplier_id or supplier_name):
        supplier_match_sql = []
        supplier_match_params = []
        if supplier_id:
            supplier_match_sql.append("supplier_id=%s")
            supplier_match_params.append(supplier_id)
        if supplier_name:
            supplier_match_sql.append("COALESCE(supplier_name,'')=%s")
            supplier_match_params.append(supplier_name)
        cur.execute(
            f"""
            SELECT id, warehouse_invoice_id
              FROM supplier_invoices
             WHERE COALESCE(status,'') <> 'Аннулирован'
               AND company_id=%s
               AND COALESCE(invoice_number,'')=%s
               AND COALESCE(invoice_date::text,'')=COALESCE(%s::text,'')
               AND COALESCE(project_name,'')=%s
               AND ({" OR ".join(supplier_match_sql)})
             ORDER BY id DESC
             LIMIT 1
            """,
            (company_id, invoice_number, invoice_date, project_name, *supplier_match_params),
        )
        existing = cur.fetchone()
        if existing:
            linked_warehouse_id = existing.get("warehouse_invoice_id")
            if linked_warehouse_id and int(linked_warehouse_id) != int(warehouse_invoice_id):
                raise HTTPException(status_code=409, detail="Счет поставщика уже связан с другой складской накладной")
            supplier_invoice_id = existing.get("id")

    if supplier_invoice_id:
        _lock_warehouse_sync_candidate(cur, supplier_invoice_id, company_id, warehouse_invoice_id, ledger_present)
        cur.execute(
            """
            UPDATE supplier_invoices
               SET company_id=%s,
                   warehouse_invoice_id=%s,
                   status=CASE WHEN %s THEN %s ELSE status END
             WHERE id=%s
            """,
            (company_id, warehouse_invoice_id, bool(review_state.get("needsReview")), supplier_invoice_status, supplier_invoice_id),
        )
    else:
        cur.execute(
            """
            INSERT INTO supplier_invoices
                (company_id,supplier_id,supplier_name,project_name,invoice_number,invoice_date,
                 amount,vat_amount,description,file_url,photo_url,status,
                 offer_id,request_id,payment_terms,material_name,work_package,warehouse_invoice_id)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,
                    NULL,NULL,%s,%s,%s,%s)
            RETURNING id
            """,
            (
                company_id,
                supplier_id,
                supplier_name,
                project_name,
                invoice_number,
                invoice_date or None,
                amount,
                vat_amount,
                description,
                file_url,
                photo_url,
                supplier_invoice_status,
                payload.get("paymentTerms") or payload.get("payment_terms") or "",
                material_name,
                work_package,
                warehouse_invoice_id,
            ),
        )
        supplier_invoice_id = cur.fetchone().get("id")

    actor_name = actor.get("name") or actor.get("email") or "MAX"
    cur.execute(
        """
        UPDATE warehouse_invoices
           SET company_id=%s,
               supplier_invoice_id=%s,
               supplier_id=COALESCE(supplier_id,%s),
               supplier_name=COALESCE(NULLIF(supplier_name,''),%s),
               accounting_status=CASE WHEN %s THEN %s ELSE COALESCE(NULLIF(accounting_status,''),'На проверке') END,
               accounting_comment=COALESCE(NULLIF(accounting_comment,''),%s),
               accounting_updated_by=%s,
               accounting_updated_at=NOW()
         WHERE id=%s
        """,
        (
            company_id,
            supplier_invoice_id,
            supplier_id,
            supplier_name,
            bool(review_state.get("needsReview")),
            accounting_status,
            accounting_comment,
            actor_name,
            warehouse_invoice_id,
        ),
    )
    return {
        "id": supplier_invoice_id,
        "ok": True,
        "supplierId": supplier_id,
        "supplierName": supplier_name,
        "warehouseInvoiceId": warehouse_invoice_id,
        "accountingStatus": accounting_status,
        "needsReview": bool(review_state.get("needsReview")),
        "reviewReason": review_state.get("reviewReason") or "",
    }

def _lock_warehouse_sync_candidate(cur, invoice_id, company_id, warehouse_invoice_id, ledger_present):
    """Company is already serialized when ledger exists; recheck before reuse."""
    cur.execute('''SELECT company_id,warehouse_invoice_id,status FROM supplier_invoices
                   WHERE id=%s FOR UPDATE''', (invoice_id,))
    row = cur.fetchone()
    if (not row or row.get('company_id') != company_id or row.get('status') == 'Аннулирован'
            or row.get('warehouse_invoice_id') not in (None, warehouse_invoice_id)):
        raise HTTPException(409, 'Связь счёта и складской накладной требует сверки')
    if ledger_present:
        _require_unmanaged_payment_document(cur, 'invoice', invoice_id, proposed_link=warehouse_invoice_id)
    return row
