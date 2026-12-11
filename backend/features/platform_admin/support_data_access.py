"""Timed support access to one client company, with an audit journal.

A platform employee opens a session for a single company. While the browser
sends that session id, company data is resolved as the company's director.
Read-only is the default: every changing request is rejected. Another
company is never substituted, including company 1.
"""
import json
import re
from datetime import datetime
from typing import Optional

import psycopg2.extras
from fastapi import Depends, Header, HTTPException, Request
from fastapi.responses import JSONResponse

OPEN_ROLES = ("system_owner", "platform_admin", "platform_support")
WRITE_ROLES = ("system_owner", "platform_admin")
PLATFORM_STAFF_ROLES = ("system_owner", "platform_admin", "platform_support", "billing_admin")
DIRECTOR_ROLES = ("директор", "зам_директора")

HEADER_NAME = "X-Support-Data-Session"
DEFAULT_MINUTES = 60
MAX_MINUTES = 8 * 60

READ_ONLY_DETAIL = (
    "Сессия поддержки открыта только для просмотра. Изменение данных клиента запрещено."
)
OTHER_COMPANY_DETAIL = (
    "В этой сессии поддержки доступна только выбранная компания клиента. "
    "Данные других компаний недоступны."
)
EXPIRED_DETAIL = "Сессия поддержки уже закончилась. Откройте новую, если доступ ещё нужен."
CLOSED_DETAIL = "Сессия поддержки уже закрыта."
MISSING_DETAIL = "Сессия поддержки не найдена."
WRITE_ROLE_DETAIL = (
    "Режим с правом записи доступен только владельцу и администратору платформы "
    "и только если его отдельно включили."
)
JOURNAL_FAILURE_DETAIL = "Не удалось записать журнал доступа поддержки. Запрос остановлен."

_SECRET_ASSIGNMENT = re.compile(
    r"(?i)(password|passwd|token|secret|authorization|cookie|invite(?:_code)?|"
    r"invitation|код|пароль|токен)\s*[:=]\s*\S+"
)
_LONG_TOKEN = re.compile(r"\b[A-Za-z0-9_+\-/=]{20,}\b")
_SENSITIVE_SEGMENT = re.compile(r"(?i)(invite|password|token|reset|secret|code)")
_MUTATING_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
_EXEMPT_PATHS = {
    "/logout",
    "/csrf-token",
    "/login",
    "/register",
    "/client-errors",
    "/password-reset",
    "/password-reset-request",
    "/password-reset/request",
    "/password-reset/confirm",
    "/account/password",
}
_EXEMPT_PREFIXES = ("/login/", "/password-reset/", "/system/")
_FORBIDDEN_DETAIL_KEYS = {
    "password", "token", "authorization", "cookie", "code", "body", "query",
    "headers", "secret", "invite", "invitecode", "invite_code",
}


def redact_text(value, limit=500):
    text = str(value or "").replace("\x00", "")
    text = _SECRET_ASSIGNMENT.sub(lambda match: match.group(1) + "=[скрыто]", text)
    text = _LONG_TOKEN.sub("[скрыто]", text)
    if len(text) > limit:
        text = text[: limit]
    return text


def audit_path(path):
    raw = str(path or "").split("?", 1)[0].split("#", 1)[0]
    if not raw.startswith("/"):
        raw = "/" + raw
    sensitive = False
    cleaned = []
    for part in raw.split("/"):
        if sensitive and part:
            cleaned.append("[скрыто]")
            sensitive = _SENSITIVE_SEGMENT.search(part) is not None
            continue
        cleaned.append(part)
        sensitive = bool(part) and _SENSITIVE_SEGMENT.search(part) is not None
    return "/".join(cleaned)[:300]


def request_path(request):
    url = getattr(request, "url", None)
    return str(getattr(url, "path", None) or getattr(request, "path", None) or "/")


def is_exempt_path(path):
    normalized = str(path or "").rstrip("/") or "/"
    if normalized in _EXEMPT_PATHS:
        return True
    return any(
        normalized == prefix.rstrip("/") or normalized.startswith(prefix)
        for prefix in _EXEMPT_PREFIXES
    )


