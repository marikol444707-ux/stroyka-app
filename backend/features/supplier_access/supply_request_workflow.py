"""Strict policy for the human supply-request workflow.

The module is deliberately pure: it performs no database access and no
business writes. Runtime routes use it to keep role, state-transition and
supplier-disclosure rules deterministic and independently testable.
"""

from __future__ import annotations

import json
from typing import Any, Mapping, Sequence


PRORAB_CONFIRM_ROLES = frozenset((
    "прораб",
))

LEADERSHIP_ROLES = frozenset((
    "директор",
    "зам_директора",
))

RFQ_DISPATCH_ROLES = frozenset((
    *LEADERSHIP_ROLES,
    "снабженец",
))

ASSIGNED_OBJECT_ROLES = frozenset(("снабженец", "кладовщик"))


def _guard_assigned_supply_object(user, project_name):
    """Block supply and warehouse when the loaded membership does not name the object.

    Callers that never loaded an assignment list are left unchanged. A loaded
    empty list still denies the object.
    """
    actor = user or {}
    if str(actor.get("role") or "") not in ASSIGNED_OBJECT_ROLES:
        return
    if not any(key in actor for key in ("assignedProjects", "assigned_projects", "projectName", "project_name")):
        return
    try:
        from backend.core.shared import user_project_names
    except ModuleNotFoundError:
        from core.shared import user_project_names
    from fastapi import HTTPException
    project = str(project_name or "").strip()
    allowed = {str(name).strip() for name in (user_project_names(actor) or []) if str(name or "").strip()}
    if not project or project not in allowed:
        raise HTTPException(status_code=403, detail="Нет доступа к объекту")

SUPPLIER_REQUEST_VISIBLE_FIELDS = (
    "id",
    "materialName",
    "quantity",
    "unit",
    "project",
    "companyId",
    "companyName",
    "deliveryAddress",
    "contactName",
    "contactEmail",
    "contactPhone",
    "workPackage",
    "date",
    "status",
    "urgency",
    "category",
    "itemsJson",
    "createdAt",
)

_SUPPLIER_PRIVATE_ITEM_KEYS = frozenset((
    "estimateControl",
    "estimateLineage",
    "plannedSum",
    "plannedWorkSum",
    "price",
    "priceMaterial",
    "priceWork",
    "unitPrice",
    "lineTotal",
    "total",
    "sum",
    "amount",
    "cost",
    "budget",
    "vat",
    "vatAmount",
    "companyId",
    "projectId",
    "estimateId",
    "estimateItemKey",
    "sectionIndex",
    "itemIndex",
    "requestSource",
    "sourceType",
    "sourceId",
    "allocationId",
    "transferPlanId",
))

# Access requires the complete human approval chain.
#
# Recipient rows are authoritative. The selected_suppliers array remains
# only as a compatibility fallback for old requests that have no recipient
# rows at all. Thus visible_to_supplier=FALSE cannot be bypassed.
SUPPLIER_REQUEST_VISIBILITY_SQL = """
(
    supply_requests.prorab_confirmed_at IS NOT NULL
    AND supply_requests.director_approved_at IS NOT NULL
    AND (
        supply_requests.id IN (
            SELECT recipient.request_id
              FROM supply_request_recipients AS recipient
             WHERE recipient.visible_to_supplier=TRUE
               AND recipient.company_id=supply_requests.company_id
               AND (
                    recipient.target_supplier_id=ANY(%s)
                 OR recipient.supplier_id=ANY(%s)
                 OR COALESCE(
                        recipient.supplier_group_ids,
                        '{}'::int[]
                    ) && %s::int[]
               )
        )
        OR (
            NOT EXISTS (
                SELECT 1
                  FROM supply_request_recipients AS any_recipient
                 WHERE any_recipient.request_id=supply_requests.id
            )
            AND COALESCE(
                    supply_requests.selected_suppliers,
                    '{}'::int[]
                ) && %s::int[]
        )
    )
)
""".strip()


class SupplyRequestWorkflowViolation(ValueError):
    """A stable policy error suitable for conversion to HTTPException."""

    def __init__(self, detail: str, *, status_code: int):
        super().__init__(detail)
        self.detail = detail
        self.status_code = int(status_code)


def _normal_role(role: Any) -> str:
    return str(role or "").strip().casefold()


def _normal_status(status: Any) -> str:
    return str(status or "").strip() or "Новая"


