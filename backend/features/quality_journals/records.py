"""Delivery receipt, quality journal and cable journal helpers.

Moved verbatim from backend/main.py. main.py re-exports these names so existing
callers, registrations and tests keep working. Names that still live in main.py
are installed by bind_main_dependencies before any call. Those call wrappers
read main.py's current function, so a test that replaces a helper on main.py is
still the one that runs. The same lookup is used for the three helpers tests
replace on main.py: delivery history, the prepared delivery invoice, and the
journal source columns. This module does not import backend.main.
"""

from ..warehouse_history.clock import movement_timestamp
from ..input_validation import internal_error
from fastapi import HTTPException
import psycopg2


# Filled by bind_main_dependencies. The names stay so the moved bodies are unchanged.
CLIENT_ACCOUNT_ROLES = None
DELIVERY_SELECT = None
PACKAGE_LIMIT_ROLES = None
PHYSICAL_RECEIPT_ROLES = None
PLATFORM_STAFF_ROLES = None
WORKER_EXECUTION_ROLES = None
_attach_supply_estimate_control = None
_company_id_for_project_or_user = None
_cursor_rows_as_dicts = None
_enforce_supply_estimate_control = None
_ensure_invoice_document_link_columns = None
_ensure_supply_runtime_columns = None
_ensure_warehouse_invoice_accounting_columns = None
_find_supplier_invoice_for_supply = None
_float_or_zero = None
_json_list_or_empty = None
_lock_payment_document_writer = None
_norm_base_unit = None
_norm_key_text = None
_payment_ledger_available = None
_positive_int_or_none = None
_require_unmanaged_payment_document = None
_resolve_work_company_context = None
_row_get = None
_run_project_ai_control_safely = None
_sql_norm_unit = None
_supply_work_package = None
can_see_all_company_data = None
effective_company_actors = None
get_db = None
has_package_access = None
package_access_filter = None
require_project_or_warehouse_access = None
resolve_resource_company_actor = None
scoped_project_filter = None


def bind_main_dependencies(**deps):
    globals().update(deps)


def _detect_cable_info(name):
    import re as _re
    raw = (name or "").strip()
    up = raw.upper().replace("Ё", "Е")
    compact = _re.sub(r"[\s\"'«»()\\/._-]", "", up)
    start_prefixes = [
        "ВВГ", "АВВГ", "ВББШВ", "ВБШВ", "ПВВ", "ПВС", "ШВВП", "СИП", "КВВГ", "КГ",
        "ПУГВ", "ПВ1", "ПВ3", "ППГ", "ПУНП", "NYM", "NYY", "N2XH",
        "UTP", "FTP", "SFTP", "FUTP", "UUTP", "SFUTP", "UFTP", "FFTP",
        "CAT5", "CAT5E", "CAT6", "CAT6A", "LAN", "ETHERNET", "RG6", "RG59", "КОАКС",
        "КПС", "КПСЭ", "КПСВВ", "КПСНГ", "КСВВ", "КСПВ", "КСПЭВ", "КВПЭФ", "КВП",
        "ТППЭП", "ТПП", "ТПВ", "ШВЭВ", "ШВЭП", "КВК",
        "JYSTY", "JEH", "JHSTH", "JY", "JEHSTH"
    ]
    scs_markers = [
        "UTP", "FTP", "SFTP", "FUTP", "UUTP", "SFUTP", "UFTP", "FFTP",
        "CAT5", "CAT5E", "CAT6", "CAT6A", "LAN", "ETHERNET", "ВИТАЯПАРА", "КОАКС", "RG6", "RG59"
    ]
    fire_markers = ["КПС", "КПСЭ", "КПСВВ", "ОПС", "ПОЖАР", "FRLS", "FRHF", "ОГНЕСТ", "СИГНАЛИЗАЦ"]
    weak_markers = [
        "КСВВ", "КСПВ", "КСПЭВ", "КВПЭФ", "КВП", "ТППЭП", "ТПП", "ТПВ",
        "ШВЭВ", "ШВЭП", "КВК", "JYSTY", "JEH", "JHSTH", "JY", "ДОМОФОН", "ОХРАН", "КИП", "RS485", "RS232"
    ]
    non_cable_markers = [
        "КОРОБ", "РАСПАЕЧ", "РАСПРЕДЕЛ", "РАЗВЕТВ", "ПОДРОЗЕТ", "РОЗЕТК",
        "ВЫКЛЮЧАТ", "КЛЕММ", "НАКОНЕЧ", "ГИЛЬЗ", "МУФТ", "ВВОД", "САЛЬНИК",
        "КАБЕЛЬКАНАЛ", "КАБЕЛКАНАЛ", "КАНАЛКАБЕЛ", "ЛОТОК", "ГОФР", "ТРУБ",
        "КЛИПС", "СКОБ", "ХОМУТ", "ДЕРЖАТЕЛ", "ЗАЖИМ", "СТЯЖК",
        "ДЮБЕЛ", "САМОРЕЗ", "ШУРУП", "ГВОЗД", "БОЛТ", "ГАЙК", "ШАЙБ", "АНКЕР",
        "ПЕРЧАТ", "МЕШОК", "ВЕДРО", "ШПАТЕЛ", "ВАЛИК", "КИСТ",
        "КРАСК", "ШТУКАТУР", "ШПАКЛ"
    ]
    if any(p in compact for p in non_cable_markers):
        return {"isCable": False, "cableType": "", "cores": None, "section": None}
    brand_match = any(compact.startswith(p) for p in start_prefixes)
    named_cable = any(compact.startswith(p) for p in ["КАБЕЛ", "ПРОВОД", "ШНУР"])
    has_cable_mark = any(p in compact for p in start_prefixes if len(p) >= 3)
    has_structured_size = bool(_re.search(r"\d+\s*[х×x*]\s*\d+(?:[.,]\d+)?", raw, _re.IGNORECASE))
    is_cable = brand_match or named_cable or has_cable_mark or (
        has_structured_size and any(p in compact for p in ["НГLS", "НГАЛS", "FRLS", "FRHF"])
    )
    cable_type = ""
    if any(p in compact for p in fire_markers) and (any(p in compact for p in ["КПС", "ОПС", "ПОЖАР", "СИГНАЛИЗАЦ"]) or named_cable):
        cable_type = "Пожарная сигнализация"
    elif any(p in compact for p in scs_markers):
        cable_type = "СКС / интернет"
    elif any(p in compact for p in weak_markers):
        cable_type = "Слаботочка / сигнализация"
    elif is_cable:
        cable_type = "Силовой кабель"
    cores = None
    section = None
    if is_cable:
        m3 = _re.search(r"(\d+)\s*[х×x*]\s*(\d+)\s*[х×x*]\s*(\d+(?:[.,]\d+)?)", raw, _re.IGNORECASE)
        if m3:
            cores = int(m3.group(1)) * int(m3.group(2))
            section = float(m3.group(3).replace(",", "."))
        else:
            m2 = _re.search(r"(\d+)\s*[х×x*]\s*(\d+(?:[.,]\d+)?)", raw, _re.IGNORECASE)
            if m2:
                cores = int(m2.group(1))
                section = float(m2.group(2).replace(",", "."))
    return {"isCable": is_cable, "cableType": cable_type, "cores": cores, "section": section}

def _add_project_material(
    cur,
    name,
    unit,
    qty,
    price,
    project,
    work_package="",
    company_id=None,
    source_type="",
    source_id=None,
    source_invoice_id=None,
):
    try:
        stock_company_id = int(company_id)
    except (TypeError, ValueError):
        stock_company_id = 0
    if not name or not project or qty <= 0 or stock_company_id <= 0:
        return
    package_name = (work_package or "").strip()
    unit_name = _norm_base_unit(unit or "шт") or "шт"
    cur.execute(f"""SELECT id FROM materials
                   WHERE name=%s
                     AND project=%s
                     AND COALESCE(work_package,'')=%s
                     AND {_sql_norm_unit('unit')}=%s
                     AND company_id=%s
                   LIMIT 1""", (name, project, package_name, unit_name, stock_company_id))
    existing = cur.fetchone()
    if existing:
        cur.execute("UPDATE materials SET quantity=COALESCE(quantity,0)+%s, unit=%s, price=%s WHERE id=%s AND company_id=%s",
                    (qty, unit_name, price or 0, existing['id'] if isinstance(existing, dict) else existing[0], stock_company_id))
    else:
        cur.execute("""INSERT INTO materials (name, unit, quantity, price, min_quantity, project, category, work_package, company_id)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (name, unit_name, qty, price or 0, 0, project, "Закупка", package_name, stock_company_id))
    cur.execute(
        """INSERT INTO warehouse_history
               (company_id,material,type,quantity,unit,date,project,issued_by,work_package,date_time,
                source_type,source_id,source_invoice_id)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            stock_company_id,
            name,
            "приход (поставка)",
            qty,
            unit_name,
            __import__("datetime").date.today().isoformat(),
            project,
            "Снабжение",
            package_name,
            movement_timestamp(),
            source_type or None,
            source_id,
            source_invoice_id,
        ),
    )


