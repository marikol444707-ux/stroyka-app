"""Routes moved verbatim from backend/main.py."""

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel
import psycopg2.extras
from .second_factor import verify_factor
try:
    from backend.auth import _create_auth_session, _generate_totp_secret, _pending_two_factor_action, _set_auth_session_cookie, _two_factor_challenge_response, _two_factor_setup_response, _user_requires_2fa, _verify_signed_flow_token, _matching_totp_step, hash_password, is_legacy_password, verify_password
    from backend.features.auth_login.attempt_limits import (
        login_rate_error,
        clear_account_failures,
        client_ip,
        pair_is_waiting,
        record_account_failure,
        reserve_ip_attempt,
    )
except ModuleNotFoundError:
    from auth import _create_auth_session, _generate_totp_secret, _pending_two_factor_action, _set_auth_session_cookie, _two_factor_challenge_response, _two_factor_setup_response, _user_requires_2fa, _verify_signed_flow_token, _matching_totp_step, hash_password, is_legacy_password, verify_password
    from features.auth_login.attempt_limits import (
        login_rate_error,
        clear_account_failures,
        client_ip,
        pair_is_waiting,
        record_account_failure,
        reserve_ip_attempt,
    )

BLOCKED_LOGIN_DETAIL = "Доступ отключён. Войти нельзя. Обратитесь к руководителю компании."


def _reject_suspended_company_login(conn, cur, user):
    """Refuse a company whose payment lock has turned login off."""
    try:
        from backend.features.platform_admin.payment_access import apply_login_payment_gate
    except ModuleNotFoundError:
        from features.platform_admin.payment_access import apply_login_payment_gate
    gate = apply_login_payment_gate(cur, user)
    if not gate["denied"]:
        return
    conn.commit()
    conn.close()
    raise HTTPException(status_code=403, detail=gate["message"])


