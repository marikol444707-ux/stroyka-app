"""Exact scope and reserved volume for manual (off-estimate) work submissions."""
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from fastapi import HTTPException


TERMINAL_CONTRACTS = (
    "Аннулирован", "Удалён", "Удален", "Прекращён", "Прекращен",
    "Расторгнут", "Завершён", "Завершен", "Закрыт",
)
QUANTITY_PLACES = Decimal("0.000001")


def _decimal(value):
    try:
        result = Decimal(str(value))
        if result.is_finite():
            return result
    except (InvalidOperation, ValueError, TypeError):
        pass
    raise HTTPException(400, "Некорректный объём договорной позиции")


def _quantity(value):
    """Keep the six-place quantity used by journal and estimate volumes."""
    return _decimal(value).quantize(QUANTITY_PLACES, rounding=ROUND_HALF_UP)


def _pair(row, first, second):
    if isinstance(row, dict):
        return row[first], row[second]
    return row[0], row[1]


def reserved_volume(cur, item_id, company_id, project_id, done_quantity, *,
                    excluded_id=None, excluded_confirmed=0):
    """Caller holds the contract item lock. Keep historical assigned rows reserved."""
    exclusion = " AND id<>%s" if excluded_id is not None else ""
    params = (item_id, company_id, project_id)
    if excluded_id is not None:
        params += (excluded_id,)
    cur.execute("""SELECT COALESCE(SUM(quantity::numeric(14,6)) FILTER (WHERE status='Подтверждено'),0) AS confirmed,
                          COALESCE(SUM(quantity::numeric(14,6)) FILTER (WHERE COALESCE(status,'') NOT IN
                            ('Подтверждено','Отклонено','Аннулировано')),0) AS outstanding
                   FROM work_journal WHERE contract_item_id=%s AND company_id=%s
                     AND (project_id=%s OR project_id IS NULL)""" + exclusion, params)
    confirmed, outstanding = _pair(cur.fetchone(), "confirmed", "outstanding")
    return _quantity(max(Decimal(0), _quantity(done_quantity or 0) - _quantity(excluded_confirmed),
                         _quantity(confirmed)) + _quantity(outstanding))


def require_manual_capacity(cur, item, company_id, project_id, requested, *,
                            excluded_id=None, excluded_confirmed=0):
    qty = _quantity(requested)
    used = reserved_volume(cur, item["id"], company_id, project_id, item["done_quantity"],
                           excluded_id=excluded_id, excluded_confirmed=excluded_confirmed)
    remaining = max(Decimal(0), _quantity(item["quantity"]) - used)
    if qty <= 0 or qty > remaining:
        raise HTTPException(409, "Объём превышает остаток разового назначения с учётом работ на проверке")


def is_manual_assignment(item, work_package=""):
    source = (item or {}).get("issued_source") or (item or {}).get("source_type")
    package = str(work_package or (item or {}).get("work_package") or "").strip() or "Основная"
    return source == "manual" and package != "Прайс"


def manual_assignment(cur, project, actor, item, *, estimate_id, line_key,
                      quantity, room_id, room_name, amount_column):
    """Lock the exact issued line and reserve volume before any work writeoff.

    Both accepted and still outstanding submissions consume the assignment.
    Only rejected / cancelled journal rows release it. Never bind a manual
    line to an estimate, or trust a client-supplied rate/name/unit.
    """
    if estimate_id is not None or line_key:
        raise HTTPException(409, "Разовая работа вне сметы не имеет строки сметы")
    qty = _quantity(quantity)
    if qty <= 0:
        raise HTTPException(400, "Введите положительный объём работы")
    cur.execute(f"""SELECT i.id, i.contract_id, i.description, i.unit, i.quantity,
                           i.done_quantity, COALESCE(NULLIF(i.work_package,''),'Основная') AS work_package,
                           {amount_column("i", "price_brigade", cur)} AS price_brigade,
                           {amount_column("i", "price_smeta", cur)} AS price_smeta
                    FROM brigade_contract_items i
                    JOIN brigade_contracts c ON c.id=i.contract_id
                    WHERE i.id=%s AND i.contract_id=%s AND c.company_id=%s
                      AND c.project_id=%s AND c.contractor_id=%s
                      AND i.source_type='manual' AND COALESCE(i.estimate_item_key,'')=''
                      AND COALESCE(NULLIF(i.work_package,''),'Основная')=%s
                      AND COALESCE(NULLIF(c.work_package,''),'Основная')=%s
                      AND COALESCE(c.status,'')<>'' AND c.status NOT IN %s
                    FOR UPDATE OF i FOR SHARE OF c""",
                (item["id"], item["contract_id"], project["companyId"], project["id"],
                 actor["id"], item["work_package"] or "Основная", item["work_package"] or "Основная",
                 TERMINAL_CONTRACTS))
    issued = cur.fetchone()
    if not issued:
        raise HTTPException(409, "Разовое назначение недоступно. Обновите работы.")
    issued = dict(issued)
    issued["issued_source"] = "manual"
    if not str(issued.get("description") or "").strip() or not str(issued.get("unit") or "").strip():
        raise HTTPException(409, "В назначении не указаны работа или единица измерения")
    require_manual_capacity(cur, issued, project["companyId"], project["id"], qty)
    if room_id:
        cur.execute("""SELECT name FROM rooms WHERE id=%s AND company_id=%s AND project_id=%s""",
                    (room_id, project["companyId"], project["id"]))
        room = cur.fetchone()
        if not room:
            raise HTTPException(409, "Помещение не относится к объекту разовой работы")
        room_name = room["name"] if isinstance(room, dict) else room[0]
    else:
        cur.execute("SELECT 1 FROM rooms WHERE company_id=%s AND project_id=%s LIMIT 1",
                    (project["companyId"], project["id"]))
        if cur.fetchone():
            raise HTTPException(400, "Выберите помещение разовой работы")
        if room_name not in ("", "Без помещения"):
            raise HTTPException(400, "Нет такого помещения на объекте")
        room_name = "Без помещения"
    return issued, room_name