def _add_main_warehouse_material(
    cur,
    name,
    unit,
    qty,
    price,
    work_package="",
    company_id=None,
    source_type="",
    source_id=None,
    source_invoice_id=None,
):
    try:
        stock_company_id = int(company_id)
    except (TypeError, ValueError):
        stock_company_id = 0
    if not name or qty <= 0 or stock_company_id <= 0:
        return
    package_name = (work_package or "").strip()
    unit_name = _norm_base_unit(unit or "шт") or "шт"
    cur.execute(f"""SELECT id FROM warehouse_main
                   WHERE LOWER(name)=LOWER(%s)
                     AND company_id=%s
                     AND {_sql_norm_unit('unit')}=%s
                   ORDER BY id LIMIT 1 FOR UPDATE""", (name, stock_company_id, unit_name))
    existing = cur.fetchone()
    if existing:
        cur.execute("""UPDATE warehouse_main
                       SET quantity=COALESCE(quantity,0)+%s,
                           unit=COALESCE(NULLIF(%s,''), unit),
                           price=CASE WHEN %s > 0 THEN %s ELSE price END
                       WHERE id=%s AND company_id=%s""",
                    (qty, unit_name, price or 0, price or 0,
                     existing['id'] if isinstance(existing, dict) else existing[0], stock_company_id))
    else:
        cur.execute("""INSERT INTO warehouse_main
                          (name,unit,quantity,price,min_quantity,category,company_id)
                       VALUES (%s,%s,%s,%s,%s,%s,%s)""",
                    (name, unit_name, qty, price or 0, 0, "Закупка", stock_company_id))
    cur.execute(
        """INSERT INTO warehouse_history
               (company_id,material,type,quantity,unit,date,project,issued_by,work_package,date_time,
                source_type,source_id,source_invoice_id)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            stock_company_id,
            name,
            "приход (поставка)",
            qty,
            unit_name,
            __import__("datetime").date.today().isoformat(),
            "Основной склад",
            "Снабжение",
            package_name,
            movement_timestamp(),
            source_type or None,
            source_id,
            source_invoice_id,
        ),
    )

def _create_delivery_quality_records(cur, delivery):
    name = (delivery.get('material_name') or '').strip()
    if not name:
        return
    delivery_id = delivery.get('id')
    project = delivery.get('project') or ''
    supplier = delivery.get('supplier_name') or ''
    qty = _float_or_zero(delivery.get('received_quantity'))
    unit = delivery.get('unit') or 'шт'
    work_package = (delivery.get('work_package') or delivery.get('workPackage') or '').strip()
    received_at = delivery.get('received_at') or __import__("datetime").date.today()
    source_item_key = _journal_item_key(name, unit, qty, work_package)
    try:
        _ensure_material_inspection_row(
            cur,
            project=project,
            company_id=delivery.get("company_id"),
            material_name=name,
            qty=qty,
            unit=unit,
            supplier=supplier,
            received_at=received_at,
            delivery_id=delivery_id,
            work_package=work_package,
            visual_result=delivery.get('quality_status') or 'Принято',
            remarks=delivery.get('quality_notes') or '',
            inspected=True,
            source_type="supply_delivery",
            source_id=delivery_id,
            source_item_key=source_item_key,
        )
    except Exception as e:
        print("DELIVERY INSPECTION ENSURE ERROR:", str(e))
    try:
        _ensure_cable_journal_row(
            cur,
            project=project,
            company_id=delivery.get("company_id"),
            cable_brand=name,
            qty=qty,
            supplier=supplier,
            received_at=received_at,
            delivery_id=delivery_id,
            work_package=work_package,
            source_type="supply_delivery",
            source_id=delivery_id,
            source_item_key=source_item_key,
        )
    except Exception as e:
        print("DELIVERY CABLE ENSURE ERROR:", str(e))

def _create_supply_delivery_history(cur, delivery, status=None, received_qty=None, confirmed_by=None):
    delivery_id = delivery.get('id')
    request_id = delivery.get('request_id')
    received_qty = _float_or_zero(received_qty if received_qty is not None else delivery.get('received_quantity'))
    status = status or delivery.get('status') or 'Принято'
    confirmed_by = confirmed_by if confirmed_by is not None else (delivery.get('received_by') or '')
    try:
        cur.execute("ALTER TABLE supply_history ADD COLUMN IF NOT EXISTS company_id INT")
        cur.execute("ALTER TABLE supply_history ADD COLUMN IF NOT EXISTS request_id INT")
        cur.execute("ALTER TABLE supply_history ADD COLUMN IF NOT EXISTS delivery_id INT")
        cur.execute("ALTER TABLE supply_history ADD COLUMN IF NOT EXISTS work_package VARCHAR(100)")
    except Exception as e:
        print("SUPPLY HISTORY MIGRATION ERROR:", str(e))
    company_id = _positive_int_or_none(delivery.get('company_id') or delivery.get('companyId'))
    if not company_id:
        print("SUPPLY HISTORY SKIPPED: у поставки нет компании")
        return
    if delivery_id:
        try:
            cur.execute("SELECT id, company_id FROM supply_history WHERE delivery_id=%s LIMIT 1", (delivery_id,))
            existing = cur.fetchone()
            if existing:
                existing_id = existing['id'] if isinstance(existing, dict) else existing[0]
                existing_company = _positive_int_or_none(existing['company_id'] if isinstance(existing, dict) else existing[1])
                if existing_company and existing_company != company_id:
                    print("SUPPLY HISTORY SKIPPED: запись относится к другой компании")
                    return
                cur.execute("""UPDATE supply_history SET company_id=%s, quantity=%s, status=%s, confirmed_by=%s, work_package=%s
                               WHERE id=%s AND (company_id IS NULL OR company_id=%s)""",
                            (company_id,
                             received_qty, status, confirmed_by, delivery.get('work_package') or delivery.get('workPackage') or '',
                             existing_id, company_id))
                return
        except Exception as e:
            print("SUPPLY HISTORY CHECK ERROR:", str(e))
    try:
        cur.execute("""INSERT INTO supply_history
                       (company_id, supplier_id, material_name, quantity, unit, price_per_unit, total_price,
                        project, date, status, confirmed_by, request_id, delivery_id, work_package)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (company_id,
                     delivery.get('supplier_id'), delivery.get('material_name'), received_qty, delivery.get('unit'),
                     _float_or_zero(delivery.get('price_per_unit')),
                     _float_or_zero(delivery.get('price_per_unit')) * received_qty,
                     delivery.get('project'), (delivery.get('received_at') or __import__("datetime").date.today()).date().isoformat()
                     if hasattr(delivery.get('received_at'), 'date') else (delivery.get('received_at') or __import__("datetime").date.today().isoformat()),
                     status, confirmed_by, request_id, delivery_id, delivery.get('work_package') or delivery.get('workPackage') or ''))
    except Exception as e:
        print("SUPPLY HISTORY LINKED INSERT ERROR:", str(e))

