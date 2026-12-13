"""Two-step non-payment lock: view-only, then login disabled.

The deadline is applied when that company's user signs in or calls the API,
and by POST /system/payment-access/sweep. No extra server timer is required.
Company 1 cannot be locked. Paying the subscription returns the company to
active without touching an administrative freeze (active / suspended_at).
"""
import datetime as dt
import json

import psycopg2.extras
from fastapi import Depends, HTTPException, Request
from fastapi.responses import JSONResponse

from backend.features.client_account.payment_access_state import (
    DEFAULT_PAYMENT_GRACE_DAYS,
    DIRECTOR_EXPORT_ROLE,
    MAX_PAYMENT_GRACE_DAYS,
    MIN_PAYMENT_GRACE_DAYS,
    PAYMENT_ACCESS_ACTIVE,
    PAYMENT_ACCESS_READ_ONLY,
    PAYMENT_ACCESS_SUSPENDED,
    PAYMENT_EXPORT_ONLY_CODE,
    PAYMENT_EXPORT_ONLY_MESSAGE,
    PAYMENT_READ_ONLY_CODE,
    PAYMENT_READ_ONLY_MESSAGE,
    PAYMENT_READ_ONLY_STATUS,
    PAYMENT_SUSPENDED_CODE,
    PAYMENT_SUSPENDED_MESSAGE,
    date_value,
    director_export_window_open,
    is_billing_lock_exempt_path,
    is_director_export_path,
    is_protected_company,
    payment_access_public,
    planned_suspend_on,
)

PLATFORM_LOCK_EXEMPT_ROLES = (
    "system_owner",
    "platform_admin",
    "platform_support",
    "billing_admin",
)
PROTECTED_COMPANY_DETAIL = "system_owner company cannot be suspended"

_COMPANY_COLUMNS = """id, name, platform_account_id, is_demo, payment_access_status,
    payment_read_only_since, payment_grace_days, payment_suspend_on"""


def parse_grace_days(value, *, default=DEFAULT_PAYMENT_GRACE_DAYS):
    if value in (None, ""):
        return int(default)
    try:
        days = int(value)
    except (TypeError, ValueError):
        days = None
    if days is None or days < MIN_PAYMENT_GRACE_DAYS or days > MAX_PAYMENT_GRACE_DAYS:
        raise HTTPException(
            status_code=422,
            detail="Дней до отключения должно быть целым числом от 1 до 365",
        )
    return days


def _mapping(cur, row):
    if row is None:
        return None
    if isinstance(row, dict):
        return dict(row)
    columns = [column[0] for column in (getattr(cur, "description", None) or [])]
    if isinstance(row, (list, tuple)) and len(columns) == len(row):
        return dict(zip(columns, row))
    raise TypeError("Payment access query returned a row without column mapping")


def _mappings(cur, rows):
    return [_mapping(cur, row) for row in (rows or [])]


def _refuse_protected(company_id):
    if is_protected_company(company_id):
        raise HTTPException(status_code=400, detail=PROTECTED_COMPANY_DETAIL)


def _is_sample_demo(company):
    value = (company or {}).get("is_demo")
    if isinstance(value, str):
        return value.strip().lower() in {"1", "t", "true", "yes", "on"}
    return bool(value)


def _refuse_sample_demo(company):
    if _is_sample_demo(company):
        raise HTTPException(
            status_code=400,
            detail="Учебная демо-компания не блокируется за неоплату",
        )


def load_company_payment_access(cur, company_id):
    cur.execute(
        f"SELECT {_COMPANY_COLUMNS} FROM companies WHERE id=%s",
        (int(company_id),),
    )
    company = _mapping(cur, cur.fetchone())
    if not company:
        raise HTTPException(status_code=404, detail="Компания не найдена")
    return company


def revoke_company_user_sessions(cur, company_ids):
    """Drop open sessions of the company's own users. Platform roles stay signed in."""
    ids = [int(company_id) for company_id in company_ids or [] if int(company_id) != 1]
    if not ids:
        return 0
    cur.execute(
        """UPDATE user_sessions
              SET revoked_at=NOW()
            WHERE revoked_at IS NULL
              AND user_id IN (
                    SELECT u.id
                      FROM users u
                     WHERE COALESCE(u.role, '') <> ALL(%s)
                       AND (
                            u.company_id = ANY(%s)
                            OR EXISTS (
                                SELECT 1
                                  FROM user_company_roles m
                                 WHERE m.user_id=u.id
                                   AND m.company_id = ANY(%s)
                                   AND COALESCE(m.active, TRUE)
                            )
                       )
              )""",
        (list(PLATFORM_LOCK_EXEMPT_ROLES), ids, ids),
    )
    return int(getattr(cur, "rowcount", 0) or 0)


