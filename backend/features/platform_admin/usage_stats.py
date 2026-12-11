"""Company usage totals for the platform owner.

One aggregated query for the whole list, and one extra query for the
30-day chart of a single company. Counts and dates only: no document
text, contacts or secrets.
"""
import datetime as dt

import psycopg2.extras
from fastapi import Depends, HTTPException

try:
    from backend.features.client_account.payment_access_state import payment_access_public
except ModuleNotFoundError:
    from features.client_account.payment_access_state import payment_access_public

STALE_LOGIN_DAYS = 14
PLAN_ENDING_DAYS = 14
ACTIVITY_DAYS = 30
PROTECTED_COMPANY_ID = 1

_SUMMARY_SQL = """
WITH memberships AS (
    SELECT ucr.user_id, ucr.company_id
      FROM user_company_roles ucr
     WHERE ucr.company_id IS NOT NULL
       AND ucr.company_id <> 1
       AND COALESCE(ucr.active, TRUE)
),
links AS (
    SELECT id AS user_id, company_id
      FROM users
     WHERE company_id IS NOT NULL AND company_id <> 1
    UNION
    SELECT user_id, company_id FROM memberships
),
seen AS (
    SELECT user_id, MAX(last_seen_at) AS last_seen_at
      FROM user_sessions
     WHERE last_seen_at >= CURRENT_DATE - 29
     GROUP BY user_id
),
people AS (
    SELECT u.id,
           link.company_id,
           COALESCE(u.active, TRUE) AS active,
           u.last_login_at,
           seen.last_seen_at
      FROM links link
      JOIN users u ON u.id = link.user_id
      LEFT JOIN seen ON seen.user_id = u.id
     WHERE NOT (COALESCE(u.role, '') = ANY(%s))
       AND u.deleted_at IS NULL
),
user_stats AS (
    SELECT company_id,
           COUNT(DISTINCT id) AS users_total,
           COUNT(DISTINCT id) FILTER (WHERE active) AS users_active,
           COUNT(DISTINCT id) FILTER (
               WHERE active AND (
                   last_login_at::date >= CURRENT_DATE - 6
                   OR last_seen_at::date >= CURRENT_DATE - 6
               )
           ) AS users_7d,
           COUNT(DISTINCT id) FILTER (
               WHERE active AND (
                   last_login_at::date >= CURRENT_DATE - 29
                   OR last_seen_at::date >= CURRENT_DATE - 29
               )
           ) AS users_30d,
           MAX(last_login_at) AS last_login_at
      FROM people
     GROUP BY company_id
),
action_stats AS (
    SELECT company_id,
           COUNT(*) FILTER (WHERE created_at::date >= CURRENT_DATE - 6) AS actions_7d,
           COUNT(*) FILTER (WHERE created_at::date >= CURRENT_DATE - 29) AS actions_30d
      FROM audit_log
     WHERE company_id IS NOT NULL
       AND company_id <> 1
       AND owner_scope = 'company'
       AND created_at::date >= CURRENT_DATE - 29
     GROUP BY company_id
),
project_stats AS (
    SELECT company_id, COUNT(*) AS projects_count
      FROM projects
     WHERE company_id IS NOT NULL AND company_id <> 1
     GROUP BY company_id
),
estimate_stats AS (
    SELECT company_id, COUNT(*) AS estimates_count
      FROM estimates
     WHERE company_id IS NOT NULL AND company_id <> 1
     GROUP BY company_id
),
request_stats AS (
    SELECT company_id, COUNT(*) AS requests_count
      FROM supply_requests
     WHERE company_id IS NOT NULL AND company_id <> 1
     GROUP BY company_id
)
SELECT c.id, c.name, c.plan, c.trial_until, c.plan_expires_at, c.payment_status,
       c.payment_access_status, c.payment_read_only_since, c.payment_grace_days,
       c.payment_suspend_on, c.active, COALESCE(c.is_demo, FALSE) AS is_demo,
       COALESCE(u.users_total, 0) AS users_total,
       COALESCE(u.users_active, 0) AS users_active,
       COALESCE(u.users_7d, 0) AS users_7d,
       COALESCE(u.users_30d, 0) AS users_30d,
       u.last_login_at,
       COALESCE(a.actions_7d, 0) AS actions_7d,
       COALESCE(a.actions_30d, 0) AS actions_30d,
       COALESCE(p.projects_count, 0) AS projects_count,
       COALESCE(e.estimates_count, 0) AS estimates_count,
       COALESCE(r.requests_count, 0) AS requests_count
  FROM companies c
  LEFT JOIN user_stats u ON u.company_id = c.id
  LEFT JOIN action_stats a ON a.company_id = c.id
  LEFT JOIN project_stats p ON p.company_id = c.id
  LEFT JOIN estimate_stats e ON e.company_id = c.id
  LEFT JOIN request_stats r ON r.company_id = c.id
 WHERE c.id <> 1
   {company_clause}
 ORDER BY c.name NULLS LAST, c.id
"""