def _positive_int(value, message):
    if isinstance(value, bool):
        raise HTTPException(status_code=400, detail=message)
    if isinstance(value, str):
        text = value.strip()
        if not text.isdigit():
            raise HTTPException(status_code=400, detail=message)
        value = int(text)
    if isinstance(value, int) and not isinstance(value, bool) and 0 < value <= 2147483647:
        return value
    raise HTTPException(status_code=400, detail=message)


def parse_minutes(value):
    if value in (None, ""):
        return DEFAULT_MINUTES
    minutes = _positive_int(value, "Срок доступа укажите целым числом минут")
    if minutes > MAX_MINUTES:
        raise HTTPException(status_code=400, detail="Срок доступа — от 1 минуты до 8 часов")
    return minutes


def parse_access_mode(value, role):
    enabled = value is True or value == 1 or (isinstance(value, str) and value.strip().lower() == "true")
    if not enabled:
        return "read"
    if role not in WRITE_ROLES:
        raise HTTPException(status_code=403, detail=WRITE_ROLE_DETAIL)
    return "write"


def _iso(value):
    if isinstance(value, datetime):
        return value.isoformat(sep=" ")
    if value in (None, ""):
        return None
    return str(value)


def _is_past(value):
    if not isinstance(value, datetime):
        return False
    now = datetime.now(value.tzinfo) if value.tzinfo is not None else datetime.now()
    return value <= now


def display_status(row):
    status = str((row or {}).get("status") or "")
    if status != "active":
        return status or "closed"
    if (row or {}).get("still_valid") is False or _is_past((row or {}).get("expires_at")):
        return "expired"
    return "active"


def public_session(row):
    item = row or {}
    return {
        "id": item.get("id"),
        "companyId": item.get("company_id"),
        "companyName": item.get("company_name") or "",
        "actorUserId": item.get("actor_user_id"),
        "actorName": item.get("actor_name") or "",
        "actorRole": item.get("actor_role") or "",
        "reason": item.get("reason") or "",
        "accessMode": item.get("access_mode") or "read",
        "status": display_status(item),
        "expiresAt": _iso(item.get("expires_at")),
        "openedAt": _iso(item.get("opened_at")),
        "closedAt": _iso(item.get("closed_at")),
    }


def _actor_name(user):
    return (user.get("name") or user.get("email") or "Сотрудник поддержки").strip() or "Сотрудник поддержки"


def _cursor(conn):
    return conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)


def _safe_details(details):
    payload = {}
    for key, value in (details or {}).items():
        if str(key or "").replace("_", "").lower() in _FORBIDDEN_DETAIL_KEYS:
            continue
        if isinstance(value, str):
            payload[key] = redact_text(value)
        elif isinstance(value, (int, float)) and not isinstance(value, bool):
            payload[key] = value
        elif value is None:
            payload[key] = None
        else:
            payload[key] = redact_text(value)
    return payload


