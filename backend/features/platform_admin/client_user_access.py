"""Block or restore one client-company user from the platform cabinet.

Uses the existing users.active flag. Blocking also drops open sessions and
forgets unused password-reset links, so the person cannot stay signed in
or follow an old link. Platform staff, company 1 and the actor themselves
are refused.
"""
import psycopg2.extras
from fastapi import Depends, HTTPException

PROTECTED_COMPANY_ID = 1
_SECRET_FIELDS = (
    "password",
    "reset_token",
    "reset_token_expires",
    "two_factor_secret",
    "session_hash",
    "token",
    "authToken",
)


def _routes():
    try:
        from backend.features.platform_admin import routes
    except ModuleNotFoundError:
        from features.platform_admin import routes
    return routes


def _log_audit():
    try:
        from backend.core.shared import log_audit
    except ModuleNotFoundError:
        from core.shared import log_audit
    return log_audit


def _reason(value):
    text = str(value or "").strip()
    if len(text) > 500:
        raise HTTPException(status_code=400, detail="Причина слишком длинная")
    return text


def _company_ids(row):
    ids = []
    company_id = row.get("company_id")
    if company_id not in (None, ""):
        try:
            ids.append(int(company_id))
        except (TypeError, ValueError):
            pass
    raw = row.get("company_ids") or []
    if isinstance(raw, str):
        try:
            import json
            raw = json.loads(raw)
        except Exception:
            raw = []
    for item in raw or []:
        try:
            ids.append(int(item))
        except (TypeError, ValueError):
            continue
    return ids


def _public_user(row):
    routes = _routes()
    public = routes._system_client_user_row(row)
    for field in _SECRET_FIELDS:
        public.pop(field, None)
    return public


def load_client_user(cur, user_id):
    cur.execute(
        """SELECT u.id, u.name, u.email, u.role, COALESCE(u.active, TRUE) AS active,
                  u.company_id, u.project_name, u.two_factor_required, u.two_factor_enabled,
                  u.created_at, u.last_login_at, u.deleted_at,
                  u.platform_account_id AS user_platform_account_id,
                  c.name AS company_name, c.active AS company_active,
                  c.platform_account_id, pa.name AS platform_account_name,
                  COALESCE(ucrm.company_ids, '[]'::json) AS company_ids
             FROM users u
             LEFT JOIN companies c ON c.id = u.company_id
             LEFT JOIN platform_accounts pa ON pa.id = COALESCE(u.platform_account_id, c.platform_account_id)
             LEFT JOIN LATERAL (
                 SELECT json_agg(ucr.company_id) AS company_ids
                   FROM user_company_roles ucr
                  WHERE ucr.user_id = u.id
             ) ucrm ON TRUE
            WHERE u.id = %s""",
        (int(user_id),),
    )
    row = cur.fetchone()
    return dict(row) if row else None


def apply_client_user_access(cur, user_id, action, actor, reason=""):
    routes = _routes()
    actor = actor or {}
    action = str(action or "").strip().lower()
    if action not in ("block", "unblock"):
        raise HTTPException(status_code=400, detail="Укажите действие: заблокировать или разблокировать")
    reason = _reason(reason)
    target = load_client_user(cur, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Пользователь не найден")
    try:
        actor_id = int(actor.get("id"))
    except (TypeError, ValueError):
        actor_id = None
    if target.get("deleted_at") and action == "unblock":
        raise HTTPException(
            status_code=400,
            detail="Удалённого пользователя нельзя снова включить: почта уже освобождена",
        )
    if actor_id is not None and actor_id == int(target["id"]):
        raise HTTPException(status_code=400, detail="Нельзя заблокировать свою учётную запись")
    if (target.get("role") or "") in routes.CLIENT_USER_EXCLUDED_ROLES:
        raise HTTPException(status_code=400, detail="Платформенные роли здесь не блокируются")
    if PROTECTED_COMPANY_ID in _company_ids(target):
        raise HTTPException(status_code=400, detail="Пользователей системной компании блокировать нельзя")

    blocking = action == "block"
    if blocking:
        cur.execute(
            """UPDATE users
                  SET active = FALSE,
                      locked_until = NULL,
                      reset_token = NULL,
                      reset_token_expires = NULL
                WHERE id = %s""",
            (int(target["id"]),),
        )
        cur.execute(
            """UPDATE user_sessions
                  SET revoked_at = NOW()
                WHERE user_id = %s AND revoked_at IS NULL""",
            (int(target["id"]),),
        )
        sessions_revoked = int(getattr(cur, "rowcount", 0) or 0)
        audit_action = "client_user_blocked"
        description = "Пользователь заблокирован владельцем платформы"
    else:
        cur.execute(
            """UPDATE users
                  SET active = TRUE,
                      locked_until = NULL
                WHERE id = %s""",
            (int(target["id"]),),
        )
        sessions_revoked = 0
        audit_action = "client_user_unblocked"
        description = "Пользователь снова может входить"
    target["active"] = not blocking
    company_id = target.get("company_id")
    routes._system_write_audit(
        cur,
        actor,
        audit_action,
        "user",
        int(target["id"]),
        target.get("name") or target.get("email"),
        platform_account_id=target.get("user_platform_account_id") or target.get("platform_account_id"),
        company_id=company_id,
        details={
            "reason": reason,
            "actorUserId": actor_id,
            "actorName": actor.get("name") or "",
            "targetUserId": int(target["id"]),
            "targetName": target.get("name") or "",
            "targetEmail": target.get("email") or "",
            "targetRole": target.get("role") or "",
            "companyId": company_id,
            "sessionsRevoked": sessions_revoked,
            "resetLinksCleared": blocking,
        },
    )
    audit_company = None
    try:
        if company_id is not None and int(company_id) != PROTECTED_COMPANY_ID:
            audit_company = int(company_id)
    except (TypeError, ValueError):
        audit_company = None
    _log_audit()(
        user_id=actor_id,
        user_name=actor.get("name") or "",
        user_role=actor.get("role") or "",
        action=audit_action,
        entity_type="user",
        entity_id=int(target["id"]),
        description=description + ((" — " + reason) if reason else ""),
        owner_scope="company" if audit_company else None,
        company_id=audit_company,
    )
    return {
        "ok": True,
        "action": action,
        "sessionsRevoked": sessions_revoked,
        "user": _public_user(target),
    }


def register_client_user_access(app, deps):
    get_db = deps["get_db"]
    require_roles = deps["require_roles"]
    manage_roles = _routes().PLATFORM_MANAGE_ROLES
    from .client_user_delete import register_client_user_delete
    register_client_user_delete(app, deps)

    @app.post("/system/client-users/{id}/access")
    def system_client_user_access(id: int, data: dict, current_user: dict = Depends(require_roles(*manage_roles))):
        conn = get_db()
        try:
            cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
            return apply_client_user_access(
                cur,
                id,
                (data or {}).get("action"),
                current_user,
                (data or {}).get("reason"),
            )
        finally:
            conn.close()
