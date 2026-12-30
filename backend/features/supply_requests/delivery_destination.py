"""The procurement project is not the physical receipt warehouse.

The request keeps its object for estimate and accounting ownership. A null
destination is the legacy default: object warehouse for a project request,
main warehouse only when the request itself is already for the main warehouse.
Authorized roles may choose the main warehouse until the first physical receipt.
"""
from ..supply_project_identity.service import MAIN_WAREHOUSE

DESTINATION_ROLES = frozenset(("директор", "зам_директора", "главный_инженер", "снабженец"))
CLOSED_STATUSES = frozenset(("Отклонена", "Отменена"))


class DeliveryDestinationError(ValueError):
    def __init__(self, detail, status_code=409):
        super().__init__(detail)
        self.status_code = status_code


def effective_destination(project, stored_target=None):
    if not isinstance(project, str) or not project.strip():
        raise DeliveryDestinationError("Не определён объект заявки")
    default = "main" if project == MAIN_WAREHOUSE else "object"
    if stored_target is None:
        return default
    if stored_target not in ("main", "object") or (default == "main" and stored_target != "main"):
        raise DeliveryDestinationError("Назначение поставки требует сверки")
    return stored_target


def requested_destination(project, target, role):
    """Return a nullable stored decision. Only authorized actors may select a destination."""
    if target is None:
        effective_destination(project)
        return None
    if type(target) is not str or target not in ("object", "main"):
        raise DeliveryDestinationError("Укажите склад объекта или Основной склад", 400)
    if role not in DESTINATION_ROLES:
        raise DeliveryDestinationError("Изменить назначение поставки может снабженец или руководство", 403)
    effective_destination(project, target)
    return None if target == effective_destination(project) else target


def destination_label(project, stored_target=None):
    target = effective_destination(project, stored_target)
    return MAIN_WAREHOUSE if target == "main" else ("Склад объекта «" + project + "»")


def changed_destination(project, target, role, status, *, has_receipts):
    if target is None:
        raise DeliveryDestinationError("Укажите склад назначения", 400)
    decision = requested_destination(project, target, role)
    if status in CLOSED_STATUSES or has_receipts:
        raise DeliveryDestinationError(
            "Приёмка уже проведена или заявка закрыта. Назначение склада больше не меняется"
        )
    return decision


def shipment_destination(project, request_target=None, shipment_target=None):
    """The saved dispatch must agree with the request, never with OCR/client input."""
    request = effective_destination(project, request_target)
    shipment = effective_destination(project, shipment_target if shipment_target is not None else request_target)
    if request != shipment:
        raise DeliveryDestinationError("Назначения заявки и отгрузки расходятся")
    return shipment


def receipt_location(project, stored_target=None):
    return MAIN_WAREHOUSE if effective_destination(project, stored_target) == "main" else project


def physical_invoice_location(project=None, location=None, warehouse_target=None):
    """Physical stock place. The procurement project may stay on a main-warehouse invoice."""
    target = str(warehouse_target or "").strip()
    stored_location = str(location or "").strip()
    if target == "main" or stored_location == MAIN_WAREHOUSE:
        return MAIN_WAREHOUSE
    return stored_location or str(project or "").strip()
