"""Idempotent supplier choice. Callers already hold request and offer locks."""

from fastapi import HTTPException

from .item_scopes import rows


ORDER_POSITIONS_FIXED = (
    "Состав утверждённого заказа зафиксирован. Изменения требуют отдельного заказа."
)
OTHER_SUPPLIER_SELECTED = (
    "По этой заявке уже выбран другой поставщик. Второй заказ не создаётся."
)


def line_positions(raw):
    found = []
    for line in rows(raw):
        if isinstance(line, dict) and type(line.get("requestPosition")) is int:
            found.append(line["requestPosition"])
    return sorted(set(found))


def retry_positions(item_positions, requested_json):
    requested = line_positions(requested_json)
    if item_positions is None:
        return requested
    if (
        not isinstance(item_positions, list)
        or not item_positions
        or any(type(position) is not int for position in item_positions)
        or len(set(item_positions)) != len(item_positions)
    ):
        raise HTTPException(422, "Выберите неповторяющиеся позиции заявки")
    return sorted(item_positions)


def load_request_offers(cur, request_id, company_id):
    """Lock every quote of this request inside the already selected company."""
    cur.execute(
        """SELECT o.id, o.status, o.company_id,
                  to_jsonb(o)->>'requested_items_json' AS requested,
                  to_jsonb(o)->>'awarded_items_json' AS awarded
             FROM supplier_offers o
            WHERE o.request_id=%s AND o.company_id=%s
            ORDER BY o.id
            FOR UPDATE""",
        (request_id, company_id),
    )
    return cur.fetchall()


def selection_replay(offers, offer_id, item_positions=None):
    """Return 'replay' when this exact order already exists.

    Raise HTTPException for a conflicting retry. Return None to create the order.
    """
    current = next((row for row in offers if row["id"] == offer_id), None)
    if current is None:
        raise HTTPException(404, "КП не найдено")
    approved = [row for row in offers if (row.get("status") or "") == "Утверждено"]
    scoped = bool(current.get("requested")) or any(row.get("requested") for row in offers)
    status = current.get("status") or ""

    if status == "Утверждено":
        if current.get("awarded") or current.get("requested"):
            awarded = line_positions(current.get("awarded"))
            if not awarded:
                raise HTTPException(409, ORDER_POSITIONS_FIXED)
            if retry_positions(item_positions, current.get("requested")) == awarded:
                return "replay"
            raise HTTPException(409, ORDER_POSITIONS_FIXED)
        if item_positions is not None:
            raise HTTPException(409, "Это КП создано без распределения позиций")
        return "replay"

    if not scoped and any(row["id"] != offer_id for row in approved):
        raise HTTPException(409, OTHER_SUPPLIER_SELECTED)
    return None