def suspend_due_companies(cur, today=None, company_ids=None):
    """Move view-only companies whose deadline has arrived to suspended."""
    today = today or dt.date.today()
    params = [today]
    company_filter = ""
    if company_ids is not None:
        ids = [int(company_id) for company_id in company_ids if not is_protected_company(company_id)]
        if not ids:
            return []
        company_filter = " AND id = ANY(%s)"
        params.append(ids)
    cur.execute(
        f"""UPDATE companies
               SET payment_access_status=%s
             WHERE id <> 1
               AND COALESCE(is_demo, FALSE)=FALSE
               AND payment_access_status=%s
               AND payment_suspend_on IS NOT NULL
               AND payment_suspend_on <= %s
               {company_filter}
         RETURNING id, name, platform_account_id, payment_suspend_on""",
        [PAYMENT_ACCESS_SUSPENDED, PAYMENT_ACCESS_READ_ONLY, *params],
    )
    rows = _mappings(cur, cur.fetchall())
    if rows:
        revoke_company_user_sessions(cur, [row["id"] for row in rows])
    return rows


def clear_payment_lock(cur, company_id):
    """Return a paid company to active. Does not lift an administrative freeze."""
    if not company_id or is_protected_company(company_id):
        return False
    cur.execute(
        """UPDATE companies
              SET payment_access_status=%s,
                  payment_read_only_since=NULL,
                  payment_suspend_on=NULL
            WHERE id=%s
              AND id <> 1
              AND payment_access_status <> %s
        RETURNING id""",
        (PAYMENT_ACCESS_ACTIVE, int(company_id), PAYMENT_ACCESS_ACTIVE),
    )
    return cur.fetchone() is not None


def _write_platform_audit(cur, actor, action, company, details):
    actor = actor or {}
    cur.execute(
        """INSERT INTO platform_audit_log
              (actor_user_id, actor_name, actor_role, action, entity_type, entity_id, entity_name,
               platform_account_id, company_id, details_json)
           VALUES (%s,%s,%s,%s,'company',%s,%s,%s,%s,%s)""",
        (
            actor.get("id"),
            actor.get("name") or actor.get("email") or "system",
            actor.get("role"),
            action,
            company.get("id"),
            company.get("name"),
            company.get("platform_account_id"),
            company.get("id"),
            json.dumps(details or {}, ensure_ascii=False, default=str),
        ),
    )


def _audit_log(actor, action, company, description):
    try:
        from backend.core.shared import log_audit
    except ModuleNotFoundError:
        from core.shared import log_audit
    actor = actor or {}
    log_audit(
        user_id=actor.get("id"),
        user_name=actor.get("name") or actor.get("email") or "system",
        user_role=actor.get("role") or "system",
        action=action,
        entity_type="company",
        entity_id=company.get("id"),
        description=description,
        company_id=company.get("id"),
        owner_scope="company",
    )


def _audit(cur, actor, action, company, description, details):
    _write_platform_audit(cur, actor, action, company, details)
    _audit_log(actor, action, company, description)


def enter_read_only(cur, company, actor, grace_days=None, *, today=None):
    _refuse_protected(company.get("id"))
    _refuse_sample_demo(company)
    today = today or dt.date.today()
    days = parse_grace_days(
        grace_days if grace_days is not None else company.get("payment_grace_days"),
    )
    since = today
    suspend_on = planned_suspend_on(since, days)
    if suspend_on is not None and suspend_on <= today:
        return suspend_now(cur, company, actor, reason="Срок просмотра уже истёк", today=today)
    cur.execute(
        """UPDATE companies
              SET payment_access_status=%s,
                  payment_read_only_since=%s,
                  payment_grace_days=%s,
                  payment_suspend_on=%s
            WHERE id=%s AND id <> 1
        RETURNING """ + _COMPANY_COLUMNS,
        (PAYMENT_ACCESS_READ_ONLY, since, days, suspend_on, company["id"]),
    )
    updated = _mapping(cur, cur.fetchone())
    _audit(
        cur, actor, "company_payment_read_only", updated,
        "Компания переведена в режим только просмотр из-за неоплаты",
        {"graceDays": days, "suspendOn": suspend_on.isoformat() if suspend_on else None},
    )
    return updated


