"""Payment lock shown to a company: view-only, then no login.

Company 1 is the platform owner's company and never enters this lock.
402 is used for the view-only block because the request is refused until
the subscription is paid. 403 stays reserved for missing rights and for
the older "subscription period ended" view-only check.
"""
import datetime as dt


PAYMENT_ACCESS_ACTIVE = "active"
PAYMENT_ACCESS_READ_ONLY = "read_only"
PAYMENT_ACCESS_SUSPENDED = "suspended"
PAYMENT_ACCESS_STATUSES = (
    PAYMENT_ACCESS_ACTIVE,
    PAYMENT_ACCESS_READ_ONLY,
    PAYMENT_ACCESS_SUSPENDED,
)
DEFAULT_PAYMENT_GRACE_DAYS = 14
MIN_PAYMENT_GRACE_DAYS = 1
MAX_PAYMENT_GRACE_DAYS = 365
PROTECTED_COMPANY_ID = 1

PAYMENT_READ_ONLY_CODE = "payment_read_only"
PAYMENT_SUSPENDED_CODE = "payment_suspended"
PAYMENT_READ_ONLY_STATUS = 402
PAYMENT_READ_ONLY_MESSAGE = "Доступ только для просмотра: оплатите подписку"
PAYMENT_SUSPENDED_MESSAGE = (
    "Доступ компании отключён: подписка не оплачена. "
    "Вход недоступен до оплаты."
)

# Mutations a locked company may still make: sign-in, sign-out, its own
# password, password reset, and a future export of its own data. Invoice
# viewing is a read and is already allowed. The payment webhook is not a
# company user's edit.
BILLING_LOCK_EXEMPT_PATHS = frozenset({
    "/login",
    "/logout",
    "/register",
    "/client-errors",
    "/password-reset-request",
    "/password-reset",
    "/password-reset/request",
    "/password-reset/confirm",
    "/account/password",
})
BILLING_LOCK_EXEMPT_PREFIXES = (
    "/login/",
    "/site/",
    "/account/export",
    "/users/me/export",
    "/system/payment-webhooks/",
)


def is_protected_company(company_id):
    try:
        return int(company_id) == PROTECTED_COMPANY_ID
    except (TypeError, ValueError):
        return False


def iso_date(value):
    if value in (None, ""):
        return None
    if isinstance(value, dt.datetime):
        return value.date().isoformat()
    if isinstance(value, dt.date):
        return value.isoformat()
    text = str(value).strip()
    return text[:10] if text else None


def date_value(value):
    text = iso_date(value)
    if not text:
        return None
    try:
        return dt.date.fromisoformat(text)
    except ValueError:
        return None


def planned_suspend_on(since, grace_days):
    start = date_value(since)
    if start is None:
        return None
    return start + dt.timedelta(days=int(grace_days))


def is_billing_lock_exempt_path(path):
    normalized = str(path or "").strip() or "/"
    if normalized in BILLING_LOCK_EXEMPT_PATHS:
        return True
    return any(normalized.startswith(prefix) for prefix in BILLING_LOCK_EXEMPT_PREFIXES)


def payment_access_public(company, *, today=None):
    """Status a user or the owner cabinet can show. Company 1 stays active."""
    company = company or {}
    company_id = company.get("company_id") or company.get("companyId") or company.get("id")
    grace_days = company.get("payment_grace_days")
    if grace_days in (None, ""):
        grace_days = DEFAULT_PAYMENT_GRACE_DAYS
    try:
        grace_days = int(grace_days)
    except (TypeError, ValueError):
        grace_days = DEFAULT_PAYMENT_GRACE_DAYS
    if is_protected_company(company_id) or bool(company.get("is_demo") or company.get("isDemo")):
        return {
            "status": PAYMENT_ACCESS_ACTIVE,
            "label": "Оплачено",
            "readOnly": False,
            "loginDisabled": False,
            "graceDays": grace_days,
            "readOnlySince": None,
            "suspendOn": None,
            "protected": True,
            "demo": bool(company.get("is_demo") or company.get("isDemo")),
        }
    status = str(company.get("payment_access_status") or PAYMENT_ACCESS_ACTIVE).strip()
    if status not in PAYMENT_ACCESS_STATUSES:
        status = PAYMENT_ACCESS_ACTIVE
    labels = {
        PAYMENT_ACCESS_ACTIVE: "Оплачено",
        PAYMENT_ACCESS_READ_ONLY: "Только просмотр",
        PAYMENT_ACCESS_SUSPENDED: "Вход отключён",
    }
    return {
        "status": status,
        "label": labels[status],
        "readOnly": status == PAYMENT_ACCESS_READ_ONLY,
        "loginDisabled": status == PAYMENT_ACCESS_SUSPENDED,
        "graceDays": grace_days,
        "readOnlySince": iso_date(company.get("payment_read_only_since")),
        "suspendOn": iso_date(company.get("payment_suspend_on")),
        "protected": False,
    }