def _guard_delivery_accounting_write(cur, delivery):
    """Authorized caller holds stock, company and delivery locks, in that order."""
    try:
        from backend.features.supplier_payments.partial_receipt_runtime import supports_managed_receipts, verify_existing_receipt
    except ModuleNotFoundError:
        from features.supplier_payments.partial_receipt_runtime import supports_managed_receipts, verify_existing_receipt
    company_id = delivery.get('company_id')
    invoice_id = _find_supplier_invoice_for_supply(
        cur, request_id=delivery.get('request_id'),
        offer_id=delivery.get('offer_id'), delivery=delivery,
    )
    managed = supports_managed_receipts(cur, company_id, invoice_id)
    if managed and delivery.get('source_supplier_invoice_id') != invoice_id:
        raise HTTPException(409, 'Поставка не привязана к сохранённому счёту')
    cur.execute('''SELECT id,company_id,supplier_invoice_id,status FROM warehouse_invoices
                   WHERE supply_delivery_id=%s ORDER BY id LIMIT 2 FOR UPDATE''', (delivery['id'],))
    warehouses = cur.fetchall()
    if len(warehouses) > 1:
        raise HTTPException(409, 'У поставки несколько накладных. Нужна сверка')
    warehouse_id = warehouses[0]['id'] if warehouses else None
    for warehouse in warehouses:
        if (warehouse['company_id'] != company_id
                or warehouse['supplier_invoice_id'] not in (None, invoice_id)
                or warehouse['status'] == 'Аннулирована'):
            raise HTTPException(409, 'Связь накладной поставки требует сверки')
        if managed:
            if warehouse['supplier_invoice_id'] is not None:
                raise HTTPException(409, 'У накладной осталась старая связь со счётом')
            verify_existing_receipt(cur, company_id, invoice_id, warehouse['id'])
        else:
            _require_unmanaged_payment_document(cur, 'warehouse', warehouse['id'], proposed_link=invoice_id)
    if invoice_id:
        cur.execute('''SELECT company_id,warehouse_invoice_id,status FROM supplier_invoices
                       WHERE id=%s FOR UPDATE''', (invoice_id,))
        invoice = cur.fetchone()
        linked_warehouse = invoice['warehouse_invoice_id'] if invoice else None
        if linked_warehouse not in (None, warehouse_id):
            cur.execute('''SELECT 1 FROM warehouse_invoices w
                JOIN supply_deliveries d ON d.id=w.supply_delivery_id AND d.company_id=w.company_id
                WHERE w.id=%s AND w.company_id=%s AND d.offer_id=%s AND d.request_id=%s''',
                (linked_warehouse, company_id, delivery.get('offer_id'), delivery.get('request_id')))
            if not cur.fetchone():
                linked_warehouse = False
        if (not invoice or invoice['company_id'] != company_id
                or linked_warehouse is False
                or invoice['status'] == 'Аннулирован'):
            raise HTTPException(409, 'Связь счёта поставки требует сверки')
        if not managed:
            _require_unmanaged_payment_document(cur, 'invoice', invoice_id, proposed_link=warehouse_id)
    return invoice_id


def _ensure_supply_delivery_invoice(cur, delivery, received_qty=None, received_at=None, accepted_by=None):
    delivery_id = delivery.get('id')
    if not delivery_id:
        return None
    ledger_present = _payment_ledger_available(cur)
    source_invoice_id = None
    if ledger_present:
        source_invoice_id = _guard_delivery_accounting_write(cur, delivery)
        try:
            from backend.features.supplier_payments.partial_receipt_runtime import supports_managed_receipts
        except ModuleNotFoundError:
            from features.supplier_payments.partial_receipt_runtime import supports_managed_receipts
        if supports_managed_receipts(cur, delivery.get('company_id'), source_invoice_id):
            source_invoice_id = None  # Separate receipts share the invoice debt, not a legacy mirror.
    try:
        if not ledger_present:
            _prepare_legacy_delivery_invoice_columns(cur)
    except Exception as e:
        raise HTTPException(status_code=500, detail=internal_error(e))
    return _ensure_supply_delivery_invoice_prepared(
        cur, delivery, received_qty, received_at, accepted_by,
        source_checked=ledger_present, source_invoice_id=source_invoice_id,
    )


def _prepare_legacy_delivery_invoice_columns(cur):
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS company_id INT")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS source_type VARCHAR(100)")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS source_id INT")
    cur.execute("ALTER TABLE warehouse_invoices ALTER COLUMN source_id TYPE TEXT USING source_id::text")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS supply_delivery_id INT")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS supply_request_id INT")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS warehouse_target VARCHAR(50)")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS selected_action VARCHAR(100)")
    cur.execute("ALTER TABLE warehouse_invoices ADD COLUMN IF NOT EXISTS material_match_json TEXT")
    _ensure_warehouse_invoice_accounting_columns(cur)
    _ensure_invoice_document_link_columns(cur)


def _ensure_supply_delivery_invoice_prepared(cur, delivery, received_qty=None, received_at=None, accepted_by=None,
                                            *, source_checked=False, source_invoice_id=None):
    import json as _json
    from decimal import Decimal
    from datetime import date as _date
    from ..supplier_payments.legacy_receipt_tax import PARTIAL_ACTION, PARTIAL_LABEL
    delivery_id = delivery['id']
    try:
        cur.execute(
            "SELECT pg_advisory_xact_lock(hashtext(%s))",
            ("warehouse-invoice-delivery:" + str(delivery_id),),
        )
    except Exception:
        raise HTTPException(
            status_code=503,
            detail="Не удалось безопасно проверить повторную приёмку поставки",
        ) from None
    try:
        cur.execute("SELECT id,company_id,supplier_invoice_id,selected_action,items FROM warehouse_invoices WHERE supply_delivery_id=%s LIMIT 1", (delivery_id,))
        existing = cur.fetchone()
        if existing:
            existing_id = existing['id'] if isinstance(existing, dict) else existing[0]
            company_id = _company_id_for_project_or_user(
                cur,
                delivery.get('project') or "",
                explicit=delivery.get('company_id') or delivery.get('companyId'),
            )
            if not company_id:
                raise HTTPException(status_code=409, detail="Компания накладной поставки не определена")
            linked_supplier_invoice_id = source_invoice_id if source_checked else _find_supplier_invoice_for_supply(
                cur,
                request_id=delivery.get('request_id'),
                offer_id=delivery.get('offer_id'),
                delivery=delivery,
            )
            if (_row_get(existing, 'company_id', 1) != company_id
                    or _row_get(existing, 'supplier_invoice_id', 2) not in (None, linked_supplier_invoice_id)):
                raise HTTPException(409, 'Накладная уже связана с другой компанией или счётом. Нужна проверка')
            if _row_get(existing, 'selected_action', 3) == PARTIAL_ACTION:
                saved = _json_list_or_empty(_row_get(existing, 'items', 4))
                if (not linked_supplier_invoice_id or len(saved) != 1
                        or saved[0].get('receiptSupplierInvoiceId') != linked_supplier_invoice_id
                        or saved[0].get('deliveryId') != delivery_id):
                    raise HTTPException(409, 'Проверьте связь частичной приёмки со счётом')
                return existing_id
            if linked_supplier_invoice_id:
                cur.execute("""UPDATE warehouse_invoices
                               SET supplier_invoice_id=COALESCE(supplier_invoice_id,%s)
                               WHERE id=%s""", (linked_supplier_invoice_id, existing_id))
                cur.execute("""UPDATE supplier_invoices
                               SET company_id=%s, warehouse_invoice_id=COALESCE(warehouse_invoice_id,%s)
                               WHERE id=%s""", (company_id, existing_id, linked_supplier_invoice_id))
            return existing_id
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(
            status_code=503,
            detail="Не удалось безопасно проверить повторную приёмку поставки",
        ) from None
    received_qty = _float_or_zero(received_qty if received_qty is not None else delivery.get('received_quantity'))
    if received_qty <= 0:
        return None
    price = _float_or_zero(delivery.get('price_per_unit'))
    total = round(received_qty * price, 2)
    try:
        from backend.features.supplier_payments.receipt_vat_runtime import receipt_vat
    except ModuleNotFoundError:
        from features.supplier_payments.receipt_vat_runtime import receipt_vat
    receipt_tax = receipt_vat(cur, delivery, received_qty, legacy_invoice_id=source_invoice_id if source_checked else None)
    receipt_base = Decimal(receipt_tax['baseAmount']) if receipt_tax else total
    receipt_vat_amount = Decimal(receipt_tax['vatAmount']) if receipt_tax else 0
    if receipt_tax:
        total = float(receipt_tax['amount'])
    received_at = received_at or delivery.get('received_at') or _date.today()
    if hasattr(received_at, "date"):
        date_value = received_at.date().isoformat()
    else:
        date_value = str(received_at)[:10] if received_at else _date.today().isoformat()
    item = {
        "name": delivery.get('material_name') or "",
        "quantity": received_qty,
        "unit": delivery.get('unit') or "шт",
        "price": price,
        "category": "Закупка",
        "total": total,
        "source": "supply_delivery",
        "deliveryId": delivery_id,
        "requestId": delivery.get('request_id'),
        "workPackage": _supply_work_package(delivery.get('work_package') or delivery.get('workPackage')),
    }
    project = delivery.get('project') or ""
    receipt_target = delivery.get('receipt_warehouse_target')
    if receipt_target is None:
        try:
            from backend.features.supply_requests.delivery_destination import effective_destination
        except ModuleNotFoundError:
            from features.supply_requests.delivery_destination import effective_destination
        receipt_target = effective_destination(
            project, delivery.get('delivery_warehouse_target') or delivery.get('deliveryWarehouseTarget'))
    physical_main = receipt_target == 'main'
    invoice_location = 'Основной склад' if physical_main else project
    # Keep the procurement object on the invoice. Payment, approval and the
    # supplier-invoice link authorize by this project; the physical warehouse
    # is location + warehouse_target, not an empty project.
    invoice_project = project
    invoice_target = 'main' if physical_main else 'object'
    company_id = _company_id_for_project_or_user(
        cur,
        project,
        explicit=delivery.get('company_id') or delivery.get('companyId'),
    )
    if not company_id:
        raise HTTPException(status_code=409, detail="Компания накладной поставки не определена")
    items = [item]
    if project:
        items = _attach_supply_estimate_control(
            cur,
            project,
            items,
            exclude_request_id=delivery.get('request_id'),
            company_id=company_id,
        )
        from ..supply_requests.outside_delivery import apply_receipt_decision
        if not apply_receipt_decision(cur, delivery, items[0]):
            _enforce_supply_estimate_control(items, source="накладная поставки")
    number = delivery.get('waybill_number') or ("Поставка-" + str(delivery_id))
    linked_supplier_invoice_id = source_invoice_id if source_checked else _find_supplier_invoice_for_supply(
        cur,
        request_id=delivery.get('request_id'),
        offer_id=delivery.get('offer_id'),
        delivery=delivery,
    )
    vat_label = "НДС по строке счёта" if receipt_tax else "Без НДС"
    if linked_supplier_invoice_id and not receipt_tax and delivery.get("offer_id"):
        from ..supplier_payments.receipt_vat_runtime import whole_invoice_tax
        vat_label, receipt_base, receipt_vat_amount = whole_invoice_tax(
            cur, company_id, linked_supplier_invoice_id, delivery, Decimal(str(total)))
    action = 'supply_receipt'
    if vat_label == PARTIAL_LABEL:
        # Keep the debt on the original invoice. A fragment cannot be its 1:1 mirror.
        items[0]['receiptSupplierInvoiceId'] = linked_supplier_invoice_id
        linked_supplier_invoice_id = None
        action = PARTIAL_ACTION
    receipt_originals = delivery.get('receipt_original_urls') or ([delivery['photo_url']] if delivery.get('photo_url') else [])
    try:
        cur.execute("""INSERT INTO warehouse_invoices
	                       (company_id,number,date,supplier_id,supplier_name,accepted_by,location,project,vat,
	                        items,total_base,total_vat,total_with_vat,status,added_by,photo_url,
	                        source_type,source_id,supply_delivery_id,supply_request_id,photo_urls,pages_count,
	                        warehouse_target,selected_action,material_match_json)
	                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
	                       RETURNING id""",
	                    (company_id, number, date_value, delivery.get('supplier_id'), delivery.get('supplier_name') or "",
                         accepted_by or delivery.get('received_by') or "", invoice_location, invoice_project, vat_label,
                         _json.dumps(items, ensure_ascii=False), receipt_base, receipt_vat_amount, total,
		                     "Принята", accepted_by or delivery.get('received_by') or "Снабжение",
		                     delivery.get('photo_url') or "", "supply_delivery", delivery_id,
		                     delivery_id, delivery.get('request_id'),
	                         _json.dumps(receipt_originals, ensure_ascii=False),
	                         len(receipt_originals) or 1, invoice_target, action, _json.dumps([], ensure_ascii=False)))
        new_id = cur.fetchone()
        warehouse_invoice_id = new_id['id'] if isinstance(new_id, dict) else new_id[0]
        if linked_supplier_invoice_id:
            cur.execute("UPDATE warehouse_invoices SET supplier_invoice_id=%s WHERE id=%s", (linked_supplier_invoice_id, warehouse_invoice_id))
            cur.execute("""UPDATE supplier_invoices SET company_id=%s,
                    warehouse_invoice_id=COALESCE(warehouse_invoice_id, %s)
                WHERE id=%s""", (company_id, warehouse_invoice_id, linked_supplier_invoice_id))
        return warehouse_invoice_id
    except Exception as e:
        raise HTTPException(status_code=500, detail=internal_error(e))