def suspend_now(cur, company, actor, reason="", *, today=None):
    _refuse_protected(company.get("id"))
    _refuse_sample_demo(company)
    today = today or dt.date.today()
    since = date_value(company.get("payment_read_only_since")) or today
    cur.execute(
        """UPDATE companies
              SET payment_access_status=%s,
                  payment_read_only_since=COALESCE(payment_read_only_since, %s),
                  payment_suspend_on=%s
            WHERE id=%s AND id <> 1
        RETURNING """ + _COMPANY_COLUMNS,
        (PAYMENT_ACCESS_SUSPENDED, since, today, company["id"]),
    )
    updated = _mapping(cur, cur.fetchone())
    if not updated:
        raise HTTPException(status_code=400, detail=PROTECTED_COMPANY_DETAIL)
    revoke_company_user_sessions(cur, [updated["id"]])
    _audit(
        cur, actor, "company_payment_suspended", updated,
        "Вход пользователей компании отключён из-за неоплаты",
        {"reason": (reason or "")[:500]},
    )
    return updated


def restore_access(cur, company, actor):
    _refuse_protected(company.get("id"))
    changed = clear_payment_lock(cur, company.get("id"))
    updated = load_company_payment_access(cur, company["id"])
    if changed:
        _audit(
            cur, actor, "company_payment_access_restored", updated,
            "Оплата сняла блокировку компании, доступ снова открыт",
            {"previousStatus": company.get("payment_access_status")},
        )
    return updated


def set_grace_days(cur, company, actor, grace_days, *, today=None):
    _refuse_protected(company.get("id"))
    _refuse_sample_demo(company)
    today = today or dt.date.today()
    days = parse_grace_days(grace_days, default=None)
    since = date_value(company.get("payment_read_only_since"))
    suspend_on = planned_suspend_on(since, days) if since else None
    if (
        company.get("payment_access_status") == PAYMENT_ACCESS_READ_ONLY
        and suspend_on is not None
        and suspend_on <= today
    ):
        cur.execute(
            "UPDATE companies SET payment_grace_days=%s WHERE id=%s AND id <> 1",
            (days, company["id"]),
        )
        company = dict(company)
        company["payment_grace_days"] = days
        return suspend_now(cur, company, actor, reason="Новый срок просмотра уже истёк", today=today)
    cur.execute(
        """UPDATE companies
              SET payment_grace_days=%s,
                  payment_suspend_on=CASE
                      WHEN payment_access_status=%s AND payment_read_only_since IS NOT NULL
                      THEN payment_read_only_since + %s
                      ELSE payment_suspend_on
                  END
            WHERE id=%s AND id <> 1
        RETURNING """ + _COMPANY_COLUMNS,
        (days, PAYMENT_ACCESS_READ_ONLY, dt.timedelta(days=days), company["id"]),
    )
    updated = _mapping(cur, cur.fetchone())
    _audit(
        cur, actor, "company_payment_grace_changed", updated,
        "Изменён срок до отключения доступа за неоплату",
        {"graceDays": days, "suspendOn": payment_access_public(updated)["suspendOn"]},
    )
    return updated


def apply_payment_action(cur, company_id, action, actor, data=None, *, today=None):
    data = data or {}
    company = load_company_payment_access(cur, company_id)
    if action == "read_only":
        updated = enter_read_only(
            cur, company, actor,
            grace_days=data.get("graceDays", data.get("grace_days")),
            today=today,
        )
    elif action == "suspend":
        updated = suspend_now(cur, company, actor, reason=data.get("reason") or "", today=today)
    elif action == "restore":
        updated = restore_access(cur, company, actor)
    elif action == "set_grace_days":
        updated = set_grace_days(
            cur, company, actor,
            data.get("graceDays", data.get("grace_days")),
            today=today,
        )
    else:
        raise HTTPException(status_code=422, detail="Неизвестное действие блокировки оплаты")
    return {"ok": True, "paymentAccess": payment_access_public(updated, today=today)}


