"""Issue a one-time password-reset link for a client-company user.

The owner never sees or chooses the password. The secret is stored only as the
same HMAC already used by /password-reset, so the previous unused secret for
this user is replaced and the link works once.
"""

import json
from ..password_reset.notices import reset_deadline
from datetime import datetime

import psycopg2.extras
from fastapi import HTTPException

try:
    from backend.core.shared import log_audit
except ModuleNotFoundError:
    from core.shared import log_audit
try:
    from backend.features.password_reset.tokens import (
        RESET_TTL,
        new_password_reset_link_token,
        password_reset_link,
        password_reset_token_hash,
    )
except ModuleNotFoundError:
    from features.password_reset.tokens import (
        RESET_TTL,
        new_password_reset_link_token,
        password_reset_link,
        password_reset_token_hash,
    )
try:
    from backend.features.platform_admin.routes import (
        CLIENT_USER_EXCLUDED_ROLES,
        PLATFORM_MANAGE_ROLES,
    )
except ModuleNotFoundError:
    from features.platform_admin.routes import (
        CLIENT_USER_EXCLUDED_ROLES,
        PLATFORM_MANAGE_ROLES,
    )

AUDIT_ACTION = "client_password_reset_link_issued"


def _as_int(value):
    if value is None or value is False or value == "":
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _skip_local_reset_email(email: str) -> bool:
    normalized = (email or "").strip().lower()
    return normalized.endswith(".local") or normalized.endswith("@stroyka.local")


def _secret_leaked(token: str, description: str, details: dict) -> bool:
    rendered = description + json.dumps(details or {}, ensure_ascii=False, default=str)
    return bool(token) and token in rendered


def _deliver_link(send_email, skip_email, email: str, user_name: str, link: str, expires_text: str) -> bool:
    if not send_email or not email:
        return False
    skip = skip_email or _skip_local_reset_email
    if skip(email):
        return False
    body = (
        f"Здравствуйте, {user_name or 'пользователь'}.\n\n"
        "Для вашей учётной записи СтройКа выпущена одноразовая ссылка смены пароля.\n"
        "Откройте её и задайте новый пароль сами. Сотрудник платформы пароль не видит и не задаёт.\n\n"
        f"{link}\n"
        f"Действует до: {expires_text}\n"
        "Ссылка сработает один раз. Если вы не ожидали это письмо, просто не открывайте её.\n"
    )
    try:
        return bool(send_email(email, "Ссылка для смены пароля СтройКа", body))
    except Exception:
        return False


def issue_client_password_reset_link(
    deps,
    actor,
    user_id,
    *,
    auth_secret,
    public_url,
    write_audit,
    send_email=None,
    skip_email=None,
    now=None,
):
    actor = actor if isinstance(actor, dict) else {}
    actor_id = _as_int(actor.get("id"))
    target_id = _as_int(user_id)
    if not actor_id or actor.get("role") not in PLATFORM_MANAGE_ROLES:
        raise HTTPException(status_code=403, detail="Недостаточно прав")
    if target_id is None:
        raise HTTPException(status_code=404, detail="Пользователь не найден")
    if target_id == actor_id:
        raise HTTPException(status_code=403, detail="Нельзя сбросить доступ самому себе")

    conn = deps["get_db"]()
    try:
        conn.autocommit = False
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            cur.execute("SET LOCAL statement_timeout='15s'")
            cur.execute(
                """SELECT id, name, email, role, company_id, platform_account_id, deleted_at
                     FROM users
                    WHERE id=%s
                    FOR UPDATE""",
                (target_id,),
            )
            user = cur.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="Пользователь не найден")
            if user.get("deleted_at"):
                raise HTTPException(status_code=400, detail="Удалённому пользователю ссылку сброса выпускать нельзя")
            role = (user.get("role") or "").strip()
            company_id = _as_int(user.get("company_id"))
            account_id = _as_int(user.get("platform_account_id"))
            if role in CLIENT_USER_EXCLUDED_ROLES:
                raise HTTPException(
                    status_code=403,
                    detail="Платформенные роли этой ссылкой не сбрасываются",
                )
            if company_id == 1 or (company_id is None and account_id is None):
                raise HTTPException(
                    status_code=403,
                    detail="Ссылку можно выпустить только пользователю компании-клиента",
                )
            email = (user.get("email") or "").strip().lower()
            if "@" not in email:
                raise HTTPException(status_code=400, detail="У пользователя нет email для ссылки сброса")

            issued_at = now or datetime.now()
            expires = issued_at + RESET_TTL
            expires_text = reset_deadline(expires)
            token = new_password_reset_link_token()
            token_hash = password_reset_token_hash(auth_secret, email, token)
            link = password_reset_link(public_url, email, token)
            actor_name = (actor.get("name") or actor.get("email") or "—").strip() or "—"
            actor_role = (actor.get("role") or "—").strip() or "—"
            target_name = (user.get("name") or email).strip()
            company_label = str(company_id) if company_id is not None else "аккаунт " + str(account_id)
            description = (
                f"{actor_name} ({actor_role}) выпустил одноразовую ссылку сброса доступа "
                f"для {target_name} <{email}>, пользователь {target_id}, компания {company_label}, "
                f"{issued_at.strftime('%d.%m.%Y %H:%M')}"
            )
            details = {
                "targetUserId": target_id,
                "targetName": target_name,
                "targetEmail": email,
                "targetRole": role,
                "expiresAt": expires_text,
            }
            if _secret_leaked(token, description, details) or token_hash == token:
                raise HTTPException(status_code=500, detail="Не удалось записать журнал")

            cur.execute(
                """UPDATE users
                      SET reset_token=%s, reset_token_expires=%s
                    WHERE id=%s
                      AND id<>%s
                      AND NOT (COALESCE(role,'') = ANY(%s))
                      AND COALESCE(company_id, 0) <> 1
                      AND (company_id IS NOT NULL OR platform_account_id IS NOT NULL)
                    RETURNING id""",
                (token_hash, expires, target_id, actor_id, list(CLIENT_USER_EXCLUDED_ROLES)),
            )
            if not cur.fetchone():
                raise HTTPException(status_code=409, detail="Пользователь уже изменился, обновите список")
            if write_audit is not None:
                write_audit(
                    cur,
                    actor,
                    AUDIT_ACTION,
                    "user",
                    target_id,
                    target_name,
                    platform_account_id=account_id,
                    company_id=company_id,
                    details=details,
                )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    log_audit(
        user_id=actor_id,
        user_name=actor_name,
        user_role=actor_role,
        action=AUDIT_ACTION,
        entity_type="user",
        entity_id=target_id,
        description=description,
        owner_scope="platform",
    )
    email_sent = _deliver_link(send_email, skip_email, email, target_name, link, expires_text)
    return {
        "ok": True,
        "userId": target_id,
        "email": email,
        "resetLink": link,
        "expiresAt": expires_text,
        "expiresInMinutes": int(RESET_TTL.total_seconds() // 60),
        "emailSent": email_sent,
    }
