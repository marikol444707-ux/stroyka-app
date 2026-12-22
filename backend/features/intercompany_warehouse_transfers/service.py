from ..warehouse_history.clock import movement_timestamp
import datetime as dt
from decimal import Decimal, InvalidOperation
import hashlib
import json
import os
from uuid import UUID

from psycopg2.extras import Json

from ..warehouse_distribution.service import lock_sources


READERS = ("директор", "зам_директора", "кладовщик", "снабженец", "бухгалтер")
WRITERS = ("директор", "зам_директора", "кладовщик", "снабженец")


def enabled():
    return os.getenv("INTERCOMPANY_WAREHOUSE_TRANSFERS_ENABLED") == "1"


def _positive_int(value, label):
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        raise ValueError("Укажите " + label)
    if parsed <= 0:
        raise ValueError("Укажите " + label)
    return parsed


def _quantity(value):
    try:
        parsed = Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError):
        raise ValueError("Укажите положительное количество")
    if not parsed.is_finite() or parsed <= 0 or parsed >= Decimal("100000000"):
        raise ValueError("Укажите положительное количество")
    # Same precision as NUMERIC(18,6). Rounding would change the amount on replay.
    if parsed.as_tuple().exponent < -6:
        raise ValueError("Укажите количество с точностью до шести знаков после запятой")
    return parsed


def parse_create(data, source_company_id):
    destination = _positive_int(data.get("destinationCompanyId"), "компанию-получателя")
    if destination == int(source_company_id):
        raise ValueError("Выберите другую компанию-получателя")
    lot_id = _positive_int(data.get("sourceLotId"), "партию основного склада")
    reason = str(data.get("reason") or "").strip()[:1000]
    if not reason:
        raise ValueError("Укажите основание передачи")
    quantity = _quantity(data.get("quantity"))
    try:
        request_id = str(UUID(str(data.get("requestId") or "")))
    except (ValueError, TypeError, AttributeError):
        raise ValueError("Некорректный номер запроса")
    return {
        "destinationCompanyId": destination,
        "sourceLotId": lot_id,
        "quantity": quantity,
        "reason": reason,
        "requestId": request_id,
    }


def _canonical_hash(value):
    payload = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _dict(row):
    return dict(row or {})


def side_view(row, company_id):
    item = _dict(row)
    source_id = int(item.get("sourceCompanyId") or 0)
    destination_id = int(item.get("destinationCompanyId") or 0)
    if int(company_id) == source_id:
        side = "source"
        counterparty = {"companyId": destination_id, "name": item.get("destinationCompanyName") or ""}
        document = item.get("sourceDocument") or {}
    elif int(company_id) == destination_id:
        side = "destination"
        counterparty = {"companyId": source_id, "name": item.get("sourceCompanyName") or ""}
        document = item.get("destinationDocument") or {}
    else:
        raise ValueError("Передача не относится к выбранной компании")
    public = {key: value for key, value in item.items() if key not in (
        "sourceDocument", "destinationDocument", "sourceCompanyName", "destinationCompanyName",
        "unitPrice", "category", "sourceStockId", "sourceLotId", "sourceMovementId", "destinationMovementId",
        "destinationReceiptId", "destinationLotId",
    )}
    if side == "destination":
        public.pop("requestId", None)
    movement_id = item.get("sourceMovementId") if side == "source" else item.get("destinationMovementId")
    public.update(side=side, counterparty=counterparty, document=document, movementId=movement_id)
    if side == "destination" and item.get("destinationReceiptId"):
        public["receiptId"] = item["destinationReceiptId"]
    return public


SELECT = """SELECT t.id,t.request_id::text AS \"requestId\",
 t.source_company_id AS \"sourceCompanyId\",t.destination_company_id AS \"destinationCompanyId\",
 sc.name AS \"sourceCompanyName\",dc.name AS \"destinationCompanyName\",
 t.source_stock_id AS \"sourceStockId\",t.source_lot_id AS \"sourceLotId\",
 t.destination_receipt_id AS \"destinationReceiptId\",t.destination_lot_id AS \"destinationLotId\",
 t.material_name AS \"materialName\",t.unit,t.quantity,
 t.unit_price AS \"unitPrice\",t.category,t.reason,t.status,t.created_by_name AS \"createdBy\",
 t.source_approved_at AS \"sourceApprovedAt\",t.decided_by_name AS \"decidedBy\",
 t.decided_at AS \"decidedAt\",t.decision_reason AS \"decisionReason\",
 t.source_movement_id AS \"sourceMovementId\",t.destination_movement_id AS \"destinationMovementId\",
 t.source_document_json AS \"sourceDocument\",t.destination_document_json AS \"destinationDocument\",
 t.version,t.created_at AS \"createdAt\",t.updated_at AS \"updatedAt\"
 FROM intercompany_warehouse_transfers t
 JOIN companies sc ON sc.id=t.source_company_id JOIN companies dc ON dc.id=t.destination_company_id"""