def register_auth_login_module(app, deps):
    enrich_worker_project_links = deps['enrich_worker_project_links']
    get_db = deps['get_db']
    log_audit = deps['log_audit']
    public_user = deps['public_user']
    router = APIRouter()

    class LoginModel(BaseModel):
        email: str
        password: str

    class TwoFactorVerifyModel(BaseModel):
        challengeToken: str = ""
        code: str = ""

    class TwoFactorSetupConfirmModel(BaseModel):
        setupToken: str = ""
        code: str = ""

    @router.post("/login")
    def login(data: LoginModel, response: Response, request: Request):
        from datetime import datetime as _dt
        email = (data.email or "").strip().lower()
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        now = _dt.now()
        ip = client_ip(request)
        if reserve_ip_attempt(conn, cur, ip, now) or pair_is_waiting(cur, ip, email, now):
            error = login_rate_error(cur, ip, email, now)
            conn.close()
            raise error
        # Логинимся: пароль проверяем в Python, чтобы поддержать хеши и старые plaintext-пароли.
        cur.execute("SELECT * FROM users WHERE LOWER(email)=LOWER(%s)", (email,))
        user = cur.fetchone()
        if not user or not verify_password(data.password, user.get("password") or ""):
            blocked = record_account_failure(conn, cur, ip, email, now)
            error = login_rate_error(cur, ip, email, now) if blocked else None
            conn.close()
            if error:
                raise error
            raise HTTPException(status_code=401, detail="Неверный email или пароль")
        if user.get("active") is False:
            # Explain a company decision only after validating the password.
            detail = BLOCKED_LOGIN_DETAIL
            try:
                if user.get('company_id'):
                    cur.execute("""SELECT action,description FROM audit_log
                        WHERE owner_scope='company' AND company_id=%s AND entity_type='user'
                          AND entity_id=%s AND action IN ('deactivate','access_enabled')
                        ORDER BY id DESC LIMIT 1""", (user['company_id'],user['id']))
                    decision = cur.fetchone()
                    if decision and decision['action']=='deactivate' and decision.get('description'):
                        detail = f"Доступ отключён. {decision['description']}. Обратитесь к руководителю компании."
            finally:
                conn.close()
            raise HTTPException(status_code=403, detail=detail)
        clear_account_failures(cur, ip, email)
        _reject_suspended_company_login(conn, cur, user)
        # Успех — сбрасываем счётчик
        if is_legacy_password(user.get("password") or ""):
            new_hash = hash_password(data.password)
            cur.execute("UPDATE users SET password=%s WHERE id=%s", (new_hash, user['id']))
            user["password"] = new_hash
        two_factor_action = _pending_two_factor_action(user)
        if two_factor_action != "none":
            user["two_factor_required"] = True
            cur.execute("UPDATE users SET failed_login_count=0, locked_until=NULL, two_factor_required=TRUE WHERE id=%s", (user['id'],))
            if two_factor_action == "setup":
                secret = user.get("two_factor_secret") or _generate_totp_secret()
                cur.execute(
                    "UPDATE users SET two_factor_secret=%s, two_factor_enabled=FALSE, two_factor_required=TRUE WHERE id=%s",
                    (secret, user['id']),
                )
                user["two_factor_secret"] = secret
                user["two_factor_enabled"] = False
                conn.commit()
                conn.close()
                return _two_factor_setup_response(user, secret)
            conn.commit()
            conn.close()
            return _two_factor_challenge_response(user)
        cur.execute("UPDATE users SET failed_login_count=0, locked_until=NULL, last_login_at=NOW() WHERE id=%s", (user['id'],))
        session_token = _create_auth_session(cur, user, request, two_factor_passed=False)
        conn.commit()
        user = enrich_worker_project_links(cur, user)
        conn.close()
        _set_auth_session_cookie(response, session_token)
        log_audit(user_name=user.get("name",""), user_role=user.get("role",""),
                  action="login", entity_type="user", entity_id=user['id'],
                  description="Успешный вход в систему")
        return public_user(user, include_token=True, two_factor_passed=False)

    @router.post("/login/2fa/verify")
    def verify_login_2fa(data: TwoFactorVerifyModel, response: Response, request: Request):
        payload = _verify_signed_flow_token(data.challengeToken, "2fa_login")
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        cur.execute("SELECT * FROM users WHERE id=%s FOR UPDATE", (payload.get("userId"),))
        user = cur.fetchone()
        if not user:
            conn.close()
            raise HTTPException(status_code=401, detail="Пользователь не найден или отключён")
        if user.get("active") is False:
            conn.close()
            raise HTTPException(status_code=403, detail=BLOCKED_LOGIN_DETAIL)
        _reject_suspended_company_login(conn, cur, user)
        if not _user_requires_2fa(user) or not user.get("two_factor_enabled") or not user.get("two_factor_secret"):
            conn.close()
            raise HTTPException(status_code=400, detail="2FA для пользователя не настроена")
        verify_factor(conn, cur, request, user, data.challengeToken, data.code, _matching_totp_step, log_audit)
        cur.execute("UPDATE users SET failed_login_count=0, locked_until=NULL, last_login_at=NOW() WHERE id=%s", (user["id"],))
        session_token = _create_auth_session(cur, user, request, two_factor_passed=True)
        conn.commit()
        user = enrich_worker_project_links(cur, user)
        conn.close()
        _set_auth_session_cookie(response, session_token)
        log_audit(user_name=user.get("name",""), user_role=user.get("role",""),
                  action="login", entity_type="user", entity_id=user['id'],
                  description="Успешный вход в систему с 2FA")
        return public_user(user, include_token=True, two_factor_passed=True)

    @router.post("/login/2fa/setup-confirm")
    def confirm_login_2fa_setup(data: TwoFactorSetupConfirmModel, response: Response, request: Request):
        payload = _verify_signed_flow_token(data.setupToken, "2fa_setup")
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        cur.execute("SELECT * FROM users WHERE id=%s FOR UPDATE", (payload.get("userId"),))
        user = cur.fetchone()
        if not user:
            conn.close()
            raise HTTPException(status_code=401, detail="Пользователь не найден или отключён")
        if user.get("active") is False:
            conn.close()
            raise HTTPException(status_code=403, detail=BLOCKED_LOGIN_DETAIL)
        _reject_suspended_company_login(conn, cur, user)
        if not _user_requires_2fa(user) or user.get("two_factor_enabled") or not user.get("two_factor_secret"):
            conn.close()
            raise HTTPException(status_code=400, detail="2FA не требуется или не подготовлена")
        verify_factor(conn, cur, request, user, data.setupToken, data.code, _matching_totp_step, log_audit)
        cur.execute(
            "UPDATE users SET two_factor_enabled=TRUE, two_factor_required=TRUE, two_factor_confirmed_at=NOW(), failed_login_count=0, locked_until=NULL, last_login_at=NOW() WHERE id=%s",
            (user["id"],),
        )
        session_token = _create_auth_session(cur, user, request, two_factor_passed=True)
        conn.commit()
        user["two_factor_enabled"] = True
        user["two_factor_required"] = True
        user = enrich_worker_project_links(cur, user)
        conn.close()
        _set_auth_session_cookie(response, session_token)
        log_audit(user_name=user.get("name",""), user_role=user.get("role",""),
                  action="2fa_setup", entity_type="user", entity_id=user['id'],
                  description="Пользователь включил 2FA")
        return public_user(user, include_token=True, two_factor_passed=True)

    app.include_router(router)