def user_company_rows(cur, user):
    company_id = user.get("company_id") or user.get("companyId") or 0
    try:
        company_id = int(company_id or 0)
    except (TypeError, ValueError):
        company_id = 0
    cur.execute(
        f"""SELECT {_COMPANY_COLUMNS}
              FROM companies c
             WHERE c.id <> 1
               AND (
                    c.id = %s
                    OR EXISTS (
                        SELECT 1
                          FROM user_company_roles m
                         WHERE m.user_id=%s
                           AND m.company_id=c.id
                           AND COALESCE(m.active, TRUE)
                    )
               )""",
        (company_id, user.get("id")),
    )
    return _mappings(cur, cur.fetchall())


def company_denies_login(company, user, today):
    """A fully switched-off company blocks login, except a director in the export window."""
    if (company or {}).get("payment_access_status") != PAYMENT_ACCESS_SUSPENDED:
        return False
    if (
        str((user or {}).get("role") or "") == DIRECTOR_EXPORT_ROLE
        and director_export_window_open(company, today)
    ):
        return False
    return True


def suspended_access_block(user, companies, path, today=None):
    """Refuse a switched-off company. A director may still open the export routes."""
    today = today or dt.date.today()
    relevant = [company for company in (companies or []) if not _is_sample_demo(company)]
    if not relevant or not all(
        company.get("payment_access_status") == PAYMENT_ACCESS_SUSPENDED for company in relevant
    ):
        return None
    role = str((user or {}).get("role") or "")
    window = all(director_export_window_open(company, today) for company in relevant)
    if role == DIRECTOR_EXPORT_ROLE and window and is_director_export_path(path):
        return None
    if role == DIRECTOR_EXPORT_ROLE and window:
        return {"code": PAYMENT_EXPORT_ONLY_CODE, "detail": PAYMENT_EXPORT_ONLY_MESSAGE}
    return {"code": PAYMENT_SUSPENDED_CODE, "detail": PAYMENT_SUSPENDED_MESSAGE}


def apply_login_payment_gate(cur, user, *, today=None):
    """Suspend this user's companies if the deadline passed, then refuse login."""
    role = str((user or {}).get("role") or "")
    if role in PLATFORM_LOCK_EXEMPT_ROLES:
        return {"denied": False, "message": "", "suspended": []}
    today = today or dt.date.today()
    companies = [company for company in user_company_rows(cur, user) if not _is_sample_demo(company)]
    due_ids = []
    for company in companies:
        suspend_on = date_value(company.get("payment_suspend_on"))
        if (
            company.get("payment_access_status") == PAYMENT_ACCESS_READ_ONLY
            and suspend_on is not None
            and suspend_on <= today
        ):
            due_ids.append(company["id"])
    suspended_rows = suspend_due_companies(cur, today=today, company_ids=due_ids) if due_ids else []
    suspended_ids = {row["id"] for row in suspended_rows}
    for company in companies:
        if company["id"] in suspended_ids:
            company["payment_access_status"] = PAYMENT_ACCESS_SUSPENDED
    denied = bool(companies) and all(
        company_denies_login(company, user, today) for company in companies
    )
    if suspended_rows:
        actor = {"name": "payment-access", "role": "system"}
        for company in suspended_rows:
            _audit(
                cur, actor, "company_payment_auto_suspended", company,
                "Срок просмотра истёк, вход пользователей компании отключён",
                {"suspendOn": payment_access_public(company)["suspendOn"], "automatic": True},
            )
    return {
        "denied": denied,
        "message": PAYMENT_SUSPENDED_MESSAGE if denied else "",
        "suspended": suspended_rows,
    }


def _request_has_credentials(request):
    authorization = request.headers.get("authorization") or ""
    if authorization.lower().startswith("bearer "):
        return True
    try:
        from backend.auth import AUTH_SESSION_COOKIE_NAME
    except ModuleNotFoundError:
        from auth import AUTH_SESSION_COOKIE_NAME
    return bool(request.cookies.get(AUTH_SESSION_COOKIE_NAME))