def load(cur, transfer_id, company_id, lock=False):
    cur.execute(SELECT + " WHERE t.id=%s AND (t.source_company_id=%s OR t.destination_company_id=%s)" +
                (" FOR UPDATE OF t" if lock else ""), (transfer_id, company_id, company_id))
    row = cur.fetchone()
    return side_view(row, company_id) if row else None


def listing(cur, company_id, limit=100):
    cur.execute(SELECT + " WHERE t.source_company_id=%s OR t.destination_company_id=%s ORDER BY t.id DESC LIMIT %s",
                (company_id, company_id, limit))
    return [side_view(row, company_id) for row in cur.fetchall()]


def _snapshot(transfer_id, kind, own_company, counterparty, stock, quantity, reason, actor):
    snapshot = {
        "schemaVersion": 1, "kind": kind, "transferId": transfer_id,
        "company": {"id": own_company["id"], "name": own_company["name"]},
        "counterparty": {"id": counterparty["id"], "name": counterparty["name"]},
        "material": {"name": stock["name"], "unit": stock["unit"], "quantity": str(quantity)},
        "location": "Основной склад", "reason": reason,
        "approvedBy": {"userId": actor["id"], "name": actor.get("name") or ""},
    }
    if kind == "intercompany_dispatch":
        snapshot["material"]["unitPrice"] = str(stock.get("price") or 0)
    return snapshot


def _require_destination_access(cur, actor, destination_company_id):
    user_id = _positive_int(actor.get("id"), "пользователя")
    platform_account_id = _positive_int(
        actor.get("platformAccountId") or actor.get("platform_account_id"),
        "клиентский аккаунт",
    )
    cur.execute("""SELECT 1
        FROM user_company_roles membership
        JOIN companies company ON company.id=membership.company_id
        WHERE membership.user_id=%s AND membership.company_id=%s
          AND COALESCE(membership.active,TRUE) IS TRUE
          AND COALESCE(company.active,TRUE) IS TRUE
          AND COALESCE(membership.platform_account_id,company.platform_account_id)=%s""",
        (user_id, destination_company_id, platform_account_id))
    if not cur.fetchone():
        raise PermissionError("Компания-получатель недоступна в вашем кабинете")