_DAYS_SQL = """
SELECT created_at::date AS day, COUNT(*)::int AS actions
  FROM audit_log
 WHERE company_id = %s
   AND company_id <> 1
   AND owner_scope = 'company'
   AND created_at::date >= %s
 GROUP BY 1
 ORDER BY 1
"""

_PUBLIC_KEYS = (
    "id",
    "name",
    "plan",
    "planExpiresAt",
    "trialUntil",
    "planEndsAt",
    "paymentStatus",
    "paymentAccess",
    "active",
    "usersTotal",
    "usersActive",
    "activeUsers7d",
    "activeUsers30d",
    "lastLoginAt",
    "actions7d",
    "actions30d",
    "projectsCount",
    "estimatesCount",
    "requestsCount",
    "staleLogin",
    "planEndingSoon",
    "planEnded",
    "isDemo",
)


def _excluded_roles():
    try:
        from backend.features.platform_admin.routes import CLIENT_USER_EXCLUDED_ROLES
    except ModuleNotFoundError:
        from features.platform_admin.routes import CLIENT_USER_EXCLUDED_ROLES
    return list(CLIENT_USER_EXCLUDED_ROLES)


def _as_int(value):
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def as_date(value):
    if value in (None, ""):
        return None
    if isinstance(value, dt.datetime):
        return value.date()
    if isinstance(value, dt.date):
        return value
    text = str(value).strip()
    if not text:
        return None
    try:
        return dt.date.fromisoformat(text[:10])
    except ValueError:
        return None


def as_iso(value):
    if value in (None, ""):
        return None
    if isinstance(value, dt.datetime):
        return value.replace(microsecond=0).isoformat(sep=" ")
    if isinstance(value, dt.date):
        return value.isoformat()
    return str(value)[:19]


def plan_end(row):
    plan = str((row or {}).get("plan") or "").strip().lower()
    if plan == "demo":
        return as_date(row.get("trial_until"))
    return as_date(row.get("plan_expires_at"))