def _snapshot_user(request, cur):
    """Identify the caller without importing the application module.

    Importing backend.main from a request re-registers routes in the shared
    feature modules and drops test patches that the isolated app installed.
    """
    try:
        from backend.auth import AUTH_SESSION_COOKIE_NAME, _session_token_hash, verify_auth_token
    except ModuleNotFoundError:
        from auth import AUTH_SESSION_COOKIE_NAME, _session_token_hash, verify_auth_token
    user_id = None
    role = ""
    name = ""
    authorization = request.headers.get("authorization") or ""
    if authorization.lower().startswith("bearer "):
        try:
            payload = verify_auth_token(authorization.split(" ", 1)[1].strip())
        except Exception:
            payload = {}
        user_id = payload.get("id")
        role = str(payload.get("role") or "")
        name = str(payload.get("name") or "")
    else:
        token = request.cookies.get(AUTH_SESSION_COOKIE_NAME) if request else ""
        if token and cur is not None:
            cur.execute(
                """SELECT u.id, u.name, u.role, u.company_id
                     FROM user_sessions s
                     JOIN users u ON u.id=s.user_id
                    WHERE s.session_hash=%s
                      AND s.revoked_at IS NULL
                      AND s.expires_at>NOW()
                      AND COALESCE(u.active, TRUE)=TRUE
                    LIMIT 1""",
                (_session_token_hash(token),),
            )
            row = _mapping(cur, cur.fetchone()) or {}
            user_id = row.get("id")
            role = str(row.get("role") or "")
            name = str(row.get("name") or "")
            company_id = row.get("company_id")
            if not user_id:
                return {}
            return {
                "id": user_id,
                "name": name,
                "role": role,
                "companyId": company_id,
                "company_id": company_id,
            }
    if not user_id or cur is None:
        if not user_id:
            return {}
        return {"id": user_id, "name": name, "role": role, "companyId": None, "company_id": None}
    cur.execute(
        """SELECT id, name, role, company_id
             FROM users
            WHERE id=%s AND COALESCE(active, TRUE)=TRUE
            LIMIT 1""",
        (user_id,),
    )
    row = _mapping(cur, cur.fetchone()) or {}
    if not row.get("id"):
        return {"id": user_id, "name": name, "role": role, "companyId": None, "company_id": None}
    company_id = row.get("company_id")
    return {
        "id": row.get("id"),
        "name": row.get("name") or name,
        "role": str(row.get("role") or role),
        "companyId": company_id,
        "company_id": company_id,
    }