def create(cur, actor, source_company_id, data):
    values = parse_create(data, source_company_id)
    # One company-level lock closes the concurrent same-request insert race and
    # keeps idempotent retries on the normal replay path.
    cur.execute("SELECT pg_advisory_xact_lock(872342,%s)", (source_company_id,))
    cur.execute(SELECT + " WHERE t.source_company_id=%s AND t.request_id=%s",
                (source_company_id, values["requestId"]))
    replay = cur.fetchone()
    if replay:
        if (int(replay["destinationCompanyId"]) != values["destinationCompanyId"]
                or int(replay["sourceLotId"]) != values["sourceLotId"]
                or Decimal(str(replay["quantity"])) != values["quantity"]
                or replay["reason"] != values["reason"]):
            raise ValueError("Номер запроса уже использован с другим содержимым")
        return side_view(replay, source_company_id)
    _require_destination_access(cur, actor, values["destinationCompanyId"])
    cur.execute("SELECT id,name,active FROM companies WHERE id IN (%s,%s) ORDER BY id FOR SHARE",
                (source_company_id, values["destinationCompanyId"]))
    companies = {int(row["id"]): row for row in cur.fetchall()}
    source_company = companies.get(int(source_company_id))
    destination_company = companies.get(values["destinationCompanyId"])
    if not source_company or source_company.get("active") is False:
        raise ValueError("Компания-отправитель недоступна")
    if not destination_company or destination_company.get("active") is False:
        raise ValueError("Компания-получатель не найдена или отключена")
    lots, receipts = lock_sources(cur, source_company_id, [values["sourceLotId"]])
    lot = lots[values["sourceLotId"]]
    receipt = receipts[lot["warehouse_invoice_id"]]
    if Decimal(str(lot.get("available_quantity") or 0)) < values["quantity"]:
        raise ValueError("В выбранной партии недостаточно материала")
    cur.execute("""SELECT id,name,unit,quantity,price,category FROM warehouse_main
        WHERE company_id=%s AND lower(name)=lower(%s)
          AND lower(COALESCE(NULLIF(unit,''),'шт'))=lower(%s) ORDER BY id FOR UPDATE""",
        (source_company_id, lot["material_name"], lot.get("unit") or "шт"))
    stocks = cur.fetchall()
    if len(stocks) != 1:
        raise ValueError("Общий остаток выбранной партии требует сверки")
    stock = stocks[0]
    if Decimal(str(stock.get("quantity") or 0)) < values["quantity"]:
        raise ValueError("На основном складе недостаточно материала")
    cur.execute("SELECT nextval(pg_get_serial_sequence('intercompany_warehouse_transfers','id')) AS id")
    transfer_id = int(cur.fetchone()["id"])
    source_document = _snapshot(transfer_id, "intercompany_dispatch", source_company, destination_company,
                                stock, values["quantity"], values["reason"], actor)
    source_document["sourceReceipt"] = {"id": lot["warehouse_invoice_id"],
        "number": str(receipt.get("number") or ""), "lineIndex": lot["invoice_line_index"],
        "lotId": lot["id"]}
    destination_document = _snapshot(transfer_id, "intercompany_receipt", destination_company, source_company,
                                     stock, values["quantity"], values["reason"], actor)
    cur.execute("""INSERT INTO intercompany_warehouse_transfers
        (id,request_id,source_company_id,destination_company_id,source_stock_id,source_lot_id,material_name,unit,quantity,
         unit_price,category,reason,created_by_user_id,created_by_name,source_document_json,
         destination_document_json,source_document_hash,destination_document_hash)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (transfer_id, values["requestId"], source_company_id, values["destinationCompanyId"], stock["id"],
         lot["id"], stock["name"], stock.get("unit") or "шт", values["quantity"], stock.get("price") or 0,
         stock.get("category") or "", values["reason"], actor["id"], actor.get("name") or "",
         Json(source_document), Json(destination_document), _canonical_hash(source_document),
         _canonical_hash(destination_document)))
    cur.execute("""INSERT INTO intercompany_warehouse_transfer_events
        (transfer_id,company_id,actor_id,actor_name,action,details)
        VALUES(%s,%s,%s,%s,'source_approved',%s)""",
        (transfer_id, source_company_id, actor["id"], actor.get("name") or "",
         Json({"destinationCompanyId": values["destinationCompanyId"]})))
    return load(cur, transfer_id, source_company_id)


def _insert_movement(cur, company_id, material, quantity, unit, from_location, to_location, actor, reason):
    cur.execute("""INSERT INTO warehouse_movements
        (company_id,material_name,from_location,to_location,quantity,unit,work_package,date,created_by,notes)
        VALUES(%s,%s,%s,%s,%s,%s,'Основная',%s,%s,%s) RETURNING id""",
        (company_id, material, from_location, to_location, quantity, unit,
         dt.date.today().isoformat(), actor.get("name") or "", reason))
    return int(cur.fetchone()["id"])


def decide(cur, actor, company_id, transfer_id, action, data):
    cur.execute(SELECT + " WHERE t.id=%s AND (t.source_company_id=%s OR t.destination_company_id=%s) FOR UPDATE OF t",
                (transfer_id, company_id, company_id))
    row = cur.fetchone()
    if not row:
        raise LookupError("Межфирменное перемещение не найдено")
    item = _dict(row)
    expected_side = "source" if action == "cancel" else "destination"
    actual_side = "source" if int(item["sourceCompanyId"]) == int(company_id) else "destination"
    if actual_side != expected_side:
        raise PermissionError("Действие должна выполнить " + ("компания-отправитель" if expected_side == "source" else "компания-получатель"))
    target_status = {"accept": "accepted", "reject": "rejected", "cancel": "cancelled"}.get(action)
    if not target_status:
        raise ValueError("Неизвестное действие")
    if action == "accept":
        # Legacy clients send {} or just a reason for full acceptance.
        if set(data) - {"reason", "quantity"}:
            raise ValueError("Неизвестные параметры приёмки. Проверьте количество")
        if "quantity" in data and _quantity(data["quantity"]) != item["quantity"]:
            raise ValueError("Количество не совпадает. Между компаниями можно принять только всю партию")
    if item["status"] == target_status:
        return side_view(item, company_id)
    if item["status"] != "pending":
        raise ValueError("По перемещению уже принято окончательное решение")
    decision_reason = str(data.get("reason") or "").strip()[:1000]
    if action in ("reject", "cancel") and not decision_reason:
        raise ValueError("Укажите причину")
    source_movement_id = destination_movement_id = None
    destination_receipt_id = destination_lot_id = None
    if action == "accept":
        for locked_company in sorted((int(item["sourceCompanyId"]), int(item["destinationCompanyId"]))):
            cur.execute("SELECT pg_advisory_xact_lock(872341,%s)", (locked_company,))
        cur.execute("LOCK TABLE materials,warehouse_main,projects IN SHARE ROW EXCLUSIVE MODE")
        lots, _ = lock_sources(cur, item["sourceCompanyId"], [item["sourceLotId"]])
        lot = lots[item["sourceLotId"]]
        quantity = Decimal(str(item["quantity"]))
        if (lot.get("material_name") != item["materialName"]
                or (lot.get("unit") or "шт") != item["unit"]):
            raise ValueError("Исходная партия изменилась; создайте новое перемещение")
        if Decimal(str(lot.get("available_quantity") or 0)) < quantity:
            raise ValueError("В выбранной партии недостаточно материала")
        cur.execute("""SELECT id,name,unit,quantity,price,category FROM warehouse_main
            WHERE id=%s AND company_id=%s FOR UPDATE""", (item["sourceStockId"], item["sourceCompanyId"]))
        stock = cur.fetchone()
        if not stock or stock["name"] != item["materialName"] or (stock.get("unit") or "шт") != item["unit"]:
            raise ValueError("Исходная складская позиция изменилась; создайте новое перемещение")
        if Decimal(str(stock.get("quantity") or 0)) < quantity:
            raise ValueError("На складе отправителя недостаточно материала")
        cur.execute("UPDATE warehouse_main SET quantity=quantity-%s WHERE id=%s AND company_id=%s",
                    (quantity, stock["id"], item["sourceCompanyId"]))
        cur.execute("""SELECT id FROM warehouse_main WHERE company_id=%s AND lower(name)=lower(%s)
            AND lower(COALESCE(NULLIF(unit,''),'шт'))=lower(%s) ORDER BY id FOR UPDATE""",
            (item["destinationCompanyId"], item["materialName"], item["unit"]))
        destination_rows = cur.fetchall()
        if len(destination_rows) > 1:
            raise ValueError("Общий остаток получателя требует сверки")
        destination = destination_rows[0] if destination_rows else None
        if destination:
            cur.execute("""UPDATE warehouse_main SET quantity=quantity+%s,
                price=CASE WHEN %s>0 THEN %s ELSE price END,
                category=COALESCE(NULLIF(%s,''),category) WHERE id=%s AND company_id=%s""",
                (quantity, item["unitPrice"], item["unitPrice"], item.get("category") or "",
                 destination["id"], item["destinationCompanyId"]))
        else:
            cur.execute("""INSERT INTO warehouse_main(name,unit,quantity,price,min_quantity,category,company_id)
                VALUES(%s,%s,%s,%s,0,%s,%s)""", (item["materialName"], item["unit"], quantity,
                item["unitPrice"], item.get("category") or "", item["destinationCompanyId"]))
        transit = "Межфирменная передача #" + str(item["id"])
        source_movement_id = _insert_movement(cur, item["sourceCompanyId"], item["materialName"], quantity,
            item["unit"], "Основной склад", transit, actor, item["reason"])
        destination_movement_id = _insert_movement(cur, item["destinationCompanyId"], item["materialName"], quantity,
            item["unit"], transit, "Основной склад", actor, item["reason"])
        cur.execute("""UPDATE warehouse_receipt_lots SET available_quantity=available_quantity-%s
            WHERE id=%s AND company_id=%s AND status='active' AND available_quantity>=%s
            RETURNING available_quantity""", (quantity, lot["id"], item["sourceCompanyId"], quantity))
        if not cur.fetchone():
            raise ValueError("Остаток выбранной партии изменился; обновите данные")
        cur.execute("""INSERT INTO warehouse_lot_movements
            (lot_id,company_id,warehouse_movement_id,operation_type,quantity,unit,from_location,to_location,created_by)
            VALUES(%s,%s,%s,'intercompany_dispatch',%s,%s,'Основной склад',%s,%s)""",
            (lot["id"], item["sourceCompanyId"], source_movement_id, quantity, item["unit"], transit,
             actor.get("name") or ""))
        invoice_number = "МП-" + str(item["id"])
        invoice_item = {"name": item["materialName"], "quantity": str(quantity), "unit": item["unit"],
                        "price": str(item["unitPrice"]), "category": item.get("category") or ""}
        invoice_total = quantity * Decimal(str(item["unitPrice"]))
        cur.execute("""INSERT INTO warehouse_invoices
            (company_id,number,date,supplier_id,supplier_name,accepted_by,location,project,vat,items,
             total_base,total_vat,total_with_vat,status,added_by,source_type,source_id,pages_count,
             warehouse_target,selected_action)
            VALUES(%s,%s,%s,NULL,'',%s,'Основной склад','','Без НДС',%s,%s,0,%s,'Принята',%s,
                   'intercompany_warehouse_transfer',%s,1,'main','receive_stock_without_supplier') RETURNING id""",
            (item["destinationCompanyId"], invoice_number, dt.date.today().isoformat(), actor.get("name") or "",
             Json([invoice_item]), invoice_total, invoice_total, actor.get("name") or "", str(item["id"])))
        destination_receipt_id = int(cur.fetchone()["id"])
        cur.execute("""INSERT INTO warehouse_receipt_lots
            (company_id,project_id,project_name,warehouse_location,warehouse_target,warehouse_invoice_id,
             invoice_line_index,material_name,document_quantity,document_unit,received_quantity,unit,
             available_quantity,status,created_by)
            VALUES(%s,NULL,'','Основной склад','main',%s,0,%s,%s,%s,%s,%s,%s,'active',%s) RETURNING id""",
            (item["destinationCompanyId"], destination_receipt_id, item["materialName"], quantity,
             item["unit"], quantity, item["unit"], quantity, actor.get("name") or ""))
        destination_lot_id = int(cur.fetchone()["id"])
        cur.execute("""INSERT INTO warehouse_lot_movements
            (lot_id,company_id,warehouse_movement_id,operation_type,quantity,unit,from_location,to_location,created_by)
            VALUES(%s,%s,%s,'intercompany_receipt',%s,%s,%s,'Основной склад',%s)""",
            (destination_lot_id, item["destinationCompanyId"], destination_movement_id, quantity,
             item["unit"], transit, actor.get("name") or ""))
        now_text = movement_timestamp()
        for owner, kind, project, counterpart, movement_id in (
            (item["sourceCompanyId"], "межфирменная передача: списание", "Основной склад", item["destinationCompanyName"], source_movement_id),
            (item["destinationCompanyId"], "межфирменная передача: приход", "Основной склад", item["sourceCompanyName"], destination_movement_id),
        ):
            cur.execute("""INSERT INTO warehouse_history(company_id,material,type,quantity,unit,date,project,
                issued_to,issued_by,work_package,date_time,source_type,source_id)
                VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,'Основная',%s,'intercompany_warehouse_transfer',%s)""",
                (owner, item["materialName"], kind, quantity, item["unit"], dt.date.today().isoformat(),
                 project, counterpart, actor.get("name") or "", now_text, item["id"]))
    event_action = {"accept": "destination_accepted", "reject": "destination_rejected", "cancel": "source_cancelled"}[action]
    cur.execute("""UPDATE intercompany_warehouse_transfers SET status=%s,decision_company_id=%s,decided_by_user_id=%s,
        decided_by_name=%s,decided_at=now(),decision_reason=%s,source_movement_id=%s,
        destination_movement_id=%s,destination_receipt_id=%s,destination_lot_id=%s,
        version=version+1,updated_at=now() WHERE id=%s""",
        (target_status, company_id, actor["id"], actor.get("name") or "", decision_reason or None,
         source_movement_id, destination_movement_id, destination_receipt_id, destination_lot_id, item["id"]))
    cur.execute("""INSERT INTO intercompany_warehouse_transfer_events
        (transfer_id,company_id,actor_id,actor_name,action,details) VALUES(%s,%s,%s,%s,%s,%s)""",
        (item["id"], company_id, actor["id"], actor.get("name") or "", event_action,
         Json({"reason": decision_reason} if decision_reason else {})))
    return load(cur, item["id"], company_id)
