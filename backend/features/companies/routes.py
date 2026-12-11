"""Company list route.

GET /companies keeps its URL and response shape. Platform roles see every
active company. Everyone else sees only companies they belong to or can
access through the company-context membership helpers.
"""

import psycopg2.extras
from fastapi import APIRouter, Depends

try:
    from backend.features.company_context.service import (
        account_company_contexts,
        user_company_memberships,
    )
    from backend.features.platform_admin.routes import (
        CLIENT_ACCOUNT_ROLES,
        PLATFORM_VIEW_ROLES,
    )
except ModuleNotFoundError:
    from features.company_context.service import (
        account_company_contexts,
        user_company_memberships,
    )
    from features.platform_admin.routes import (
        CLIENT_ACCOUNT_ROLES,
        PLATFORM_VIEW_ROLES,
    )


_ACTIVE_COMPANY_LIST_SQL = (
    'SELECT id, name, short_name as "shortName", inn, logo_url as "logoUrl", plan, active '
    "FROM companies WHERE active=TRUE"
)


def _company_id_from_context(item) -> int | None:
    raw = (item or {}).get("companyId")
    if raw in (None, ""):
        raw = (item or {}).get("company_id")
    try:
        company_id = int(raw)
    except (TypeError, ValueError):
        return None
    return company_id if company_id > 0 else None


def _accessible_company_ids(cur, user: dict) -> list[int]:
    """Companies this user may see: memberships, legacy company, account companies."""
    memberships = user_company_memberships(
        cur,
        user,
        platform_staff_roles=PLATFORM_VIEW_ROLES,
        client_account_roles=CLIENT_ACCOUNT_ROLES,
    )
    company_ids = []
    seen = set()

    def add(item):
        company_id = _company_id_from_context(item)
        if company_id and company_id not in seen:
            seen.add(company_id)
            company_ids.append(company_id)

    for item in memberships:
        add(item)
    role = (user or {}).get("role") or ""
    if role in CLIENT_ACCOUNT_ROLES:
        for item in account_company_contexts(cur, user, client_account_roles=CLIENT_ACCOUNT_ROLES):
            add(item)
    return company_ids


def register_companies_module(app, deps):
    get_db = deps["get_db"]
    get_current_user = deps["get_current_user"]
    router = APIRouter()

    @router.get("/companies")
    def list_companies(_current_user: dict = Depends(get_current_user)):
        """Активные компании. Платформенные роли видят все, остальные — только свои."""
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            role = (_current_user or {}).get("role") or ""
            if role in PLATFORM_VIEW_ROLES:
                cur.execute(_ACTIVE_COMPANY_LIST_SQL + " ORDER BY id")
                rows = cur.fetchall()
            else:
                company_ids = _accessible_company_ids(cur, _current_user or {})
                if not company_ids:
                    return []
                cur.execute(
                    _ACTIVE_COMPANY_LIST_SQL + " AND id = ANY(%s) ORDER BY id",
                    (company_ids,),
                )
                rows = cur.fetchall()
            return [dict(row) for row in rows]
        finally:
            cur.close()
            conn.close()

    app.include_router(router)