def _update_supply_flow_status_after_delivery(cur, request_id=None, offer_id=None):
    from backend.features.supplier_offers.shipments import order_lines, flow_status
    if not request_id:
        return
    cur.execute('SELECT material_name, quantity, unit, work_package, items_json FROM supply_requests WHERE id=%s', (request_id,))
    request = _cursor_rows_as_dicts(cur, cur.fetchall())
    if not request:
        return
    lines = order_lines(request[0])
    for table, field, value, column in (
        ('supply_requests', 'request_id', request_id, 'status'),
        ('supplier_offers', 'offer_id', offer_id, 'delivery_status'),
    ):
        if not value:
            continue
        scoped_lines = lines
        if table == 'supplier_offers':
            cur.execute("SELECT to_jsonb(o)->>'awarded_items_json' AS items_json FROM supplier_offers o WHERE id=%s", (value,))
            awarded = _cursor_rows_as_dicts(cur, cur.fetchall())
            if awarded and awarded[0].get('items_json'):
                scoped_lines = order_lines(awarded[0])
        cur.execute('SELECT id, status, material_name, unit, work_package, received_quantity FROM supply_deliveries WHERE ' + field + '=%s ORDER BY id', (value,))
        rows = _cursor_rows_as_dicts(cur, cur.fetchall())
        if rows:
            try:
                from backend.features.supply_claim_cases.fulfilment import effective_status_rows
            except ModuleNotFoundError:
                from features.supply_claim_cases.fulfilment import effective_status_rows
            rows = effective_status_rows(cur,rows)
            cur.execute('UPDATE ' + table + ' SET ' + column + '=%s WHERE id=%s', (flow_status(scoped_lines, rows), value))

def _ensure_journal_source_columns(cur):
    try:
        cur.execute("ALTER TABLE material_inspection_journal ADD COLUMN IF NOT EXISTS warehouse_history_id INT")
        cur.execute("ALTER TABLE material_inspection_journal ADD COLUMN IF NOT EXISTS source_type VARCHAR(100)")
        cur.execute("ALTER TABLE material_inspection_journal ADD COLUMN IF NOT EXISTS source_id INT")
        cur.execute("ALTER TABLE material_inspection_journal ADD COLUMN IF NOT EXISTS source_item_key VARCHAR(255)")
        cur.execute("ALTER TABLE cable_journal ADD COLUMN IF NOT EXISTS work_package VARCHAR(100)")
        cur.execute("ALTER TABLE cable_journal ADD COLUMN IF NOT EXISTS warehouse_history_id INT")
        cur.execute("ALTER TABLE cable_journal ADD COLUMN IF NOT EXISTS source_type VARCHAR(100)")
        cur.execute("ALTER TABLE cable_journal ADD COLUMN IF NOT EXISTS source_id INT")
        cur.execute("ALTER TABLE cable_journal ADD COLUMN IF NOT EXISTS source_item_key VARCHAR(255)")
        return True
    except Exception as e:
        print("JOURNAL SOURCE COLUMNS ERROR:", str(e))
        return False

def _journal_item_key(name="", unit="", qty=0, work_package="", item_index=None):
    base = [
        _norm_key_text(name or ""),
        _norm_base_unit(unit or "") or "",
        str(round(_float_or_zero(qty), 6)),
        _supply_work_package(work_package or ""),
    ]
    if item_index is not None:
        base.append(str(item_index))
    return "|".join(base)[:255]

def _receipt_date_value(value):
    if hasattr(value, "date"):
        return value.date().isoformat()
    text = str(value or "").strip()
    return text[:10] if text else None

def _legacy_journal_project(cur, company_id, name):
    if company_id is None:
        return None
    cur.execute("""SELECT min(id) AS project_id FROM projects WHERE company_id=%s AND name=%s
                   HAVING count(*)=1""", (company_id, name))
    row = cur.fetchone()
    return _row_get(row, "project_id", 0) if row else None