def validate_supply_request_transition(
    *,
    action: str,
    role: Any,
    current_status: Any,
    assigned_reviewer_exists: bool | None = None,
    reviewer_absence_reason: Any = None,
) -> None:
    """Validate one explicit human approval action."""

    role_value = _normal_role(role)
    status_value = _normal_status(current_status)

    if action == "confirm_prorab":
        if status_value != "Новая":
            raise SupplyRequestWorkflowViolation(
                "Подтверждать можно только новую заявку",
                status_code=409,
            )

        if role_value in PRORAB_CONFIRM_ROLES:
            return

        if role_value in LEADERSHIP_ROLES:
            if reviewer_absence_reason is not None and (
                not isinstance(reviewer_absence_reason, str)
                or not reviewer_absence_reason.strip()
                or len(reviewer_absence_reason.strip()) > 500
            ):
                raise SupplyRequestWorkflowViolation(
                    "Укажите причину замены ответственного (от 1 до 500 символов)",
                    status_code=400,
                )
            if assigned_reviewer_exists is False:
                return
            if assigned_reviewer_exists is True and reviewer_absence_reason:
                return
            raise SupplyRequestWorkflowViolation(
                "Для подтверждения вместо назначенного прораба или главного "
                "инженера укажите причину его отсутствия",
                status_code=409,
            )

        raise SupplyRequestWorkflowViolation(
            "Подтвердить заявку может прораб "
            "или руководство при отсутствии "
            "ответственного",
            status_code=403,
        )

    if action == "approve_director":
        if role_value not in LEADERSHIP_ROLES:
            raise SupplyRequestWorkflowViolation(
                "Утвердить заявку может только директор "
                "или заместитель директора",
                status_code=403,
            )
        if status_value != "Подтверждена прорабом":
            raise SupplyRequestWorkflowViolation(
                "Директор может утвердить заявку только после "
                "подтверждения прорабом",
                status_code=409,
            )
        return

    raise SupplyRequestWorkflowViolation(
        "Неизвестное действие согласования заявки",
        status_code=400,
    )


def validate_rfq_dispatch_role(role: Any) -> None:
    """Allow dispatch only to leadership or the supply specialist."""

    if _normal_role(role) not in RFQ_DISPATCH_ROLES:
        raise SupplyRequestWorkflowViolation(
            "Отправить утверждённую заявку поставщикам может "
            "директор, заместитель директора или снабженец",
            status_code=403,
        )


def supply_request_approval_block_reason(request: Mapping[str, Any]) -> str:
    """Use the same approval evidence required by the supplier read boundary."""
    if request.get("prorab_confirmed_at") is None:
        return "Нет подтверждения прораба или главного инженера: поставщик не увидит заявку"
    if request.get("director_approved_at") is None:
        return "Нет утверждения директора: поставщик не увидит заявку"
    return ""


def validate_rfq_dispatch_request(request: Mapping[str, Any]) -> None:
    if _normal_status(request.get("status")) not in ("Утверждена", "КП запрошены"):
        raise SupplyRequestWorkflowViolation(
            "Запрашивать КП можно только после утверждения заявки директором",
            status_code=400,
        )
    reason = supply_request_approval_block_reason(request)
    if reason:
        raise SupplyRequestWorkflowViolation(reason, status_code=409)


def supplier_request_visibility_params(
    supplier_ids: Sequence[Any],
) -> list[list[int]]:
    """Return canonical parameters for the four SQL identity checks."""

    canonical = sorted({
        int(value)
        for value in supplier_ids
        if int(value) > 0
    })
    return [list(canonical) for _ in range(4)]


def _sanitize_supplier_item_value(value: Any) -> Any:
    if isinstance(value, Mapping):
        return {
            str(key): _sanitize_supplier_item_value(item)
            for key, item in value.items()
            if str(key) not in _SUPPLIER_PRIVATE_ITEM_KEYS
            and not str(key).startswith("_")
        }
    if isinstance(value, list):
        return [
            _sanitize_supplier_item_value(item)
            for item in value
        ]
    return value


def _parse_request_items(value: Any) -> list[Any]:
    if isinstance(value, list):
        return value

    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except (TypeError, ValueError, json.JSONDecodeError):
            return []
        return parsed if isinstance(parsed, list) else []

    return []


def sanitize_supplier_request_response(
    row: Mapping[str, Any] | None,
) -> dict[str, Any]:
    """Build the least-privilege supplier-facing request document."""

    source = dict(row or {})
    result = {
        field: source[field]
        for field in SUPPLIER_REQUEST_VISIBLE_FIELDS
        if field in source
    }

    if "itemsJson" in result:
        items = _parse_request_items(result.get("itemsJson"))
        result["itemsJson"] = json.dumps(
            _sanitize_supplier_item_value(items),
            ensure_ascii=False,
        )

    return result