def register_payment_access(app, deps):
    get_db = deps["get_db"]
    require_roles = deps["require_roles"]
    billing_roles = tuple(deps.get("billing_roles") or ())
    request_user_snapshot = deps.get("request_user_snapshot")

    @app.post("/system/companies/{id}/payment-access")
    def system_company_payment_access(
        id: int,
        data: dict,
        current_user: dict = Depends(require_roles(*billing_roles)),
    ):
        action = (data or {}).get("action")
        conn = get_db()
        previous_autocommit = conn.autocommit
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            result = apply_payment_action(cur, id, action, current_user, data or {})
            conn.commit()
            return result
        except HTTPException:
            conn.rollback()
            raise
        except Exception:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.autocommit = previous_autocommit
            conn.close()

    @app.post("/system/payment-access/sweep")
    def system_payment_access_sweep(
        current_user: dict = Depends(require_roles(*billing_roles)),
    ):
        conn = get_db()
        previous_autocommit = conn.autocommit
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            rows = suspend_due_companies(cur)
            actor = {"name": "payment-access", "role": current_user.get("role"), "id": current_user.get("id")}
            for company in rows:
                _audit(
                    cur, actor, "company_payment_auto_suspended", company,
                    "Срок просмотра истёк, вход пользователей компании отключён",
                    {"automatic": True, "requestedBy": current_user.get("id")},
                )
            conn.commit()
            return {
                "ok": True,
                "suspendedCompanyIds": [row["id"] for row in rows],
            }
        except Exception:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.autocommit = previous_autocommit
            conn.close()

    current_user = deps.get("get_current_user")
    if current_user is None:
        def current_user():
            raise HTTPException(status_code=401, detail="Требуется вход в систему")

    @app.post("/account/password")
    def change_own_password(data: dict, user: dict = Depends(current_user)):
        try:
            from backend.auth import hash_password, verify_password
            from backend.features.account_registration.password_policy import ensure_new_password
        except ModuleNotFoundError:
            from auth import hash_password, verify_password
            from features.account_registration.password_policy import ensure_new_password
        new_password = ensure_new_password((data or {}).get("newPassword") or (data or {}).get("password") or "")
        current_password = (data or {}).get("currentPassword") or (data or {}).get("current_password") or ""
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            cur.execute("SELECT id, password FROM users WHERE id=%s", (user.get("id"),))
            row = cur.fetchone()
            if not row or not verify_password(current_password, (row.get("password") if isinstance(row, dict) else "") or ""):
                raise HTTPException(status_code=400, detail="Текущий пароль неверный")
            cur.execute(
                "UPDATE users SET password=%s WHERE id=%s",
                (hash_password(new_password), user.get("id")),
            )
            if not conn.autocommit:
                conn.commit()
            from ..password_reset.notices import notify_changed
            if deps.get("log_audit"):
                deps["log_audit"](user_name=user.get("name") or str(user["id"]), user_role=user.get("role"),
                                  action="password_change", entity_type="user", entity_id=user["id"],
                                  description="Смена пароля в личном кабинете")
            notify_changed(user.get("email"), deps.get("send_email"), deps.get("skip_password_reset_email"))
            return {"ok": True}
        finally:
            cur.close()
            conn.close()

    middleware = getattr(app, "middleware", None)
    if not callable(middleware):
        return

    @app.middleware("http")
    async def payment_access_middleware(request, call_next):
        path = request.url.path
        if is_billing_lock_exempt_path(path) or not _request_has_credentials(request):
            return await call_next(request)
        conn = None
        cur = None
        try:
            conn = get_db()
            conn.autocommit = False
            cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
            if request_user_snapshot:
                user = request_user_snapshot(request, cur) or {}
            else:
                user = _snapshot_user(request, cur)
            role = str(user.get("role") or "")
            if user and role not in PLATFORM_LOCK_EXEMPT_ROLES:
                companies = user_company_rows(cur, user)
                header_company = request.headers.get("x-company-id")
                try:
                    header_company_id = int(header_company) if header_company else None
                except (TypeError, ValueError):
                    header_company_id = None
                due_ids = [
                    company["id"] for company in companies if not _is_sample_demo(company)
                ]
                if header_company_id and not is_protected_company(header_company_id):
                    due_ids.append(header_company_id)
                suspended_rows = suspend_due_companies(cur, company_ids=due_ids) if due_ids else []
                if suspended_rows:
                    try:
                        for company in suspended_rows:
                            _audit(
                                cur,
                                {"name": "payment-access", "role": "system"},
                                "company_payment_auto_suspended",
                                company,
                                "Срок просмотра истёк, вход пользователей компании отключён",
                                {"automatic": True},
                            )
                        if not conn.autocommit:
                            conn.commit()
                    except Exception:
                        if conn is not None and not getattr(conn, "autocommit", True):
                            conn.rollback()
                        raise
                suspended_ids = {row["id"] for row in suspended_rows}
                for company in companies:
                    if company["id"] in suspended_ids:
                        company["payment_access_status"] = PAYMENT_ACCESS_SUSPENDED
                if header_company_id:
                    relevant = [
                        company for company in companies if company.get("id") == header_company_id
                    ]
                else:
                    home_id = user.get("companyId") or user.get("company_id")
                    try:
                        home_id = int(home_id) if home_id else None
                    except (TypeError, ValueError):
                        home_id = None
                    relevant = [
                        company for company in companies if home_id and company.get("id") == home_id
                    ] or companies[:1]
                relevant = [company for company in relevant if not _is_sample_demo(company)]
                blocked = suspended_access_block(user, relevant, path)
                if blocked:
                    return JSONResponse(
                        status_code=403,
                        content={
                            "ok": False,
                            "code": blocked["code"],
                            "detail": blocked["detail"],
                        },
                        headers={"Cache-Control": "no-store"},
                    )
        except Exception:
            if conn is not None and not getattr(conn, "autocommit", True):
                try:
                    conn.rollback()
                except Exception:
                    pass
            return JSONResponse(
                status_code=503,
                content={
                    "ok": False,
                    "code": "payment_access_check_unavailable",
                    "detail": "Не удалось проверить доступ компании. Повторите действие позже.",
                },
                headers={"Cache-Control": "no-store"},
            )
        finally:
            if cur is not None:
                try:
                    cur.close()
                except Exception:
                    pass
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass
        return await call_next(request)
