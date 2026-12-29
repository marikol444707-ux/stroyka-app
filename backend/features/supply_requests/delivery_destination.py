"""The procurement project is not the physical receipt warehouse.

Never replace the request's project (and its estimate / accounting ownership)
with the warehouse name. A null destination is a legacy/default decision.
Explicit changes are made by a company-scoped, authorized request actor before
any shipment exists; a shipment snapshots that decision under the same lock.
"""
from ..supply_project_identity.service import MAIN_WAREHOUSE

DESTINATION_ROLES = frozenset(("директор", "зам_директора", "главный_инженер", "снабженец"))
EDITABLE_STATUSES = frozenset(("Новая", "Подтверждена прорабом", "Утверждена", "КП запрошены", "КП получены", "КП выбрано", "Счёт получен", "Счёт выставлен"))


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


def changed_destination(project, target, role, status, *, has_shipments):
    if target is None:
        raise DeliveryDestinationError("Укажите склад назначения", 400)
    decision = requested_destination(project, target, role)
    if status not in EDITABLE_STATUSES or has_shipments:
        raise DeliveryDestinationError("Отгрузка уже создана или заявка закрыта. Назначение не меняется задним числом")
    return decision

def shipment_destination(project, request_target=None, shipment_target=None):
    """The saved dispatch must agree with the request, never with OCR/client input."""
    request = effective_destination(project, request_target)
    shipment = effective_destination(project, shipment_target)
    if request != shipment:
        raise DeliveryDestinationError("Назначения заявки и отгрузки расходятся")
    return shipment