def _ensure_material_inspection_row(
    cur,
    *,
    project,
    material_name,
    qty,
    unit="",
    supplier="",
    received_at=None,
    delivery_id=None,
    invoice_id=None,
    warehouse_history_id=None,
    work_package="",
    visual_result="",
    remarks="",
    inspected=False,
    source_type="",
    source_id=None,
    source_item_key="",
    company_id=None, source_columns_ready=False,
):
    project = (project or "").strip()
    material_name = (material_name or "").strip()
    qty = _float_or_zero(qty)
    if not project or not material_name or qty <= 0:
        return False
    project_id = _legacy_journal_project(cur, company_id, project)
    if company_id is not None and project_id is None:
        return False
    if not source_columns_ready:
        _ensure_journal_source_columns(cur)
    unit = _norm_base_unit(unit or "шт") or "шт"
    work_package = _supply_work_package(work_package or "")
    received_at = _receipt_date_value(received_at) or __import__("datetime").date.today().isoformat()
    source_type = (source_type or "").strip()
    source_item_key = (source_item_key or _journal_item_key(material_name, unit, qty, work_package)).strip()
    exists = False
    if delivery_id:
        try:
            cur.execute("SELECT id FROM material_inspection_journal WHERE company_id IS NOT DISTINCT FROM %s AND delivery_id=%s LIMIT 1", (company_id, delivery_id,))
            exists = bool(cur.fetchone())
        except Exception as e:
            print("INSPECTION ENSURE DELIVERY CHECK ERROR:", str(e))
    if not exists and invoice_id:
        try:
            cur.execute("""SELECT id FROM material_inspection_journal
                           WHERE company_id IS NOT DISTINCT FROM %s AND invoice_id=%s AND COALESCE(source_item_key,'')=%s
                           LIMIT 1""", (company_id, invoice_id, source_item_key))
            exists = bool(cur.fetchone())
        except Exception as e:
            print("INSPECTION ENSURE INVOICE CHECK ERROR:", str(e))
    if not exists and warehouse_history_id:
        try:
            cur.execute("SELECT id FROM material_inspection_journal WHERE company_id IS NOT DISTINCT FROM %s AND warehouse_history_id=%s LIMIT 1", (company_id, warehouse_history_id,))
            exists = bool(cur.fetchone())
        except Exception as e:
            print("INSPECTION ENSURE HISTORY CHECK ERROR:", str(e))
    if not exists and source_type and source_id:
        try:
            cur.execute("""SELECT id FROM material_inspection_journal
                           WHERE company_id IS NOT DISTINCT FROM %s AND source_type=%s AND source_id=%s AND COALESCE(source_item_key,'')=%s
                           LIMIT 1""", (company_id, source_type, source_id, source_item_key))
            exists = bool(cur.fetchone())
        except Exception as e:
            print("INSPECTION ENSURE SOURCE CHECK ERROR:", str(e))
    if not exists:
        try:
            cur.execute(f"""SELECT id FROM material_inspection_journal
                            WHERE company_id IS NOT DISTINCT FROM %s AND project_name=%s
                              AND LOWER(TRIM(COALESCE(material_name,'')))=LOWER(TRIM(%s))
                              AND {_sql_norm_unit('unit')}=%s
                              AND COALESCE(quantity,0)=%s
                              AND COALESCE(NULLIF(work_package,''),'Основная')=%s
                              AND COALESCE(received_at::text,'')=%s
                            LIMIT 1""",
                        (company_id, project, material_name, unit.replace(' ', ''), qty, work_package, received_at))
            exists = bool(cur.fetchone())
        except Exception as e:
            print("INSPECTION ENSURE LEGACY CHECK ERROR:", str(e))
    if exists:
        return False
    cur.execute("""INSERT INTO material_inspection_journal
                   (company_id, project_id, project_name, delivery_id, invoice_id, warehouse_history_id, source_type, source_id, source_item_key,
                    material_name, unit, quantity, supplier, work_package, received_at,
                    visual_inspection_result, remarks, inspected)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                (company_id, project_id, project, delivery_id, invoice_id, warehouse_history_id, source_type or None, source_id, source_item_key,
                 material_name, unit, qty, supplier or "", work_package, received_at,
                 visual_result or "", remarks or "", bool(inspected)))
    return True

def _backfill_material_inspection_journal(cur, project_names=None, *, company_id):
    if type(company_id) is not int or company_id <= 0:
        raise ValueError("Требуется компания журнала")
    repaired = 0
    source_columns_ready = _ensure_journal_source_columns(cur)
    project_names = list(project_names or [])
    delivery_where = "WHERE company_id=%s AND COALESCE(received_quantity,0)>0 AND status IN ('Принято','Проблема')"
    delivery_params = [company_id]
    if project_names:
        delivery_where += " AND project = ANY(%s)"
        delivery_params.append(project_names)
    cur.execute("""SELECT id, project, material_name, received_quantity, unit, supplier_name,
                          received_at, work_package, quality_status, quality_notes
                   FROM supply_deliveries """ + delivery_where, delivery_params)
    for row in cur.fetchall():
        delivery_id, project, name, qty, unit, supplier, received_at, work_package, quality_status, quality_notes = row
        if _ensure_material_inspection_row(
            cur,
            project=project,
            material_name=name,
            qty=qty,
            unit=unit,
            supplier=supplier,
            received_at=received_at,
            delivery_id=delivery_id,
            work_package=work_package,
            visual_result=quality_status or "Принято",
            remarks=quality_notes or "",
            inspected=True,
            source_type="supply_delivery",
            source_id=delivery_id,
            company_id=company_id, source_columns_ready=source_columns_ready,
        ):
            repaired += 1
    invoice_where = "WHERE company_id=%s AND COALESCE(status,'Принята') <> 'Аннулирована'"
    invoice_params = [company_id]
    if project_names:
        invoice_where += " AND (project = ANY(%s) OR location = ANY(%s))"
        invoice_params.extend([project_names, project_names])
    cur.execute("""SELECT id, project, location, supplier_name, date, items, supply_delivery_id, source_type
                   FROM warehouse_invoices """ + invoice_where, invoice_params)
    for inv in cur.fetchall():
        invoice_id, project, location, supplier, date_value, items_json, supply_delivery_id, source_type = inv
        target_project = project or (location if location and location != "Основной склад" else "")
        if not target_project or (project_names and target_project not in project_names):
            continue
        for idx, item in enumerate(_json_list_or_empty(items_json)):
            if not isinstance(item, dict):
                continue
            name = (item.get("name") or item.get("materialName") or "").strip()
            qty = _float_or_zero(item.get("quantity"))
            unit = item.get("unit") or "шт"
            work_package = _supply_work_package(item.get("workPackage") or item.get("work_package") or "")
            if _ensure_material_inspection_row(
                cur,
                project=target_project,
                material_name=name,
                qty=qty,
                unit=unit,
                supplier=supplier,
                received_at=date_value,
                delivery_id=supply_delivery_id,
                invoice_id=invoice_id,
                work_package=work_package,
                source_type=source_type or "warehouse_invoice",
                source_id=invoice_id,
                source_item_key=_journal_item_key(name, unit, qty, work_package, idx),
                company_id=company_id, source_columns_ready=source_columns_ready,
            ):
                repaired += 1
    history_where = "WHERE company_id=%s AND COALESCE(quantity,0)>0 AND LOWER(COALESCE(type,'')) LIKE %s AND COALESCE(project,'')<>'' AND project<>'Основной склад'"
    history_params = [company_id, 'приход%']
    if project_names:
        history_where += " AND project = ANY(%s)"
        history_params.append(project_names)
    cur.execute("""SELECT id, material, quantity, unit, date, project, issued_by, work_package
                   FROM warehouse_history """ + history_where, history_params)
    for row in cur.fetchall():
        history_id, name, qty, unit, date_value, project, issued_by, work_package = row
        if _ensure_material_inspection_row(
            cur,
            project=project,
            material_name=name,
            qty=qty,
            unit=unit,
            supplier=issued_by,
            received_at=date_value,
            warehouse_history_id=history_id,
            work_package=work_package,
            source_type="warehouse_history",
            source_id=history_id,
            company_id=company_id, source_columns_ready=source_columns_ready,
        ):
            repaired += 1
    material_where = "WHERE company_id=%s AND COALESCE(quantity,0)>0 AND COALESCE(project,'')<>''"
    material_params = [company_id]
    if project_names:
        material_where += " AND project = ANY(%s)"
        material_params.append(project_names)
    cur.execute("SELECT name, quantity, unit, project, COALESCE(work_package,'') FROM materials " + material_where, material_params)
    for name, qty, unit, project, work_package in cur.fetchall():
        try:
            cur.execute(f"""SELECT id FROM material_inspection_journal
                            WHERE company_id IS NOT DISTINCT FROM %s AND project_name=%s
                              AND LOWER(TRIM(COALESCE(material_name,'')))=LOWER(TRIM(%s))
                              AND {_sql_norm_unit('unit')}=%s
                            LIMIT 1""", (company_id, project, name, (_norm_base_unit(unit or "шт") or "шт").replace(' ', '')))
            if cur.fetchone():
                continue
        except Exception as e:
            print("INSPECTION MATERIAL STOCK CHECK ERROR:", str(e))
        if _ensure_material_inspection_row(
            cur,
            project=project,
            material_name=name,
            qty=qty,
            unit=unit,
            supplier="Склад объекта",
            work_package=work_package,
            remarks="Восстановлено по остатку склада объекта без найденной первички.",
            source_type="project_stock",
            source_id=None,
            source_item_key=_journal_item_key(name, unit, qty, work_package, "stock"),
            company_id=company_id, source_columns_ready=source_columns_ready,
        ):
            repaired += 1
    return repaired

def _ensure_cable_journal_row(cur, *, project, cable_brand, qty, supplier="", received_at=None, delivery_id=None, invoice_id=None, warehouse_history_id=None, work_package="", source_type="", source_id=None, source_item_key="", company_id=None, source_columns_ready=False):
    cable_info = _detect_cable_info(cable_brand)
    if not cable_info["isCable"]:
        return False
    project_id = _legacy_journal_project(cur, company_id, project)
    if company_id is not None and project_id is None:
        return False
    if not source_columns_ready:
        _ensure_journal_source_columns(cur)
    project = (project or "").strip()
    cable_brand = (cable_brand or "").strip()
    qty = _float_or_zero(qty)
    if not project or not cable_brand or qty <= 0:
        return False
    work_package = _supply_work_package(work_package or "")
    received_at = _receipt_date_value(received_at)
    source_type = (source_type or "").strip()
    source_item_key = (source_item_key or _journal_item_key(cable_brand, "м", qty, work_package)).strip()
    exists = False
    if delivery_id:
        try:
            cur.execute("SELECT id FROM cable_journal WHERE company_id IS NOT DISTINCT FROM %s AND delivery_id=%s LIMIT 1", (company_id, delivery_id,))
            exists = bool(cur.fetchone())
        except Exception as e:
            print("CABLE BACKFILL DELIVERY CHECK ERROR:", str(e))
    if not exists and invoice_id:
        try:
            cur.execute("""SELECT id FROM cable_journal
                           WHERE company_id IS NOT DISTINCT FROM %s AND invoice_id=%s AND COALESCE(source_item_key,'')=%s
                           LIMIT 1""", (company_id, invoice_id, source_item_key))
            exists = bool(cur.fetchone())
        except Exception as e:
            print("CABLE BACKFILL INVOICE CHECK ERROR:", str(e))
    if not exists and warehouse_history_id:
        try:
            cur.execute("SELECT id FROM cable_journal WHERE company_id IS NOT DISTINCT FROM %s AND warehouse_history_id=%s LIMIT 1", (company_id, warehouse_history_id,))
            exists = bool(cur.fetchone())
        except Exception as e:
            print("CABLE BACKFILL HISTORY CHECK ERROR:", str(e))
    if not exists and source_type and source_id:
        try:
            cur.execute("""SELECT id FROM cable_journal
                           WHERE company_id IS NOT DISTINCT FROM %s AND source_type=%s AND source_id=%s AND COALESCE(source_item_key,'')=%s
                           LIMIT 1""", (company_id, source_type, source_id, source_item_key))
            exists = bool(cur.fetchone())
        except Exception as e:
            print("CABLE BACKFILL SOURCE CHECK ERROR:", str(e))
    if not exists:
        try:
            cur.execute("""SELECT id FROM cable_journal
                           WHERE company_id IS NOT DISTINCT FROM %s AND project_name=%s AND cable_brand=%s AND COALESCE(length_received,0)=%s
                             AND COALESCE(NULLIF(work_package,''),'Основная')=%s
                           LIMIT 1""", (company_id, project or "", cable_brand or "", _float_or_zero(qty), work_package))
            exists = bool(cur.fetchone())
        except Exception as e:
            print("CABLE BACKFILL LEGACY CHECK ERROR:", str(e))
    if exists:
        return False
    try:
        cur.execute("""INSERT INTO cable_journal
                       (company_id, project_id, project_name, delivery_id, invoice_id, warehouse_history_id, source_type, source_id, source_item_key,
                        cable_brand, cable_type, cross_section, cores_count, length_received, supplier, received_at, work_package)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (company_id, project_id, project or "", delivery_id, invoice_id, warehouse_history_id, source_type or None, source_id, source_item_key,
                     cable_brand or "", cable_info["cableType"], cable_info["section"], cable_info["cores"],
                     qty, supplier or "", received_at, work_package))
        return True
    except Exception as e:
        print("CABLE BACKFILL INSERT ERROR:", str(e))
        try:
            cur.execute("""INSERT INTO cable_journal
                           (company_id, project_id, project_name, cable_brand, cross_section, cores_count,
                            length_received, supplier, received_at)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                        (company_id, project_id, project or "", cable_brand or "", cable_info["section"], cable_info["cores"],
                         _float_or_zero(qty), supplier or "", received_at))
            return True
        except Exception as legacy_error:
            print("CABLE BACKFILL LEGACY INSERT ERROR:", str(legacy_error))
    return False

def _backfill_cable_journal(cur, project_names=None, *, company_id):
    if type(company_id) is not int or company_id <= 0:
        raise ValueError("Требуется компания журнала")
    import json as _json
    repaired = 0
    source_columns_ready = _ensure_journal_source_columns(cur)
    project_names = list(project_names or [])
    delivery_where = "WHERE company_id=%s AND COALESCE(received_quantity,0)>0 AND status IN ('Принято','Проблема')"
    delivery_params = [company_id]
    if project_names:
        delivery_where += " AND project = ANY(%s)"
        delivery_params.append(project_names)
    cur.execute("""SELECT id, project, material_name, received_quantity, unit, supplier_name, received_at, work_package
                   FROM supply_deliveries """ + delivery_where, delivery_params)
    for d in cur.fetchall():
        delivery_id, project, name, qty, unit, supplier, received_at, work_package = d
        if _ensure_cable_journal_row(cur, project=project, cable_brand=name, qty=qty,
                                     supplier=supplier, received_at=received_at, delivery_id=delivery_id,
                                     work_package=work_package, source_type="supply_delivery",
                                     source_id=delivery_id,
                                     company_id=company_id, source_columns_ready=source_columns_ready,
                                     source_item_key=_journal_item_key(name, unit or "м", qty, work_package)):
            repaired += 1
    invoice_where = " WHERE company_id=%s"
    invoice_params = [company_id]
    if project_names:
        invoice_where += " AND (project = ANY(%s) OR location = ANY(%s))"
        invoice_params.extend([project_names, project_names])
    cur.execute("SELECT id, project, location, supplier_name, date, items, source_type FROM warehouse_invoices" + invoice_where, invoice_params)
    for inv in cur.fetchall():
        invoice_id, project, location, supplier, date_value, items_json, source_type = inv
        target_project = project or (location if location and location != "Основной склад" else "")
        if project_names and target_project not in project_names:
            continue
        items = _json_list_or_empty(items_json)
        for idx, item in enumerate(items):
            if not isinstance(item, dict):
                continue
            name = (item.get("name") or item.get("materialName") or "").strip()
            qty = _float_or_zero(item.get("quantity"))
            unit = item.get("unit") or "м"
            work_package = _supply_work_package(item.get("workPackage") or item.get("work_package") or "")
            if _ensure_cable_journal_row(cur, project=target_project, cable_brand=name, qty=qty,
                                         supplier=supplier, received_at=date_value, invoice_id=invoice_id,
                                         work_package=work_package, source_type=source_type or "warehouse_invoice",
                                         source_id=invoice_id,
                                         company_id=company_id, source_columns_ready=source_columns_ready,
                                         source_item_key=_journal_item_key(name, unit, qty, work_package, idx)):
                repaired += 1
    history_where = "WHERE company_id=%s AND COALESCE(quantity,0)>0 AND LOWER(COALESCE(type,'')) LIKE %s AND COALESCE(project,'')<>'' AND project<>'Основной склад'"
    history_params = [company_id, 'приход%']
    if project_names:
        history_where += " AND project = ANY(%s)"
        history_params.append(project_names)
    cur.execute("""SELECT id, material, quantity, unit, date, project, issued_by, work_package
                   FROM warehouse_history """ + history_where, history_params)
    for history_id, name, qty, unit, date_value, project, issued_by, work_package in cur.fetchall():
        if _ensure_cable_journal_row(cur, project=project, cable_brand=name, qty=qty,
                                     supplier=issued_by, received_at=date_value,
                                     warehouse_history_id=history_id, work_package=work_package,
                                     source_type="warehouse_history", source_id=history_id,
                                     company_id=company_id, source_columns_ready=source_columns_ready,
                                     source_item_key=_journal_item_key(name, unit or "м", qty, work_package)):
            repaired += 1
    material_where = "WHERE company_id=%s AND COALESCE(quantity,0)>0"
    material_params = [company_id]
    if project_names:
        material_where += " AND project = ANY(%s)"
        material_params.append(project_names)
    cur.execute("SELECT name, quantity, unit, project, COALESCE(work_package,'') FROM materials " + material_where, material_params)
    for material in cur.fetchall():
        name, qty, unit, project, work_package = material
        if _ensure_cable_journal_row(cur, project=project, cable_brand=name, qty=qty,
                                     work_package=work_package, source_type="project_stock",
                                     company_id=company_id, source_columns_ready=source_columns_ready,
                                     source_item_key=_journal_item_key(name, unit or "м", qty, work_package, "stock")):
            repaired += 1
    return repaired

def _fulfilment_visibility(cur, user, company_column, project_column, package_column,
                           x_company_id=None, x_company_mode=None, worker_condition=None, receipt_only=False, visibility_roles=None):
    try:
        from backend.features.supplier_access.fulfilment import internal_fulfilment_filter
    except ModuleNotFoundError:
        from features.supplier_access.fulfilment import internal_fulfilment_filter
    context = _resolve_work_company_context(cur, user, None, 'read',
        x_company_id=x_company_id, x_company_mode=x_company_mode)
    actors = list(effective_company_actors(user, context))
    if visibility_roles is not None:
        for actor in actors:
            key = actor.get('company_id') or actor.get('companyId')
            if key:
                visibility_roles[int(key)] = actor.get('role')
    return internal_fulfilment_filter(actors,
        company_column=company_column, project_column=project_column,
        full_view_roles=('директор', 'зам_директора', 'бухгалтер') if worker_condition else None,
        package_column=package_column, worker_condition=worker_condition,
        additional_project_roles=('главный_инженер',) if receipt_only else (), deps={
            'can_see_all_company_data': can_see_all_company_data,
            'scoped_project_filter': scoped_project_filter,
            'package_access_filter': package_access_filter,
            'worker_execution_roles': WORKER_EXECUTION_ROLES,
        })

def _receive_supply_delivery_record(
    id, data, x_company_id=None, x_company_mode=None, _current_user=None,
    *, connection=None, after_commit=None, read_only_replay=False,
):
    from datetime import datetime
    try:
        from backend.features.supplier_payments.partial_receipt_runtime import finalize_receipt
    except ModuleNotFoundError:
        from features.supplier_payments.partial_receipt_runtime import finalize_receipt
    try:
        from backend.features.quality_journals.delivery_sources import delivery_sources_enabled, prepare_delivery_sources, bind_new_delivery_sources
        from backend.features.quality_journals.delivery_receipt import delivery_quality_enabled, create_delivery_quality
    except ModuleNotFoundError:
        from features.quality_journals.delivery_sources import delivery_sources_enabled, prepare_delivery_sources, bind_new_delivery_sources
        from features.quality_journals.delivery_receipt import delivery_quality_enabled, create_delivery_quality
    owned_sources = delivery_sources_enabled()
    owned_quality = delivery_quality_enabled()
    if owned_quality and not owned_sources:
        raise HTTPException(503, 'Журнал поставки требует включённой проверки первичных документов')
    conn = connection if connection is not None else get_db()
    conn.autocommit = False
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    try:
        try:
            from backend.features.material_traceability.guards import lock_distribution_compatible_stock
        except ModuleNotFoundError:
            from features.material_traceability.guards import lock_distribution_compatible_stock
        # Runtime schema helpers also lock receipt/supply relations. Take the
        # stock lock first and retain it through acceptance, including replay.
        lock_distribution_compatible_stock(cur)
        ledger_present = _payment_ledger_available(cur)
        if ledger_present:
            _lock_payment_document_writer(cur, 'delivery', id)
        else:
            _ensure_supply_runtime_columns(cur)
        cur.execute("SELECT * FROM supply_deliveries WHERE id=%s FOR UPDATE", (id,))
        delivery = cur.fetchone()
        if not delivery:
            conn.rollback()
            cur.close(); conn.close()
            raise HTTPException(status_code=404, detail="Поставка не найдена")
        try:
            _context, _current_user = resolve_resource_company_actor(
                cur, _current_user, delivery.get('company_id'), 'update',
                claimed_company_id=data.get('companyId', data.get('company_id')),
                x_company_id=x_company_id, x_company_mode=x_company_mode,
                allowed_roles=PHYSICAL_RECEIPT_ROLES,
                platform_staff_roles=PLATFORM_STAFF_ROLES,
                client_account_roles=CLIENT_ACCOUNT_ROLES,
            )
            try:
                from backend.features.supplier_access.fulfilment import require_delivery_receipt_destination
            except ModuleNotFoundError:
                from features.supplier_access.fulfilment import require_delivery_receipt_destination
            try:
                from backend.features.supplier_access.fulfilment import apply_receipt_destination_choice
            except ModuleNotFoundError:
                from features.supplier_access.fulfilment import apply_receipt_destination_choice
            apply_receipt_destination_choice(cur, delivery, data, _current_user)
            receipt_target = require_delivery_receipt_destination(cur, delivery)
            delivery['receipt_warehouse_target'] = receipt_target
        except Exception:
            conn.rollback()
            cur.close(); conn.close()
            raise
        if str((_current_user or {}).get("role") or "") == "главный_инженер":
            # Only the unified receipt transaction validates originals and the
            # matched lines. This does not grant generic warehouse access.
            # Choosing the destination stays available; the receipt itself stays
            # limited to the object warehouse.
            if (connection is None or not delivery.get("project") or delivery["project"] == "Основной склад"
                    or delivery.get("receipt_warehouse_target") == "main"):
                raise HTTPException(403, "Главный инженер принимает поставки только на объект по накладной")
            from .delivery_sources import require_receipt_project
            require_receipt_project(cur, _current_user, delivery)
        if delivery.get('project'):
            try:
                require_project_or_warehouse_access(_current_user, delivery.get('project') or "")
            except Exception:
                conn.rollback()
                cur.close(); conn.close()
                raise
        if _current_user.get("role") in PACKAGE_LIMIT_ROLES and not has_package_access(_current_user, delivery.get("work_package") or "Основная"):
            conn.rollback()
            cur.close(); conn.close()
            raise HTTPException(status_code=403, detail="Нет доступа к пакету поставки")
        if ledger_present:
            _guard_delivery_accounting_write(cur, delivery)
        source_project_id = prepare_delivery_sources(cur, _current_user, delivery) if owned_sources else None
        if read_only_replay:
            if not (delivery['status'] in ('Принято', 'Проблема') or delivery.get('received_at')):
                raise HTTPException(409, 'Состояние приёмки изменилось; повторите проверку')
            cur.execute('SELECT id,company_id FROM warehouse_invoices WHERE supply_delivery_id=%s FOR UPDATE', (id,))
            invoices = cur.fetchall()
            positive = (delivery.get('received_quantity') or 0) > 0
            if len(invoices) != int(positive) or any(row['company_id'] != delivery['company_id'] for row in invoices):
                raise HTTPException(409, 'Нарушена связь принятой поставки с накладной')
            invoice_id = invoices[0]['id'] if invoices else None
            if owned_quality:
                create_delivery_quality(cur, delivery_id=id, company_id=delivery['company_id'],
                    project_id=source_project_id, invoice_id=invoice_id, replay=True,
                    cable_info=_detect_cable_info(delivery['material_name']), normalize_unit=_norm_base_unit)
            # All checks above are read-only for an already accepted delivery.
            # Do not run legacy repair/finalization or any background analysis.
            cur.close()
            return {'ok': True, 'alreadyReceived': True, 'invoiceId': invoice_id}
        if delivery['status'] in ('Принято', 'Проблема') or delivery.get('received_at'):
            if not owned_quality:
                try:
                    _create_delivery_quality_records(cur, delivery)
                except Exception as e:
                    print("DELIVERY QUALITY RECOVERY ERROR:", str(e))
            try:
                _create_supply_delivery_history(cur, delivery)
            except Exception as e:
                print("DELIVERY HISTORY RECOVERY ERROR:", str(e))
            try:
                invoice_id = _ensure_supply_delivery_invoice(
                    cur, delivery,
                    delivery.get('received_quantity'),
                    delivery.get('received_at'),
                    delivery.get('received_by') or ''
                )
            except Exception as e:
                if owned_quality or ledger_present or delivery.get('source_supplier_invoice_id') is not None or delivery.get('contract_version_id') is not None:
                    raise
                print("DELIVERY INVOICE RECOVERY ERROR:", str(e))
                invoice_id = None
            if owned_quality:
                create_delivery_quality(cur, delivery_id=id, company_id=delivery['company_id'],
                    project_id=source_project_id, invoice_id=invoice_id, replay=True,
                    cable_info=_detect_cable_info(delivery['material_name']), normalize_unit=_norm_base_unit)
            try:
                cur.execute(DELIVERY_SELECT + " WHERE d.id=%s", (id,))
                row = cur.fetchone()
                if row:
                    try:
                        from backend.features.supplier_offers.delivery_document import enrich_delivery_documents
                    except ModuleNotFoundError:
                        from features.supplier_offers.delivery_document import enrich_delivery_documents
                    projected = [dict(row)]
                    enrich_delivery_documents(cur, projected, strict=True)
                    row = projected[0]
            except HTTPException:
                raise
            except Exception as e:
                print("DELIVERY RECOVERY SELECT ERROR:", str(e))
                row = None
            finalize_receipt(cur, delivery, invoice_id)
            conn.commit()
            cur.close(); conn.close()
            return {
                "ok": True,
                "delivery": dict(row) if row else {"id": id},
                "claimId": delivery.get('claim_id'),
                "invoiceId": invoice_id,
                "alreadyReceived": True
            }
        received_qty = _float_or_zero(data.get('receivedQuantity'))
        planned_qty = _float_or_zero(delivery['planned_quantity'])
        shipped_qty = _float_or_zero(delivery['shipped_quantity']) or planned_qty
        quality_status = data.get('qualityStatus') or 'Принято'
        if quality_status not in ('Принято', 'Брак', 'Несоответствие', 'Недостача', 'Частично'):
            raise HTTPException(400, 'Неизвестный результат проверки качества')
        if received_qty < 0:
            conn.rollback()
            cur.close(); conn.close()
            raise HTTPException(status_code=400, detail="Принятое количество не может быть отрицательным")
        if shipped_qty > 0 and received_qty > shipped_qty + 0.000001:
            conn.rollback()
            cur.close(); conn.close()
            raise HTTPException(
                status_code=400,
                detail=f"Нельзя принять больше отгруженного: отгружено {shipped_qty:g} {delivery['unit']}, принимается {received_qty:g} {delivery['unit']}",
            )
        shortage = max(0.0, shipped_qty - received_qty)
        problem = shortage > 0 or quality_status in ('Брак', 'Несоответствие', 'Недостача', 'Частично')
        status = 'Проблема' if problem else 'Принято'
        received_at = datetime.now()
        cur.execute("""UPDATE supply_deliveries SET received_quantity=%s, received_at=%s,
                       received_by=%s, quality_status=%s, quality_notes=%s,
                       shortage_quantity=%s, photo_url=COALESCE(NULLIF(%s,''), photo_url),
                       status=%s WHERE id=%s""",
                    (received_qty, received_at, data.get('receivedBy') or '',
                     quality_status, data.get('qualityNotes') or '',
                     shortage, data.get('photoUrl') or '', status, id))
        claim_id = None
        cur.execute("SELECT * FROM supply_deliveries WHERE id=%s", (id,))
        updated = cur.fetchone()
        if not owned_quality:
            _create_delivery_quality_records(cur, updated)
        if problem:
            claim_type = 'Недостача' if shortage > 0 else quality_status
            description = data.get('claimDescription') or (
                f"По поставке «{delivery['material_name']}» ожидалось {shipped_qty:g} {delivery['unit']}, "
                f"принято {received_qty:g} {delivery['unit']}. "
                f"Статус качества: {quality_status}. {data.get('qualityNotes') or ''}"
            )
            cur.execute("""INSERT INTO supply_claims
                           (delivery_id, request_id, offer_id, supplier_id, project, material_name,
                            work_package, claim_type, description, expected_quantity, received_quantity,
                            shortage_quantity, photo_url, created_by)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                        (id, delivery['request_id'], delivery['offer_id'], delivery['supplier_id'],
                         delivery['project'], delivery['material_name'], delivery.get('work_package') or delivery.get('workPackage') or '',
                         claim_type, description,
                         shipped_qty, received_qty, shortage, data.get('photoUrl') or '',
                         data.get('receivedBy') or ''))
            claim_id = cur.fetchone()['id']
            cur.execute("UPDATE supply_deliveries SET claim_id=%s WHERE id=%s", (claim_id, id))
        _create_supply_delivery_history(cur, updated, status, received_qty, data.get('receivedBy') or '')
        updated['receipt_warehouse_target'] = delivery.get('receipt_warehouse_target')
        invoice_id = _ensure_supply_delivery_invoice(cur, updated, received_qty, received_at, data.get('receivedBy') or '')
        if received_qty > 0 and quality_status not in ('Брак', 'Несоответствие'):
            if delivery.get('receipt_warehouse_target') == 'main':
                _add_main_warehouse_material(cur, delivery['material_name'], delivery['unit'], received_qty,
                                      _float_or_zero(delivery['price_per_unit']),
                                      delivery.get('work_package') or delivery.get('workPackage') or "",
                                      delivery['company_id'],
                                      source_type="supply_delivery", source_id=id,
                                      source_invoice_id=invoice_id)
                try:
                    from backend.features.material_traceability.receipt_lots import (
                        create_receipt_lot, ensure_receipt_lot_schema,
                    )
                except ModuleNotFoundError:
                    from features.material_traceability.receipt_lots import (
                        create_receipt_lot, ensure_receipt_lot_schema,
                    )
                ensure_receipt_lot_schema(cur)
                create_receipt_lot(
                    cur,
                    company_id=delivery['company_id'],
                    project_id=delivery.get('project_id'),
                    project_name=delivery.get('project') or '',
                    warehouse_location='Основной склад',
                    warehouse_target='main',
                    warehouse_invoice_id=invoice_id,
                    invoice_line_index=0,
                    material_name=delivery['material_name'],
                    document_quantity=received_qty,
                    document_unit=delivery.get('unit') or 'шт',
                    received_quantity=received_qty,
                    unit=delivery.get('unit') or 'шт',
                    created_by=data.get('receivedBy') or '',
                )
            else:
                _add_project_material(cur, delivery['material_name'], delivery['unit'], received_qty,
                                      _float_or_zero(delivery['price_per_unit']), delivery['project'],
                                      delivery.get('work_package') or delivery.get('workPackage') or "",
                                      delivery['company_id'],
                                      source_type="supply_delivery", source_id=id,
                                      source_invoice_id=invoice_id)
        if owned_sources:
            bind_new_delivery_sources(cur, updated, source_project_id, invoice_id)
        if owned_quality:
            create_delivery_quality(cur, delivery_id=id, company_id=delivery['company_id'],
                project_id=source_project_id, invoice_id=invoice_id,
                cable_info=_detect_cable_info(delivery['material_name']), expected_quantity=received_qty,
                normalize_unit=_norm_base_unit)
        finalize_receipt(cur, updated, invoice_id)
        _update_supply_flow_status_after_delivery(cur, delivery['request_id'], delivery['offer_id'])
        cur.execute(DELIVERY_SELECT + " WHERE d.id=%s", (id,))
        row = cur.fetchone()
        if row:
            try:
                from backend.features.supplier_offers.delivery_document import enrich_delivery_documents
            except ModuleNotFoundError:
                from features.supplier_offers.delivery_document import enrich_delivery_documents
            projected = [dict(row)]
            enrich_delivery_documents(cur, projected, strict=True)
            row = projected[0]
        conn.commit()
        cur.close(); conn.close()
        if after_commit is not None:
            after_commit.append(lambda: _run_project_ai_control_safely(delivery['project'], "supply_delivery:receive", delivery["company_id"], source_project_id or delivery.get("project_id")))
        else:
            _run_project_ai_control_safely(delivery['project'], "supply_delivery:receive", delivery["company_id"], source_project_id or delivery.get("project_id"))
        return {"ok": True, "delivery": dict(row), "claimId": claim_id, "invoiceId": invoice_id}
    except Exception:
        if not conn.closed:
            conn.rollback()
        raise
    finally:
        if not cur.closed:
            cur.close()
        if not conn.closed:
            conn.close()