def present_usage_row(row, today=None):
    """Flags the owner uses to decide whom to call. Dates only, no documents."""
    row = dict(row or {})
    today = today or dt.date.today()
    last_login = as_date(row.get("last_login_at"))
    stale_cutoff = today - dt.timedelta(days=STALE_LOGIN_DAYS)
    ends = plan_end(row)
    ending_limit = today + dt.timedelta(days=PLAN_ENDING_DAYS)
    sample_demo = bool(row.get("is_demo") or row.get("isDemo"))
    company = {
        "id": row.get("id"),
        "is_demo": sample_demo,
        "payment_access_status": row.get("payment_access_status"),
        "payment_read_only_since": row.get("payment_read_only_since"),
        "payment_grace_days": row.get("payment_grace_days"),
        "payment_suspend_on": row.get("payment_suspend_on"),
    }
    presented = {
        "id": _as_int(row.get("id")),
        "name": row.get("name") or "",
        "isDemo": sample_demo,
        "plan": row.get("plan") or "",
        "planExpiresAt": as_iso(row.get("plan_expires_at")),
        "trialUntil": as_iso(row.get("trial_until")),
        "planEndsAt": as_iso(ends),
        "paymentStatus": row.get("payment_status") or "",
        "paymentAccess": payment_access_public(company, today=today),
        "active": row.get("active") is not False,
        "usersTotal": _as_int(row.get("users_total")),
        "usersActive": _as_int(row.get("users_active")),
        "activeUsers7d": _as_int(row.get("users_7d")),
        "activeUsers30d": _as_int(row.get("users_30d")),
        "lastLoginAt": as_iso(row.get("last_login_at")),
        "actions7d": _as_int(row.get("actions_7d")),
        "actions30d": _as_int(row.get("actions_30d")),
        "projectsCount": _as_int(row.get("projects_count")),
        "estimatesCount": _as_int(row.get("estimates_count")),
        "requestsCount": _as_int(row.get("requests_count")),
        "staleLogin": False if sample_demo else (last_login is None or last_login <= stale_cutoff),
        "planEndingSoon": False if sample_demo else (ends is not None and today <= ends <= ending_limit),
        "planEnded": False if sample_demo else (ends is not None and ends < today),
    }
    return {key: presented[key] for key in _PUBLIC_KEYS}


def fill_activity_days(rows, today=None, days=ACTIVITY_DAYS):
    today = today or dt.date.today()
    counts = {}
    for row in rows or []:
        item = dict(row or {})
        key = as_iso(as_date(item.get("day")))
        if key:
            counts[key] = _as_int(item.get("actions"))
    start = today - dt.timedelta(days=days - 1)
    filled = []
    for offset in range(days):
        current = start + dt.timedelta(days=offset)
        key = current.isoformat()
        filled.append({"date": key, "actions": counts.get(key, 0)})
    return filled


def fetch_usage(cur, company_id=None):
    clause = ""
    params = [_excluded_roles()]
    if company_id is not None:
        clause = "AND c.id = %s"
        params.append(int(company_id))
    cur.execute(_SUMMARY_SQL.format(company_clause=clause), tuple(params))
    return [dict(row) for row in cur.fetchall()]


def fetch_activity_days(cur, company_id, today=None):
    today = today or dt.date.today()
    start = today - dt.timedelta(days=ACTIVITY_DAYS - 1)
    cur.execute(_DAYS_SQL, (int(company_id), start))
    return [dict(row) for row in cur.fetchall()]


def register_usage_routes(app, deps):
    get_db = deps["get_db"]
    require_roles = deps["require_roles"]
    try:
        from backend.features.platform_admin.routes import PLATFORM_VIEW_ROLES
    except ModuleNotFoundError:
        from features.platform_admin.routes import PLATFORM_VIEW_ROLES

    def _cursor(conn):
        return conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)

    @app.get("/system/usage")
    def system_usage(_current_user: dict = Depends(require_roles(*PLATFORM_VIEW_ROLES))):
        today = dt.date.today()
        conn = get_db()
        try:
            rows = fetch_usage(_cursor(conn))
        finally:
            conn.close()
        return [present_usage_row(row, today) for row in rows]

    @app.get("/system/usage/{company_id}")
    def system_usage_company(company_id: int, _current_user: dict = Depends(require_roles(*PLATFORM_VIEW_ROLES))):
        if int(company_id) == PROTECTED_COMPANY_ID:
            raise HTTPException(status_code=404, detail="Компания не найдена")
        today = dt.date.today()
        conn = get_db()
        try:
            cur = _cursor(conn)
            rows = fetch_usage(cur, company_id)
            if not rows:
                raise HTTPException(status_code=404, detail="Компания не найдена")
            days = fetch_activity_days(cur, company_id, today)
        finally:
            conn.close()
        payload = present_usage_row(rows[0], today)
        payload["activityByDay"] = fill_activity_days(days, today)
        return payload