def write_support_audit(cur, user, action, session_id, company_id, platform_account_id, reason, details):
    safe = _safe_details(details)
    encoded = json.dumps(safe, ensure_ascii=False, default=str)
    if re.search(
        r"(?i)(password|passwd|token|secret|authorization|cookie|invite)\s*=\s*(?!\[скрыто\])\S+",
        encoded,
    ):
        raise HTTPException(status_code=500, detail=JOURNAL_FAILURE_DETAIL)
    cur.execute(
        """INSERT INTO platform_audit_log
              (actor_user_id, actor_name, actor_role, action, entity_type, entity_id,
               entity_name, platform_account_id, company_id, details_json)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            user.get("id") if isinstance(user, dict) else None,
            _actor_name(user) if isinstance(user, dict) else "Сотрудник поддержки",
            user.get("role") if isinstance(user, dict) else None,
            action,
            "support_data_access",
            session_id,
            redact_text(reason, 255),
            platform_account_id,
            company_id,
            encoded,
        ),
    )


def _require_open_role(user):
    if (user or {}).get("role") not in OPEN_ROLES:
        raise HTTPException(
            status_code=403,
            detail="Открывать доступ поддержки могут владелец, администратор и сотрудник поддержки платформы",
        )


def open_support_session(cur, user, data):
    _require_open_role(user)
    payload = data or {}
    reason = redact_text(payload.get("reason"))
    if not reason.strip():
        raise HTTPException(status_code=400, detail="Укажите причину доступа поддержки")
    company_id = _positive_int(
        payload.get("companyId") if "companyId" in payload else payload.get("company_id"),
        "Выберите компанию клиента",
    )
    minutes = parse_minutes(payload.get("expiresInMinutes"))
    access_mode = parse_access_mode(payload.get("allowWrite"), user.get("role"))
    cur.execute(
        """SELECT id, platform_account_id, name
           FROM companies
           WHERE id=%s""",
        (company_id,),
    )
    company = cur.fetchone()
    if not company:
        raise HTTPException(status_code=404, detail="Компания клиента не найдена")
    cur.execute(
        """INSERT INTO support_data_access_sessions
              (company_id, platform_account_id, actor_user_id, actor_name, actor_role,
               reason, access_mode, status, expires_at)
           VALUES (%s,%s,%s,%s,%s,%s,%s,'active', NOW() + make_interval(mins => %s))
           RETURNING id, company_id, platform_account_id, actor_user_id, actor_name,
                     actor_role, reason, access_mode, status, expires_at, opened_at,
                     closed_at, closed_by_user_id, closed_by_name""",
        (
            company["id"],
            company.get("platform_account_id"),
            user.get("id"),
            _actor_name(user),
            user.get("role"),
            reason,
            access_mode,
            minutes,
        ),
    )
    session = dict(cur.fetchone())
    session["company_name"] = company.get("name") or ""
    write_support_audit(
        cur,
        user,
        "support_data_access_opened",
        session.get("id"),
        session.get("company_id"),
        session.get("platform_account_id"),
        reason,
        {
            "method": "POST",
            "path": "/system/support-data-access",
            "sessionId": session.get("id"),
            "reason": reason,
            "accessMode": access_mode,
            "expiresInMinutes": minutes,
        },
    )
    return {"ok": True, "session": public_session(session)}


def _can_close(user, session):
    if user.get("id") == session.get("actor_user_id"):
        return True
    return user.get("role") in WRITE_ROLES


def close_support_session(cur, user, session_id):
    _require_open_role(user)
    session_key = _positive_int(session_id, MISSING_DETAIL)
    cur.execute(
        """SELECT s.*, c.name AS company_name,
                  (s.status='active' AND s.expires_at > NOW()) AS still_valid
           FROM support_data_access_sessions s
           JOIN companies c ON c.id=s.company_id
           WHERE s.id=%s""",
        (session_key,),
    )
    session = cur.fetchone()
    if not session:
        raise HTTPException(status_code=404, detail=MISSING_DETAIL)
    session = dict(session)
    if not _can_close(user, session):
        raise HTTPException(status_code=403, detail="Закрыть можно только свою сессию поддержки")
    if session.get("status") != "active":
        return {"ok": True, "session": public_session(session)}
    cur.execute(
        """UPDATE support_data_access_sessions
           SET status='closed', closed_at=NOW(), closed_by_user_id=%s, closed_by_name=%s
           WHERE id=%s AND status='active'
           RETURNING id, company_id, platform_account_id, actor_user_id, actor_name,
                     actor_role, reason, access_mode, status, expires_at, opened_at,
                     closed_at, closed_by_user_id, closed_by_name""",
        (user.get("id"), _actor_name(user), session_key),
    )
    updated = cur.fetchone()
    if not updated:
        return {"ok": True, "session": public_session(session)}
    updated = dict(updated)
    updated["company_name"] = session.get("company_name") or ""
    write_support_audit(
        cur,
        user,
        "support_data_access_closed",
        updated.get("id"),
        updated.get("company_id"),
        updated.get("platform_account_id"),
        updated.get("reason") or "",
        {
            "method": "POST",
            "path": "/system/support-data-access/{id}/close",
            "sessionId": updated.get("id"),
            "reason": updated.get("reason") or "",
            "accessMode": updated.get("access_mode"),
        },
    )
    return {"ok": True, "session": public_session(updated)}


def _optional_filter_id(value, message):
    if value in (None, ""):
        return None
    return _positive_int(value, message)


def list_support_access(cur, company_id=None, actor_user_id=None, *, include_journal=True):
    company_key = _optional_filter_id(company_id, "Фильтр компании указан неверно")
    actor_key = _optional_filter_id(actor_user_id, "Фильтр сотрудника указан неверно")
    if company_key:
        cur.execute(
            """UPDATE support_data_access_sessions
               SET status='expired'
               WHERE company_id=%s AND status='active' AND expires_at <= NOW()""",
            (company_key,),
        )
    else:
        cur.execute(
            """UPDATE support_data_access_sessions
               SET status='expired'
               WHERE status='active' AND expires_at <= NOW()"""
        )
    cur.execute(
        """SELECT s.id, s.company_id, s.platform_account_id, s.actor_user_id, s.actor_name,
                  s.actor_role, s.reason, s.access_mode, s.status, s.expires_at, s.opened_at,
                  s.closed_at, c.name AS company_name,
                  (s.status='active' AND s.expires_at > NOW()) AS still_valid
           FROM support_data_access_sessions s
           JOIN companies c ON c.id=s.company_id
           WHERE (%s IS NULL OR s.company_id=%s)
             AND (%s IS NULL OR s.actor_user_id=%s)
           ORDER BY CASE WHEN s.status='active' AND s.expires_at > NOW() THEN 0 ELSE 1 END,
                    s.opened_at DESC
           LIMIT 200""",
        (company_key, company_key, actor_key, actor_key),
    )
    sessions = [public_session(dict(row)) for row in cur.fetchall()]
    actors = []
    requests = []
    if include_journal:
        cur.execute(
            """SELECT DISTINCT actor_user_id, actor_name
               FROM support_data_access_sessions
               ORDER BY actor_name NULLS LAST, actor_user_id
               LIMIT 200"""
        )
        actors = [
            {"actorUserId": row.get("actor_user_id"), "actorName": row.get("actor_name") or ""}
            for row in cur.fetchall()
        ]
        cur.execute(
            """SELECT id, actor_user_id, actor_name, actor_role, action, entity_id, company_id,
                      details_json, created_at
               FROM platform_audit_log
               WHERE action IN (
                   'support_data_access_opened',
                   'support_data_access_closed',
                   'support_data_access_request'
               )
                 AND (%s IS NULL OR company_id=%s)
                 AND (%s IS NULL OR actor_user_id=%s)
               ORDER BY created_at DESC
               LIMIT 200""",
            (company_key, company_key, actor_key, actor_key),
        )
        for row in cur.fetchall():
            item = dict(row)
            try:
                details = json.loads(item.get("details_json") or "{}")
            except (TypeError, ValueError):
                details = {}
            if not isinstance(details, dict):
                details = {}
            requests.append({
                "id": item.get("id"),
                "at": _iso(item.get("created_at")),
                "actorUserId": item.get("actor_user_id"),
                "actorName": item.get("actor_name") or "",
                "actorRole": item.get("actor_role") or "",
                "action": item.get("action"),
                "sessionId": item.get("entity_id"),
                "companyId": item.get("company_id"),
                "method": details.get("method") or "",
                "path": details.get("path") or "",
                "reason": details.get("reason") or "",
                "accessMode": details.get("accessMode") or "",
            })
    active = [item for item in sessions if item.get("status") == "active"]
    history = [item for item in sessions if item.get("status") != "active"]
    return {"ok": True, "active": active, "history": history, "actors": actors, "requests": requests}


def director_notice(cur, company_id):
    company_key = _positive_int(company_id, "Компания клиента не выбрана")
    payload = list_support_access(cur, company_id=company_key, include_journal=False)
    return {
        "ok": True,
        "companyId": company_key,
        "active": payload["active"],
        "history": payload["history"],
    }


def _header_company_id(request):
    headers = getattr(request, "headers", {}) or {}
    raw = headers.get("x-company-id")
    if raw in (None, ""):
        getter = getattr(headers, "get", None)
        raw = getter("X-Company-Id") if getter else None
    if raw in (None, ""):
        return None
    return _positive_int(raw, "X-Company-Id должен быть положительным целым числом")


def _header_mode(request):
    headers = getattr(request, "headers", {}) or {}
    raw = headers.get("x-company-mode")
    if raw in (None, ""):
        getter = getattr(headers, "get", None)
        raw = getter("X-Company-Mode") if getter else None
    return str(raw or "").strip().lower()


def _load_owned_session(cur, user, session_id):
    cur.execute(
        """SELECT s.id, s.company_id, s.platform_account_id, s.actor_user_id, s.actor_name,
                  s.actor_role, s.reason, s.access_mode, s.status, s.expires_at, s.opened_at,
                  s.closed_at, c.name AS company_name,
                  (s.status='active' AND s.expires_at > NOW()) AS still_valid
           FROM support_data_access_sessions s
           JOIN companies c ON c.id=s.company_id
           WHERE s.id=%s AND s.actor_user_id=%s""",
        (session_id, user.get("id")),
    )
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail=MISSING_DETAIL)
    session = dict(row)
    if session.get("status") == "closed":
        raise HTTPException(status_code=403, detail=CLOSED_DETAIL, headers={"X-Support-Session-Status": "inactive"})
    if session.get("status") != "active" or not session.get("still_valid"):
        if session.get("status") == "active":
            cur.execute(
                """UPDATE support_data_access_sessions
                   SET status='expired'
                   WHERE id=%s AND status='active' AND expires_at <= NOW()""",
                (session_id,),
            )
        raise HTTPException(status_code=403, detail=EXPIRED_DETAIL, headers={"X-Support-Session-Status": "inactive"})
    return session


def _record_request(cur, user, request, session):
    path = audit_path(request_path(request))
    method = str(getattr(request, "method", "GET") or "GET").upper()
    try:
        write_support_audit(
            cur,
            user,
            "support_data_access_request",
            session.get("id"),
            session.get("company_id"),
            session.get("platform_account_id"),
            session.get("reason") or "",
            {
                "method": method,
                "path": path,
                "sessionId": session.get("id"),
                "reason": session.get("reason") or "",
                "accessMode": session.get("access_mode") or "read",
            },
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail=JOURNAL_FAILURE_DETAIL) from exc


def overlay_user(user, session):
    company_id = session.get("company_id")
    account_id = session.get("platform_account_id")
    overlaid = dict(user or {})
    overlaid.update({
        "platformRole": user.get("role"),
        "role": "директор",
        "companyId": company_id,
        "company_id": company_id,
        "platformAccountId": account_id,
        "platform_account_id": account_id,
        "assignedProjects": [],
        "assigned_projects": [],
        "assignedPackages": [],
        "assigned_packages": [],
        "projectName": "",
        "project_name": "",
        "supportDataSession": {
            "id": session.get("id"),
            "companyId": company_id,
            "accessMode": session.get("access_mode") or "read",
            "expiresAt": _iso(session.get("expires_at")),
            "reason": session.get("reason") or "",
            "actorName": session.get("actor_name") or "",
            "companyName": session.get("company_name") or "",
        },
    })
    overlaid.pop("authToken", None)
    overlaid.pop("password", None)
    return overlaid


def apply_support_data_access(user, request, get_db):
    state = getattr(request, "state", None)
    cached = getattr(state, "support_data_user", None)
    if cached is not None:
        return cached
    headers = getattr(request, "headers", {}) or {}
    raw_session = headers.get(HEADER_NAME)
    if raw_session in (None, ""):
        getter = getattr(headers, "get", None)
        raw_session = getter(HEADER_NAME) if getter else None
    if raw_session in (None, ""):
        return user
    path = request_path(request)
    if is_exempt_path(path):
        return user
    if user.get("role") not in OPEN_ROLES:
        raise HTTPException(status_code=403, detail=MISSING_DETAIL)
    session_id = _positive_int(raw_session, "Некорректный номер сессии поддержки")
    conn = get_db()
    cur = _cursor(conn)
    try:
        session = _load_owned_session(cur, user, session_id)
        _record_request(cur, user, request, session)
        if _header_mode(request) == "all_companies":
            raise HTTPException(status_code=403, detail=OTHER_COMPANY_DETAIL)
        requested_company = _header_company_id(request)
        if requested_company and requested_company != session.get("company_id"):
            raise HTTPException(status_code=403, detail=OTHER_COMPANY_DETAIL)
        method = str(getattr(request, "method", "GET") or "GET").upper()
        if method in _MUTATING_METHODS and session.get("access_mode") != "write":
            raise HTTPException(
                status_code=403,
                detail=READ_ONLY_DETAIL,
                headers={"X-Support-Access": "read-only"},
            )
        overlaid = overlay_user(user, session)
        if state is not None:
            state.support_data_user = overlaid
        return overlaid
    finally:
        cur.close()
        conn.close()


def notice_for_user(cur, user, x_company_id=None, x_company_mode=None):
    try:
        from backend.features.company_context.service import resolve_request_company_context
    except ImportError:
        from features.company_context.service import resolve_request_company_context
    context = resolve_request_company_context(
        cur,
        user,
        None,
        "read",
        x_company_id=x_company_id,
        x_company_mode=x_company_mode,
        platform_staff_roles=PLATFORM_STAFF_ROLES,
        client_account_roles=(),
    )
    role = context.get("role") or context.get("effectiveRole") or ""
    if role not in DIRECTOR_ROLES:
        raise HTTPException(status_code=403, detail="Историю входов поддержки видит директор компании")
    company_id = context.get("companyId") or context.get("company_id")
    return director_notice(cur, company_id)


def register_support_data_access_routes(app, deps):
    get_db = deps["get_db"]
    require_roles = deps["require_roles"]
    # Older route tests build the cabinet without a user dependency. The
    # director notice and the request guard need it; the session registry does not.
    get_current_user = deps.get("get_current_user")

    @app.get("/system/support-data-access")
    def system_list_support_data_access(
        companyId: Optional[int] = None,
        actorUserId: Optional[int] = None,
        _current_user: dict = Depends(require_roles(*OPEN_ROLES)),
    ):
        conn = get_db()
        cur = _cursor(conn)
        try:
            return list_support_access(cur, companyId, actorUserId)
        finally:
            cur.close()
            conn.close()

    @app.post("/system/support-data-access")
    def system_open_support_data_access(
        data: dict,
        current_user: dict = Depends(require_roles(*OPEN_ROLES)),
    ):
        conn = get_db()
        cur = _cursor(conn)
        try:
            return open_support_session(cur, current_user, data)
        finally:
            cur.close()
            conn.close()

    @app.post("/system/support-data-access/{session_id}/close")
    def system_close_support_data_access(
        session_id: int,
        current_user: dict = Depends(require_roles(*OPEN_ROLES)),
    ):
        conn = get_db()
        cur = _cursor(conn)
        try:
            return close_support_session(cur, current_user, session_id)
        finally:
            cur.close()
            conn.close()

    if get_current_user is None:
        return

    @app.get("/company/support-data-access")
    def company_support_data_access(
        current_user: dict = Depends(get_current_user),
        x_company_id: str = Header(default=None, alias="X-Company-Id"),
        x_company_mode: str = Header(default=None, alias="X-Company-Mode"),
    ):
        conn = get_db()
        cur = _cursor(conn)
        try:
            return notice_for_user(cur, current_user, x_company_id, x_company_mode)
        finally:
            cur.close()
            conn.close()

    if not callable(getattr(app, "middleware", None)):
        return

    @app.middleware("http")
    async def support_data_access_middleware(request: Request, call_next):
        if not request.headers.get(HEADER_NAME):
            return await call_next(request)
        if is_exempt_path(request.url.path):
            return await call_next(request)
        try:
            get_current_user(request, request.headers.get("authorization"))
        except HTTPException as exc:
            return JSONResponse(
                status_code=exc.status_code,
                content={"detail": exc.detail},
                headers={key: value for key, value in (exc.headers or {}).items()},
            )
        return await call_next(request)
