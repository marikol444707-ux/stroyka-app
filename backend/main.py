from fastapi import FastAPI, HTTPException, UploadFile, File, Depends, Header, Form, Request, Response, Body, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from typing import Optional, List
import psycopg2
import psycopg2.extras
import os
import uuid
import hashlib
import hmac
import secrets
import base64
import io
import json
import math
import time
import datetime as dt
import mimetypes
import re
import shutil
import smtplib
import subprocess
import tempfile
import urllib.parse
import urllib.request
from email.message import EmailMessage

try:
    from backend.config import (
        AI_CONTROL_RUN_TOKEN,
        APP_PUBLIC_URL,
        AUTH_SECRET,
        AUTH_TOKEN_TTL_SECONDS,
        CLIENT_ERROR_LAST_SUBMIT,
        CLIENT_ERROR_LOGGING_ENABLED,
        CLIENT_ERROR_RATE_LIMIT_SECONDS,
        CORS_ORIGINS,
        JEV_OPPORTUNITY_COMPANY_ID,
        JEV_OPPORTUNITY_INGEST_KEY,
        PUBLIC_LEAD_LAST_SUBMIT as _PUBLIC_LEAD_LAST_SUBMIT,
        PUBLIC_LEAD_RATE_LIMIT_SECONDS,
        PUBLIC_SITE_COMPANY_ID,
        PUBLIC_SITE_LEAD_UPLOADS_ENABLED,
        SMTP_FROM,
        SMTP_HOST,
        SMTP_PASSWORD,
        SMTP_PORT,
        SMTP_SSL,
        SMTP_TLS,
        SMTP_USER,
        MAX_BOT_API_BASE,
        MAX_BOT_API_TOKEN,
        MAX_FILE_DOWNLOAD_PATH_TEMPLATE,
        MAX_INITDATA_TTL_SECONDS,
        MAX_WEBHOOK_SECRET,
        TELEGRAM_BOT_API_TOKEN,
        VK_TOKEN,
        WORKFLOW_TOKEN,
        YANDEX_API_KEY,
        YANDEX_FOLDER_ID,
    )
    from backend.db import get_db, limit_offset_sql
except ModuleNotFoundError:
    from config import (
        AI_CONTROL_RUN_TOKEN,
        APP_PUBLIC_URL,
        AUTH_SECRET,
        AUTH_TOKEN_TTL_SECONDS,
        CLIENT_ERROR_LAST_SUBMIT,
        CLIENT_ERROR_LOGGING_ENABLED,
        CLIENT_ERROR_RATE_LIMIT_SECONDS,
        CORS_ORIGINS,
        JEV_OPPORTUNITY_COMPANY_ID,
        JEV_OPPORTUNITY_INGEST_KEY,
        PUBLIC_LEAD_LAST_SUBMIT as _PUBLIC_LEAD_LAST_SUBMIT,
        PUBLIC_LEAD_RATE_LIMIT_SECONDS,
        PUBLIC_SITE_COMPANY_ID,
        PUBLIC_SITE_LEAD_UPLOADS_ENABLED,
        SMTP_FROM,
        SMTP_HOST,
        SMTP_PASSWORD,
        SMTP_PORT,
        SMTP_SSL,
        SMTP_TLS,
        SMTP_USER,
        MAX_BOT_API_BASE,
        MAX_BOT_API_TOKEN,
        MAX_FILE_DOWNLOAD_PATH_TEMPLATE,
        MAX_INITDATA_TTL_SECONDS,
        MAX_WEBHOOK_SECRET,
        TELEGRAM_BOT_API_TOKEN,
        VK_TOKEN,
        WORKFLOW_TOKEN,
        YANDEX_API_KEY,
        YANDEX_FOLDER_ID,
    )
    from db import get_db, limit_offset_sql

try:
    from backend.features.director_agent.read_tools import (
        DIRECTOR_AGENT_TOOLS as SHARED_DIRECTOR_AGENT_TOOLS,
    )
except ModuleNotFoundError:
    from features.director_agent.read_tools import (
        DIRECTOR_AGENT_TOOLS as SHARED_DIRECTOR_AGENT_TOOLS,
    )

try:
    from backend.features.model_gateway.contract import (
        MODEL_GATEWAY_PROVIDER_FAILED,
        ModelGatewayError,
        ModelInputPart,
        build_model_request,
    )
    from backend.features.model_gateway.yandex_adapter import (
        build_yandex_model_adapter,
    )
    from backend.features.model_gateway.runtime import generate_yandex_parts, generate_yandex_text
except ModuleNotFoundError:
    from features.model_gateway.contract import (
        MODEL_GATEWAY_PROVIDER_FAILED,
        ModelGatewayError,
        ModelInputPart,
        build_model_request,
    )
    from features.model_gateway.yandex_adapter import build_yandex_model_adapter
    from features.model_gateway.runtime import generate_yandex_parts, generate_yandex_text

try:
    from backend.features.supply_delivery.model import (
        generate_supply_delivery_check,
    )
except ModuleNotFoundError:
    from features.supply_delivery.model import generate_supply_delivery_check

try:
    from backend.features.supply_kp_comparison.model import (
        generate_supply_kp_comparison,
    )
except ModuleNotFoundError:
    from features.supply_kp_comparison.model import generate_supply_kp_comparison

try:
    from backend.features.work_journal.model import (
        generate_work_journal_prefill,
    )
    from backend.features.work_journal.hidden_work_photo import (
        HIDDEN_WORK_PHOTO_REQUIRED_DETAIL,
        hidden_work_photo_required,
    )
except ModuleNotFoundError:
    from features.work_journal.model import generate_work_journal_prefill
    from features.work_journal.hidden_work_photo import (
        HIDDEN_WORK_PHOTO_REQUIRED_DETAIL,
        hidden_work_photo_required,
    )

try:
    from backend.features.hidden_works_detection.local_canary import (
        try_local_hidden_works_canary,
    )
    from backend.features.hidden_works_detection.local_model import (
        generate_local_hidden_works,
    )
    from backend.features.hidden_works_detection.model import (
        generate_hidden_works_detection,
    )
    from backend.features.hidden_works_detection.prompt import (
        HIDDEN_WORKS_DETECTION_INSTRUCTIONS,
        build_hidden_works_detection_prompt,
    )
except ModuleNotFoundError:
    from features.hidden_works_detection.local_canary import (
        try_local_hidden_works_canary,
    )
    from features.hidden_works_detection.local_model import (
        generate_local_hidden_works,
    )
    from features.hidden_works_detection.model import generate_hidden_works_detection
    from features.hidden_works_detection.prompt import (
        HIDDEN_WORKS_DETECTION_INSTRUCTIONS,
        build_hidden_works_detection_prompt,
    )

try:
    from backend.auth import (
        AUTH_SESSION_COOKIE_NAME,
        AUTH_SESSION_COOKIE_SAMESITE,
        AUTH_SESSION_COOKIE_SECURE,
        AUTH_SESSION_TTL_SECONDS,
        CSRF_LOGOUT_ENFORCED,
        CSRF_TOKEN_TTL_SECONDS,
        CookieSessionAuthenticationError,
        PASSWORD_HASH_ITERATIONS,
        PASSWORD_HASH_PREFIX,
        TWO_FACTOR_REQUIRED_ROLES,
        TWO_FACTOR_TOKEN_TTL_SECONDS,
        _b64url,
        _b64url_decode,
        _clear_auth_session_cookie,
        _create_auth_session,
        _create_csrf_token,
        _generate_totp_secret,
        _request_ip,
        _request_user_agent,
        _revoke_user_sessions,
        _role_requires_2fa,
        _session_token_hash,
        _set_auth_session_cookie,
        _signed_flow_token,
        _totp_code,
        _totp_key,
        _two_factor_challenge_response,
        _two_factor_otpauth_uri,
        _two_factor_setup_response,
        _user_requires_2fa,
        _valid_csrf_token,
        _verify_signed_flow_token,
        _verify_totp_code,
        build_cookie_session_authentication,
        create_auth_token,
        hash_password,
        is_legacy_password,
        verify_auth_token,
        verify_password,
    )
except ModuleNotFoundError:
    from auth import (
        AUTH_SESSION_COOKIE_NAME,
        AUTH_SESSION_COOKIE_SAMESITE,
        AUTH_SESSION_COOKIE_SECURE,
        AUTH_SESSION_TTL_SECONDS,
        CSRF_LOGOUT_ENFORCED,
        CSRF_TOKEN_TTL_SECONDS,
        CookieSessionAuthenticationError,
        PASSWORD_HASH_ITERATIONS,
        PASSWORD_HASH_PREFIX,
        TWO_FACTOR_REQUIRED_ROLES,
        TWO_FACTOR_TOKEN_TTL_SECONDS,
        _b64url,
        _b64url_decode,
        _clear_auth_session_cookie,
        _create_auth_session,
        _create_csrf_token,
        _generate_totp_secret,
        _request_ip,
        _request_user_agent,
        _revoke_user_sessions,
        _role_requires_2fa,
        _session_token_hash,
        _set_auth_session_cookie,
        _signed_flow_token,
        _totp_code,
        _totp_key,
        _two_factor_challenge_response,
        _two_factor_otpauth_uri,
        _two_factor_setup_response,
        _user_requires_2fa,
        _valid_csrf_token,
        _verify_signed_flow_token,
        _verify_totp_code,
        build_cookie_session_authentication,
        create_auth_token,
        hash_password,
        is_legacy_password,
        verify_auth_token,
        verify_password,
    )

try:
    from backend.features.company_context.service import (
        assert_rows_company_scope,
        company_id_scope_filter,
        effective_company_actors,
        resolve_resource_company_actor,
    )
except ModuleNotFoundError:
    from features.company_context.service import (
        assert_rows_company_scope,
        company_id_scope_filter,
        effective_company_actors,
        resolve_resource_company_actor,
    )

try:
    from backend.features.api_error_ownership.runtime import (
        insert_api_error,
        resolve_api_error_read_scope,
        resolve_api_error_write_owner,
        scoped_api_error_filter,
    )
except ModuleNotFoundError:
    from features.api_error_ownership.runtime import (
        insert_api_error,
        resolve_api_error_read_scope,
        resolve_api_error_write_owner,
        scoped_api_error_filter,
    )

try:
    from backend.features.messenger.writer_ownership import resolve_supply_outbox_owner
except ModuleNotFoundError:
    from features.messenger.writer_ownership import resolve_supply_outbox_owner

try:
    from backend.features.crm.writer_ownership import resolve_authenticated_lead_owner, restrict_crm_read_context
except ModuleNotFoundError:
    from features.crm.writer_ownership import resolve_authenticated_lead_owner, restrict_crm_read_context

try:
    from backend.features.supplier_access.service import (
        supplier_invoice_visibility_filter,
        supplier_offer_visibility_filter,
        supplier_recipient_identity_filter,
    )
    from backend.features.supplier_access.document_identity import (
        build_document_supplier_payload,
        has_legal_supplier_identity,
    )
except ModuleNotFoundError:
    from features.supplier_access.service import (
        supplier_invoice_visibility_filter,
        supplier_offer_visibility_filter,
        supplier_recipient_identity_filter,
    )
    from features.supplier_access.document_identity import (
        build_document_supplier_payload,
        has_legal_supplier_identity,
    )

try:
    from backend.features.supplier_duplicates.grouping import build_supplier_relation_metadata
except ModuleNotFoundError:
    from features.supplier_duplicates.grouping import build_supplier_relation_metadata

try:
    from backend.features.project_payment_access.service import project_payment_visibility_filter
except ModuleNotFoundError:
    from features.project_payment_access.service import project_payment_visibility_filter

try:
    from backend.features.agent_jobs.schema import ensure_agent_jobs_schema
except ModuleNotFoundError:
    from features.agent_jobs.schema import ensure_agent_jobs_schema

try:
    from backend.features.warehouse_receipts.duplicate_guard import (
        build_invoice_number_lookup_keys,
        build_supplier_invoice_lock_keys,
        build_warehouse_invoice_lock_keys,
        match_supplier_invoice_duplicate,
        match_warehouse_invoice_duplicate,
        normalize_invoice_date,
    )
    from backend.features.warehouse_receipts.policy import (
        WarehouseReceiptPolicyError,
        build_internal_receipt_number,
        resolve_warehouse_receipt_policy,
        warehouse_invoice_accounting_required,
    )
except ModuleNotFoundError:
    from features.warehouse_receipts.duplicate_guard import (
        build_invoice_number_lookup_keys,
        build_supplier_invoice_lock_keys,
        build_warehouse_invoice_lock_keys,
        match_supplier_invoice_duplicate,
        match_warehouse_invoice_duplicate,
        normalize_invoice_date,
    )
    from features.warehouse_receipts.policy import (
        WarehouseReceiptPolicyError,
        build_internal_receipt_number,
        resolve_warehouse_receipt_policy,
        warehouse_invoice_accounting_required,
    )

try:
    from backend.features.warehouse_movements.estimate_control import (
        build_movement_estimate_control,
        build_movement_review_task,
    )
except ModuleNotFoundError:
    from features.warehouse_movements.estimate_control import (
        build_movement_estimate_control,
        build_movement_review_task,
    )

try:
    from backend.features.brigade_access.service import (
        brigade_contract_project_reference,
        brigade_contract_visibility_filter,
        find_existing_brigade_contract_id,
        grant_brigade_contractor_scope,
        require_brigade_child_company,
        require_brigade_project_payment_link,
        require_brigade_write_actor,
        require_positive_brigade_amount,
        resolve_brigade_contractor_user,
    )
except ModuleNotFoundError:
    from features.brigade_access.service import (
        brigade_contract_project_reference,
        brigade_contract_visibility_filter,
        find_existing_brigade_contract_id,
        grant_brigade_contractor_scope,
        require_brigade_child_company,
        require_brigade_project_payment_link,
        require_brigade_write_actor,
        require_positive_brigade_amount,
        resolve_brigade_contractor_user,
    )

try:
    from backend.features.supply_lineage.service import (
        MATERIAL_CONTROL_REQUEST_SOURCE,
        MaterialControlLineageError,
        load_material_control_estimates,
        material_control_lineage_conflicts,
        material_control_estimate_ids,
        material_control_lineage_keys,
        material_control_request_intent,
        resolve_material_control_project,
        validate_material_control_request_lineage,
    )
except ModuleNotFoundError:
    from features.supply_lineage.service import (
        MATERIAL_CONTROL_REQUEST_SOURCE,
        MaterialControlLineageError,
        load_material_control_estimates,
        material_control_lineage_conflicts,
        material_control_estimate_ids,
        material_control_lineage_keys,
        material_control_request_intent,
        resolve_material_control_project,
        validate_material_control_request_lineage,
    )


app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=[
        "X-Quality-Journal-Snapshot",
        "X-Support-Access",
        "X-Support-Session-Status",
    ],
)

def public_user(row: dict, include_token: bool = False, two_factor_passed: bool = False) -> dict:
    assigned_projects = _safe_project_list(row.get("assignedProjects", row.get("assigned_projects", [])))
    assigned_packages = _safe_project_list(row.get("assignedPackages", row.get("assigned_packages", [])))
    active_value = row.get("active")
    user = {
        "id": row.get("id"),
        "name": row.get("name") or "",
        "email": row.get("email") or "",
        "role": row.get("role") or "",
        "active": active_value is not False,
        "projectId": row.get("projectId", row.get("project_id")),
        "project_id": row.get("project_id", row.get("projectId")),
        "projectName": row.get("projectName", row.get("project_name")) or "",
        "project_name": row.get("project_name", row.get("projectName")) or "",
        "companyId": row.get("companyId", row.get("company_id")),
        "company_id": row.get("company_id", row.get("companyId")),
        "platformAccountId": row.get("platformAccountId", row.get("platform_account_id")),
        "platform_account_id": row.get("platform_account_id", row.get("platformAccountId")),
        "assignedProjects": assigned_projects,
        "assigned_projects": assigned_projects,
        "assignedPackages": assigned_packages,
        "assigned_packages": assigned_packages,
        "twoFactorRequired": _user_requires_2fa(row),
        "twoFactorEnabled": bool(row.get("two_factor_enabled")),
    }
    if row.get("vkId") or row.get("vk_id"):
        user["vkId"] = row.get("vkId") or row.get("vk_id")
    if include_token:
        user["authToken"] = create_auth_token(dict(row), two_factor_passed=two_factor_passed)
    return user

def _public_user_by_id(user_id, two_factor_passed: bool = False) -> dict:
    conn = get_db()
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    cur.execute("SELECT * FROM users WHERE id=%s", (user_id,))
    user = cur.fetchone()
    if user:
        user = enrich_worker_project_links(cur, user)
        try:
            from backend.features.project_access.service import apply_resolved_assigned_projects
        except ModuleNotFoundError:
            from features.project_access.service import apply_resolved_assigned_projects
        user = apply_resolved_assigned_projects(cur, dict(user))
    cur.close(); conn.close()
    if not user:
        raise HTTPException(status_code=401, detail="Пользователь не найден")
    if user.get("active") is False:
        raise HTTPException(status_code=403, detail="Аккаунт отключён. Обратитесь к администратору.")
    if _user_requires_2fa(user) and not two_factor_passed:
        raise HTTPException(status_code=401, detail="Требуется подтверждение 2FA")
    return public_user(user, include_token=True, two_factor_passed=two_factor_passed)

def _current_user_from_bearer(authorization: Optional[str]) -> dict:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Требуется вход в систему")
    payload = verify_auth_token(authorization.split(" ", 1)[1].strip())
    return _public_user_by_id(payload.get("id"), two_factor_passed=bool(payload.get("twoFactorPassed")))

def _current_user_from_session_cookie(request: Optional[Request], *, touch_session: bool = True) -> dict:
    token = request.cookies.get(AUTH_SESSION_COOKIE_NAME) if request else ""
    if not token:
        raise HTTPException(status_code=401, detail="Требуется вход в систему")
    conn = get_db()
    if not touch_session:
        conn.autocommit = False
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    try:
        try:
            from backend.features.supply_history.session_read import load_cookie_session_user
        except ImportError:
            from features.supply_history.session_read import load_cookie_session_user
        user = load_cookie_session_user(
            cur,
            conn,
            _session_token_hash(token),
            touch_session=touch_session,
            enrich=enrich_worker_project_links,
        )
    finally:
        if not touch_session:
            conn.rollback()
        cur.close()
        conn.close()
    if not user:
        raise HTTPException(status_code=401, detail="Сессия недействительна. Войдите заново.")
    if user.get("active") is False:
        raise HTTPException(status_code=403, detail="Аккаунт отключён. Обратитесь к администратору.")
    if _user_requires_2fa(user) and not user.get("auth_session_two_factor_passed"):
        raise HTTPException(status_code=401, detail="Требуется подтверждение 2FA")
    return public_user(user, include_token=True, two_factor_passed=bool(user.get("auth_session_two_factor_passed")))

def _authenticate_request(request: Request, authorization: Optional[str], *, touch_session: bool) -> dict:
    cached = getattr(getattr(request, "state", None), "support_data_user", None)
    if cached is not None:
        return cached
    if authorization and authorization.lower().startswith("bearer "):
        user = _current_user_from_bearer(authorization)
    else:
        user = _current_user_from_session_cookie(request, touch_session=touch_session)
    try:
        from backend.features.platform_admin.support_data_access import apply_support_data_access
    except ImportError:
        from features.platform_admin.support_data_access import apply_support_data_access
    user = apply_support_data_access(user, request, get_db)
    try:
        from backend.features.participant_support.capabilities import enforce_support_route
    except ImportError:
        from features.participant_support.capabilities import enforce_support_route
    if enforce_support_route(user, request, get_db=get_db):
        return user  # Scoped workspace. Its handler must validate the grant.
    # Legacy handlers may omit selection entirely. Reject an unrelated tenant
    # before evaluating a role, even on routes without a company dependency.
    selected = request.headers.get("X-Company-Id") if request else None
    if (selected is not None and str(user.get("companyId")) != selected
            and user.get("role") not in ("поставщик", "заказчик", "system_owner", "platform_admin")):
        conn = get_db()
        try:
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                _resolve_work_company_context(
                    cur, user, None, "read", x_company_id=selected,
                    x_company_mode=request.headers.get("X-Company-Mode"),
                )
        finally:
            conn.close()
    return user

def get_current_user(request: Request, authorization: Optional[str] = Header(default=None)) -> dict:
    return _authenticate_request(request, authorization, touch_session=True)


def participant_or_company_user(request: Request, user: dict = Depends(get_current_user)) -> dict:
    if user.get("role") in ("поставщик", "заказчик", "system_owner", "platform_admin"):
        return user
    return company_scoped_user(request, user)


def company_scoped_user(request: Request, user: dict = Depends(get_current_user)) -> dict:
    """Select membership before evaluating any company-specific role."""
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            context = _resolve_work_company_context(
                cur, user, None, "read" if request.method == "GET" else "write",
                x_company_id=request.headers.get("X-Company-Id"),
                x_company_mode=request.headers.get("X-Company-Mode"),
            )
            actors = effective_company_actors(user, context)
            if len(actors) != 1 or context.get("mode") != "company":
                raise HTTPException(status_code=403, detail="Выберите одну компанию")
            return actors[0]
    finally:
        conn.close()

def get_current_user_readonly(request: Request, authorization: Optional[str] = Header(default=None)) -> dict:
    """Same session check as get_current_user, without updating last_seen."""
    return _authenticate_request(request, authorization, touch_session=False)


def require_company_roles(*roles: str):
    return require_roles(*roles, dependency=company_scoped_user)


def require_roles(*roles: str, dependency=get_current_user):
    allowed = set(roles)
    def _dep(user: dict = Depends(dependency)) -> dict:
        if user.get("role") not in allowed:
            raise HTTPException(status_code=403, detail="Недостаточно прав")
        return user
    return _dep

def get_ai_control_runner(
    request: Request,
    authorization: Optional[str] = Header(default=None),
    x_ai_control_token: Optional[str] = Header(default=None),
) -> dict:
    if AI_CONTROL_RUN_TOKEN and x_ai_control_token and hmac.compare_digest(x_ai_control_token, AI_CONTROL_RUN_TOKEN):
        return _ai_system_user()
    return get_current_user(request, authorization)


from backend.features.supplier_access.supply_request_workflow import (
    SUPPLIER_REQUEST_VISIBILITY_SQL,
    SupplyRequestWorkflowViolation,
    sanitize_supplier_request_response,
    supplier_request_visibility_params,
    validate_rfq_dispatch_role,
    validate_rfq_dispatch_request,
    validate_supply_request_transition,
)
from backend.features.supplier_access.rfq_requester_snapshot import (
    RfqRequesterSnapshotError,
    freeze_rfq_requester_snapshot,
    requester_snapshot_identity,
    validate_rfq_requester_snapshot,
)
from backend.features.supplier_access.email_attempts import (
    EMAIL_QUEUED, prepare_email_status, dispatch_recipient_email,
)
from backend.features.supplier_access.request_companies import attach_requester_identity
from backend.features.supplier_access.response_deadlines import response_deadline
from backend.features.supplier_access.delivery_diagnostics import (
    attach_recipient_delivery_diagnostics,
)


LEADERSHIP_ROLES = ("директор", "зам_директора")
JOURNAL_REVIEW_ROLES = (*LEADERSHIP_ROLES, "прораб", "главный_инженер")
SYSTEM_PROJECT_NAME = "Система"
FINANCE_ROLES = ("директор", "зам_директора", "бухгалтер")
PLATFORM_STAFF_ROLES = ("system_owner", "platform_admin", "platform_support", "billing_admin")
CLIENT_ACCOUNT_ROLES = ("account_owner", "account_admin")
ESTIMATE_WRITE_ROLES = ("директор", "зам_директора", "прораб", "главный_инженер", "сметчик")
WAREHOUSE_ROLES = ("директор", "зам_директора", "кладовщик", "снабженец", "прораб")
PHYSICAL_RECEIPT_ROLES = (*WAREHOUSE_ROLES, "главный_инженер")
MAIN_WAREHOUSE_WRITE_ROLES = ("директор", "зам_директора", "кладовщик", "снабженец")
PROJECT_WAREHOUSE_INVOICE_OVERRIDE_ROLES = (*MAIN_WAREHOUSE_WRITE_ROLES, "прораб")
SUPPLY_ROLES = ("главный_инженер", "директор", "зам_директора", "снабженец", "кладовщик", "прораб", "мастер", "субподрядчик", "бригадир", "поставщик", "бухгалтер")
SUPPLY_INTERNAL_ROLES = ("директор", "зам_директора", "снабженец", "кладовщик", "прораб", "бухгалтер")
SUPPLY_TECHNICAL_COMPARISON_ROLES = (
    "директор", "зам_директора", "снабженец",
)
MATERIAL_PRICE_HISTORY_ROLES = ("директор", "зам_директора", "снабженец", "бухгалтер")
PROJECT_WRITE_ROLES = ("директор", "зам_директора", "прораб", "главный_инженер", "сметчик")
PROJECT_CARD_WRITE_ROLES = ("директор", "зам_директора", "главный_инженер", "сметчик")
PROJECT_DOCUMENT_ROLES = ("директор", "зам_директора", "бухгалтер", "прораб", "главный_инженер", "сметчик", "мастер", "субподрядчик", "бригадир", "кладовщик", "снабженец", "технадзор", "заказчик", "стройконтроль")
PROJECT_DOCUMENT_WRITE_ROLES = ("директор", "зам_директора", "бухгалтер", "прораб", "главный_инженер", "сметчик", "технадзор", "стройконтроль")
PROJECT_DOCUMENT_CONTENT_WRITE_ROLES = ("директор", "зам_директора", "прораб", "главный_инженер", "сметчик", "технадзор", "стройконтроль")
CONTRACT_ROLES = ("директор", "зам_директора", "бухгалтер", "прораб", "главный_инженер", "сметчик", "мастер", "субподрядчик", "бригадир")
BRIGADE_FULL_VIEW_ROLES = ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик")
JOURNAL_WRITE_ROLES = ("директор", "зам_директора", "прораб", "главный_инженер", "мастер", "субподрядчик", "бригадир")
STAFF_MANAGE_ROLES = ("директор", "зам_директора")
STAFF_FULL_VIEW_ROLES = (*STAFF_MANAGE_ROLES, "бухгалтер")
STAFF_VIEW_ROLES = (*STAFF_MANAGE_ROLES, "бухгалтер", "прораб", "главный_инженер")
PRICELIST_MANAGE_ROLES = ("директор", "зам_директора", "прораб", "главный_инженер", "сметчик")
OWN_EXPENSE_ROLES = ("директор", "зам_директора", "бухгалтер", "прораб", "главный_инженер", "сметчик", "мастер", "субподрядчик", "бригадир", "кладовщик", "снабженец")
OWN_EXPENSE_REVIEW_ROLES = ("директор", "зам_директора", "бухгалтер")
SUPPLIER_INVOICE_VIEW_ROLES = ("директор", "зам_директора", "бухгалтер", "прораб", "кладовщик", "снабженец", "поставщик")
PACKAGE_LIMIT_ROLES = ("прораб", "мастер", "субподрядчик", "бригадир")
WORKER_EXECUTION_ROLES = ("мастер", "субподрядчик", "бригадир")

def user_project_names(user: dict) -> list[str]:
    names = []
    if user.get("projectName"):
        names.append(user.get("projectName"))
    if user.get("project_name"):
        names.append(user.get("project_name"))
    ap = user.get(
        "assignedProjects",
        user.get("assigned_projects", []),
    )
    try:
        if isinstance(ap, str):
            ap = json.loads(ap)
    except Exception:
        ap = []
    if isinstance(ap, list):
        names.extend([
            str(value)
            for value in ap
            if value is not None
        ])
    return sorted({
        str(value).strip()
        for value in names
        if str(value or "").strip()
    })

def user_package_names(user: dict) -> list[str]:
    packages = user.get("assignedPackages", user.get("assigned_packages", []))
    try:
        if isinstance(packages, str):
            packages = json.loads(packages)
    except Exception:
        packages = []
    if not isinstance(packages, list):
        return []
    return sorted(set([str(x).strip() for x in packages if str(x or "").strip()]))

try:
    from backend.core.shared import (
        has_package_access,
        _resolve_work_company_context,
        _positive_int_or_none,
        visible_project_names,
        require_project_access,
        _row_get,
        _float_or_zero,
        _norm_base_unit,
        log_audit,
        save_doc_version,
        _generate_estimate_chat_answer,
        bind_main_dependencies as _bind_shared_core,
    )
except ModuleNotFoundError:
    from core.shared import (
        has_package_access,
        _resolve_work_company_context,
        _positive_int_or_none,
        visible_project_names,
        require_project_access,
        _row_get,
        _float_or_zero,
        _norm_base_unit,
        log_audit,
        save_doc_version,
        _generate_estimate_chat_answer,
        bind_main_dependencies as _bind_shared_core,
    )


def _shared_core_main_function(name):
    def call(*args, **kwargs):
        return globals()[name](*args, **kwargs)
    return call


_bind_shared_core(
    CLIENT_ACCOUNT_ROLES=CLIENT_ACCOUNT_ROLES,
    MODEL_GATEWAY_PROVIDER_FAILED=MODEL_GATEWAY_PROVIDER_FAILED,
    ModelGatewayError=ModelGatewayError,
    PACKAGE_LIMIT_ROLES=PACKAGE_LIMIT_ROLES,
    PLATFORM_STAFF_ROLES=PLATFORM_STAFF_ROLES,
    YANDEX_API_KEY=YANDEX_API_KEY,
    YANDEX_FOLDER_ID=YANDEX_FOLDER_ID,
    _norm_key_text=_shared_core_main_function("_norm_key_text"),
    build_model_request=_shared_core_main_function("build_model_request"),
    build_yandex_model_adapter=_shared_core_main_function("build_yandex_model_adapter"),
    can_see_all_company_data=_shared_core_main_function("can_see_all_company_data"),
    get_db=_shared_core_main_function("get_db"),
    has_project_access=_shared_core_main_function("has_project_access"),
    user_package_names=_shared_core_main_function("user_package_names"),
    user_project_names=_shared_core_main_function("user_project_names"),
)

def package_access_filter(user: dict, column: str = "work_package"):
    role = user.get("role")
    if role not in PACKAGE_LIMIT_ROLES:
        return "", []
    if role == "прораб":
        return "", []
    packages = user_package_names(user)
    if not packages:
        return " AND FALSE", []
    return f" AND COALESCE(NULLIF({column},''),'Основная') = ANY(%s)", [packages]

def has_work_execution_package_access(user: dict, project: str, work_package: str = "") -> bool:
    package = (work_package or "Основная").strip() or "Основная"
    return has_package_access(user, package)

def _worker_contract_scope_pairs(cur, user: dict) -> list[tuple[str, str]]:
    if user.get("role") not in WORKER_EXECUTION_ROLES:
        return []
    try:
        user_id = int(user.get("id") or 0)
    except Exception:
        user_id = 0
    company_id = _positive_int_or_none(user.get("companyId") or user.get("company_id"))
    if user_id <= 0 or not company_id:
        return []
    cur.execute("""SELECT DISTINCT
                          bc.project_name,
                          COALESCE(NULLIF(bci.work_package,''), NULLIF(bc.work_package,''), 'Основная') AS work_package
                   FROM brigade_contract_items bci
                   JOIN brigade_contracts bc ON bc.id=bci.contract_id
                   WHERE COALESCE(bc.status,'') NOT IN ('Аннулирован','Удалён','Удален')
                     AND bc.company_id=%s AND bc.contractor_id=%s""", (company_id, user_id))
    scopes = []
    for row in cur.fetchall() or []:
        project = (row.get("project_name") if isinstance(row, dict) else row[0]) or ""
        package = (row.get("work_package") if isinstance(row, dict) else row[1]) or "Основная"
        project = str(project).strip()
        package = str(package).strip() or "Основная"
        if project:
            scopes.append((project, package))
    return scopes

def enrich_worker_project_links(cur, user: dict) -> dict:
    """Назначенные договорные позиции тоже открывают исполнителю объект и пакет."""
    try:
        from backend.features.project_access.service import apply_resolved_assigned_projects
    except ModuleNotFoundError:
        from features.project_access.service import apply_resolved_assigned_projects
    user = apply_resolved_assigned_projects(cur, dict(user or {}))
    if user.get("role") not in WORKER_EXECUTION_ROLES:
        return user
    try:
        scopes = _worker_contract_scope_pairs(cur, user)
    except Exception:
        return user
    if not scopes:
        return user
    enriched = dict(user)
    projects = _safe_project_list(enriched.get("assignedProjects", enriched.get("assigned_projects", [])))
    packages = _safe_project_list(enriched.get("assignedPackages", enriched.get("assigned_packages", [])))
    for project, package in scopes:
        if project and project not in projects:
            projects.append(project)
        if package and package not in packages:
            packages.append(package)
    if not (enriched.get("projectName") or enriched.get("project_name")) and projects:
        enriched["project_name"] = projects[0]
        enriched["projectName"] = projects[0]
    enriched["assigned_projects"] = projects
    enriched["assignedProjects"] = projects
    enriched["assigned_packages"] = packages
    enriched["assignedPackages"] = packages
    return enriched

try:
    from backend.features.supplier_matching.identity import (
        _normalize_supplier_name_key,
        _supplier_digits,
        _supplier_extract_requisites,
        _supplier_identity_keys,
        _supplier_payload_text,
    )
except ModuleNotFoundError:
    from features.supplier_matching.identity import (
        _normalize_supplier_name_key,
        _supplier_digits,
        _supplier_extract_requisites,
        _supplier_identity_keys,
        _supplier_payload_text,
    )


try:
    from backend.features.supplier_matching.matching import (
        SUPPLIER_MATCH_SELECT,
        _dispatch_supply_recipient_email,
        _ensure_supply_notification_messenger_tables,
        _ensure_supply_request_recipients_table,
        _linked_supplier_invoice_status_after_accounting,
        _load_supplier_relation_metadata,
        _relation_rows_as_dicts,
        _remember_supplier_alias,
        _remember_supplier_duplicate_alias,
        _remove_resolved_supplier_clarification,
        _resolve_or_create_document_supplier,
        _resolve_or_create_linked_invoice_supplier,
        _send_rfq_email,
        _should_skip_supplier_notification_email,
        _supplier_backfill_preview_review_state,
        _supplier_backfill_review_state,
        _supplier_find_match,
        _supplier_has_strong_identity_match,
        _supplier_match_dict,
        _supplier_relation_identity_keys,
        _supplier_relation_metadata,
        _supplier_visibility_for_scope,
        _supply_kp_public_url,
        _supply_request_notification_context,
        _supply_request_notification_text,
        _update_supplier_missing_fields,
        bind_main_dependencies as _bind_supplier_matching_dependencies,
        current_supplier_access_ids,
        current_supplier_id,
        current_supplier_ids,
        supplier_group_scope_ids,
        supplier_offer_targets_for_groups,
        supplier_related_ids,
    )
except ModuleNotFoundError:
    from features.supplier_matching.matching import (
        SUPPLIER_MATCH_SELECT,
        _dispatch_supply_recipient_email,
        _ensure_supply_notification_messenger_tables,
        _ensure_supply_request_recipients_table,
        _linked_supplier_invoice_status_after_accounting,
        _load_supplier_relation_metadata,
        _relation_rows_as_dicts,
        _remember_supplier_alias,
        _remember_supplier_duplicate_alias,
        _remove_resolved_supplier_clarification,
        _resolve_or_create_document_supplier,
        _resolve_or_create_linked_invoice_supplier,
        _send_rfq_email,
        _should_skip_supplier_notification_email,
        _supplier_backfill_preview_review_state,
        _supplier_backfill_review_state,
        _supplier_find_match,
        _supplier_has_strong_identity_match,
        _supplier_match_dict,
        _supplier_relation_identity_keys,
        _supplier_relation_metadata,
        _supplier_visibility_for_scope,
        _supply_kp_public_url,
        _supply_request_notification_context,
        _supply_request_notification_text,
        _update_supplier_missing_fields,
        bind_main_dependencies as _bind_supplier_matching_dependencies,
        current_supplier_access_ids,
        current_supplier_id,
        current_supplier_ids,
        supplier_group_scope_ids,
        supplier_offer_targets_for_groups,
        supplier_related_ids,
    )

def _supplier_matching_main_function(name):
    def call(*args, **kwargs):
        return globals()[name](*args, **kwargs)
    return call

_bind_supplier_matching_dependencies(
    _float_or_zero=_supplier_matching_main_function("_float_or_zero"),
    _json_list_or_empty=_supplier_matching_main_function("_json_list_or_empty"),
    _normalize_supplier_ids=_supplier_matching_main_function("_normalize_supplier_ids"),
    _positive_int_or_none=_supplier_matching_main_function("_positive_int_or_none"),
    _row_get=_supplier_matching_main_function("_row_get"),
    _send_rfq_email=_supplier_matching_main_function("_send_rfq_email"),
    _smtp_configured=_supplier_matching_main_function("_smtp_configured"),
    get_db=_supplier_matching_main_function("get_db"),
)



def _resolve_crm_create_owner(cur, user, x_company_id=None, x_company_mode=None):
    context = _resolve_work_company_context(
        cur,
        user,
        None,
        "create",
        x_company_id=x_company_id,
        x_company_mode=x_company_mode,
    )
    return resolve_authenticated_lead_owner(
        context,
        effective_company_actors(user, context),
        allowed_roles=(*LEADERSHIP_ROLES, "менеджер_crm"),
    )

def _project_company_id(cur, project_name: str):
    """Company of a project name only when that name belongs to exactly one company."""
    project_name = (project_name or "").strip()
    if not project_name or project_name == "Основной склад":
        return None
    try:
        from backend.features.explicit_company.company_backfill import unique_project_company_id
    except ModuleNotFoundError:
        from features.explicit_company.company_backfill import unique_project_company_id
    cur.execute(
        "SELECT company_id FROM projects WHERE BTRIM(name)=BTRIM(%s)",
        (project_name,),
    )
    return unique_project_company_id(cur.fetchall())


def _company_id_for_project_or_user(cur, project_name: str = "", user: dict = None, explicit=None) -> int:
    explicit_id = _positive_int_or_none(explicit)
    if explicit_id:
        return explicit_id
    project_id = _positive_int_or_none(_project_company_id(cur, project_name or ""))
    if project_id:
        return project_id
    if user:
        user_company_id = _positive_int_or_none(user.get("companyId") or user.get("company_id"))
        if user_company_id:
            return user_company_id
    return None

try:
    from backend.features.record_access.guards import (
        _resolve_project_payment_actor,
        _brigade_contract_read_scope,
        _resolve_brigade_contract_actor,
        require_checklist_access,
        require_checklist_item_access,
        _room_owner_ids,
        _require_stored_room_company,
        require_room_access,
        require_room_child_access,
        require_work_journal_actor_access,
        require_hidden_work_actor_access,
        require_brigade_item_access,
        require_worker_brigade_contract_access,
        _apply_warehouse_movement,
        PROJECT_SCOPED_ACCESS_ROLES,
        WORK_PACKAGE_REQUIRED_ACCESS_ROLES,
        _validate_user_access_scope,
        _prepare_user_access_scope,
        _grant_user_project_package_access,
        _resolve_staff_or_user_id,
        bind_main_dependencies as _bind_record_access_guards,
    )
except ModuleNotFoundError:
    from features.record_access.guards import (
        _resolve_project_payment_actor,
        _brigade_contract_read_scope,
        _resolve_brigade_contract_actor,
        require_checklist_access,
        require_checklist_item_access,
        _room_owner_ids,
        _require_stored_room_company,
        require_room_access,
        require_room_child_access,
        require_work_journal_actor_access,
        require_hidden_work_actor_access,
        require_brigade_item_access,
        require_worker_brigade_contract_access,
        _apply_warehouse_movement,
        PROJECT_SCOPED_ACCESS_ROLES,
        WORK_PACKAGE_REQUIRED_ACCESS_ROLES,
        _validate_user_access_scope,
        _prepare_user_access_scope,
        _grant_user_project_package_access,
        _resolve_staff_or_user_id,
        bind_main_dependencies as _bind_record_access_guards,
    )


def _record_access_main_function(name):
    def call(*args, **kwargs):
        return globals()[name](*args, **kwargs)
    return call


_bind_record_access_guards(
    BRIGADE_FULL_VIEW_ROLES=BRIGADE_FULL_VIEW_ROLES,
    CLIENT_ACCOUNT_ROLES=CLIENT_ACCOUNT_ROLES,
    FINANCE_ROLES=FINANCE_ROLES,
    PACKAGE_LIMIT_ROLES=PACKAGE_LIMIT_ROLES,
    PLATFORM_STAFF_ROLES=PLATFORM_STAFF_ROLES,
    WORKER_EXECUTION_ROLES=WORKER_EXECUTION_ROLES,
    _attach_supply_estimate_control=_record_access_main_function("_attach_supply_estimate_control"),
    _json_list_or_empty=_record_access_main_function("_json_list_or_empty"),
    _norm_base_unit=_record_access_main_function("_norm_base_unit"),
    _positive_int_or_none=_record_access_main_function("_positive_int_or_none"),
    _resolve_work_company_context=_record_access_main_function("_resolve_work_company_context"),
    _row_get=_record_access_main_function("_row_get"),
    _safe_project_list=_record_access_main_function("_safe_project_list"),
    _sql_norm_unit=_record_access_main_function("_sql_norm_unit"),
    _supply_work_package=_record_access_main_function("_supply_work_package"),
    brigade_contract_project_reference=_record_access_main_function("brigade_contract_project_reference"),
    brigade_contract_visibility_filter=_record_access_main_function("brigade_contract_visibility_filter"),
    build_movement_estimate_control=_record_access_main_function("build_movement_estimate_control"),
    effective_company_actors=_record_access_main_function("effective_company_actors"),
    has_package_access=_record_access_main_function("has_package_access"),
    require_project_access=_record_access_main_function("require_project_access"),
    resolve_resource_company_actor=_record_access_main_function("resolve_resource_company_actor"),
)


def supplier_is_selected(selected_suppliers, supplier_id: int) -> bool:
    if not supplier_id:
        return False
    if isinstance(selected_suppliers, (list, tuple, set)):
        return any(str(x) == str(supplier_id) for x in selected_suppliers)
    return str(supplier_id) in re.findall(r"\d+", str(selected_suppliers or ""))

def can_see_all_company_data(user: dict) -> bool:
    return user.get("role") in ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик")

def can_see_warehouse_data(user: dict) -> bool:
    return user.get("role") in WAREHOUSE_ROLES or user.get("role") in FINANCE_ROLES or user.get("role") == "главный_инженер"


def scoped_project_filter(user: dict, column: str):
    allowed = visible_project_names(user)
    if allowed is None:
        return "", []
    if not allowed:
        return " AND FALSE", []
    return f" AND {column} = ANY(%s)", [allowed]

def scoped_project_where(user: dict, column: str):
    sql, params = scoped_project_filter(user, column)
    if sql.startswith(" AND "):
        return " WHERE " + sql[5:], params
    return sql, params

def can_see_system_tasks(user: dict) -> bool:
    return user.get("role") in LEADERSHIP_ROLES or user.get("role") == "system_owner"

if __package__:
    from .features.projects.access_cache import project_names_cache as _project_names_cache
else:
    from features.projects.access_cache import project_names_cache as _project_names_cache


def has_project_access(user: dict, project_name: str) -> bool:
    if project_name == SYSTEM_PROJECT_NAME:
        return can_see_system_tasks(user)
    allowed = visible_project_names(user)
    company_id = _positive_int_or_none(user.get("companyId") or user.get("company_id"))
    if not project_name or not company_id or (allowed is not None and project_name not in allowed):
        return False
    cache = _project_names_cache.get()
    if cache is not None and company_id in cache:
        return project_name in cache[company_id]
    conn = get_db()
    try:
        with conn.cursor() as cur:
            if cache is None:
                cur.execute("SELECT 1 FROM projects WHERE company_id=%s AND name=%s", (company_id, project_name))
                return bool(cur.fetchone())
            cur.execute("SELECT name FROM projects WHERE company_id=%s", (company_id,))
            cache[company_id] = frozenset(row[0] for row in cur.fetchall())
            return project_name in cache[company_id]
    finally:
        conn.close()


def require_estimate_access(cur, estimate_id: int, user: dict):
    parent = resolve_estimate_parent(cur, user, estimate_id)
    project = parent["projectName"]
    work_package = parent.get("workPackage") or "Основная"
    require_project_access(user, project)
    if user.get("role") in PACKAGE_LIMIT_ROLES and not has_package_access(user, work_package):
        raise HTTPException(status_code=403, detail="Нет доступа к пакету сметы")
    return project, work_package


def _estimate_item_key_candidates(item: dict, estimate_id=None, section_idx=None, item_idx=None) -> list[str]:
    keys = []
    for field in ("estimateItemKey", "estimate_item_key", "itemKey", "workKey", "work_key", "key", "id", "code", "sourceCode", "obosn"):
        value = str((item or {}).get(field) or "").strip()
        if value and value not in keys:
            keys.append(value)
    if estimate_id is not None and section_idx is not None and item_idx is not None:
        generated = str(estimate_id) + ":" + str(section_idx) + ":" + str(item_idx)
        if generated not in keys:
            keys.append(generated)
    return keys

def _estimate_item_unit_price_backend(item: dict) -> float:
    for field in (
        "executionPricePerUnit", "priceBrigade", "masterPricePerUnit", "contractorPricePerUnit",
        "executorPricePerUnit", "internalPricePerUnit", "priceWork", "priceSmeta", "price",
        "baseUnitPrice",
    ):
        value = _safe_float((item or {}).get(field))
        if value > 0:
            return value
    qty = _safe_float((item or {}).get("quantity"))
    total = 0
    for field in ("totalWork", "lineTotal", "currentTotal", "total", "baseTotal", "estimatedCost"):
        total = _safe_float((item or {}).get(field))
        if abs(total) > 0:
            break
    if qty > 0 and total > 0:
        return round(total / qty, 6)
    return 0

def _load_estimate_work_item(cur, estimate_id: int, *, project_name: str = "", work_package: str = "",
                             estimate_item_key: str = "", section_name: str = "", item_name: str = ""):
    cur.execute("""SELECT project_name, COALESCE(NULLIF(work_package,''),'Основная') AS work_package, sections_json
                   FROM estimates WHERE id=%s""", (estimate_id,))
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Смета не найдена")
    est_project = row.get("project_name") if isinstance(row, dict) else row[0]
    est_package = row.get("work_package") if isinstance(row, dict) else row[1]
    raw_sections = row.get("sections_json") if isinstance(row, dict) else row[2]
    if project_name and est_project and est_project != project_name:
        raise HTTPException(status_code=400, detail="Смета относится к другому объекту")
    normalized_package = (work_package or est_package or "Основная").strip() or "Основная"
    if est_package and normalized_package != est_package:
        raise HTTPException(status_code=400, detail="Пакет работы не совпадает с пакетом сметы")
    try:
        sections = json.loads(raw_sections) if isinstance(raw_sections, str) else (raw_sections or [])
    except Exception:
        sections = []
    target_key = str(estimate_item_key or "").strip()
    target_section = str(section_name or "").strip().lower()
    target_name = str(item_name or "").strip().lower()
    fallback_match = None
    for section_idx, section in enumerate(sections or []):
        if not isinstance(section, dict):
            continue
        current_section = str(section.get("name") or "").strip()
        for item_idx, item in enumerate(section.get("items") or []):
            if not isinstance(item, dict):
                continue
            if _estimate_item_type_backend(item, current_section) != "work":
                continue
            keys = _estimate_item_key_candidates(item, estimate_id, section_idx, item_idx)
            item_name_value = str(item.get("name") or item.get("description") or "").strip()
            key_match = target_key and target_key in keys
            name_match = target_name and item_name_value.strip().lower() == target_name
            section_match = (not target_section) or current_section.lower() == target_section
            if key_match or (name_match and section_match):
                canonical_key = target_key if key_match else (keys[0] if keys else "")
                return {
                    "sectionName": current_section,
                    "name": item_name_value,
                    "unit": item.get("unit") or "шт",
                    "quantity": _safe_float(item.get("quantity")),
                    "pricePerUnit": _estimate_item_unit_price_backend(item),
                    "workPackage": est_package or "Основная",
                    "estimateItemKey": canonical_key,
                    "hiddenWork": bool(item.get("hiddenWork") or item.get("hidden_work")),
                    "item": item,
                }
            if name_match and not fallback_match:
                fallback_match = {
                    "sectionName": current_section,
                    "name": item_name_value,
                    "unit": item.get("unit") or "шт",
                    "quantity": _safe_float(item.get("quantity")),
                    "pricePerUnit": _estimate_item_unit_price_backend(item),
                    "workPackage": est_package or "Основная",
                    "estimateItemKey": keys[0] if keys else "",
                    "hiddenWork": bool(item.get("hiddenWork") or item.get("hidden_work")),
                    "item": item,
                }
    if fallback_match:
        return fallback_match
    raise HTTPException(status_code=400, detail="Строка ЖПР не найдена в указанной смете")

def require_project_or_warehouse_access(user: dict, project_name: str):
    if can_see_all_company_data(user) or user.get("role") in ("кладовщик", "снабженец"):
        return
    require_project_access(user, project_name)

def hidden_work_all_signed(signed_customer="", signed_supervisor="", signed_contractor="", signed_subcontractor="") -> bool:
    return all(str(v or "").strip() for v in (
        signed_customer, signed_supervisor, signed_contractor, signed_subcontractor
    ))

def hidden_work_effective_status(status="", signed_customer="", signed_supervisor="", signed_contractor="", signed_subcontractor="") -> str:
    manual_status = (status or "").strip()
    if manual_status:
        return manual_status
    if hidden_work_all_signed(signed_customer, signed_supervisor, signed_contractor, signed_subcontractor):
        return "Подписан"
    return "Черновик"

def require_row_project_access(cur, table: str, row_id: int, user: dict, project_column: str = "project_name"):
    cur.execute(f"SELECT {project_column} FROM {table} WHERE id=%s", (row_id,))
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Запись не найдена")
    project_name = row[0] if not isinstance(row, dict) else row.get(project_column)
    require_project_access(user, project_name or "")

def project_name_from_payload(cur, data: dict) -> str:
    project_name = data.get("projectName") or data.get("project_name") or data.get("project") or ""
    if project_name:
        return project_name
    project_id = data.get("projectId") or data.get("project_id")
    if not project_id:
        raise HTTPException(status_code=400, detail="Не указан объект")
    cur.execute("SELECT name FROM projects WHERE id=%s", (project_id,))
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Объект не найден")
    project_name = row[0] if not isinstance(row, dict) else row.get("name", "")
    if not project_name:
        raise HTTPException(status_code=400, detail="Не указан объект")
    return project_name

def recalc_brigade_contract_total(cur, contract_id: int):
    cur.execute("""UPDATE brigade_contracts bc
                   SET total_amount = COALESCE((
                       SELECT SUM(COALESCE(quantity,0)*COALESCE(price_brigade,0))
                       FROM brigade_contract_items
                       WHERE contract_id=%s
                   ),0)
                   WHERE bc.id=%s""", (contract_id, contract_id))

def _clip_api_error_text(value: str, limit: int = 700) -> str:
    text = str(value or "").replace("\x00", "").strip()
    if len(text) <= limit:
        return text
    return text[:limit - 1] + "…"

def _request_user_snapshot(request: Request, cur=None) -> dict:
    def build_snapshot(actor):
        actor = dict(actor or {})
        company_id = actor.get("company_id") or actor.get("companyId")
        platform_account_id = actor.get("platform_account_id") or actor.get("platformAccountId")
        return {
            "id": actor.get("id"),
            "name": actor.get("name") or "",
            "role": actor.get("role") or "",
            "companyId": company_id,
            "company_id": company_id,
            "platformAccountId": platform_account_id,
            "platform_account_id": platform_account_id,
            "user_id": actor.get("id"),
            "user_name": actor.get("name") or "",
            "user_role": actor.get("role") or "",
        }

    auth = request.headers.get("authorization") or ""
    if auth.lower().startswith("bearer "):
        try:
            payload = verify_auth_token(auth.split(" ", 1)[1].strip())
        except Exception:
            return {}
        if cur is not None and payload.get("id"):
            cur.execute(
                """SELECT id, name, role, company_id, platform_account_id
                     FROM users
                    WHERE id=%s AND COALESCE(active, TRUE)=TRUE
                    LIMIT 1""",
                (payload.get("id"),),
            )
            actor = cur.fetchone()
            if actor:
                return build_snapshot(actor)
        return build_snapshot(payload)
    session_token = request.cookies.get(AUTH_SESSION_COOKIE_NAME) if request else ""
    if not session_token or cur is None:
        return {}
    cur.execute(
        """SELECT u.id, u.name, u.role, u.company_id, u.platform_account_id
           FROM user_sessions s
           JOIN users u ON u.id=s.user_id
           WHERE s.session_hash=%s
             AND s.revoked_at IS NULL
             AND s.expires_at>NOW()
             AND COALESCE(u.active, TRUE)=TRUE
           LIMIT 1""",
        (_session_token_hash(session_token),),
    )
    row = cur.fetchone()
    if not row:
        return {}
    return build_snapshot(row)

def _log_api_error(request: Request, exc: Optional[Exception] = None, status_code: int = 500):
    """Логирует только технический минимум: без тела запроса, паролей и токенов."""
    conn = None
    cur = None
    try:
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        user = _request_user_snapshot(request, cur)
        owner = resolve_api_error_write_owner(
            cur,
            user,
            _resolve_work_company_context,
            x_company_id=request.headers.get("x-company-id"),
            x_company_mode=request.headers.get("x-company-mode"),
        )
        insert_api_error(
            cur,
            method=request.method,
            path=request.url.path,
            status_code=status_code,
            error_type=exc.__class__.__name__ if exc else "HTTP_" + str(status_code),
            error_message=_clip_api_error_text(str(exc or "")),
            user_id=user.get("user_id"),
            user_name=user.get("user_name") or "",
            user_role=user.get("user_role") or "",
            owner=owner,
        )
        conn.commit()
    except Exception as log_exc:
        print("API ERROR LOG ERROR:", str(log_exc))
    finally:
        try:
            if cur:
                cur.close()
        except Exception:
            pass
        try:
            if conn:
                conn.close()
        except Exception:
            pass


def _api_error_logging_enabled_for_path(path):
    return path not in (
        "/warehouse-anomaly-previews",
        "/assignment-daily-draft-previews",
        "/accounting-exception-checks",
        "/accounting-exception-link-repairs",
    )


@app.middleware("http")
async def api_error_logging_middleware(request: Request, call_next):
    if (
        request.url.path.startswith("/uploads/")
        and "/public-site-lead-quarantine/" in request.url.path
    ):
        return Response(status_code=404)
    scope_token = _project_names_cache.set({})
    log_api_error = _api_error_logging_enabled_for_path(request.url.path)
    try:
        response = await call_next(request)
        if response.status_code >= 500 and log_api_error:
            _log_api_error(request, None, response.status_code)
        return response
    except Exception as exc:
        if log_api_error:
            _log_api_error(request, exc, 500)
        raise
    finally:
        _project_names_cache.reset(scope_token)


try:
    from backend.features.client_account.subscription_access import (
        register_subscription_read_only_middleware,
    )
    from backend.features.supplier_access.subscription_scope import (
        resolve_supplier_offer_subscription_context, is_owned_supplier_profile_mutation,
    )
except ModuleNotFoundError:
    from features.client_account.subscription_access import (
        register_subscription_read_only_middleware,
    )
    from features.supplier_access.subscription_scope import (
        resolve_supplier_offer_subscription_context, is_owned_supplier_profile_mutation,
    )

register_subscription_read_only_middleware(app, {
    "is_owned_external_profile": lambda cur, user, request: is_owned_supplier_profile_mutation(
        cur, user, request.method, request.url.path,
    ),
    "get_db": get_db,
    "request_user_snapshot": _request_user_snapshot,
    "resolve_work_company_context": _resolve_work_company_context,
    "resolve_resource_subscription_context": lambda cur, user, request: resolve_supplier_offer_subscription_context(
        cur, user, request.method, request.url.path,
        require_supplier_offer_visibility=_require_supplier_offer_visibility,
    ),
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
})

UPLOAD_DIR = "uploads"
os.makedirs(UPLOAD_DIR, exist_ok=True)
try:
    from backend.features.public_file_ownership.public_exposure_report import (
        public_uploads_mount_enabled,
    )
except ModuleNotFoundError:
    from features.public_file_ownership.public_exposure_report import (
        public_uploads_mount_enabled,
    )

PUBLIC_UPLOADS_MOUNT_ENABLED = public_uploads_mount_enabled()
from backend.features.participant_support.security import validate_storage_configuration
validate_storage_configuration(PUBLIC_UPLOADS_MOUNT_ENABLED,
                               os.getenv('STORAGE_BACKEND', 'local').strip().lower(), os.getenv('S3_ACL', 'public-read'))
if PUBLIC_UPLOADS_MOUNT_ENABLED:
    app.mount("/uploads", StaticFiles(directory=UPLOAD_DIR), name="uploads")

try:
    from backend.features.uploads.storage import (
        MAX_UPLOAD_BYTES,
        S3_ACCESS_KEY_ID,
        S3_ACL,
        S3_BUCKET,
        S3_ENDPOINT_URL,
        S3_LEGACY_PREFIXES,
        S3_LEGACY_PUBLIC_URLS,
        S3_PREFIX,
        S3_PUBLIC_URL,
        S3_REGION,
        S3_SECRET_ACCESS_KEY,
        STORAGE_BACKEND,
        UPLOAD_DIR,
        _s3_allowed_object_urls,
        _s3_enabled,
        _s3_missing_config_keys,
        _s3_object_url,
        _s3_put_object,
        _s3_signing_key,
        _safe_storage_segment,
        _safe_upload_ext,
        _upload_content_type,
        save_upload_bytes,
        save_upload_file,
    )
except ModuleNotFoundError:
    from features.uploads.storage import (
        MAX_UPLOAD_BYTES,
        S3_ACCESS_KEY_ID,
        S3_ACL,
        S3_BUCKET,
        S3_ENDPOINT_URL,
        S3_LEGACY_PREFIXES,
        S3_LEGACY_PUBLIC_URLS,
        S3_PREFIX,
        S3_PUBLIC_URL,
        S3_REGION,
        S3_SECRET_ACCESS_KEY,
        STORAGE_BACKEND,
        UPLOAD_DIR,
        _s3_allowed_object_urls,
        _s3_enabled,
        _s3_missing_config_keys,
        _s3_object_url,
        _s3_put_object,
        _s3_signing_key,
        _safe_storage_segment,
        _safe_upload_ext,
        _upload_content_type,
        save_upload_bytes,
        save_upload_file,
    )

BACKUP_DIR = os.getenv("BACKUP_DIR", "/var/backups/stroyka").strip()

def _limited_dir_stats(path: str, max_entries: int = 5000) -> dict:
    stats = {"exists": os.path.isdir(path), "files": 0, "bytes": 0, "truncated": False}
    if not stats["exists"]:
        return stats
    try:
        for root, _dirs, files in os.walk(path):
            for name in files:
                stats["files"] += 1
                try:
                    stats["bytes"] += os.path.getsize(os.path.join(root, name))
                except OSError:
                    pass
                if stats["files"] >= max_entries:
                    stats["truncated"] = True
                    return stats
    except Exception as exc:
        stats["error"] = exc.__class__.__name__
    return stats

def _latest_backup_status() -> dict:
    status = {"dir": BACKUP_DIR, "exists": os.path.isdir(BACKUP_DIR), "latestFile": "", "latestSizeBytes": 0, "latestMtime": ""}
    if not status["exists"]:
        return status
    latest = None
    try:
        for name in os.listdir(BACKUP_DIR):
            path = os.path.join(BACKUP_DIR, name)
            if not os.path.isfile(path):
                continue
            if latest is None or os.path.getmtime(path) > os.path.getmtime(latest):
                latest = path
        if latest:
            status["latestFile"] = os.path.basename(latest)
            status["latestSizeBytes"] = os.path.getsize(latest)
            status["latestMtime"] = dt.datetime.utcfromtimestamp(os.path.getmtime(latest)).replace(microsecond=0).isoformat() + "Z"
    except Exception as exc:
        status["error"] = exc.__class__.__name__
    return status

def _app_version() -> str:
    from backend.features.runtime_version.service import app_version
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    return app_version(root, os.environ)

def _utc_now_iso() -> str:
    return dt.datetime.utcnow().replace(microsecond=0).isoformat() + "Z"

def _date_or_none(value):
    raw = str(value or "").strip()
    if not raw:
        return None
    if re.match(r"^\d{4}-\d{2}-\d{2}$", raw):
        return raw
    if re.match(r"^\d{4}-\d{2}-\d{2}T", raw):
        return raw[:10]
    return None

def _count_table(cur, table: str, where: str = "", params: tuple = ()) -> Optional[int]:
    allowed = {
        "projects", "users", "estimates", "work_journal", "materials",
        "warehouse_main", "supply_requests", "ai_tasks", "audit_log", "api_errors"
    }
    if table not in allowed:
        return None
    cur.execute("SELECT to_regclass(%s)", (table,))
    if not cur.fetchone()[0]:
        return None
    sql = f"SELECT COUNT(*) FROM {table}"
    if where:
        sql += " WHERE " + where
    cur.execute(sql, params)
    return int(cur.fetchone()[0] or 0)

try:
    from backend.features.health.routes import register_health_module
except ModuleNotFoundError:
    from features.health.routes import register_health_module

register_health_module(app, {
    "_app_version": _app_version,
    "_utc_now_iso": _utc_now_iso,
    "get_db": get_db
})

# Keep the HTTP assistant and the background runner on one immutable read path.



try:
    from backend.features.director_agent.routes import register_director_agent_module
except ModuleNotFoundError:
    from features.director_agent.routes import register_director_agent_module

register_director_agent_module(app, {
    "ModelGatewayError": ModelGatewayError,
    "SHARED_DIRECTOR_AGENT_TOOLS": SHARED_DIRECTOR_AGENT_TOOLS,
    "YANDEX_API_KEY": YANDEX_API_KEY,
    "YANDEX_FOLDER_ID": YANDEX_FOLDER_ID,
    "_resolve_work_company_context": _resolve_work_company_context,
    "generate_yandex_text": lambda *args, **kwargs: generate_yandex_text(*args, **kwargs),
    "get_db": get_db,
    "log_audit": lambda **kwargs: log_audit(**kwargs),
    "require_roles": require_roles
})

try:
    from backend.features.director_summary.routes import register_director_summary_module
except ModuleNotFoundError:
    from features.director_summary.routes import register_director_summary_module

register_director_summary_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "finance_roles": FINANCE_ROLES,
})

try:
    from backend.features.db_startup.schema import (
        DEFAULT_MATERIAL_NORMS,
        OWN_EXPENSE_NO_PROJECT_CATEGORY,
        SITE_PRICE_RULE_DEFAULTS,
        _startup_num,
        _startup_repair_saved_estimate_adjustments,
        init_db,
    )
except ModuleNotFoundError:
    from features.db_startup.schema import (
        DEFAULT_MATERIAL_NORMS,
        OWN_EXPENSE_NO_PROJECT_CATEGORY,
        SITE_PRICE_RULE_DEFAULTS,
        _startup_num,
        _startup_repair_saved_estimate_adjustments,
        init_db,
    )

init_db()
ensure_agent_jobs_schema(get_db)

PROJECT_PUBLIC_SELECT = """
COALESCE(public_show_on_site,false) as "publicShowOnSite",
COALESCE(public_is_live,false) as "publicIsLive",
COALESCE(public_status,'Черновик') as "publicStatus",
COALESCE(public_title,'') as "publicTitle",
COALESCE(public_category,'') as "publicCategory",
COALESCE(public_location,'') as "publicLocation",
COALESCE(public_area,'') as "publicArea",
COALESCE(public_year,'') as "publicYear",
COALESCE(public_stage,'') as "publicStage",
COALESCE(public_progress,0) as "publicProgress",
COALESCE(public_price_label,'') as "publicPriceLabel",
COALESCE(public_term,'') as "publicTerm",
COALESCE(public_summary,'') as "publicSummary",
COALESCE(public_result,'') as "publicResult",
COALESCE(public_passport,'') as "publicPassport",
COALESCE(public_tags,'[]'::jsonb) as "publicTags",
COALESCE(public_images,'[]'::jsonb) as "publicImages",
COALESCE(public_original_images,'[]'::jsonb) as "publicOriginalImages",
COALESCE(public_enhanced_images,'[]'::jsonb) as "publicEnhancedImages",
COALESCE(public_main_image_url,'') as "publicMainImageUrl",
COALESCE(public_ai_status,'Не обработано') as "publicAiStatus",
COALESCE(public_ai_notes,'') as "publicAiNotes",
public_updated_at as "publicUpdatedAt"
"""

def _public_text(value, limit: int = 255) -> str:
    return str(value or "").strip()[:limit]











class InviteCodeModel(BaseModel):
    role: str

class RegisterModel(BaseModel):
    name: str
    email: str
    password: str
    code: str

class SupplyRequestModel(BaseModel):
    materialName: str = ""
    quantity: float = 0
    unit: str = "шт"
    project: str = ""
    deliveryAddress: str = Field(default="", max_length=2000)
    deliveryWarehouseTarget: Optional[str] = None
    companyId: Optional[int] = None
    projectId: Optional[int] = None
    workPackage: str = ""
    createdBy: str = ""
    date: str = ""
    notes: str = ""
    selectedSuppliers: List[int] = []
    requestedByRole: str = ""
    requestedById: Optional[int] = None
    urgency: str = "обычная"
    category: str = ""
    requestSource: str = ""
    # Многопозиционная заявка: массив объектов {materialName, quantity, unit}
    items: List[dict] = []





class WorkJournalModel(BaseModel):
    requestId: Optional[str] = None
    materialAccountingVersion: int = 1
    expectedCompanyId: Optional[int] = None
    expectedActorId: Optional[int] = None
    masterId: int
    masterName: str
    project: str
    projectId: Optional[int] = None
    description: str
    unit: str
    quantity: float
    pricePerUnit: float = 0
    total: float = 0
    customerPricePerUnit: float = 0
    customerTotal: float = 0
    executionPricePerUnit: float = 0
    executionTotal: float = 0
    executionPriceMode: str = ""
    date: str
    comment: str = ""
    photoUrl: str = ""
    materialsUsed: list = []
    estimateId: int | None = None
    sectionName: str = ""
    responsibleItr: str = ""
    weather: str = ""
    timeStart: str = ""
    timeEnd: str = ""
    hiddenWork: bool = False
    qualityStatus: str = ""
    normatives: str = ""
    projectDocs: str = ""
    workPackage: str = ""
    roomId: int | None = None
    roomName: str = ""
    surface: str = ""
    estimateItemName: str = ""
    estimateItemKey: str = ""
    contractItemId: int | None = None







DAILY_WORK_ACT_SOURCE_TYPE = "daily_work"
INTERIM_ACT_LOCKED_STATUSES = {"Подписан", "Оплачен", "Частично оплачен", "Оплачен частично"}

class AiFindingModel(BaseModel):
    projectName: str = ""
    findingType: str = "manual"
    category: str = "Общее"
    severity: str = "Проверить"
    title: str = ""
    description: str = ""
    source: str = "manual"
    linkedEntityType: str = ""
    linkedEntityId: str = ""
    suggestedAction: str = ""
    assignedRole: str = ""
    assignedTo: str = ""
    status: str = "Новое"
    dedupeKey: str = ""

class ToolModel(BaseModel):
    name: str
    inventoryNumber: str = ""
    cost: float = 0
    status: str = "На складе"
    location: str = "Основной склад"
    project: str = ""
    masterId: Optional[int] = None
    masterName: str = ""
    issueType: str = ""
    photoUrl: str = ""
    notes: str = ""

class ToolHistoryModel(BaseModel):
    toolId: int
    toolName: str
    action: str
    fromLocation: str = ""
    toLocation: str = ""
    masterName: str = ""
    project: str = ""
    issueType: str = ""
    condition: str = ""
    date: str = ""
    createdBy: str = ""

class InventoryModel(BaseModel):
    project: str
    date: str
    createdBy: str
    notes: str = ""

class InventoryItemModel(BaseModel):
    inventoryId: int
    materialName: str
    unit: str
    expected: float
    actual: float
    difference: float
    notes: str = ""


try:
    from backend.features.auth_login.routes import register_auth_login_module
except ModuleNotFoundError:
    from features.auth_login.routes import register_auth_login_module

register_auth_login_module(app, {
    "enrich_worker_project_links": enrich_worker_project_links,
    "get_db": get_db,
    "log_audit": lambda **kwargs: log_audit(**kwargs),
    "public_user": public_user
})



try:
    from backend.features.csrf_token.routes import register_csrf_token_module
except ModuleNotFoundError:
    from features.csrf_token.routes import register_csrf_token_module

register_csrf_token_module(app, {
    "_current_user_from_session_cookie": _current_user_from_session_cookie
})

try:
    from backend.features.session_logout.routes import register_session_logout_module
except ModuleNotFoundError:
    from features.session_logout.routes import register_session_logout_module

register_session_logout_module(app, {
    "get_db": get_db,
    "log_audit": lambda **kwargs: log_audit(**kwargs),
    "csrf_logout_enforced": lambda: CSRF_LOGOUT_ENFORCED,
})

try:
    from backend.features.auth_session.routes import register_auth_session_module
except ModuleNotFoundError:
    from features.auth_session.routes import register_auth_session_module

register_auth_session_module(app, {
    "get_db": get_db,
    "session_cookie_name": AUTH_SESSION_COOKIE_NAME,
    "session_token_hash": _session_token_hash,
    "public_user": public_user,
    "user_requires_2fa": _user_requires_2fa,
    "enrich_worker_project_links": enrich_worker_project_links,
})

try:
    from backend.features.account_deletion.routes import register_account_deletion_module
except ModuleNotFoundError:
    from features.account_deletion.routes import register_account_deletion_module

register_account_deletion_module(app, {
    "get_current_user": get_current_user,
    "get_db": get_db,
    "log_audit": lambda **kwargs: log_audit(**kwargs),
    "verify_password": verify_password,
    "clear_session_cookie": _clear_auth_session_cookie,
})

def _password_reset_dedupe_key(user_id) -> str:
    return f"PASSWORD_RESET:{user_id}"





def _smtp_configured() -> bool:
    return bool(SMTP_HOST and SMTP_PORT and SMTP_FROM)

def _send_email(to_email: str, subject: str, text: str) -> bool:
    if not _smtp_configured():
        return False
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = SMTP_FROM
    msg["To"] = to_email
    msg.set_content(text)
    try:
        if SMTP_SSL:
            with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, timeout=20) as smtp:
                if SMTP_USER and SMTP_PASSWORD:
                    smtp.login(SMTP_USER, SMTP_PASSWORD)
                smtp.send_message(msg)
        else:
            with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=20) as smtp:
                if SMTP_TLS:
                    smtp.starttls()
                if SMTP_USER and SMTP_PASSWORD:
                    smtp.login(SMTP_USER, SMTP_PASSWORD)
                smtp.send_message(msg)
        return True
    except Exception as e:
        print(f"SMTP SEND ERROR to {to_email}: {e}")
        return False

def _should_skip_password_reset_email(email: str) -> bool:
    """Do not call external SMTP for local smoke/service accounts."""
    normalized = (email or "").strip().lower()
    return normalized.endswith(".local") or normalized.endswith("@stroyka.local")


try:
    from backend.features.password_reset.routes import register_password_reset_module
except ModuleNotFoundError:
    from features.password_reset.routes import register_password_reset_module

register_password_reset_module(app, {
    "APP_PUBLIC_URL": APP_PUBLIC_URL,
    "AUTH_SECRET": AUTH_SECRET,
    "SYSTEM_PROJECT_NAME": SYSTEM_PROJECT_NAME,
    "_password_reset_dedupe_key": _password_reset_dedupe_key,
    "_send_email": _send_email,
    "_should_skip_password_reset_email": _should_skip_password_reset_email,
    "get_db": get_db,
    "log_audit": lambda **kwargs: log_audit(**kwargs)
})


try:
    from backend.features.account_registration.routes import register_account_registration_module
except ModuleNotFoundError:
    from features.account_registration.routes import register_account_registration_module

register_account_registration_module(app, {
    "PLATFORM_STAFF_ROLES": PLATFORM_STAFF_ROLES,
    "_normalize_supplier_name_key": _normalize_supplier_name_key,
    "_remember_supplier_alias": _remember_supplier_alias,
    "_supplier_extract_requisites": _supplier_extract_requisites,
    "_supplier_find_match": _supplier_find_match,
    "get_db": get_db,
    "public_user": public_user
})

def _project_access_helpers():
    try:
        from backend.features.project_access.service import (
            project_visibility_filter,
            require_project_row_company,
            require_project_write_actor,
        )
    except ModuleNotFoundError:
        from features.project_access.service import (
            project_visibility_filter,
            require_project_row_company,
            require_project_write_actor,
        )
    return project_visibility_filter, require_project_row_company, require_project_write_actor


def _resolve_estimate_mutation_actor(
    conn,
    current_user,
    estimate_id,
    allowed_roles,
    *,
    x_company_id=None,
    x_company_mode=None,
    lock_stock=False,
    allow_worker_project_submit=False,
):
    try:
        from backend.features.estimate_access.service import resolve_estimate_parent
        from backend.features.project_access.service import require_project_write_actor
    except ModuleNotFoundError:
        from features.estimate_access.service import resolve_estimate_parent
        from features.project_access.service import require_project_write_actor
    access_cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    try:
        company_context = _resolve_work_company_context(
            access_cur,
            current_user,
            None,
            "write",
            x_company_id=x_company_id,
            x_company_mode=x_company_mode,
        )
        actor = require_project_write_actor(
            effective_company_actors(current_user, company_context),
            allowed_roles,
        )
        if lock_stock:
            if work_material_runtime.enabled():
                work_material_access.lock_actor(access_cur, actor)
            try:
                from backend.features.material_traceability.guards import lock_distribution_compatible_stock
            except ModuleNotFoundError:
                from features.material_traceability.guards import lock_distribution_compatible_stock
            lock_distribution_compatible_stock(access_cur)
        estimate = resolve_estimate_parent(
            access_cur,
            actor,
            estimate_id,
            for_update=True,
            allow_template=True,
            allow_unbound=True,
        )
        if estimate.get("projectName"):
            try:
                require_project_access(actor, estimate["projectName"])
            except HTTPException:
                # A worker submits only completed volume; this is not an
                # estimate edit.  Legacy demo memberships may lack the
                # project token even though the worker is an active member of
                # the selected company.  The estimate parent was already
                # resolved inside that company, so permit this narrow path
                # while keeping all row/contract checks below in force.
                if (not allow_worker_project_submit
                        or actor.get("role") not in WORKER_EXECUTION_ROLES):
                    raise
                access_cur.execute(
                    "SELECT 1 FROM projects WHERE company_id=%s AND name=%s",
                    (actor.get("companyId"), estimate["projectName"]),
                )
                if not access_cur.fetchone():
                    raise
        if actor.get("role") in PACKAGE_LIMIT_ROLES and not has_package_access(
            actor,
            estimate.get("workPackage") or "Основная",
        ):
            # A worker's estimate PUT records only completed volume. The
            # assigned contract item/package is checked below, so a stale
            # package token from a legacy demo membership must not block the
            # narrow submission path.
            if not (
                allow_worker_project_submit
                and actor.get("role") in WORKER_EXECUTION_ROLES
            ):
                raise HTTPException(status_code=403, detail="Нет доступа к пакету сметы")
        return actor, estimate
    finally:
        access_cur.close()


try:
    from backend.features.clients.routes import register_clients_module
except ModuleNotFoundError:
    from features.clients.routes import register_clients_module


register_clients_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "admin_roles": LEADERSHIP_ROLES,
})


try:
    from backend.features.warehouse_main.routes import register_warehouse_main_module
except ModuleNotFoundError:
    from features.warehouse_main.routes import register_warehouse_main_module

register_warehouse_main_module(app, {
    "CLIENT_ACCOUNT_ROLES": CLIENT_ACCOUNT_ROLES,
    "FINANCE_ROLES": FINANCE_ROLES,
    "MAIN_WAREHOUSE_WRITE_ROLES": MAIN_WAREHOUSE_WRITE_ROLES,
    "MATERIAL_PRICE_HISTORY_ROLES": MATERIAL_PRICE_HISTORY_ROLES,
    "PLATFORM_STAFF_ROLES": PLATFORM_STAFF_ROLES,
    "_norm_base_unit": lambda value: _norm_base_unit(value),
    "_resolve_work_company_context": _resolve_work_company_context,
    "can_see_warehouse_data": can_see_warehouse_data,
    "company_id_scope_filter": company_id_scope_filter,
    "effective_company_actors": effective_company_actors,
    "get_current_user": get_current_user,
    "get_db": get_db,
    "require_roles": require_roles,
    "resolve_resource_company_actor": resolve_resource_company_actor
})




try:
    from backend.features.warehouse_movements.routes import register_warehouse_movements_module
except ModuleNotFoundError:
    from features.warehouse_movements.routes import register_warehouse_movements_module

register_warehouse_movements_module(app, {
    "FINANCE_ROLES": FINANCE_ROLES,
    "MAIN_WAREHOUSE_WRITE_ROLES": MAIN_WAREHOUSE_WRITE_ROLES,
    "PACKAGE_LIMIT_ROLES": PACKAGE_LIMIT_ROLES,
    "WAREHOUSE_ROLES": WAREHOUSE_ROLES,
    "_apply_warehouse_movement": lambda *args, **kwargs: _apply_warehouse_movement(*args, **kwargs),
    "_create_warehouse_movement_review_task_safely": lambda *args, **kwargs: _create_warehouse_movement_review_task_safely(*args, **kwargs),
    "_positive_int_or_none": _positive_int_or_none,
    "_project_company_id": _project_company_id,
    "_resolve_work_company_context": _resolve_work_company_context,
    "_run_project_ai_control_safely": lambda *args, **kwargs: _run_project_ai_control_safely(*args, **kwargs),
    "company_id_scope_filter": company_id_scope_filter,
    "get_current_user": get_current_user,
    "get_db": get_db,
    "has_package_access": has_package_access,
    "require_project_or_warehouse_access": require_project_or_warehouse_access,
    "require_roles": require_roles,
    "user_package_names": user_package_names,
    "user_project_names": user_project_names
})
try:
    from backend.features.warehouse_movements.routes import WarehouseMovementModel
except ModuleNotFoundError:
    from features.warehouse_movements.routes import WarehouseMovementModel

try:
    from backend.features.warehouse_history.routes import register_warehouse_history_module
except ModuleNotFoundError:
    from features.warehouse_history.routes import register_warehouse_history_module

register_warehouse_history_module(app, {
    "CLIENT_ACCOUNT_ROLES": CLIENT_ACCOUNT_ROLES,
    "FINANCE_ROLES": FINANCE_ROLES,
    "LEADERSHIP_ROLES": LEADERSHIP_ROLES,
    "PLATFORM_STAFF_ROLES": PLATFORM_STAFF_ROLES,
    "WAREHOUSE_ROLES": WAREHOUSE_ROLES,
    "WORKER_EXECUTION_ROLES": WORKER_EXECUTION_ROLES,
    "_project_company_id": _project_company_id,
    "_resolve_work_company_context": _resolve_work_company_context,
    "company_id_scope_filter": company_id_scope_filter,
    "effective_company_actors": effective_company_actors,
    "get_current_user": get_current_user,
    "get_db": get_db,
    "has_package_access": has_package_access,
    "require_project_or_warehouse_access": require_project_or_warehouse_access,
    "resolve_resource_company_actor": resolve_resource_company_actor,
    "user_package_names": user_package_names,
    "user_project_names": user_project_names
})



try:
    from backend.features.company_users.routes import register_company_users
except ModuleNotFoundError:
    from features.company_users.routes import register_company_users

register_company_users(app, {
    'get_db': get_db, 'authenticated': get_current_user,
    'resolve_context': _resolve_work_company_context, 'effective_actors': effective_company_actors,
    'hash_password': hash_password, 'requires_2fa': _role_requires_2fa, 'revoke_sessions': _revoke_user_sessions,
})

try:
    from backend.features.pricelists.routes import register_pricelists_module
except ModuleNotFoundError:
    from features.pricelists.routes import register_pricelists_module

register_pricelists_module(app, {
    "PRICELIST_MANAGE_ROLES": PRICELIST_MANAGE_ROLES,
    "WORKER_EXECUTION_ROLES": WORKER_EXECUTION_ROLES,
    "get_current_user": company_scoped_user,
    "get_db": get_db,
    "require_roles": require_company_roles,
    "user_project_names": user_project_names
})






try:
    from backend.features.pricelist_items.routes import register_pricelist_items_module
except ModuleNotFoundError:
    from features.pricelist_items.routes import register_pricelist_items_module


register_pricelist_items_module(app, {
    "get_db": get_db,
    "require_roles": require_company_roles,
    "manage_roles": PRICELIST_MANAGE_ROLES,
})

try:
    from backend.features.invite_codes.routes import register_invite_codes_module
except ModuleNotFoundError:
    from features.invite_codes.routes import register_invite_codes_module


from backend.features.supplier_team.routes import register_supplier_team_module
register_supplier_team_module(app, {"get_db": get_db, "require_roles": require_roles})

from backend.features.document_access.service import require_document_storage_identity

register_invite_codes_module(app, {
    "get_db": get_db,
    "authenticated": get_current_user,
    "resolve_context": _resolve_work_company_context, "effective_actors": effective_company_actors,
    "require_roles": require_roles,
    "admin_roles": LEADERSHIP_ROLES,
    "prepare_user_access_scope": _prepare_user_access_scope,
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "client_account_roles": CLIENT_ACCOUNT_ROLES,
    "history_file_storage": lambda row: require_document_storage_identity(
        row['company_id'],row.get('project_id'),row.get('context') or 'general',row.get('file_url'),row.get('storage_key') or '',
        s3_prefix=(S3_PREFIX,*S3_LEGACY_PREFIXES),expected_s3_urls=_s3_allowed_object_urls(row['storage_key']) if row.get('storage_key') else ()),
})

try:
    from backend.features.companies.routes import register_companies_module
except ModuleNotFoundError:
    from features.companies.routes import register_companies_module

register_companies_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
})

# === SaaS: Кабинет системы (только для system_owner) ===
# Маршруты /system/* зарегистрированы из backend/features/platform_admin/routes.py.

try:
    from backend.features.demo_requests.routes import register_demo_requests_module
except ModuleNotFoundError:
    from features.demo_requests.routes import register_demo_requests_module


register_demo_requests_module(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "leadership_roles": LEADERSHIP_ROLES,
})

try:
    from backend.features.supply_project_identity.service import (
        SupplyProjectIdentityError,
        resolve_supply_project,
    )
except ModuleNotFoundError:
    from features.supply_project_identity.service import (
        SupplyProjectIdentityError,
        resolve_supply_project,
    )


SUPPLY_SELECT = ("SELECT id,material_name as \"materialName\",quantity,unit,project,"
                 "company_id as \"companyId\","
                 "project_id as \"projectId\","
                 "COALESCE(delivery_address,'') as \"deliveryAddress\","
                 "COALESCE(to_jsonb(supply_requests)->>'delivery_warehouse_target', CASE WHEN project='Основной склад' THEN 'main' ELSE 'object' END) as \"deliveryWarehouseTarget\","
                 "COALESCE(work_package,'') as \"workPackage\","
                 "created_by as \"createdBy\",date,status,notes,"
                 "selected_suppliers as \"selectedSuppliers\","
                 "requested_by_role as \"requestedByRole\","
                 "requested_by_id as \"requestedById\","
                 "urgency,category,"
                 "prorab_id as \"prorabId\",prorab_name as \"prorabName\","
                 "prorab_confirmed_at as \"prorabConfirmedAt\","
                 "director_id as \"directorId\",director_name as \"directorName\","
                 "director_approved_at as \"directorApprovedAt\","
                 "reject_reason as \"rejectReason\","
                 "items_json as \"itemsJson\","
                 # The legacy timestamp defaults to NOW() in the database session zone.
                 "created_at::timestamptz as \"createdAt\" "
                 "FROM supply_requests")

try:
    from backend.features.supply_requests.estimate_control import (
        _apply_material_alias_to_invoice_item,
        _attach_supply_estimate_control,
        _canonicalize_invoice_items_from_estimate_control,
        _copy_approved_supply_request_control,
        _create_supplier_offer_requests,
        _enforce_supply_estimate_control,
        _ensure_supplier_offer_events_table,
        _ensure_supply_runtime_columns,
        _find_supply_request_recipient,
        _log_supplier_offer_event,
        _material_control_key_resolved,
        _material_units_compatible,
        _normalize_supplier_ids,
        _normalize_supply_request_items,
        _refresh_open_supply_controls_after_estimate_change,
        _refresh_open_supply_controls_for_estimate,
        _require_supplier_offer_visibility,
        _resolve_material_alias,
        _resolve_supply_request_package,
        _sanitize_estimate_control_money,
        _supplier_offer_event_payload,
        _supply_item_quantity,
        _supply_linked_work_estimate_control,
        _supply_material_estimate_control,
        _supply_project_has_active_reviewer,
        _supply_response_for_role,
        _supply_work_package,
        bind_main_dependencies as _bind_supply_estimate_control,
    )
except ModuleNotFoundError:
    from features.supply_requests.estimate_control import (
        _apply_material_alias_to_invoice_item,
        _attach_supply_estimate_control,
        _canonicalize_invoice_items_from_estimate_control,
        _copy_approved_supply_request_control,
        _create_supplier_offer_requests,
        _enforce_supply_estimate_control,
        _ensure_supplier_offer_events_table,
        _ensure_supply_runtime_columns,
        _find_supply_request_recipient,
        _log_supplier_offer_event,
        _material_control_key_resolved,
        _material_units_compatible,
        _normalize_supplier_ids,
        _normalize_supply_request_items,
        _refresh_open_supply_controls_after_estimate_change,
        _refresh_open_supply_controls_for_estimate,
        _require_supplier_offer_visibility,
        _resolve_material_alias,
        _resolve_supply_request_package,
        _sanitize_estimate_control_money,
        _supplier_offer_event_payload,
        _supply_item_quantity,
        _supply_linked_work_estimate_control,
        _supply_material_estimate_control,
        _supply_project_has_active_reviewer,
        _supply_response_for_role,
        _supply_work_package,
        bind_main_dependencies as _bind_supply_estimate_control,
    )


def _supply_estimate_control_main_function(name):
    def call(*args, **kwargs):
        return globals()[name](*args, **kwargs)
    return call


_bind_supply_estimate_control(
    WORKER_EXECUTION_ROLES=WORKER_EXECUTION_ROLES,
    _cursor_rows_as_dicts=_supply_estimate_control_main_function("_cursor_rows_as_dicts"),
    _ensure_supply_request_recipients_table=_supply_estimate_control_main_function("_ensure_supply_request_recipients_table"),
    _estimate_import_line_total_backend=_supply_estimate_control_main_function("_estimate_import_line_total_backend"),
    _estimate_imported_quantity=_supply_estimate_control_main_function("_estimate_imported_quantity"),
    _estimate_item_key_candidates=_supply_estimate_control_main_function("_estimate_item_key_candidates"),
    _estimate_item_sum_backend=_supply_estimate_control_main_function("_estimate_item_sum_backend"),
    _estimate_item_type_backend=_supply_estimate_control_main_function("_estimate_item_type_backend"),
    _estimate_material_plan_issue_backend=_supply_estimate_control_main_function("_estimate_material_plan_issue_backend"),
    _estimate_material_sum_backend=_supply_estimate_control_main_function("_estimate_material_sum_backend"),
    _estimate_sections=_supply_estimate_control_main_function("_estimate_sections"),
    _float_or_zero=_supply_estimate_control_main_function("_float_or_zero"),
    _is_invoice_consumable_material=_supply_estimate_control_main_function("_is_invoice_consumable_material"),
    _json_list_or_empty=_supply_estimate_control_main_function("_json_list_or_empty"),
    _material_control_key=_supply_estimate_control_main_function("_material_control_key"),
    _material_match_tokens=_supply_estimate_control_main_function("_material_match_tokens"),
    _material_name_match_score=_supply_estimate_control_main_function("_material_name_match_score"),
    _norm_base_unit=_supply_estimate_control_main_function("_norm_base_unit"),
    _norm_key_text=_supply_estimate_control_main_function("_norm_key_text"),
    _payment_ledger_available=_supply_estimate_control_main_function("_payment_ledger_available"),
    _positive_int_or_none=_supply_estimate_control_main_function("_positive_int_or_none"),
    _require_unmanaged_payment_document=_supply_estimate_control_main_function("_require_unmanaged_payment_document"),
    _row_get=_supply_estimate_control_main_function("_row_get"),
    current_supplier_access_ids=_supply_estimate_control_main_function("current_supplier_access_ids"),
    get_db=_supply_estimate_control_main_function("get_db"),
    has_package_access=_supply_estimate_control_main_function("has_package_access"),
    sanitize_supplier_request_response=_supply_estimate_control_main_function("sanitize_supplier_request_response"),
    supplier_offer_targets_for_groups=_supply_estimate_control_main_function("supplier_offer_targets_for_groups"),
    supplier_offer_visibility_filter=_supply_estimate_control_main_function("supplier_offer_visibility_filter"),
    supplier_recipient_identity_filter=_supply_estimate_control_main_function("supplier_recipient_identity_filter"),
)


try:
    from backend.features.estimate_row_transfer.supply_projection import (
        attach_supply_allocation_projection,
    )
except ModuleNotFoundError:
    from features.estimate_row_transfer.supply_projection import (
        attach_supply_allocation_projection,
    )




try:
    from backend.features.material_matching.names import (
        _MATERIAL_MATCH_STOPWORDS,
        _is_invoice_consumable_material,
        _material_family_match_score,
        _material_family_tags,
        _material_match_tokens,
        _material_name_match_score,
    )
except ModuleNotFoundError:
    from features.material_matching.names import (
        _MATERIAL_MATCH_STOPWORDS,
        _is_invoice_consumable_material,
        _material_family_match_score,
        _material_family_tags,
        _material_match_tokens,
        _material_name_match_score,
    )


try:
    from backend.features.supply_requests.routes import (
        register_supply_request_read_module,
        register_supply_request_stock_module,
        register_supply_request_write_module,
    )
except ModuleNotFoundError:
    from features.supply_requests.routes import (
        register_supply_request_read_module,
        register_supply_request_stock_module,
        register_supply_request_write_module,
    )

register_supply_request_read_module(app, {
    'CLIENT_ACCOUNT_ROLES': CLIENT_ACCOUNT_ROLES,
    'PLATFORM_STAFF_ROLES': PLATFORM_STAFF_ROLES,
    'SUPPLIER_REQUEST_VISIBILITY_SQL': SUPPLIER_REQUEST_VISIBILITY_SQL,
    'SUPPLY_INTERNAL_ROLES': SUPPLY_INTERNAL_ROLES,
    'SUPPLY_SELECT': SUPPLY_SELECT,
    'WORKER_EXECUTION_ROLES': WORKER_EXECUTION_ROLES,
    'YANDEX_API_KEY': YANDEX_API_KEY,
    'YANDEX_FOLDER_ID': YANDEX_FOLDER_ID,
    '_ensure_supply_request_recipients_table': lambda *args, **kwargs: _ensure_supply_request_recipients_table(*args, **kwargs),
    '_normalize_supplier_ids': lambda *args, **kwargs: _normalize_supplier_ids(*args, **kwargs),
    '_resolve_work_company_context': lambda *args, **kwargs: _resolve_work_company_context(*args, **kwargs),
    '_row_get': lambda *args, **kwargs: _row_get(*args, **kwargs),
    '_supplier_visibility_for_scope': lambda *args, **kwargs: _supplier_visibility_for_scope(*args, **kwargs),
    '_supply_response_for_role': lambda *args, **kwargs: _supply_response_for_role(*args, **kwargs),
    'assert_rows_company_scope': lambda *args, **kwargs: assert_rows_company_scope(*args, **kwargs),
    'attach_recipient_delivery_diagnostics': lambda *args, **kwargs: attach_recipient_delivery_diagnostics(*args, **kwargs),
    'attach_requester_identity': lambda *args, **kwargs: attach_requester_identity(*args, **kwargs),
    'attach_supply_allocation_projection': lambda *args, **kwargs: attach_supply_allocation_projection(*args, **kwargs),
    'authorize_procurement_document': lambda *args, **kwargs: authorize_procurement_document(*args, **kwargs),
    'can_see_all_company_data': lambda *args, **kwargs: can_see_all_company_data(*args, **kwargs),
    'company_id_scope_filter': lambda *args, **kwargs: company_id_scope_filter(*args, **kwargs),
    'current_supplier_access_ids': lambda *args, **kwargs: current_supplier_access_ids(*args, **kwargs),
    'generate_supply_kp_comparison': lambda *args, **kwargs: generate_supply_kp_comparison(*args, **kwargs),
    'get_current_user': get_current_user,
    'get_db': lambda *args, **kwargs: get_db(*args, **kwargs),
    'has_package_access': lambda *args, **kwargs: has_package_access(*args, **kwargs),
    'limit_offset_sql': lambda *args, **kwargs: limit_offset_sql(*args, **kwargs),
    'package_access_filter': lambda *args, **kwargs: package_access_filter(*args, **kwargs),
    'procurement_read_cursor': lambda *args, **kwargs: procurement_read_cursor(*args, **kwargs),
    'require_project_or_warehouse_access': lambda *args, **kwargs: require_project_or_warehouse_access(*args, **kwargs),
    'resolve_resource_company_actor': lambda *args, **kwargs: resolve_resource_company_actor(*args, **kwargs),
    'scoped_project_filter': lambda *args, **kwargs: scoped_project_filter(*args, **kwargs),
    'supplier_offer_targets_for_groups': lambda *args, **kwargs: supplier_offer_targets_for_groups(*args, **kwargs),
    'supplier_offer_visibility_filter': lambda *args, **kwargs: supplier_offer_visibility_filter(*args, **kwargs),
    'supplier_request_visibility_params': lambda *args, **kwargs: supplier_request_visibility_params(*args, **kwargs),
    'user_project_names': lambda *args, **kwargs: user_project_names(*args, **kwargs),
})
register_supply_request_stock_module(app, {
    'SUPPLY_ROLES': SUPPLY_ROLES,
    'WORKER_EXECUTION_ROLES': WORKER_EXECUTION_ROLES,
    '_float_or_zero': lambda *args, **kwargs: _float_or_zero(*args, **kwargs),
    '_json_list_or_empty': lambda *args, **kwargs: _json_list_or_empty(*args, **kwargs),
    '_resolve_work_company_context': lambda *args, **kwargs: _resolve_work_company_context(*args, **kwargs),
    '_supply_work_package': lambda *args, **kwargs: _supply_work_package(*args, **kwargs),
    'company_id_scope_filter': lambda *args, **kwargs: company_id_scope_filter(*args, **kwargs),
    'get_current_user': get_current_user,
    'get_db': lambda *args, **kwargs: get_db(*args, **kwargs),
    'has_package_access': lambda *args, **kwargs: has_package_access(*args, **kwargs),
    'require_project_access': lambda *args, **kwargs: require_project_access(*args, **kwargs),
    'require_roles': require_roles,
})
register_supply_request_write_module(app, {
    'CLIENT_ACCOUNT_ROLES': CLIENT_ACCOUNT_ROLES,
    'EMAIL_QUEUED': EMAIL_QUEUED,
    'LEADERSHIP_ROLES': LEADERSHIP_ROLES,
    'MaterialControlLineageError': MaterialControlLineageError,
    'PLATFORM_STAFF_ROLES': PLATFORM_STAFF_ROLES,
    'RfqRequesterSnapshotError': RfqRequesterSnapshotError,
    'SUPPLY_INTERNAL_ROLES': SUPPLY_INTERNAL_ROLES,
    'SUPPLY_ROLES': SUPPLY_ROLES,
    'SUPPLY_SELECT': SUPPLY_SELECT,
    'SupplyProjectIdentityError': SupplyProjectIdentityError,
    'SupplyRequestModel': SupplyRequestModel,
    'SupplyRequestWorkflowViolation': SupplyRequestWorkflowViolation,
    'WORKER_EXECUTION_ROLES': WORKER_EXECUTION_ROLES,
    '_attach_supply_estimate_control': lambda *args, **kwargs: _attach_supply_estimate_control(*args, **kwargs),
    '_create_supplier_offer_requests': lambda *args, **kwargs: _create_supplier_offer_requests(*args, **kwargs),
    '_dispatch_supply_recipient_email': lambda *args, **kwargs: _dispatch_supply_recipient_email(*args, **kwargs),
    '_enforce_supply_estimate_control': lambda *args, **kwargs: _enforce_supply_estimate_control(*args, **kwargs),
    '_ensure_supply_notification_messenger_tables': lambda *args, **kwargs: _ensure_supply_notification_messenger_tables(*args, **kwargs),
    '_ensure_supply_request_recipients_table': lambda *args, **kwargs: _ensure_supply_request_recipients_table(*args, **kwargs),
    '_ensure_supply_runtime_columns': lambda *args, **kwargs: _ensure_supply_runtime_columns(*args, **kwargs),
    '_estimate_imported_quantity': lambda *args, **kwargs: _estimate_imported_quantity(*args, **kwargs),
    '_estimate_item_type_backend': lambda *args, **kwargs: _estimate_item_type_backend(*args, **kwargs),
    '_estimate_material_plan_issue_backend': lambda *args, **kwargs: _estimate_material_plan_issue_backend(*args, **kwargs),
    '_estimate_sections': lambda *args, **kwargs: _estimate_sections(*args, **kwargs),
    '_json_list_or_empty': lambda *args, **kwargs: _json_list_or_empty(*args, **kwargs),
    '_norm_base_unit': lambda *args, **kwargs: _norm_base_unit(*args, **kwargs),
    '_normalize_supplier_ids': lambda *args, **kwargs: _normalize_supplier_ids(*args, **kwargs),
    '_normalize_supply_request_items': lambda *args, **kwargs: _normalize_supply_request_items(*args, **kwargs),
    '_payment_ledger_available': lambda *args, **kwargs: _payment_ledger_available(*args, **kwargs),
    '_positive_int_or_none': lambda *args, **kwargs: _positive_int_or_none(*args, **kwargs),
    '_project_company_id': lambda *args, **kwargs: _project_company_id(*args, **kwargs),
    '_resolve_supply_request_package': lambda *args, **kwargs: _resolve_supply_request_package(*args, **kwargs),
    '_resolve_work_company_context': lambda *args, **kwargs: _resolve_work_company_context(*args, **kwargs),
    '_row_get': lambda *args, **kwargs: _row_get(*args, **kwargs),
    '_should_skip_supplier_notification_email': lambda *args, **kwargs: _should_skip_supplier_notification_email(*args, **kwargs),
    '_smtp_configured': lambda *args, **kwargs: _smtp_configured(*args, **kwargs),
    '_sql_norm_unit': lambda *args, **kwargs: _sql_norm_unit(*args, **kwargs),
    '_supplier_visibility_for_scope': lambda *args, **kwargs: _supplier_visibility_for_scope(*args, **kwargs),
    '_supply_project_has_active_reviewer': lambda *args, **kwargs: _supply_project_has_active_reviewer(*args, **kwargs),
    '_supply_request_notification_context': lambda *args, **kwargs: _supply_request_notification_context(*args, **kwargs),
    '_supply_request_notification_text': lambda *args, **kwargs: _supply_request_notification_text(*args, **kwargs),
    '_supply_response_for_role': lambda *args, **kwargs: _supply_response_for_role(*args, **kwargs),
    '_supply_work_package': lambda *args, **kwargs: _supply_work_package(*args, **kwargs),
    'assert_rows_company_scope': lambda *args, **kwargs: assert_rows_company_scope(*args, **kwargs),
    'explicit_supplier_targets': lambda *args, **kwargs: explicit_supplier_targets(*args, **kwargs),
    'freeze_rfq_requester_snapshot': lambda *args, **kwargs: freeze_rfq_requester_snapshot(*args, **kwargs),
    'get_current_user': get_current_user,
    'get_db': lambda *args, **kwargs: get_db(*args, **kwargs),
    'has_package_access': lambda *args, **kwargs: has_package_access(*args, **kwargs),
    'load_material_control_estimates': lambda *args, **kwargs: load_material_control_estimates(*args, **kwargs),
    'log_audit': lambda *args, **kwargs: log_audit(*args, **kwargs),
    'material_control_estimate_ids': lambda *args, **kwargs: material_control_estimate_ids(*args, **kwargs),
    'material_control_lineage_conflicts': lambda *args, **kwargs: material_control_lineage_conflicts(*args, **kwargs),
    'material_control_lineage_keys': lambda *args, **kwargs: material_control_lineage_keys(*args, **kwargs),
    'material_control_request_intent': lambda *args, **kwargs: material_control_request_intent(*args, **kwargs),
    'prepare_email_status': lambda *args, **kwargs: prepare_email_status(*args, **kwargs),
    'require_project_access': lambda *args, **kwargs: require_project_access(*args, **kwargs),
    'require_project_or_warehouse_access': lambda *args, **kwargs: require_project_or_warehouse_access(*args, **kwargs),
    'require_roles': require_roles,
    'resolve_material_control_project': lambda *args, **kwargs: resolve_material_control_project(*args, **kwargs),
    'resolve_resource_company_actor': lambda *args, **kwargs: resolve_resource_company_actor(*args, **kwargs),
    'resolve_supply_outbox_owner': lambda *args, **kwargs: resolve_supply_outbox_owner(*args, **kwargs),
    'resolve_supply_project': lambda *args, **kwargs: resolve_supply_project(*args, **kwargs),
    'response_deadline': lambda *args, **kwargs: response_deadline(*args, **kwargs),
    'supplier_group_scope_ids': lambda *args, **kwargs: supplier_group_scope_ids(*args, **kwargs),
    'supplier_offer_targets_for_groups': lambda *args, **kwargs: supplier_offer_targets_for_groups(*args, **kwargs),
    'validate_material_control_request_lineage': lambda *args, **kwargs: validate_material_control_request_lineage(*args, **kwargs),
    'validate_rfq_dispatch_request': lambda *args, **kwargs: validate_rfq_dispatch_request(*args, **kwargs),
    'validate_rfq_dispatch_role': lambda *args, **kwargs: validate_rfq_dispatch_role(*args, **kwargs),
    'validate_supply_request_transition': lambda *args, **kwargs: validate_supply_request_transition(*args, **kwargs),
})
try:
    from backend.features.supply_requests.routes import (
        compare_kp_for_request,
        create_supply_request,
        delete_supply_request,
        get_supply_request_recipients,
        get_supply_requests,
        request_kp_from_suppliers,
        retry_supply_recipient_email,
        suggest_suppliers_for_request,
        supply_request_stock_check,
        update_supply_request,
    )
except ModuleNotFoundError:
    from features.supply_requests.routes import (
        compare_kp_for_request,
        create_supply_request,
        delete_supply_request,
        get_supply_request_recipients,
        get_supply_requests,
        request_kp_from_suppliers,
        retry_supply_recipient_email,
        suggest_suppliers_for_request,
        supply_request_stock_check,
        update_supply_request,
    )


OFFERS_SELECT = ("SELECT id, request_id as \"requestId\", supplier_id as \"supplierId\","
                 "company_id as \"companyId\","
                 "price_per_unit as \"pricePerUnit\", total_price as \"totalPrice\","
                 "delivery_days as \"deliveryDays\", notes, status,"
                 "delivery_status as \"deliveryStatus\","
                 "payment_terms as \"paymentTerms\", vat_included as \"vatIncluded\","
                 "pdf_url as \"pdfUrl\", valid_until as \"validUntil\","
                 "supplier_message as \"supplierMessage\","
                 "requested_at::timestamptz as \"requestedAt\", responded_at as \"respondedAt\","
                 "response_due_at as \"responseDueAt\", "
                 "ai_recommended as \"aiRecommended\","
                 "items_kp_json as \"itemsKpJson\", "
                 "party_snapshot_json as \"partySnapshot\", "
                 "to_jsonb(supplier_offers)->>'requested_items_json' as \"requestedItemsJson\", "
                 "to_jsonb(supplier_offers)->>'awarded_items_json' as \"awardedItemsJson\" "
                 "FROM supplier_offers")



try:
    from backend.features.warehouse_invoices.records import (
        _invoice_number_value,
        _invoice_vat_rate,
        _normalize_invoice_totals_payload,
        _warehouse_invoice_item_signature,
        _warehouse_invoice_items_signature,
        _find_existing_warehouse_invoice_duplicate,
        _find_existing_supplier_invoice_duplicate,
        _supplier_invoice_duplicate_score,
        _supplier_invoice_duplicate_summary,
        _supplier_invoice_duplicate_group_safety,
        _pick_supplier_invoice_canonical,
        WAREHOUSE_INVOICE_ACCOUNTING_STATUSES,
        _ensure_warehouse_invoice_accounting_columns,
        _ensure_invoice_document_link_columns,
        _find_supplier_invoice_for_supply,
        _supplier_invoice_template_key,
        _supplier_invoice_template_json,
        _supplier_invoice_template_row,
        _scan_invoice_supplier_name,
        _find_supplier_invoice_template,
        _create_warehouse_invoice_record,
        _sync_supplier_invoice_from_warehouse,
        _sync_supplier_invoice_from_warehouse_in_transaction,
        _lock_warehouse_sync_candidate,
        bind_main_dependencies as _bind_warehouse_invoice_records,
    )
except ModuleNotFoundError:
    from features.warehouse_invoices.records import (
        _invoice_number_value,
        _invoice_vat_rate,
        _normalize_invoice_totals_payload,
        _warehouse_invoice_item_signature,
        _warehouse_invoice_items_signature,
        _find_existing_warehouse_invoice_duplicate,
        _find_existing_supplier_invoice_duplicate,
        _supplier_invoice_duplicate_score,
        _supplier_invoice_duplicate_summary,
        _supplier_invoice_duplicate_group_safety,
        _pick_supplier_invoice_canonical,
        WAREHOUSE_INVOICE_ACCOUNTING_STATUSES,
        _ensure_warehouse_invoice_accounting_columns,
        _ensure_invoice_document_link_columns,
        _find_supplier_invoice_for_supply,
        _supplier_invoice_template_key,
        _supplier_invoice_template_json,
        _supplier_invoice_template_row,
        _scan_invoice_supplier_name,
        _find_supplier_invoice_template,
        _create_warehouse_invoice_record,
        _sync_supplier_invoice_from_warehouse,
        _sync_supplier_invoice_from_warehouse_in_transaction,
        _lock_warehouse_sync_candidate,
        bind_main_dependencies as _bind_warehouse_invoice_records,
    )


def _warehouse_invoice_records_main_function(name):
    def call(*args, **kwargs):
        return globals()[name](*args, **kwargs)
    return call


_bind_warehouse_invoice_records(
    FINANCE_ROLES=FINANCE_ROLES,
    MAIN_WAREHOUSE_WRITE_ROLES=MAIN_WAREHOUSE_WRITE_ROLES,
    PACKAGE_LIMIT_ROLES=PACKAGE_LIMIT_ROLES,
    PHYSICAL_RECEIPT_ROLES=PHYSICAL_RECEIPT_ROLES,
    PROJECT_WAREHOUSE_INVOICE_OVERRIDE_ROLES=PROJECT_WAREHOUSE_INVOICE_OVERRIDE_ROLES,
    WAREHOUSE_ROLES=WAREHOUSE_ROLES,
    WarehouseReceiptPolicyError=WarehouseReceiptPolicyError,
    _apply_material_alias_to_invoice_item=_warehouse_invoice_records_main_function("_apply_material_alias_to_invoice_item"),
    _attach_supply_estimate_control=_warehouse_invoice_records_main_function("_attach_supply_estimate_control"),
    _canonicalize_invoice_items_from_estimate_control=_warehouse_invoice_records_main_function("_canonicalize_invoice_items_from_estimate_control"),
    _detect_cable_info=_warehouse_invoice_records_main_function("_detect_cable_info"),
    _enforce_supply_estimate_control=_warehouse_invoice_records_main_function("_enforce_supply_estimate_control"),
    _ensure_cable_journal_row=_warehouse_invoice_records_main_function("_ensure_cable_journal_row"),
    _ensure_invoice_document_link_columns=_warehouse_invoice_records_main_function("_ensure_invoice_document_link_columns"),
    _ensure_material_inspection_row=_warehouse_invoice_records_main_function("_ensure_material_inspection_row"),
    _ensure_warehouse_invoice_accounting_columns=_warehouse_invoice_records_main_function("_ensure_warehouse_invoice_accounting_columns"),
    _find_supplier_invoice_for_supply=_warehouse_invoice_records_main_function("_find_supplier_invoice_for_supply"),
    _float_or_zero=_warehouse_invoice_records_main_function("_float_or_zero"),
    _journal_item_key=_warehouse_invoice_records_main_function("_journal_item_key"),
    _json_list_or_empty=_warehouse_invoice_records_main_function("_json_list_or_empty"),
    _lock_legacy_supply_writer=_warehouse_invoice_records_main_function("_lock_legacy_supply_writer"),
    _lock_payment_document_writer=_warehouse_invoice_records_main_function("_lock_payment_document_writer"),
    _norm_base_unit=_warehouse_invoice_records_main_function("_norm_base_unit"),
    _norm_key_text=_warehouse_invoice_records_main_function("_norm_key_text"),
    _normalize_supplier_name_key=_warehouse_invoice_records_main_function("_normalize_supplier_name_key"),
    _payment_ledger_available=_warehouse_invoice_records_main_function("_payment_ledger_available"),
    _positive_int_or_none=_warehouse_invoice_records_main_function("_positive_int_or_none"),
    _project_company_id=_warehouse_invoice_records_main_function("_project_company_id"),
    _receipt_workflow_deps=lambda: globals()["_receipt_workflow_deps"],
    _remember_supplier_alias=_warehouse_invoice_records_main_function("_remember_supplier_alias"),
    _require_unmanaged_payment_document=_warehouse_invoice_records_main_function("_require_unmanaged_payment_document"),
    _resolve_work_company_context=_warehouse_invoice_records_main_function("_resolve_work_company_context"),
    _row_get=_warehouse_invoice_records_main_function("_row_get"),
    _run_project_ai_control_safely=_warehouse_invoice_records_main_function("_run_project_ai_control_safely"),
    _sql_norm_unit=_warehouse_invoice_records_main_function("_sql_norm_unit"),
    _supplier_backfill_review_state=_warehouse_invoice_records_main_function("_supplier_backfill_review_state"),
    _supplier_extract_requisites=_warehouse_invoice_records_main_function("_supplier_extract_requisites"),
    _supply_work_package=_warehouse_invoice_records_main_function("_supply_work_package"),
    build_internal_receipt_number=_warehouse_invoice_records_main_function("build_internal_receipt_number"),
    build_invoice_number_lookup_keys=_warehouse_invoice_records_main_function("build_invoice_number_lookup_keys"),
    build_supplier_invoice_lock_keys=_warehouse_invoice_records_main_function("build_supplier_invoice_lock_keys"),
    build_warehouse_invoice_lock_keys=_warehouse_invoice_records_main_function("build_warehouse_invoice_lock_keys"),
    effective_company_actors=_warehouse_invoice_records_main_function("effective_company_actors"),
    get_db=_warehouse_invoice_records_main_function("get_db"),
    has_legal_supplier_identity=_warehouse_invoice_records_main_function("has_legal_supplier_identity"),
    match_supplier_invoice_duplicate=_warehouse_invoice_records_main_function("match_supplier_invoice_duplicate"),
    match_warehouse_invoice_duplicate=_warehouse_invoice_records_main_function("match_warehouse_invoice_duplicate"),
    normalize_invoice_date=_warehouse_invoice_records_main_function("normalize_invoice_date"),
    require_project_or_warehouse_access=_warehouse_invoice_records_main_function("require_project_or_warehouse_access"),
    resolve_warehouse_receipt_policy=_warehouse_invoice_records_main_function("resolve_warehouse_receipt_policy"),
    supplier_related_ids=_warehouse_invoice_records_main_function("supplier_related_ids"),
    user_package_names=_warehouse_invoice_records_main_function("user_package_names"),
    warehouse_invoice_accounting_required=_warehouse_invoice_records_main_function("warehouse_invoice_accounting_required"),
)

def _json_list_or_empty(value):
    import json as _json
    if isinstance(value, list):
        return value
    if isinstance(value, dict):
        return [value]
    if isinstance(value, (bytes, bytearray)):
        value = value.decode("utf-8", "replace")
    if not value:
        return []
    try:
        parsed = _json.loads(value)
    except Exception:
        return []
    if isinstance(parsed, list):
        return parsed
    if isinstance(parsed, dict):
        return [parsed]
    return []

try:
    from backend.features.supplier_payments.guards import (
        ledger_available as _payment_ledger_available,
        lock_document_writer as _lock_payment_document_writer,
        lock_legacy_supply_writer as _lock_legacy_supply_writer,
        require_unmanaged_document as _require_unmanaged_payment_document,
    )
except ModuleNotFoundError:
    from features.supplier_payments.guards import (
        ledger_available as _payment_ledger_available,
        lock_document_writer as _lock_payment_document_writer,
        lock_legacy_supply_writer as _lock_legacy_supply_writer,
        require_unmanaged_document as _require_unmanaged_payment_document,
    )

try:
    from backend.features.quality_journals.records import (
        _add_project_material,
        _backfill_cable_journal,
        _backfill_material_inspection_journal,
        _create_delivery_quality_records,
        _create_supply_delivery_history,
        _detect_cable_info,
        _ensure_cable_journal_row,
        _ensure_journal_source_columns,
        _ensure_material_inspection_row,
        _ensure_supply_delivery_invoice,
        _ensure_supply_delivery_invoice_prepared,
        _fulfilment_visibility,
        _guard_delivery_accounting_write,
        _journal_item_key,
        _prepare_legacy_delivery_invoice_columns,
        _receipt_date_value,
        _receive_supply_delivery_record,
        _update_supply_flow_status_after_delivery,
        bind_main_dependencies as _bind_quality_journal_records,
    )
except ModuleNotFoundError:
    from features.quality_journals.records import (
        _add_project_material,
        _backfill_cable_journal,
        _backfill_material_inspection_journal,
        _create_delivery_quality_records,
        _create_supply_delivery_history,
        _detect_cable_info,
        _ensure_cable_journal_row,
        _ensure_journal_source_columns,
        _ensure_material_inspection_row,
        _ensure_supply_delivery_invoice,
        _ensure_supply_delivery_invoice_prepared,
        _fulfilment_visibility,
        _guard_delivery_accounting_write,
        _journal_item_key,
        _prepare_legacy_delivery_invoice_columns,
        _receipt_date_value,
        _receive_supply_delivery_record,
        _update_supply_flow_status_after_delivery,
        bind_main_dependencies as _bind_quality_journal_records,
    )

def _quality_journal_records_main_function(name):
    def call(*args, **kwargs):
        return globals()[name](*args, **kwargs)
    return call



DELIVERY_SELECT = """
    SELECT d.id, d.offer_id as "offerId", d.company_id as "companyId", d.request_id as "requestId",
           d.supplier_id as "supplierId", d.supplier_name as "supplierName",
           d.project, COALESCE(d.work_package,'') as "workPackage",
           COALESCE(to_jsonb(d)->>'delivery_warehouse_target', CASE WHEN d.project='Основной склад' THEN 'main' ELSE 'object' END) as "deliveryWarehouseTarget",
           d.material_name as "materialName",
           d.planned_quantity as "plannedQuantity",
           d.shipped_quantity as "shippedQuantity",
           d.received_quantity as "receivedQuantity",
           d.unit, d.price_per_unit as "pricePerUnit",
           d.total_price as "totalPrice", d.status,
           d.waybill_number as "waybillNumber",
           d.waybill_date as "waybillDate",
           d.vehicle_number as "vehicleNumber",
           d.driver_name as "driverName",
           d.document_url as "documentUrl", d.photo_url as "photoUrl",
           to_jsonb(d)->'receipt_original_urls' as "receiptOriginalUrls",
           d.shipped_at as "shippedAt", d.received_at as "receivedAt",
           d.received_by as "receivedBy",
           d.quality_status as "qualityStatus",
           d.quality_notes as "qualityNotes",
           d.shortage_quantity as "shortageQuantity",
           d.ai_check_result as "aiCheckResult",
           d.claim_id as "claimId", d.created_at as "createdAt"
    FROM supply_deliveries d
"""


_bind_quality_journal_records(
    CLIENT_ACCOUNT_ROLES=CLIENT_ACCOUNT_ROLES,
    DELIVERY_SELECT=DELIVERY_SELECT,
    PACKAGE_LIMIT_ROLES=PACKAGE_LIMIT_ROLES,
    PHYSICAL_RECEIPT_ROLES=PHYSICAL_RECEIPT_ROLES,
    PLATFORM_STAFF_ROLES=PLATFORM_STAFF_ROLES,
    WORKER_EXECUTION_ROLES=WORKER_EXECUTION_ROLES,
    _attach_supply_estimate_control=_quality_journal_records_main_function("_attach_supply_estimate_control"),
    _company_id_for_project_or_user=_quality_journal_records_main_function("_company_id_for_project_or_user"),
    _create_supply_delivery_history=_quality_journal_records_main_function("_create_supply_delivery_history"),
    _cursor_rows_as_dicts=_quality_journal_records_main_function("_cursor_rows_as_dicts"),
    _enforce_supply_estimate_control=_quality_journal_records_main_function("_enforce_supply_estimate_control"),
    _ensure_invoice_document_link_columns=_quality_journal_records_main_function("_ensure_invoice_document_link_columns"),
    _ensure_journal_source_columns=_quality_journal_records_main_function("_ensure_journal_source_columns"),
    _ensure_supply_runtime_columns=_quality_journal_records_main_function("_ensure_supply_runtime_columns"),
    _ensure_supply_delivery_invoice_prepared=_quality_journal_records_main_function("_ensure_supply_delivery_invoice_prepared"),
    _ensure_warehouse_invoice_accounting_columns=_quality_journal_records_main_function("_ensure_warehouse_invoice_accounting_columns"),
    _find_supplier_invoice_for_supply=_quality_journal_records_main_function("_find_supplier_invoice_for_supply"),
    _float_or_zero=_quality_journal_records_main_function("_float_or_zero"),
    _json_list_or_empty=_quality_journal_records_main_function("_json_list_or_empty"),
    _lock_payment_document_writer=_quality_journal_records_main_function("_lock_payment_document_writer"),
    _norm_base_unit=_quality_journal_records_main_function("_norm_base_unit"),
    _norm_key_text=_quality_journal_records_main_function("_norm_key_text"),
    _payment_ledger_available=_quality_journal_records_main_function("_payment_ledger_available"),
    _positive_int_or_none=_quality_journal_records_main_function("_positive_int_or_none"),
    _require_unmanaged_payment_document=_quality_journal_records_main_function("_require_unmanaged_payment_document"),
    _resolve_work_company_context=_quality_journal_records_main_function("_resolve_work_company_context"),
    _row_get=_quality_journal_records_main_function("_row_get"),
    _run_project_ai_control_safely=_quality_journal_records_main_function("_run_project_ai_control_safely"),
    _sql_norm_unit=_quality_journal_records_main_function("_sql_norm_unit"),
    _supply_work_package=_quality_journal_records_main_function("_supply_work_package"),
    can_see_all_company_data=_quality_journal_records_main_function("can_see_all_company_data"),
    effective_company_actors=_quality_journal_records_main_function("effective_company_actors"),
    get_db=_quality_journal_records_main_function("get_db"),
    has_package_access=_quality_journal_records_main_function("has_package_access"),
    package_access_filter=_quality_journal_records_main_function("package_access_filter"),
    require_project_or_warehouse_access=_quality_journal_records_main_function("require_project_or_warehouse_access"),
    resolve_resource_company_actor=_quality_journal_records_main_function("resolve_resource_company_actor"),
    scoped_project_filter=_quality_journal_records_main_function("scoped_project_filter"),
)



try:
    from backend.features.supply_deliveries.routes import register_supply_deliveries_module
except ModuleNotFoundError:
    from features.supply_deliveries.routes import register_supply_deliveries_module

register_supply_deliveries_module(app, {
    "CLIENT_ACCOUNT_ROLES": CLIENT_ACCOUNT_ROLES,
    "DELIVERY_SELECT": DELIVERY_SELECT,
    "PLATFORM_STAFF_ROLES": PLATFORM_STAFF_ROLES,
    "WAREHOUSE_ROLES": WAREHOUSE_ROLES,
    "YANDEX_API_KEY": YANDEX_API_KEY,
    "YANDEX_FOLDER_ID": YANDEX_FOLDER_ID,
    "_ensure_supply_runtime_columns": _ensure_supply_runtime_columns,
    "_float_or_zero": _float_or_zero,
    "_fulfilment_visibility": _fulfilment_visibility,
    "authorize_procurement_document": lambda *args, **kwargs: authorize_procurement_document(*args, **kwargs),
    "current_supplier_access_ids": current_supplier_access_ids,
    "generate_supply_delivery_check": lambda *args, **kwargs: generate_supply_delivery_check(*args, **kwargs),
    "get_current_user": get_current_user,
    "get_db": get_db,
    "has_package_access": has_package_access,
    "limit_offset_sql": limit_offset_sql,
    "require_project_or_warehouse_access": require_project_or_warehouse_access,
    "resolve_resource_company_actor": resolve_resource_company_actor,
    "receive_delivery": _receive_supply_delivery_record,
})

try:
    from backend.features.supply_claim_cases.routes import register_supply_claim_cases_module
except ModuleNotFoundError:
    from features.supply_claim_cases.routes import register_supply_claim_cases_module

register_supply_claim_cases_module(app, {
    "update_supply_status": _update_supply_flow_status_after_delivery,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "current_supplier_ids": current_supplier_access_ids,
    "fulfilment_visibility": _fulfilment_visibility,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
})

try:
    from backend.features.supply_history.routes import register_supply_history_module
except ModuleNotFoundError:
    from features.supply_history.routes import register_supply_history_module


register_supply_history_module(app, {
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "client_account_roles": CLIENT_ACCOUNT_ROLES,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "get_current_user_readonly": get_current_user_readonly,
    "require_roles": require_roles,
    "write_roles": ("директор", "зам_директора", "снабженец", "кладовщик"),
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
    "limit_offset_sql": limit_offset_sql,
    "ensure_supply_runtime_columns": _ensure_supply_runtime_columns,
    "can_see_all_company_data": can_see_all_company_data,
    "scoped_project_where": scoped_project_where,
    "current_supplier_ids": current_supplier_ids,
    "user_project_names": user_project_names,
    "package_access_filter": package_access_filter,
    "has_package_access": has_package_access,
    "require_project_or_warehouse_access": require_project_or_warehouse_access,
    "company_id_for_project_or_user": _company_id_for_project_or_user,
})

try:
    from backend.features.work_journal.routes import register_work_journal_read_module
except ModuleNotFoundError:
    from features.work_journal.routes import register_work_journal_read_module

register_work_journal_read_module(app, {
    "BRIGADE_FULL_VIEW_ROLES": BRIGADE_FULL_VIEW_ROLES,
    "PACKAGE_LIMIT_ROLES": PACKAGE_LIMIT_ROLES,
    "WORKER_EXECUTION_ROLES": WORKER_EXECUTION_ROLES,
    "_resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "get_current_user": get_current_user,
    "get_db": get_db,
    "limit_offset_sql": limit_offset_sql,
})

# Work-journal and material write-off helpers. Re-exported for existing callers.
# Call wrappers read this module's current function, including names defined later.
try:
    from backend.features.work_journal.helpers import (
        _parse_materials_used,
        _row_value,
        _stock_row_by_material_key,
        _require_unambiguous_legacy_material_person,
        _personal_material_quantity,
        _personal_material_balance,
        _apply_material_work_writeoff,
        _estimate_norm_materials_for_acceptance,
        _validate_requested_work_material_quantities,
        _work_material_items,
        _server_work_material_norm,
        _validate_work_material_norm_reasons,
        _force_work_material_package,
        _worker_execution_price_from_estimate,
        _worker_contract_item_for_work,
        _validate_contract_item_capacity,
        _sync_contract_item_done,
        _recalculate_contract_item_done_from_work_journal,
        _recalculate_estimate_item_done_from_work_journal,
        _work_material_key,
        _work_material_map,
        _scale_work_materials,
        _restore_material_work_writeoff,
        _apply_work_material_delta,
        _work_journal_duplicate,
        _project_has_rooms,
        _raise_work_journal_duplicate,
        _room_work_duplicate,
        _sync_room_work_from_journal,
        _work_journal_sync_row,
        _sync_hidden_work_act_from_journal,
        _mark_room_work_rejected,
        _lock_legacy_work_settlement,
        _lock_brigade_settlement_actor,
        _require_work_journal_stock_actor,
        _resolve_work_journal_mutation,
        HIDDEN_WORK_KEYWORDS,
        _detect_hidden_by_keywords,
        _confirmed_execution_total_for_act,
        _sync_daily_interim_act_group,
        _sync_daily_interim_act_from_work_journal,
        _LateAttr,
        bind_main_dependencies,
    )
except ModuleNotFoundError:
    from features.work_journal.helpers import (
        _parse_materials_used,
        _row_value,
        _stock_row_by_material_key,
        _require_unambiguous_legacy_material_person,
        _personal_material_quantity,
        _personal_material_balance,
        _apply_material_work_writeoff,
        _estimate_norm_materials_for_acceptance,
        _validate_requested_work_material_quantities,
        _work_material_items,
        _server_work_material_norm,
        _validate_work_material_norm_reasons,
        _force_work_material_package,
        _worker_execution_price_from_estimate,
        _worker_contract_item_for_work,
        _validate_contract_item_capacity,
        _sync_contract_item_done,
        _recalculate_contract_item_done_from_work_journal,
        _recalculate_estimate_item_done_from_work_journal,
        _work_material_key,
        _work_material_map,
        _scale_work_materials,
        _restore_material_work_writeoff,
        _apply_work_material_delta,
        _work_journal_duplicate,
        _project_has_rooms,
        _raise_work_journal_duplicate,
        _room_work_duplicate,
        _sync_room_work_from_journal,
        _work_journal_sync_row,
        _sync_hidden_work_act_from_journal,
        _mark_room_work_rejected,
        _lock_legacy_work_settlement,
        _lock_brigade_settlement_actor,
        _require_work_journal_stock_actor,
        _resolve_work_journal_mutation,
        HIDDEN_WORK_KEYWORDS,
        _detect_hidden_by_keywords,
        _confirmed_execution_total_for_act,
        _sync_daily_interim_act_group,
        _sync_daily_interim_act_from_work_journal,
        _LateAttr,
        bind_main_dependencies,
    )

def _work_journal_main_function(name):
    def call(*args, **kwargs):
        return globals()[name](*args, **kwargs)
    return call

def _work_journal_main_value(name):
    def getter():
        return globals()[name]
    return _LateAttr(getter)

bind_main_dependencies(
    BRIGADE_FULL_VIEW_ROLES=BRIGADE_FULL_VIEW_ROLES,
    DAILY_WORK_ACT_SOURCE_TYPE=DAILY_WORK_ACT_SOURCE_TYPE,
    INTERIM_ACT_LOCKED_STATUSES=INTERIM_ACT_LOCKED_STATUSES,
    WORKER_EXECUTION_ROLES=WORKER_EXECUTION_ROLES,
    _convert_norm_material_qty=_work_journal_main_function("_convert_norm_material_qty"),
    _estimate_item_key_candidates=_work_journal_main_function("_estimate_item_key_candidates"),
    _estimate_scaled_unit=_work_journal_main_function("_estimate_scaled_unit"),
    _float_or_zero=_work_journal_main_function("_float_or_zero"),
    _load_active_norm_rules=_work_journal_main_function("_load_active_norm_rules"),
    _material_control_key_resolved=_work_journal_main_function("_material_control_key_resolved"),
    _material_name_match_score=_work_journal_main_function("_material_name_match_score"),
    _material_units_compatible=_work_journal_main_function("_material_units_compatible"),
    _norm_base_unit=_work_journal_main_function("_norm_base_unit"),
    _norm_key_text=_work_journal_main_function("_norm_key_text"),
    _norm_rule_matches=_work_journal_main_function("_norm_rule_matches"),
    _positive_int_or_none=_work_journal_main_function("_positive_int_or_none"),
    _project_access_helpers=_work_journal_main_function("_project_access_helpers"),
    _resolve_brigade_contract_actor=_work_journal_main_function("_resolve_brigade_contract_actor"),
    _resolve_work_company_context=_work_journal_main_function("_resolve_work_company_context"),
    _round_norm_qty=_work_journal_main_function("_round_norm_qty"),
    _row_get=_work_journal_main_function("_row_get"),
    _safe_float=_work_journal_main_function("_safe_float"),
    _sql_norm_unit=_work_journal_main_function("_sql_norm_unit"),
    effective_company_actors=_work_journal_main_function("effective_company_actors"),
    has_package_access=_work_journal_main_function("has_package_access"),
    work_material_access=_work_journal_main_value("work_material_access"),
    work_material_runtime=_work_journal_main_value("work_material_runtime"),
)

try:
    from backend.features.work_material_accounting import runtime as work_material_runtime, service as work_material_service, access as work_material_access, settlement as work_settlement, settlement_guards as work_settlement_guards
except ModuleNotFoundError:
    from features.work_material_accounting import runtime as work_material_runtime, service as work_material_service, access as work_material_access, settlement as work_settlement, settlement_guards as work_settlement_guards

try:
    from backend.features.piecework.routes import register_piecework_module
except ModuleNotFoundError:
    from features.piecework.routes import register_piecework_module

register_piecework_module(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "company_id_scope_filter": company_id_scope_filter,
    "can_see_all_company_data": can_see_all_company_data,
    "user_project_names": user_project_names,
    "require_project_access": require_project_access,
    "require_work_journal_actor_access": require_work_journal_actor_access,
    "lock_legacy_work_settlement": _lock_legacy_work_settlement,
    "require_legacy_work": work_settlement_guards.require_legacy_work,
    "journal_write_roles": JOURNAL_WRITE_ROLES,
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
})

try:
    from backend.features.work_acceptance import records as work_acceptance_records
except ModuleNotFoundError:
    from features.work_acceptance import records as work_acceptance_records

try:
    from backend.features.work_journal.routes import register_work_journal_write_module
except ModuleNotFoundError:
    from features.work_journal.routes import register_work_journal_write_module

register_work_journal_write_module(app, {
    "BRIGADE_FULL_VIEW_ROLES": BRIGADE_FULL_VIEW_ROLES,
    "FINANCE_ROLES": FINANCE_ROLES,
    "HIDDEN_WORK_PHOTO_REQUIRED_DETAIL": HIDDEN_WORK_PHOTO_REQUIRED_DETAIL,
    "JOURNAL_REVIEW_ROLES": JOURNAL_REVIEW_ROLES,
    "JOURNAL_WRITE_ROLES": JOURNAL_WRITE_ROLES,
    "PACKAGE_LIMIT_ROLES": PACKAGE_LIMIT_ROLES,
    "WORKER_EXECUTION_ROLES": WORKER_EXECUTION_ROLES,
    "WorkJournalModel": WorkJournalModel,
    "YANDEX_API_KEY": YANDEX_API_KEY,
    "YANDEX_FOLDER_ID": YANDEX_FOLDER_ID,
    "_apply_material_work_writeoff": _apply_material_work_writeoff,
    "_apply_work_material_delta": _apply_work_material_delta,
    "_estimate_norm_materials_for_acceptance": _estimate_norm_materials_for_acceptance,
    "_float_or_zero": _float_or_zero,
    "_force_work_material_package": _force_work_material_package,
    "_load_estimate_work_item": _load_estimate_work_item,
    "_mark_room_work_rejected": _mark_room_work_rejected,
    "_material_control_key_resolved": _material_control_key_resolved,
    "_norm_base_unit": lambda value: _norm_base_unit(value),
    "_personal_material_balance": _personal_material_balance,
    "_positive_int_or_none": _positive_int_or_none,
    "_project_access_helpers": _project_access_helpers,
    "_project_has_rooms": _project_has_rooms,
    "_raise_work_journal_duplicate": _raise_work_journal_duplicate,
    "_recalculate_contract_item_done_from_work_journal": _recalculate_contract_item_done_from_work_journal,
    "_recalculate_estimate_item_done_from_work_journal": _recalculate_estimate_item_done_from_work_journal,
    "_require_work_journal_stock_actor": _require_work_journal_stock_actor,
    "_resolve_work_company_context": _resolve_work_company_context,
    "_resolve_work_journal_mutation": _resolve_work_journal_mutation,
    "_run_project_ai_control_safely": lambda *args, **kwargs: _run_project_ai_control_safely(*args, **kwargs),
    "_scale_work_materials": _scale_work_materials,
    "_sql_norm_unit": lambda column="unit": _sql_norm_unit(column),
    "_sync_daily_interim_act_from_work_journal": lambda cur, work_row: _sync_daily_interim_act_from_work_journal(cur, work_row),
    "_sync_daily_interim_act_group": lambda cur, **kwargs: _sync_daily_interim_act_group(cur, **kwargs),
    "_sync_hidden_work_act_from_journal": _sync_hidden_work_act_from_journal,
    "_sync_room_work_from_journal": _sync_room_work_from_journal,
    "_validate_contract_item_capacity": _validate_contract_item_capacity,
    "_validate_requested_work_material_quantities": _validate_requested_work_material_quantities,
    "_validate_work_material_norm_reasons": _validate_work_material_norm_reasons,
    "_work_journal_duplicate": _work_journal_duplicate,
    "_work_journal_sync_row": _work_journal_sync_row,
    "_work_material_items": _work_material_items,
    "_work_material_map": _work_material_map,
    "_worker_contract_item_for_work": _worker_contract_item_for_work,
    "effective_company_actors": effective_company_actors,
    "generate_work_journal_prefill": generate_work_journal_prefill,
    "get_current_user": get_current_user,
    "get_db": get_db,
    "has_package_access": has_package_access,
    "has_work_execution_package_access": has_work_execution_package_access,
    "hidden_work_photo_required": hidden_work_photo_required,
    "log_audit": lambda *args, **kwargs: log_audit(*args, **kwargs),
    "work_acceptance_records": work_acceptance_records,
    "work_material_runtime": work_material_runtime,
    "work_material_service": work_material_service,
    "work_settlement_guards": work_settlement_guards,
})

try:
    from backend.features.estimates.routes import register_estimate_hidden_detection_module
except ModuleNotFoundError:
    from features.estimates.routes import register_estimate_hidden_detection_module

register_estimate_hidden_detection_module(app, {
    'ESTIMATE_WRITE_ROLES': ESTIMATE_WRITE_ROLES,
    'HIDDEN_WORKS_DETECTION_INSTRUCTIONS': HIDDEN_WORKS_DETECTION_INSTRUCTIONS,
    'YANDEX_API_KEY': YANDEX_API_KEY,
    'YANDEX_FOLDER_ID': YANDEX_FOLDER_ID,
    '_detect_hidden_by_keywords': _detect_hidden_by_keywords,
    '_estimate_item_type_backend': lambda *args, **kwargs: _estimate_item_type_backend(*args, **kwargs),
    '_resolve_estimate_mutation_actor': _resolve_estimate_mutation_actor,
    'build_hidden_works_detection_prompt': build_hidden_works_detection_prompt,
    'generate_hidden_works_detection': generate_hidden_works_detection,
    'generate_local_hidden_works': generate_local_hidden_works,
    'get_current_user': get_current_user,
    'get_db': get_db,
    'require_estimate_revision': lambda *args, **kwargs: require_estimate_revision(*args, **kwargs),
    'try_local_hidden_works_canary': try_local_hidden_works_canary,
})


try:
    from backend.features.contracts.routes import register_contracts_module
except ModuleNotFoundError:
    from features.contracts.routes import register_contracts_module


register_contracts_module(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "company_id_scope_filter": company_id_scope_filter,
    "can_see_all_company_data": can_see_all_company_data,
    "user_project_names": user_project_names,
    "contract_roles": CONTRACT_ROLES,
    "create_roles": (*FINANCE_ROLES, "прораб", "главный_инженер", "сметчик"),
    "delete_roles": (*LEADERSHIP_ROLES, "бухгалтер"),
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
    "require_project_access": require_project_access,
})

try:
    from backend.features.legal_templates.routes import register_legal_templates_module
except ModuleNotFoundError:
    from features.legal_templates.routes import register_legal_templates_module

register_legal_templates_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "read_roles": ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик", "прораб"),
    "write_roles": ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик", "прораб"),
    "require_project_access": require_project_access,
})






try:
    from backend.features.room_works.routes import register_room_works_module
except ModuleNotFoundError:
    from features.room_works.routes import register_room_works_module

register_room_works_module(app, {
    "JOURNAL_WRITE_ROLES": JOURNAL_WRITE_ROLES,
    "PACKAGE_LIMIT_ROLES": PACKAGE_LIMIT_ROLES,
    "PLATFORM_STAFF_ROLES": PLATFORM_STAFF_ROLES,
    "PROJECT_DOCUMENT_ROLES": PROJECT_DOCUMENT_ROLES,
    "PROJECT_WRITE_ROLES": PROJECT_WRITE_ROLES,
    "WORKER_EXECUTION_ROLES": WORKER_EXECUTION_ROLES,
    "_positive_int_or_none": _positive_int_or_none,
    "_raise_work_journal_duplicate": _raise_work_journal_duplicate,
    "_resolve_work_company_context": _resolve_work_company_context,
    "_room_work_duplicate": _room_work_duplicate,
    "_row_get": _row_get,
    "_run_project_ai_control_safely": lambda *args, **kwargs: _run_project_ai_control_safely(*args, **kwargs),
    "effective_company_actors": effective_company_actors,
    "get_db": get_db,
    "has_package_access": has_package_access,
    "require_roles": require_roles,
    "require_work_journal_actor_access": require_work_journal_actor_access,
    "user_package_names": user_package_names
})



try:
    from backend.features.ai_control.project_control import (
        AI_FINDING_SELECT,
        AI_TASK_CLOSED_STATUSES,
        AI_TASK_REPORT_OWNER_MATCH,
        AI_TASK_SELECT,
        _active_user_for_role,
        _add_ai_task_candidate,
        _ai_assignment,
        _ai_assignment_api,
        _ai_payload,
        _ai_system_user,
        _ai_task_dedupe_from_payload,
        _ai_task_dedupe_key,
        _ai_work_has_norm,
        _ai_work_needs_room_binding,
        _close_duplicate_ai_tasks,
        _close_stale_ai_findings,
        _close_stale_ai_tasks,
        _create_warehouse_movement_review_task_safely,
        _ensure_ai_task_for_finding,
        _estimate_import_line_total_backend,
        _estimate_item_sum_backend,
        _estimate_material_sum_backend,
        _estimate_sections,
        _find_responsible,
        _insert_ai_task,
        _material_control_key,
        _normalize_ai_assignment,
        _normalize_estimate_adjustment_rows,
        _run_project_ai_control,
        _run_project_ai_control_safely,
        _safe_project_list,
        _upsert_ai_finding,
        _upsert_ai_task,
        bind_main_dependencies as _bind_ai_project_control,
    )
except ModuleNotFoundError:
    from features.ai_control.project_control import (
        AI_FINDING_SELECT,
        AI_TASK_CLOSED_STATUSES,
        AI_TASK_REPORT_OWNER_MATCH,
        AI_TASK_SELECT,
        _active_user_for_role,
        _add_ai_task_candidate,
        _ai_assignment,
        _ai_assignment_api,
        _ai_payload,
        _ai_system_user,
        _ai_task_dedupe_from_payload,
        _ai_task_dedupe_key,
        _ai_work_has_norm,
        _ai_work_needs_room_binding,
        _close_duplicate_ai_tasks,
        _close_stale_ai_findings,
        _close_stale_ai_tasks,
        _create_warehouse_movement_review_task_safely,
        _ensure_ai_task_for_finding,
        _estimate_import_line_total_backend,
        _estimate_item_sum_backend,
        _estimate_material_sum_backend,
        _estimate_sections,
        _find_responsible,
        _insert_ai_task,
        _material_control_key,
        _normalize_ai_assignment,
        _normalize_estimate_adjustment_rows,
        _run_project_ai_control,
        _run_project_ai_control_safely,
        _safe_project_list,
        _upsert_ai_finding,
        _upsert_ai_task,
        bind_main_dependencies as _bind_ai_project_control,
    )


def _ai_project_control_main_function(name):
    def call(*args, **kwargs):
        return globals()[name](*args, **kwargs)
    return call


_bind_ai_project_control(
    SYSTEM_PROJECT_NAME=SYSTEM_PROJECT_NAME,
    _estimate_imported_quantity=_ai_project_control_main_function("_estimate_imported_quantity"),
    _estimate_item_type_backend=_ai_project_control_main_function("_estimate_item_type_backend"),
    _estimate_material_plan_issue_backend=_ai_project_control_main_function("_estimate_material_plan_issue_backend"),
    _float_or_zero=_ai_project_control_main_function("_float_or_zero"),
    _norm_base_unit=_ai_project_control_main_function("_norm_base_unit"),
    _norm_key_text=_ai_project_control_main_function("_norm_key_text"),
    _norm_list=_ai_project_control_main_function("_norm_list"),
    _positive_int_or_none=_ai_project_control_main_function("_positive_int_or_none"),
    _row_get=_ai_project_control_main_function("_row_get"),
    _supply_work_package=_ai_project_control_main_function("_supply_work_package"),
    _work_no_material_norm_reason=_ai_project_control_main_function("_work_no_material_norm_reason"),
    build_movement_review_task=_ai_project_control_main_function("build_movement_review_task"),
    get_db=_ai_project_control_main_function("get_db"),
    require_project_access=_ai_project_control_main_function("require_project_access"),
)


_inventory_runtime_paths = {
    "/tools", "/tools/{id}", "/tool-history", "/inventory", "/inventory/{id}",
    "/inventory/{id}/items", "/inventory-items",
}
app.router.routes[:] = [
    route for route in app.router.routes
    if not (
        getattr(route, "path", None) in _inventory_runtime_paths
        and getattr(getattr(route, "endpoint", None), "__module__", "") == __name__
    )
]
try:
    from backend.features.inventory.routes import register_inventory_module
except ModuleNotFoundError:
    from features.inventory.routes import register_inventory_module


register_inventory_module(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "company_id_scope_filter": company_id_scope_filter,
    "can_see_all_company_data": can_see_all_company_data,
    "require_project_access": require_project_access,
    "user_project_names": user_project_names,
    "warehouse_roles": WAREHOUSE_ROLES,
    "project_document_roles": PROJECT_DOCUMENT_ROLES,
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
    "tool_model": ToolModel,
    "tool_history_model": ToolHistoryModel,
    "inventory_model": InventoryModel,
    "inventory_item_model": InventoryItemModel,
})

try:
    from backend.features.pd_consents.routes import register_pd_consents_module
except ModuleNotFoundError:
    from features.pd_consents.routes import register_pd_consents_module


register_pd_consents_module(app, {
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "require_roles": require_roles,
    "staff_manage_roles": STAFF_MANAGE_ROLES,
})

try:
    from backend.features.uploads.routes import register_uploads_module
except ModuleNotFoundError:
    from features.uploads.routes import register_uploads_module

register_uploads_module(app, {
    "BRIGADE_FULL_VIEW_ROLES": BRIGADE_FULL_VIEW_ROLES,
    "_resolve_work_company_context": _resolve_work_company_context,
    "_row_get": _row_get,
    "effective_company_actors": effective_company_actors,
    "get_current_user": get_current_user,
    "get_db": get_db,
    "require_roles": require_roles,
    "save_upload_file": save_upload_file
})




import urllib.request
import json as json_lib

try:
    from backend.features.ai_chat.routes import register_ai_chat_module
except ModuleNotFoundError:
    from features.ai_chat.routes import register_ai_chat_module

register_ai_chat_module(app, {
    "_brigade_contract_read_scope": _brigade_contract_read_scope,
    "CONTRACT_ROLES": CONTRACT_ROLES,
    "can_see_warehouse_data": can_see_warehouse_data,
    "package_access_filter": package_access_filter,
    "FINANCE_ROLES": FINANCE_ROLES,
    "ModelGatewayError": ModelGatewayError,
    "WAREHOUSE_ROLES": WAREHOUSE_ROLES,
    "YANDEX_API_KEY": YANDEX_API_KEY,
    "YANDEX_FOLDER_ID": YANDEX_FOLDER_ID,
    "_resolve_work_company_context": _resolve_work_company_context,
    "can_see_all_company_data": can_see_all_company_data,
    "company_id_scope_filter": company_id_scope_filter,
    "effective_company_actors": effective_company_actors,
    "generate_yandex_text": lambda *args, **kwargs: generate_yandex_text(*args, **kwargs),
    "get_current_user": get_current_user,
    "get_db": get_db,
    "project_payment_visibility_filter": project_payment_visibility_filter,
    "visible_project_names": visible_project_names,
})


try:
    from backend.features.ai_adapter.routes import register_ai_adapter_module
except ModuleNotFoundError:
    from features.ai_adapter.routes import register_ai_adapter_module

register_ai_adapter_module(app, {
    "_resolve_work_company_context": _resolve_work_company_context,
    "get_current_user": get_current_user,
    "get_db": get_db,
})


try:
    from backend.features.company_warehouses.routes import register_company_warehouses
except ModuleNotFoundError:
    from features.company_warehouses.routes import register_company_warehouses

register_company_warehouses(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
})

try:
    from backend.features.intercompany_warehouse_transfers.routes import register_intercompany_warehouse_transfers
except ModuleNotFoundError:
    from features.intercompany_warehouse_transfers.routes import register_intercompany_warehouse_transfers

register_intercompany_warehouse_transfers(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
})

try:
    from backend.features.company_requisites.routes import register_company_requisites_module
except ModuleNotFoundError:
    from features.company_requisites.routes import register_company_requisites_module


register_company_requisites_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "positive_int_or_none": _positive_int_or_none,
    "finance_roles": FINANCE_ROLES,
})

try:
    from backend.features.company_documents.routes import register_company_documents_module
except ModuleNotFoundError:
    from features.company_documents.routes import register_company_documents_module


register_company_documents_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "finance_roles": FINANCE_ROLES,
})

try:
    from backend.features.customer_cabinet.record_scope import RecordScope
except ModuleNotFoundError:
    from features.customer_cabinet.record_scope import RecordScope

try:
    from backend.features.counterparty_documents.routes import register_counterparty_document_archive
except ModuleNotFoundError:
    from features.counterparty_documents.routes import register_counterparty_document_archive

register_counterparty_document_archive(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "project_full_view_roles": BRIGADE_FULL_VIEW_ROLES,
})

project_record_scope = RecordScope(
    get_db, _resolve_work_company_context, effective_company_actors, visible_project_names,
)

try:
    from backend.features.company_records.routes import register_company_records
except ModuleNotFoundError:
    from features.company_records.routes import register_company_records

register_company_records(app, project_record_scope, get_current_user)

try:
    from backend.features.customer_cabinet.extra_works import register_customer_extra_works
    from backend.features.customer_cabinet.payments import register_customer_payments
    from backend.features.customer_cabinet.hidden_acts import register_customer_hidden_acts
    from backend.features.customer_cabinet.hidden_act_access import internal_actor as hidden_act_internal_actor
except ModuleNotFoundError:
    from features.customer_cabinet.extra_works import register_customer_extra_works
    from features.customer_cabinet.payments import register_customer_payments
    from features.customer_cabinet.hidden_acts import register_customer_hidden_acts
    from features.customer_cabinet.hidden_act_access import internal_actor as hidden_act_internal_actor

register_customer_extra_works(app, project_record_scope, get_current_user)
register_customer_payments(app, project_record_scope, get_current_user)
try:
    from backend.features.customer_contract_parties.settlement import register_customer_settlement
except ModuleNotFoundError:
    from features.customer_contract_parties.settlement import register_customer_settlement
register_customer_settlement(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "visible_project_names": visible_project_names,
})
try:
    from backend.features.customer_cabinet.document_submission import register_customer_file_submission
except ModuleNotFoundError:
    from features.customer_cabinet.document_submission import register_customer_file_submission
register_customer_file_submission(app, project_record_scope, get_current_user, PROJECT_WRITE_ROLES)

register_customer_hidden_acts(app, project_record_scope, get_current_user, _lock_legacy_work_settlement, hidden_work_effective_status)

try:
    from backend.features.project_stages.routes import register_project_stages_module
except ModuleNotFoundError:
    from features.project_stages.routes import register_project_stages_module


register_project_stages_module(app, {
    "get_current_user": get_current_user,
    "record_scope": project_record_scope,
    "read_roles": PROJECT_DOCUMENT_ROLES,
    "write_roles": PROJECT_WRITE_ROLES,
})

try:
    from backend.features.project_checklists.routes import register_project_checklists_module
except ModuleNotFoundError:
    from features.project_checklists.routes import register_project_checklists_module


register_project_checklists_module(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "company_id_scope_filter": company_id_scope_filter,
    "can_see_all_company_data": can_see_all_company_data,
    "user_project_names": user_project_names,
    "read_roles": PROJECT_DOCUMENT_ROLES,
    "write_roles": PROJECT_WRITE_ROLES,
    "project_name_from_payload": project_name_from_payload,
    "require_project_access": require_project_access,
})
try:
    from backend.features.checklist_items.routes import register_checklist_items_module
except ModuleNotFoundError:
    from features.checklist_items.routes import register_checklist_items_module


register_checklist_items_module(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "can_see_all_company_data": can_see_all_company_data,
    "require_project_access": require_project_access,
    "project_document_roles": PROJECT_DOCUMENT_ROLES,
    "project_write_roles": PROJECT_WRITE_ROLES,
    "check_roles": (*PROJECT_WRITE_ROLES, "технадзор", "стройконтроль"),
})

try:
    from backend.features.prescriptions.routes import register_prescriptions_module
except ModuleNotFoundError:
    from features.prescriptions.routes import register_prescriptions_module


register_prescriptions_module(app, {
    "get_current_user": get_current_user,
    "record_scope": project_record_scope,
    "get_db": get_db,
    "require_roles": require_roles,
    "read_roles": PROJECT_DOCUMENT_ROLES,
    "write_roles": PROJECT_DOCUMENT_WRITE_ROLES,
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
    "visible_project_names": visible_project_names,
    "require_project_access": require_project_access,
    "require_row_project_access": require_row_project_access,
})
try:
    from backend.features.project_chat.routes import register_project_chat_module
except ModuleNotFoundError:
    from features.project_chat.routes import register_project_chat_module


try:
    from backend.features.project_access.service import resolve_project_parent as resolve_chat_project_parent
except ModuleNotFoundError:
    from features.project_access.service import resolve_project_parent as resolve_chat_project_parent

register_project_chat_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "require_project_access": require_project_access,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "resolve_project_parent": resolve_chat_project_parent,
})


ESTIMATE_CHANGE_APPROVED_STATUSES = ("Утверждено", "Утверждено отдельной допработой")
ESTIMATE_CHANGE_CUSTOMER_STATUSES = ("Ожидает согласования", "Утверждено", "Утверждено отдельной допработой", "Включено в новую смету")

try:
    from backend.features.brigade_lineage.snapshot_service import (
        ensure_active_estimate_snapshot,
    )
    from backend.features.estimate_access.service import (
        resolve_estimate_parent as resolve_estimate_change_parent,
    )
    from backend.features.estimate_changes import register_estimate_changes_module
    from backend.features.estimate_changes.service import estimate_change_visibility_filter
    from backend.features.project_access.service import (
        require_project_parent_access as require_estimate_change_project_access,
        require_project_row_company as require_estimate_change_row_company,
        require_project_write_actor as require_estimate_change_write_actor,
        resolve_project_parent as resolve_estimate_change_project,
    )
except ModuleNotFoundError:
    from features.brigade_lineage.snapshot_service import (
        ensure_active_estimate_snapshot,
    )
    from features.estimate_access.service import (
        resolve_estimate_parent as resolve_estimate_change_parent,
    )
    from features.estimate_changes import register_estimate_changes_module
    from features.estimate_changes.service import estimate_change_visibility_filter
    from features.project_access.service import (
        require_project_parent_access as require_estimate_change_project_access,
        require_project_row_company as require_estimate_change_row_company,
        require_project_write_actor as require_estimate_change_write_actor,
        resolve_project_parent as resolve_estimate_change_project,
    )

register_estimate_changes_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "require_project_write_actor": require_estimate_change_write_actor,
    "require_project_row_company": require_estimate_change_row_company,
    "resolve_project_parent": resolve_estimate_change_project,
    "require_project_parent_access": require_estimate_change_project_access,
    "resolve_estimate_parent": resolve_estimate_change_parent,
    "has_package_access": has_package_access,
    "visibility_filter": estimate_change_visibility_filter,
    "project_document_roles": PROJECT_DOCUMENT_ROLES,
    "journal_write_roles": JOURNAL_WRITE_ROLES,
    "project_write_roles": (*PROJECT_WRITE_ROLES, *LEADERSHIP_ROLES),
    "full_view_roles": BRIGADE_FULL_VIEW_ROLES,
    "package_limit_roles": PACKAGE_LIMIT_ROLES,
    "package_unrestricted_roles": (),
    "customer_roles": ("заказчик",),
    "customer_statuses": ESTIMATE_CHANGE_CUSTOMER_STATUSES,
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
    "approved_statuses": ESTIMATE_CHANGE_APPROVED_STATUSES,
    "leadership_roles": LEADERSHIP_ROLES,
    "estimate_write_roles": ESTIMATE_WRITE_ROLES,
    "ensure_active_estimate_snapshot": ensure_active_estimate_snapshot,
    "log_audit": lambda **kwargs: log_audit(**kwargs),
    "yandex_api_key": YANDEX_API_KEY,
    "yandex_folder_id": YANDEX_FOLDER_ID,
})

try:
    from backend.features.smeta_parser.routes import register_smeta_parser_module
except ModuleNotFoundError:
    from features.smeta_parser.routes import register_smeta_parser_module


register_smeta_parser_module(app, {
    "get_current_user": require_company_roles(*LEADERSHIP_ROLES, "сметчик"),
})
try:
    from backend.features.estimates.calculations import (
        _worker_estimate_item_kind_for_sanitize,
        _sanitize_worker_estimate_sections,
        _worker_allowed_estimate_items_for_scopes,
        _sanitize_worker_estimate_total,
        _estimate_item_total_for_summary,
        _estimate_sections_total_for_summary,
        _estimate_response_payload_from_row,
        _estimate_reconciliation_text_key,
        _estimate_reconciliation_item_sums,
        _estimate_reconciliation_rows,
        _load_estimate_reconciliation_source,
        _build_estimate_reconciliation_diff,
        _estimate_reconciliation_name_score,
        _estimate_reconciliation_find_candidate,
        _estimate_reconciliation_change_required,
        _estimate_reconciliation_change_items,
        _estimate_reconciliation_item_payload,
        _estimate_reconciliation_payload,
        _norm_list,
        _safe_float,
        _estimate_item_type_backend,
        _round_norm_qty,
        _convert_norm_material_qty,
        _sql_norm_unit,
        _estimate_scaled_unit,
        _estimate_imported_quantity,
        _estimate_material_plan_issue_backend,
        _work_no_material_norm_reason,
        _norm_spec_text,
        _norm_spec_num,
        _norm_unique_nums,
        _norm_extract_diameters,
        _norm_extract_rect_sizes,
        _norm_extract_cable_sections,
        _norm_specs_overlap,
        _norm_rule_specific_enough,
        _norm_material_unit_compatible,
        _norm_material_family_compatible,
        _norm_material_spec_compatible,
        _norm_rule_matches,
        _cursor_rows_as_dicts,
        _load_active_norm_rules,
        bind_main_dependencies as _bind_estimate_calculations,
    )
except ModuleNotFoundError:
    from features.estimates.calculations import (
        _worker_estimate_item_kind_for_sanitize,
        _sanitize_worker_estimate_sections,
        _worker_allowed_estimate_items_for_scopes,
        _sanitize_worker_estimate_total,
        _estimate_item_total_for_summary,
        _estimate_sections_total_for_summary,
        _estimate_response_payload_from_row,
        _estimate_reconciliation_text_key,
        _estimate_reconciliation_item_sums,
        _estimate_reconciliation_rows,
        _load_estimate_reconciliation_source,
        _build_estimate_reconciliation_diff,
        _estimate_reconciliation_name_score,
        _estimate_reconciliation_find_candidate,
        _estimate_reconciliation_change_required,
        _estimate_reconciliation_change_items,
        _estimate_reconciliation_item_payload,
        _estimate_reconciliation_payload,
        _norm_list,
        _safe_float,
        _estimate_item_type_backend,
        _round_norm_qty,
        _convert_norm_material_qty,
        _sql_norm_unit,
        _estimate_scaled_unit,
        _estimate_imported_quantity,
        _estimate_material_plan_issue_backend,
        _work_no_material_norm_reason,
        _norm_spec_text,
        _norm_spec_num,
        _norm_unique_nums,
        _norm_extract_diameters,
        _norm_extract_rect_sizes,
        _norm_extract_cable_sections,
        _norm_specs_overlap,
        _norm_rule_specific_enough,
        _norm_material_unit_compatible,
        _norm_material_family_compatible,
        _norm_material_spec_compatible,
        _norm_rule_matches,
        _cursor_rows_as_dicts,
        _load_active_norm_rules,
        bind_main_dependencies as _bind_estimate_calculations,
    )


def _estimate_calculations_main_function(name):
    def call(*args, **kwargs):
        return globals()[name](*args, **kwargs)
    return call


_bind_estimate_calculations(
    ESTIMATE_CHANGE_APPROVED_STATUSES=ESTIMATE_CHANGE_APPROVED_STATUSES,
    WORKER_EXECUTION_ROLES=WORKER_EXECUTION_ROLES,
    _estimate_import_line_total_backend=_estimate_calculations_main_function("_estimate_import_line_total_backend"),
    _estimate_item_key_candidates=_estimate_calculations_main_function("_estimate_item_key_candidates"),
    _float_or_zero=_estimate_calculations_main_function("_float_or_zero"),
    _norm_base_unit=_estimate_calculations_main_function("_norm_base_unit"),
    _norm_key_text=_estimate_calculations_main_function("_norm_key_text"),
    _normalize_estimate_adjustment_rows=_estimate_calculations_main_function("_normalize_estimate_adjustment_rows"),
    _positive_int_or_none=_estimate_calculations_main_function("_positive_int_or_none"),
    require_estimate_access=_estimate_calculations_main_function("require_estimate_access"),
)


try:
    from backend.features.estimates.routes import register_estimate_read_module
except ModuleNotFoundError:
    from features.estimates.routes import register_estimate_read_module

register_estimate_read_module(app, {
    'PACKAGE_LIMIT_ROLES': PACKAGE_LIMIT_ROLES,
    'WORKER_EXECUTION_ROLES': WORKER_EXECUTION_ROLES,
    '_estimate_response_payload_from_row': _estimate_response_payload_from_row,
    '_estimate_sections_total_for_summary': _estimate_sections_total_for_summary,
    '_normalize_estimate_adjustment_rows': _normalize_estimate_adjustment_rows,
    '_resolve_work_company_context': _resolve_work_company_context,
    '_sanitize_worker_estimate_sections': _sanitize_worker_estimate_sections,
    '_worker_allowed_estimate_items_for_scopes': _worker_allowed_estimate_items_for_scopes,
    'effective_company_actors': effective_company_actors,
    'get_current_user': get_current_user,
    'get_db': get_db,
})




try:
    from backend.features.estimate_reconciliations import register_estimate_reconciliations_module
except ModuleNotFoundError:
    from features.estimate_reconciliations import register_estimate_reconciliations_module


register_estimate_reconciliations_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "require_project_write_actor": require_estimate_change_write_actor,
    "resolve_project_parent": resolve_estimate_change_project,
    "require_project_parent_access": require_estimate_change_project_access,
    "resolve_estimate_parent": resolve_estimate_change_parent,
    "has_package_access": has_package_access,
    "normalize_sections": _normalize_estimate_adjustment_rows,
    "sections_total": _estimate_sections_total_for_summary,
    "build_diff": _build_estimate_reconciliation_diff,
    "add_change_items": _estimate_reconciliation_change_items,
    "item_payload": _estimate_reconciliation_item_payload,
    "reconciliation_payload": _estimate_reconciliation_payload,
    "log_audit": lambda **kwargs: log_audit(**kwargs),
    "document_roles": PROJECT_DOCUMENT_ROLES,
    "estimate_write_roles": ESTIMATE_WRITE_ROLES,
    "approval_roles": (*LEADERSHIP_ROLES, "главный_инженер", "сметчик"),
    "full_view_roles": BRIGADE_FULL_VIEW_ROLES,
    "package_limit_roles": PACKAGE_LIMIT_ROLES,
    "package_unrestricted_roles": (),
    "customer_roles": ("заказчик",),
})

try:
    from backend.features.project_budget_adjustments import (
        register_project_budget_adjustment_preview_module,
        register_project_budget_adjustment_runtime_module,
    )
except ModuleNotFoundError:
    from features.project_budget_adjustments import (
        register_project_budget_adjustment_preview_module,
        register_project_budget_adjustment_runtime_module,
    )


register_project_budget_adjustment_preview_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "leadership_roles": LEADERSHIP_ROLES,
})

register_project_budget_adjustment_runtime_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "leadership_roles": LEADERSHIP_ROLES,
})


def _parse_warehouse_anomaly_preview_company_ids(raw):
    if type(raw) is not str:
        return None
    parts = raw.split(",")
    if not 1 <= len(parts) <= 100:
        return None
    company_ids = set()
    for part in parts:
        if (
            not part
            or len(part) > 19
            or part[0] == "0"
            or not part.isascii()
            or not part.isdecimal()
        ):
            return None
        company_id = int(part)
        if company_id > 9223372036854775807 or company_id in company_ids:
            return None
        company_ids.add(company_id)
    return frozenset(company_ids)


if os.getenv("WAREHOUSE_ANOMALY_PREVIEW_HTTP_ENABLED") == "true":
    warehouse_anomaly_preview_company_ids = (
        _parse_warehouse_anomaly_preview_company_ids(
            os.getenv("WAREHOUSE_ANOMALY_PREVIEW_COMPANY_IDS")
        )
    )
    if warehouse_anomaly_preview_company_ids is not None:
        try:
            from backend.db import DB_CONFIG as warehouse_anomaly_db_config
            from backend.features.warehouse_recommendation_preview.runtime_contract import (
                _parse_warehouse_anomaly_runtime_claims as parse_warehouse_anomaly_runtime_claims,
            )
            from backend.features.warehouse_recommendation_preview.runtime_preview import (
                run_warehouse_anomaly_runtime_preview,
            )
            from backend.features.warehouse_recommendation_preview.runtime_routes import (
                register_warehouse_anomaly_preview_routes,
            )
        except ModuleNotFoundError:
            from db import DB_CONFIG as warehouse_anomaly_db_config
            from features.warehouse_recommendation_preview.runtime_contract import (
                _parse_warehouse_anomaly_runtime_claims as parse_warehouse_anomaly_runtime_claims,
            )
            from features.warehouse_recommendation_preview.runtime_preview import (
                run_warehouse_anomaly_runtime_preview,
            )
            from features.warehouse_recommendation_preview.runtime_routes import (
                register_warehouse_anomaly_preview_routes,
            )

        register_warehouse_anomaly_preview_routes(app, {
            "enabled": True,
            "allowed_company_ids": warehouse_anomaly_preview_company_ids,
            "db_config": warehouse_anomaly_db_config,
            "build_cookie_session_authentication": (
                build_cookie_session_authentication
            ),
            "parse_warehouse_anomaly_runtime_claims": (
                parse_warehouse_anomaly_runtime_claims
            ),
            "run_warehouse_anomaly_runtime_preview": (
                run_warehouse_anomaly_runtime_preview
            ),
        })


def _parse_assignment_daily_draft_company_ids(raw):
    if type(raw) is not str:
        return None
    parts = raw.split(",")
    if not 1 <= len(parts) <= 100:
        return None
    company_ids = set()
    for part in parts:
        if (
            not part
            or len(part) > 19
            or part[0] == "0"
            or not part.isascii()
            or not part.isdecimal()
        ):
            return None
        company_id = int(part)
        if company_id > 9223372036854775807 or company_id in company_ids:
            return None
        company_ids.add(company_id)
    return frozenset(company_ids)


if os.getenv("ASSIGNMENT_DAILY_DRAFT_HTTP_ENABLED") == "true":
    assignment_daily_draft_company_ids = (
        _parse_assignment_daily_draft_company_ids(
            os.getenv("ASSIGNMENT_DAILY_DRAFT_COMPANY_IDS")
        )
    )
    if assignment_daily_draft_company_ids is not None:
        try:
            from backend.features.assignment_daily_drafts.runtime_preview import (
                run_authorized_assignment_daily_snapshot,
            )
            from backend.features.assignment_daily_drafts.runtime_routes import (
                register_assignment_daily_draft_preview_routes,
            )
        except ModuleNotFoundError:
            from features.assignment_daily_drafts.runtime_preview import (
                run_authorized_assignment_daily_snapshot,
            )
            from features.assignment_daily_drafts.runtime_routes import (
                register_assignment_daily_draft_preview_routes,
            )

        register_assignment_daily_draft_preview_routes(app, {
            "enabled": True,
            "allowed_company_ids": assignment_daily_draft_company_ids,
            "get_db": get_db,
            "build_cookie_session_authentication": (
                build_cookie_session_authentication
            ),
            "run_authorized_assignment_daily_snapshot": (
                run_authorized_assignment_daily_snapshot
            ),
        })


def _parse_accounting_exception_check_company_ids(raw):
    if type(raw) is not str:
        return None
    parts = raw.split(",")
    if not 1 <= len(parts) <= 100:
        return None
    company_ids = set()
    for part in parts:
        if (
            not part
            or len(part) > 19
            or part[0] == "0"
            or not part.isascii()
            or not part.isdecimal()
        ):
            return None
        company_id = int(part)
        if company_id > 9223372036854775807 or company_id in company_ids:
            return None
        company_ids.add(company_id)
    return frozenset(company_ids)


if os.getenv("ACCOUNTING_EXCEPTION_CHECKS_HTTP_ENABLED") == "true":
    accounting_exception_check_company_ids = (
        _parse_accounting_exception_check_company_ids(
            os.getenv("ACCOUNTING_EXCEPTION_CHECKS_COMPANY_IDS")
        )
    )
    if accounting_exception_check_company_ids is not None:
        try:
            from backend.features.accounting_exception_checks.runtime_access import (
                run_authorized_accounting_exception_snapshot,
            )
            from backend.features.accounting_exception_checks.runtime_routes import (
                register_accounting_exception_check_routes,
            )
            from backend.features.accounting_exception_checks.link_repair_routes import (
                register_accounting_link_repair_routes,
            )
            from backend.features.accounting_exception_checks.link_repair_runtime import (
                apply_accounting_link_repairs,
                preview_accounting_link_repairs,
            )
        except ModuleNotFoundError:
            from features.accounting_exception_checks.runtime_access import (
                run_authorized_accounting_exception_snapshot,
            )
            from features.accounting_exception_checks.runtime_routes import (
                register_accounting_exception_check_routes,
            )
            from features.accounting_exception_checks.link_repair_routes import (
                register_accounting_link_repair_routes,
            )
            from features.accounting_exception_checks.link_repair_runtime import (
                apply_accounting_link_repairs,
                preview_accounting_link_repairs,
            )

        register_accounting_exception_check_routes(app, {
            "enabled": True,
            "allowed_company_ids": accounting_exception_check_company_ids,
            "get_db": get_db,
            "finance_roles": FINANCE_ROLES,
            "build_cookie_session_authentication": (
                build_cookie_session_authentication
            ),
            "run_authorized_accounting_exception_snapshot": (
                run_authorized_accounting_exception_snapshot
            ),
        })
        register_accounting_link_repair_routes(app, {
            "enabled": True,
            "allowed_company_ids": accounting_exception_check_company_ids,
            "get_db": get_db,
            "finance_roles": FINANCE_ROLES,
            "build_cookie_session_authentication": (
                build_cookie_session_authentication
            ),
            "preview_accounting_link_repairs": (
                preview_accounting_link_repairs
            ),
            "apply_accounting_link_repairs": apply_accounting_link_repairs,
        })


def _parse_human_approved_action_company_ids(raw):
    if type(raw) is not str:
        return None
    parts = raw.split(",")
    if len(parts) != 1:
        return None
    part = parts[0]
    if (
        not part
        or len(part) > 19
        or part[0] == "0"
        or not part.isascii()
        or not part.isdecimal()
    ):
        return None
    company_id = int(part)
    if company_id > 9223372036854775807:
        return None
    return frozenset({company_id})


if os.getenv("HUMAN_APPROVED_ACTIONS_HTTP_ENABLED") == "true":
    human_approved_action_company_ids = (
        _parse_human_approved_action_company_ids(
            os.getenv("HUMAN_APPROVED_ACTIONS_COMPANY_IDS")
        )
    )
    if human_approved_action_company_ids is not None:
        try:
            from backend.features.human_approved_actions.action_kernel import (
                create_review_acknowledgement_proposal,
                decide_review_acknowledgement,
                list_review_acknowledgement_history,
            )
            from backend.features.human_approved_actions.runtime_routes import (
                register_human_approved_action_routes,
            )
        except ModuleNotFoundError:
            from features.human_approved_actions.action_kernel import (
                create_review_acknowledgement_proposal,
                decide_review_acknowledgement,
                list_review_acknowledgement_history,
            )
            from features.human_approved_actions.runtime_routes import (
                register_human_approved_action_routes,
            )

        register_human_approved_action_routes(app, {
            "enabled": True,
            "allowed_company_ids": human_approved_action_company_ids,
            "get_db": get_db,
            "build_cookie_session_authentication": (
                build_cookie_session_authentication
            ),
            "create_review_acknowledgement_proposal": (
                create_review_acknowledgement_proposal
            ),
            "decide_review_acknowledgement": decide_review_acknowledgement,
            "list_review_acknowledgement_history": (
                list_review_acknowledgement_history
            ),
        })


def _parse_supply_technical_comparison_company_ids(raw):
    if type(raw) is not str:
        return None
    parts = raw.split(",")
    if not 1 <= len(parts) <= 100:
        return None
    company_ids = set()
    for part in parts:
        if (
            not part
            or len(part) > 19
            or part[0] == "0"
            or not part.isascii()
            or not part.isdecimal()
        ):
            return None
        company_id = int(part)
        if company_id > 9223372036854775807 or company_id in company_ids:
            return None
        company_ids.add(company_id)
    return frozenset(company_ids)


if os.getenv("SUPPLY_TECHNICAL_COMPARISON_HTTP_ENABLED") == "true":
    supply_technical_comparison_company_ids = (
        _parse_supply_technical_comparison_company_ids(
            os.getenv("SUPPLY_TECHNICAL_COMPARISON_COMPANY_IDS")
        )
    )
    if supply_technical_comparison_company_ids is not None:
        try:
            from backend.features.supply_kp_comparison.runtime_access import (
                run_authorized_supply_technical_comparison,
            )
            from backend.features.supply_kp_comparison.runtime_routes import (
                register_supply_technical_comparison_routes,
            )
        except ModuleNotFoundError:
            from features.supply_kp_comparison.runtime_access import (
                run_authorized_supply_technical_comparison,
            )
            from features.supply_kp_comparison.runtime_routes import (
                register_supply_technical_comparison_routes,
            )

        register_supply_technical_comparison_routes(app, {
            "enabled": True,
            "allowed_company_ids": supply_technical_comparison_company_ids,
            "allowed_roles": SUPPLY_TECHNICAL_COMPARISON_ROLES,
            "get_db": get_db,
            "build_cookie_session_authentication": (
                build_cookie_session_authentication
            ),
            "run_authorized_supply_technical_comparison": (
                run_authorized_supply_technical_comparison
            ),
        })


if os.getenv("SUPPLIER_MATERIAL_CAPABILITY_RUNTIME_ENABLED") == "true":
    try:
        from backend.features.supply_recommendation_preview.runtime_routes import (
            register_material_capability_runtime_module,
        )
        from backend.features.supply_recommendation_preview.material_capability_runtime import (
            run_material_capability_runtime_read,
        )
        from backend.features.supply_recommendation_preview.material_capability_writer import (
            run_material_capability_confirmation_write,
            run_material_capability_revocation_write,
        )
    except ModuleNotFoundError:
        from features.supply_recommendation_preview.runtime_routes import (
            register_material_capability_runtime_module,
        )
        from features.supply_recommendation_preview.material_capability_runtime import (
            run_material_capability_runtime_read,
        )
        from features.supply_recommendation_preview.material_capability_writer import (
            run_material_capability_confirmation_write,
            run_material_capability_revocation_write,
        )

    register_material_capability_runtime_module(app, {
        "enabled": os.getenv(
            "SUPPLIER_MATERIAL_CAPABILITY_RUNTIME_ENABLED"
        ) == "true",
        "get_db": get_db,
        "build_cookie_session_authentication": (
            build_cookie_session_authentication
        ),
        "run_material_capability_runtime_read": (
            run_material_capability_runtime_read
        ),
        "run_material_capability_confirmation_write": (
            run_material_capability_confirmation_write
        ),
        "run_material_capability_revocation_write": (
            run_material_capability_revocation_write
        ),
    })

try:
    from backend.features.estimate_row_transfer import register_estimate_row_transfer_module
except ModuleNotFoundError:
    from features.estimate_row_transfer import register_estimate_row_transfer_module


register_estimate_row_transfer_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "require_project_write_actor": require_estimate_change_write_actor,
    "resolve_project_parent": resolve_estimate_change_project,
    "require_project_parent_access": require_estimate_change_project_access,
    "has_package_access": has_package_access,
    "estimate_write_roles": ESTIMATE_WRITE_ROLES,
    "approval_roles": LEADERSHIP_ROLES,
    "full_view_roles": BRIGADE_FULL_VIEW_ROLES,
    "package_limit_roles": PACKAGE_LIMIT_ROLES,
})

try:
    from backend.features.agent_change_dispatch.handoff import (
        handoff_estimate_activation_transition,
    )
except ModuleNotFoundError:
    from features.agent_change_dispatch.handoff import (
        handoff_estimate_activation_transition,
    )

try:
    from backend.features.estimate_revision_impact.handoff import (
        handoff_estimate_revision_impact_transition,
    )
except ModuleNotFoundError:
    from features.estimate_revision_impact.handoff import (
        handoff_estimate_revision_impact_transition,
    )


try:
    from backend.features.estimate_concurrency.service import require_estimate_revision, read_estimate_revision
except ModuleNotFoundError:
    from features.estimate_concurrency.service import require_estimate_revision, read_estimate_revision


try:
    from backend.features.estimates.routes import register_estimate_write_module
except ModuleNotFoundError:
    from features.estimates.routes import register_estimate_write_module

register_estimate_write_module(app, {
    'ESTIMATE_WRITE_ROLES': ESTIMATE_WRITE_ROLES,
    'HIDDEN_WORK_PHOTO_REQUIRED_DETAIL': HIDDEN_WORK_PHOTO_REQUIRED_DETAIL,
    'LEADERSHIP_ROLES': LEADERSHIP_ROLES,
    'PACKAGE_LIMIT_ROLES': PACKAGE_LIMIT_ROLES,
    'WORKER_EXECUTION_ROLES': WORKER_EXECUTION_ROLES,
    '_apply_material_work_writeoff': _apply_material_work_writeoff,
    '_float_or_zero': _float_or_zero,
    '_force_work_material_package': _force_work_material_package,
    '_material_control_key_resolved': _material_control_key_resolved,
    '_norm_base_unit': lambda value: _norm_base_unit(value),
    '_normalize_estimate_adjustment_rows': _normalize_estimate_adjustment_rows,
    '_personal_material_balance': _personal_material_balance,
    '_positive_int_or_none': _positive_int_or_none,
    '_project_has_rooms': _project_has_rooms,
    '_raise_work_journal_duplicate': _raise_work_journal_duplicate,
    '_recalculate_contract_item_done_from_work_journal': _recalculate_contract_item_done_from_work_journal,
    '_recalculate_estimate_item_done_from_work_journal': _recalculate_estimate_item_done_from_work_journal,
    '_refresh_open_supply_controls_after_estimate_change': _refresh_open_supply_controls_after_estimate_change,
    '_refresh_open_supply_controls_for_estimate': _refresh_open_supply_controls_for_estimate,
    '_resolve_estimate_mutation_actor': _resolve_estimate_mutation_actor,
    '_resolve_work_company_context': _resolve_work_company_context,
    '_run_project_ai_control_safely': lambda *args, **kwargs: _run_project_ai_control_safely(*args, **kwargs),
    '_sync_daily_interim_act_from_work_journal': _sync_daily_interim_act_from_work_journal,
    '_sync_hidden_work_act_from_journal': _sync_hidden_work_act_from_journal,
    '_sync_room_work_from_journal': _sync_room_work_from_journal,
    '_validate_contract_item_capacity': _validate_contract_item_capacity,
    '_validate_requested_work_material_quantities': _validate_requested_work_material_quantities,
    '_validate_work_material_norm_reasons': _validate_work_material_norm_reasons,
    '_work_journal_duplicate': _work_journal_duplicate,
    '_work_journal_sync_row': _work_journal_sync_row,
    '_work_material_map': _work_material_map,
    '_worker_allowed_estimate_items_for_scopes': _worker_allowed_estimate_items_for_scopes,
    '_worker_contract_item_for_work': _worker_contract_item_for_work,
    'effective_company_actors': effective_company_actors,
    'ensure_active_estimate_snapshot': ensure_active_estimate_snapshot,
    'get_current_user': get_current_user,
    'get_db': get_db,
    'handoff_estimate_activation_transition': handoff_estimate_activation_transition,
    'handoff_estimate_revision_impact_transition': handoff_estimate_revision_impact_transition,
    'has_package_access': has_package_access,
    'has_work_execution_package_access': has_work_execution_package_access,
    'hidden_work_photo_required': hidden_work_photo_required,
    'read_estimate_revision': read_estimate_revision,
    'require_estimate_revision': require_estimate_revision,
    'require_project_access': require_project_access,
    'work_material_runtime': work_material_runtime,
    'work_material_service': work_material_service,
})

try:
    from backend.features.estimate_access.service import (
        estimate_visibility_filter,
        resolve_estimate_parent,
    )
    from backend.features.estimate_versions import register_estimate_versions_module
except ModuleNotFoundError:
    from features.estimate_access.service import estimate_visibility_filter, resolve_estimate_parent
    from features.estimate_versions import register_estimate_versions_module

register_estimate_versions_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "estimate_visibility_filter": estimate_visibility_filter,
    "resolve_estimate_parent": resolve_estimate_parent,
    "project_document_roles": PROJECT_DOCUMENT_ROLES,
    "full_view_roles": ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик"),
    "package_limit_roles": PACKAGE_LIMIT_ROLES,
    "active_only_roles": (*WORKER_EXECUTION_ROLES, "прораб"),
    "customer_roles": ("заказчик",),
    "package_optional_roles": ("прораб",),
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
    "worker_allowed_items_for_scopes": _worker_allowed_estimate_items_for_scopes,
    "sanitize_worker_sections": _sanitize_worker_estimate_sections,
    "sanitize_worker_total": _sanitize_worker_estimate_total,
})

try:
    from backend.features.estimates.routes import register_estimate_delete_module
except ModuleNotFoundError:
    from features.estimates.routes import register_estimate_delete_module

register_estimate_delete_module(app, {
    '_resolve_work_company_context': _resolve_work_company_context,
    'effective_company_actors': effective_company_actors,
    'get_current_user': get_current_user,
    'get_db': get_db,
    'log_audit': lambda *args, **kwargs: log_audit(*args, **kwargs),
    'require_estimate_revision': require_estimate_revision,
})

try:
    from backend.features.brigade_contracts.routes import register_brigade_contracts_module
except ModuleNotFoundError:
    from features.brigade_contracts.routes import register_brigade_contracts_module

register_brigade_contracts_module(app, {
    "CONTRACT_ROLES": CONTRACT_ROLES,
    "LEADERSHIP_ROLES": LEADERSHIP_ROLES,
    "PACKAGE_LIMIT_ROLES": PACKAGE_LIMIT_ROLES,
    "PROJECT_SCOPED_ACCESS_ROLES": PROJECT_SCOPED_ACCESS_ROLES,
    "WORK_PACKAGE_REQUIRED_ACCESS_ROLES": WORK_PACKAGE_REQUIRED_ACCESS_ROLES,
    "_brigade_contract_read_scope": _brigade_contract_read_scope,
    "_positive_int_or_none": _positive_int_or_none,
    "_resolve_brigade_contract_actor": _resolve_brigade_contract_actor,
    "_resolve_work_company_context": _resolve_work_company_context,
    "_row_get": _row_get,
    "effective_company_actors": effective_company_actors,
    "find_existing_brigade_contract_id": find_existing_brigade_contract_id,
    "get_current_user": get_current_user,
    "get_db": get_db,
    "grant_brigade_contractor_scope": grant_brigade_contractor_scope,
    "has_package_access": has_package_access,
    "insert_pricelist_contract_item": lambda *args, **kwargs: insert_pricelist_contract_item(*args, **kwargs),
    "recalc_brigade_contract_total": recalc_brigade_contract_total,
    "require_brigade_write_actor": require_brigade_write_actor,
    "require_project_access": require_project_access,
    "resolve_brigade_contractor_user": resolve_brigade_contractor_user,
    "user_package_names": user_package_names
})

try:
    from backend.features.brigade_access.payment_routes import register_brigade_payments_module
except ModuleNotFoundError:
    from features.brigade_access.payment_routes import register_brigade_payments_module


register_brigade_payments_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "finance_roles": FINANCE_ROLES,
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
    "brigade_contract_read_scope": _brigade_contract_read_scope,
    "resolve_brigade_contract_actor": _resolve_brigade_contract_actor,
    "row_get": _row_get,
    "lock_settlement_actor": _lock_brigade_settlement_actor,
    "pay_settlement": work_settlement.pay,
})
try:
    from backend.features.salary_payments.routes import register_salary_payments_module
except ModuleNotFoundError:
    from features.salary_payments.routes import register_salary_payments_module


register_salary_payments_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "finance_roles": FINANCE_ROLES,
})

try:
    from backend.features.crm.lead_routes import register_crm_leads_module
except ModuleNotFoundError:
    from features.crm.lead_routes import register_crm_leads_module


register_crm_leads_module(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "require_company_roles": require_company_roles,
    "admin_roles": LEADERSHIP_ROLES,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "resolve_crm_create_owner": _resolve_crm_create_owner,
})

try:
    from backend.features.job_candidates.routes import register_job_candidates_module
except ModuleNotFoundError:
    from features.job_candidates.routes import register_job_candidates_module

register_job_candidates_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "allowed_roles": (*LEADERSHIP_ROLES, "менеджер_crm"),
    "jev_ingest_key": JEV_OPPORTUNITY_INGEST_KEY,
    "jev_company_id": JEV_OPPORTUNITY_COMPANY_ID,
})

try:
    from backend.features.brigade_lineage.writer_service import (
        insert_pricelist_contract_item,
        write_estimate_contract_item,
    )
except ModuleNotFoundError:
    from features.brigade_lineage.writer_service import (
        insert_pricelist_contract_item,
        write_estimate_contract_item,
    )





try:
    from backend.features.contractor_contract_parties.routes import register_contractor_contract_party_routes
except ModuleNotFoundError:
    from features.contractor_contract_parties.routes import register_contractor_contract_party_routes


register_contractor_contract_party_routes(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_contract": _resolve_brigade_contract_actor,
    "leadership_roles": LEADERSHIP_ROLES,
    "log_audit": log_audit,
})

try:
    from backend.features.estimates.routes import register_estimate_distribution_suggest_module
except ModuleNotFoundError:
    from features.estimates.routes import register_estimate_distribution_suggest_module

register_estimate_distribution_suggest_module(app, {
    'ESTIMATE_WRITE_ROLES': ESTIMATE_WRITE_ROLES,
    'YANDEX_API_KEY': YANDEX_API_KEY,
    'YANDEX_FOLDER_ID': YANDEX_FOLDER_ID,
    '_estimate_item_type_backend': lambda *args, **kwargs: _estimate_item_type_backend(*args, **kwargs),
    'get_db': get_db,
    'require_estimate_access': require_estimate_access,
    'require_roles': require_roles,
})

try:
    from backend.features.brigade_access.item_routes import register_brigade_contract_items_module
except ModuleNotFoundError:
    from features.brigade_access.item_routes import register_brigade_contract_items_module


register_brigade_contract_items_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "contract_roles": CONTRACT_ROLES,
    "leadership_roles": LEADERSHIP_ROLES,
    "finance_roles": FINANCE_ROLES,
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
    "brigade_contract_read_scope": _brigade_contract_read_scope,
    "resolve_brigade_contract_actor": _resolve_brigade_contract_actor,
    "positive_int_or_none": _positive_int_or_none,
    "has_package_access": has_package_access,
    "row_get": _row_get,
    "recalc_brigade_contract_total": recalc_brigade_contract_total,
})

try:
    from backend.features.brigade_access.act_routes import register_brigade_acts_module
except ModuleNotFoundError:
    from features.brigade_access.act_routes import register_brigade_acts_module


register_brigade_acts_module(app, {
    "get_db": get_db,
    "lock_settlement_actor": _lock_brigade_settlement_actor,
    "get_current_user": get_current_user,
    "finance_roles": FINANCE_ROLES,
    "brigade_contract_read_scope": _brigade_contract_read_scope,
    "resolve_brigade_contract_actor": _resolve_brigade_contract_actor,
    "has_package_access": has_package_access,
    "row_get": _row_get,
})

try:
    from backend.features.material_transfers.routes import register_material_transfers_module
except ModuleNotFoundError:
    from features.material_transfers.routes import register_material_transfers_module

register_material_transfers_module(app, {
    "PACKAGE_LIMIT_ROLES": PACKAGE_LIMIT_ROLES,
    "SUPPLY_INTERNAL_ROLES": SUPPLY_INTERNAL_ROLES,
    "WAREHOUSE_ROLES": WAREHOUSE_ROLES,
    "WORKER_EXECUTION_ROLES": WORKER_EXECUTION_ROLES,
    "_attach_supply_estimate_control": _attach_supply_estimate_control,
    "_enforce_supply_estimate_control": _enforce_supply_estimate_control,
    "_material_control_key_resolved": _material_control_key_resolved,
    "_norm_base_unit": lambda value: _norm_base_unit(value),
    "_personal_material_balance": _personal_material_balance,
    "_resolve_work_company_context": _resolve_work_company_context,
    "_row_value": _row_value,
    "_run_project_ai_control_safely": lambda *args, **kwargs: _run_project_ai_control_safely(*args, **kwargs),
    "_safe_project_list": _safe_project_list,
    "_sql_norm_unit": lambda column="unit": _sql_norm_unit(column),
    "_stock_row_by_material_key": _stock_row_by_material_key,
    "_supply_work_package": _supply_work_package,
    "effective_company_actors": effective_company_actors,
    "get_current_user": get_current_user,
    "get_db": get_db,
    "has_package_access": has_package_access,
    "require_project_or_warehouse_access": require_project_or_warehouse_access,
})

try:
    from backend.features.supplier_catalog.routes import register_supplier_catalog_module
except ModuleNotFoundError:
    from features.supplier_catalog.routes import register_supplier_catalog_module


register_supplier_catalog_module(app, {
    "get_db": get_db,
    "get_current_user": participant_or_company_user,
    "current_supplier_ids": current_supplier_ids,
    "supply_roles": SUPPLY_ROLES,
    "warehouse_roles": WAREHOUSE_ROLES,
    "finance_roles": FINANCE_ROLES,
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
})

# === Сн.5: история цен на материал ===
try:
    from backend.features.material_price_history.routes import register_material_price_history_module
except ModuleNotFoundError:
    from features.material_price_history.routes import register_material_price_history_module

register_material_price_history_module(app, {
    "get_db": get_db,
    "require_roles": require_company_roles,
    "material_price_history_roles": MATERIAL_PRICE_HISTORY_ROLES,
})

try:
    from backend.features.supply_request_templates.routes import register_supply_request_templates_module
except ModuleNotFoundError:
    from features.supply_request_templates.routes import register_supply_request_templates_module


register_supply_request_templates_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
})


try:
    from backend.features.supplier_documents.routes import register_supplier_documents_module
except ModuleNotFoundError:
    from features.supplier_documents.routes import register_supplier_documents_module


register_supplier_documents_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "current_supplier_ids": current_supplier_ids,
    "supplier_related_ids": supplier_related_ids,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
})





try:
    from backend.features.warehouse_invoices.routes import register_warehouse_invoices_list_module
except ModuleNotFoundError:
    from features.warehouse_invoices.routes import register_warehouse_invoices_list_module

register_warehouse_invoices_list_module(app, {
    "main_warehouse_roles": MAIN_WAREHOUSE_WRITE_ROLES,
    "PACKAGE_LIMIT_ROLES": PACKAGE_LIMIT_ROLES,
    "_create_warehouse_invoice_record": lambda data, current_user, *, x_company_id=None, x_company_mode=None, receipt_admission=True: _create_warehouse_invoice_record(
        data,
        current_user,
        x_company_id=x_company_id,
        x_company_mode=x_company_mode,
        receipt_admission=receipt_admission,
    ),
    "_ensure_invoice_document_link_columns": _ensure_invoice_document_link_columns,
    "_ensure_warehouse_invoice_accounting_columns": _ensure_warehouse_invoice_accounting_columns,
    "_float_or_zero": _float_or_zero,
    "_json_list_or_empty": _json_list_or_empty,
    "_resolve_work_company_context": _resolve_work_company_context,
    "can_see_warehouse_data": can_see_warehouse_data,
    "company_id_scope_filter": company_id_scope_filter,
    "get_current_user": get_current_user,
    "get_db": get_db,
    "user_package_names": user_package_names,
    "user_project_names": user_project_names,
    "warehouse_invoice_accounting_required": warehouse_invoice_accounting_required,
})



try:
    from backend.features.supplier_documents.backfill_routes import register_supplier_document_maintenance_module
except ModuleNotFoundError:
    from features.supplier_documents.backfill_routes import register_supplier_document_maintenance_module

register_supplier_document_maintenance_module(app, {
    "CLIENT_ACCOUNT_ROLES": CLIENT_ACCOUNT_ROLES,
    "FINANCE_ROLES": FINANCE_ROLES,
    "PLATFORM_STAFF_ROLES": PLATFORM_STAFF_ROLES,
    "_ensure_invoice_document_link_columns": _ensure_invoice_document_link_columns,
    "_ensure_warehouse_invoice_accounting_columns": _ensure_warehouse_invoice_accounting_columns,
    "_float_or_zero": _float_or_zero,
    "_payment_ledger_available": _payment_ledger_available,
    "_pick_supplier_invoice_canonical": _pick_supplier_invoice_canonical,
    "_positive_int_or_none": _positive_int_or_none,
    "_require_unmanaged_payment_document": _require_unmanaged_payment_document,
    "_resolve_work_company_context": _resolve_work_company_context,
    "_supplier_backfill_preview_review_state": _supplier_backfill_preview_review_state,
    "_supplier_invoice_duplicate_group_safety": _supplier_invoice_duplicate_group_safety,
    "_supplier_invoice_duplicate_summary": _supplier_invoice_duplicate_summary,
    "_sync_supplier_invoice_from_warehouse": _sync_supplier_invoice_from_warehouse,
    "assert_rows_company_scope": assert_rows_company_scope,
    "get_current_user": get_current_user,
    "get_db": get_db,
    "require_project_access": require_project_access,
    "require_roles": require_roles,
    "resolve_resource_company_actor": resolve_resource_company_actor
})


try:
    from backend.features.warehouse_invoices.routes import register_warehouse_invoices_accounting_module
except ModuleNotFoundError:
    from features.warehouse_invoices.routes import register_warehouse_invoices_accounting_module

register_warehouse_invoices_accounting_module(app, {
    "CLIENT_ACCOUNT_ROLES": CLIENT_ACCOUNT_ROLES,
    "FINANCE_ROLES": FINANCE_ROLES,
    "PLATFORM_STAFF_ROLES": PLATFORM_STAFF_ROLES,
    "WAREHOUSE_INVOICE_ACCOUNTING_STATUSES": WAREHOUSE_INVOICE_ACCOUNTING_STATUSES,
    "_ensure_invoice_document_link_columns": _ensure_invoice_document_link_columns,
    "_ensure_warehouse_invoice_accounting_columns": _ensure_warehouse_invoice_accounting_columns,
    "_float_or_zero": _float_or_zero,
    "_json_list_or_empty": _json_list_or_empty,
    "_linked_supplier_invoice_status_after_accounting": _linked_supplier_invoice_status_after_accounting,
    "_lock_payment_document_writer": _lock_payment_document_writer,
    "_payment_ledger_available": _payment_ledger_available,
    "_positive_int_or_none": _positive_int_or_none,
    "_remove_resolved_supplier_clarification": _remove_resolved_supplier_clarification,
    "_require_unmanaged_payment_document": _require_unmanaged_payment_document,
    "_resolve_or_create_document_supplier": _resolve_or_create_document_supplier,
    "_resolve_or_create_linked_invoice_supplier": _resolve_or_create_linked_invoice_supplier,
    "get_current_user": get_current_user,
    "get_db": get_db,
    "has_package_access": has_package_access,
    "require_project_access": require_project_access,
    "resolve_resource_company_actor": resolve_resource_company_actor,
    "warehouse_invoice_accounting_required": warehouse_invoice_accounting_required,
})

try:
    from backend.features.workflow_invoice.routes import register_workflow_invoice_module
except ModuleNotFoundError:
    from features.workflow_invoice.routes import register_workflow_invoice_module

register_workflow_invoice_module(app, {
    "workflow_token": lambda: WORKFLOW_TOKEN,
    "_float_or_zero": _float_or_zero,
    "_norm_base_unit": lambda value: _norm_base_unit(value),
    "_normalize_invoice_totals_payload": _normalize_invoice_totals_payload
})

try:
    from backend.features.warehouse_invoices.routes import register_warehouse_invoices_delete_module
except ModuleNotFoundError:
    from features.warehouse_invoices.routes import register_warehouse_invoices_delete_module

register_warehouse_invoices_delete_module(app, {
    "CLIENT_ACCOUNT_ROLES": CLIENT_ACCOUNT_ROLES,
    "LEADERSHIP_ROLES": LEADERSHIP_ROLES,
    "PLATFORM_STAFF_ROLES": PLATFORM_STAFF_ROLES,
    "_ensure_invoice_document_link_columns": _ensure_invoice_document_link_columns,
    "_lock_payment_document_writer": _lock_payment_document_writer,
    "_norm_base_unit": lambda value: _norm_base_unit(value),
    "_payment_ledger_available": _payment_ledger_available,
    "_positive_int_or_none": _positive_int_or_none,
    "_require_unmanaged_payment_document": _require_unmanaged_payment_document,
    "_run_project_ai_control_safely": lambda *args, **kwargs: _run_project_ai_control_safely(*args, **kwargs),
    "_sql_norm_unit": lambda column="unit": _sql_norm_unit(column),
    "get_current_user": get_current_user,
    "get_db": get_db,
    "require_project_or_warehouse_access": require_project_or_warehouse_access,
    "resolve_resource_company_actor": resolve_resource_company_actor,
})








try:
    from backend.features.material_aliases.routes import register_material_aliases_module
except ModuleNotFoundError:
    from features.material_aliases.routes import register_material_aliases_module


register_material_aliases_module(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "company_id_scope_filter": company_id_scope_filter,
    "can_see_all_company_data": can_see_all_company_data,
    "user_project_names": user_project_names,
    "read_roles": PROJECT_DOCUMENT_ROLES,
    "write_roles": (*LEADERSHIP_ROLES, "прораб", "главный_инженер", "сметчик", "снабженец", "кладовщик"),
    "require_project_access": require_project_access,
})

try:
    from backend.features.material_aliases.owned_routes import register_owned_aliases
except ModuleNotFoundError:
    from features.material_aliases.owned_routes import register_owned_aliases

register_owned_aliases(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "read_roles": PROJECT_DOCUMENT_ROLES,
    "write_roles": (*LEADERSHIP_ROLES, "прораб", "главный_инженер", "сметчик", "снабженец", "кладовщик"),
    "full_project_roles": BRIGADE_FULL_VIEW_ROLES,
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "client_account_roles": CLIENT_ACCOUNT_ROLES,
})

try:
    from backend.features.material_norms.routes import register_material_norms_module
except ModuleNotFoundError:
    from features.material_norms.routes import register_material_norms_module

register_material_norms_module(app, {
    "LEADERSHIP_ROLES": LEADERSHIP_ROLES,
    "PROJECT_DOCUMENT_ROLES": PROJECT_DOCUMENT_ROLES,
    "_norm_list": _norm_list,
    "get_db": get_db,
    "limit_offset_sql": limit_offset_sql,
    "require_project_access": require_project_access,
    "require_roles": require_roles,
    "require_company_roles": require_company_roles,
    "visible_project_names": visible_project_names
})









try:
    from backend.features.material_matching.names import _norm_key_text
except ModuleNotFoundError:
    from features.material_matching.names import _norm_key_text





try:
    from backend.features.material_norm_suggestions.routes import register_material_norm_suggestions_module
except ModuleNotFoundError:
    from features.material_norm_suggestions.routes import register_material_norm_suggestions_module

register_material_norm_suggestions_module(app, {
    "ESTIMATE_WRITE_ROLES": ESTIMATE_WRITE_ROLES,
    "LEADERSHIP_ROLES": LEADERSHIP_ROLES,
    "ModelGatewayError": ModelGatewayError,
    "PROJECT_DOCUMENT_ROLES": PROJECT_DOCUMENT_ROLES,
    "SUPPLY_SELECT": SUPPLY_SELECT,
    "YANDEX_API_KEY": YANDEX_API_KEY,
    "YANDEX_FOLDER_ID": YANDEX_FOLDER_ID,
    "_attach_supply_estimate_control": _attach_supply_estimate_control,
    "_enforce_supply_estimate_control": _enforce_supply_estimate_control,
    "_estimate_imported_quantity": _estimate_imported_quantity,
    "_estimate_item_type_backend": _estimate_item_type_backend,
    "_estimate_material_plan_issue_backend": _estimate_material_plan_issue_backend,
    "_load_active_norm_rules": _load_active_norm_rules,
    "_norm_base_unit": _norm_base_unit,
    "_norm_key_text": _norm_key_text,
    "_norm_list": _norm_list,
    "_norm_rule_matches": _norm_rule_matches,
    "_positive_int_or_none": _positive_int_or_none,
    "_resolve_supply_request_package": _resolve_supply_request_package,
    "_resolve_work_company_context": _resolve_work_company_context,
    "_row_get": _row_get,
    "_safe_float": _safe_float,
    "_supply_work_package": _supply_work_package,
    "_upsert_ai_finding": _upsert_ai_finding,
    "_work_no_material_norm_reason": _work_no_material_norm_reason,
    "effective_company_actors": effective_company_actors,
    "generate_yandex_text": lambda *args, **kwargs: generate_yandex_text(*args, **kwargs),
    "get_db": get_db,
    "require_project_access": require_project_access,
    "require_roles": require_roles,
    "visible_project_names": visible_project_names,
})
















try:
    from backend.features.quality_journals.routes import register_quality_journal_routes
except ModuleNotFoundError:
    from features.quality_journals.routes import register_quality_journal_routes

register_quality_journal_routes(app, {
    "CLIENT_ACCOUNT_ROLES": CLIENT_ACCOUNT_ROLES,
    "PLATFORM_STAFF_ROLES": PLATFORM_STAFF_ROLES,
    "PROJECT_DOCUMENT_ROLES": PROJECT_DOCUMENT_ROLES,
    "PROJECT_DOCUMENT_WRITE_ROLES": PROJECT_DOCUMENT_WRITE_ROLES,
    "WORKER_EXECUTION_ROLES": WORKER_EXECUTION_ROLES,
    "YANDEX_API_KEY": YANDEX_API_KEY,
    "YANDEX_FOLDER_ID": YANDEX_FOLDER_ID,
    "get_current_user": get_current_user,
    "get_db": get_db,
    "package_access_filter": package_access_filter,
    "visible_project_names": visible_project_names
})












try:
    from backend.features.supervisor_acts.routes import register_supervisor_acts_module
except ModuleNotFoundError:
    from features.supervisor_acts.routes import register_supervisor_acts_module


register_supervisor_acts_module(app, {
    "record_scope": project_record_scope,
    "get_current_user": get_current_user,
    "read_roles": PROJECT_DOCUMENT_ROLES,
    "write_roles": PROJECT_DOCUMENT_WRITE_ROLES,
})

try:
    from backend.features.tb_journal.routes import register_tb_journal
except ModuleNotFoundError:
    from features.tb_journal.routes import register_tb_journal

register_tb_journal(app, project_record_scope, get_current_user, PROJECT_DOCUMENT_ROLES,
                    JOURNAL_WRITE_ROLES, (*LEADERSHIP_ROLES, "прораб", "главный_инженер"))

try:
    from backend.features.tb_journal.ai_routes import register_tb_journal_module
except ModuleNotFoundError:
    from features.tb_journal.ai_routes import register_tb_journal_module

register_tb_journal_module(app, {
    "ModelGatewayError": ModelGatewayError,
    "PROJECT_DOCUMENT_ROLES": PROJECT_DOCUMENT_ROLES,
    "YANDEX_API_KEY": YANDEX_API_KEY,
    "YANDEX_FOLDER_ID": YANDEX_FOLDER_ID,
    "generate_yandex_text": lambda *args, **kwargs: generate_yandex_text(*args, **kwargs),
    "get_current_user": get_current_user,
    "project_record_scope": project_record_scope
})

try:
    from backend.features.inspection_orders.routes import register_inspection_orders_module
except ModuleNotFoundError:
    from features.inspection_orders.routes import register_inspection_orders_module


register_inspection_orders_module(app, {
    "record_scope": project_record_scope,
    "get_current_user": get_current_user,
    "read_roles": PROJECT_DOCUMENT_ROLES,
    "write_roles": PROJECT_DOCUMENT_WRITE_ROLES,
})

try:
    from backend.features.expense_reports.routes import register_expense_reports_module
except ModuleNotFoundError:
    from features.expense_reports.routes import register_expense_reports_module


register_expense_reports_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "finance_roles": FINANCE_ROLES,
})

def _supplier_invoice_internal_visibility_filter(company_actors):
    allowed_roles = {value for value in SUPPLIER_INVOICE_VIEW_ROLES if value != "поставщик"}
    clauses = []
    params = []
    for actor in company_actors or []:
        company_id = _positive_int_or_none(actor.get("companyId") or actor.get("company_id"))
        role = actor.get("role") or ""
        if not company_id or role not in allowed_roles:
            continue

        actor_clauses = ["si.company_id=%s"]
        actor_params = [company_id]
        if role not in FINANCE_ROLES:
            projects = user_project_names(actor)
            if not projects:
                continue
            actor_clauses.append("si.project_name = ANY(%s)")
            actor_params.append(projects)
            if role in PACKAGE_LIMIT_ROLES:
                packages = user_package_names(actor)
                if role != "прораб" and not packages:
                    continue
                if packages:
                    actor_clauses.append("COALESCE(NULLIF(si.work_package,''),'Основная') = ANY(%s)")
                    actor_params.append(packages)

        clauses.append("(" + " AND ".join(actor_clauses) + ")")
        params.extend(actor_params)
    if not clauses:
        return "FALSE", []
    return "(" + " OR ".join(clauses) + ")", params


try:
    from backend.features.supplier_invoices.routes import register_supplier_invoices_module
except ModuleNotFoundError:
    from features.supplier_invoices.routes import register_supplier_invoices_module

register_supplier_invoices_module(app, {
    "CLIENT_ACCOUNT_ROLES": CLIENT_ACCOUNT_ROLES,
    "FINANCE_ROLES": FINANCE_ROLES,
    "PLATFORM_STAFF_ROLES": PLATFORM_STAFF_ROLES,
    "_company_id_for_project_or_user": _company_id_for_project_or_user,
    "_ensure_invoice_document_link_columns": _ensure_invoice_document_link_columns,
    "_ensure_supply_runtime_columns": _ensure_supply_runtime_columns,
    "_ensure_warehouse_invoice_accounting_columns": _ensure_warehouse_invoice_accounting_columns,
    "_find_existing_supplier_invoice_duplicate": _find_existing_supplier_invoice_duplicate,
    "_float_or_zero": _float_or_zero,
    "_json_list_or_empty": _json_list_or_empty,
    "_lock_legacy_supply_writer": _lock_legacy_supply_writer,
    "_lock_payment_document_writer": _lock_payment_document_writer,
    "_normalize_supplier_name_key": _normalize_supplier_name_key,
    "_payment_ledger_available": _payment_ledger_available,
    "_positive_int_or_none": _positive_int_or_none,
    "_remember_supplier_alias": _remember_supplier_alias,
    "_require_unmanaged_payment_document": _require_unmanaged_payment_document,
    "_resolve_work_company_context": _resolve_work_company_context,
    "_row_get": _row_get,
    "_supplier_find_match": _supplier_find_match,
    "_supplier_invoice_internal_visibility_filter": _supplier_invoice_internal_visibility_filter,
    "_update_supplier_missing_fields": _update_supplier_missing_fields,
    "current_supplier_access_ids": current_supplier_access_ids,
    "current_supplier_ids": current_supplier_ids,
    "effective_company_actors": effective_company_actors,
    "get_current_user": get_current_user,
    "get_db": get_db,
    "has_package_access": has_package_access,
    "limit_offset_sql": limit_offset_sql,
    "log_audit": lambda *args, **kwargs: log_audit(*args, **kwargs),
    "require_project_access": require_project_access,
    "require_row_project_access": require_row_project_access,
    "resolve_resource_company_actor": resolve_resource_company_actor,
    "supplier_invoice_visibility_filter": supplier_invoice_visibility_filter,
    "supplier_offer_visibility_filter": supplier_offer_visibility_filter,
    "visible_project_names": visible_project_names,
    "warehouse_invoice_accounting_required": warehouse_invoice_accounting_required,
})
try:
    from backend.features.supplier_invoices.routes import (
        create_supplier_invoice,
        delete_supplier_invoice,
        list_supplier_invoices,
        update_supplier_invoice,
    )
except ModuleNotFoundError:
    from features.supplier_invoices.routes import (
        create_supplier_invoice,
        delete_supplier_invoice,
        list_supplier_invoices,
        update_supplier_invoice,
    )

try:
    from backend.features.warranty_defects.routes import register_warranty_defects_module
except ModuleNotFoundError:
    from features.warranty_defects.routes import register_warranty_defects_module


register_warranty_defects_module(app, {
    "get_current_user": get_current_user,
    "record_scope": project_record_scope,
    "get_db": get_db,
    "require_roles": require_roles,
    "read_roles": PROJECT_DOCUMENT_ROLES,
    "write_roles": PROJECT_DOCUMENT_WRITE_ROLES,
    "leadership_roles": LEADERSHIP_ROLES,
    "visible_project_names": visible_project_names,
    "user_project_names": user_project_names,
    "require_project_access": require_project_access,
    "require_row_project_access": require_row_project_access,
})




try:
    from backend.features.audit_ownership.routes import register_audit_log_module
except ModuleNotFoundError:
    from features.audit_ownership.routes import register_audit_log_module


register_audit_log_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "allowed_roles": (*LEADERSHIP_ROLES, "бухгалтер"),
})

try:
    from backend.features.api_error_ownership.routes import register_api_errors_module
except ModuleNotFoundError:
    from features.api_error_ownership.routes import register_api_errors_module


register_api_errors_module(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "leadership_roles": LEADERSHIP_ROLES,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "client_error_logging_enabled": CLIENT_ERROR_LOGGING_ENABLED,
    "client_error_last_submit": CLIENT_ERROR_LAST_SUBMIT,
    "client_error_rate_limit_seconds": CLIENT_ERROR_RATE_LIMIT_SECONDS,
    "clip_api_error_text": _clip_api_error_text,
    "request_user_snapshot": _request_user_snapshot,
    "utc_now_iso": _utc_now_iso,
    "app_version": _app_version,
    "count_table": _count_table,
    "storage_backend": STORAGE_BACKEND,
    "s3_enabled": _s3_enabled,
    "s3_missing_config_keys": _s3_missing_config_keys,
    "s3_endpoint_url": S3_ENDPOINT_URL,
    "s3_bucket": S3_BUCKET,
    "s3_public_url": S3_PUBLIC_URL,
    "s3_prefix": S3_PREFIX,
    "max_upload_bytes": MAX_UPLOAD_BYTES,
    "upload_dir": UPLOAD_DIR,
    "limited_dir_stats": _limited_dir_stats,
    "latest_backup_status": _latest_backup_status,
})

try:
    from backend.features.master_profiles.routes import register_master_profiles_module
except ModuleNotFoundError:
    from features.master_profiles.routes import register_master_profiles_module


register_master_profiles_module(app, {
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "finance_roles": FINANCE_ROLES,
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
    "user_project_names": user_project_names,
    "log_audit": log_audit,
})

try:
    from backend.features.timesheet.routes import register_timesheet_module
except ModuleNotFoundError:
    from features.timesheet.routes import register_timesheet_module


register_timesheet_module(app, {
    "user_project_names": user_project_names,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "staff_view_roles": STAFF_VIEW_ROLES,
    "staff_manage_roles": STAFF_MANAGE_ROLES,
    "log_audit": log_audit,
})

try:
    from backend.features.interim_acts.routes import register_interim_acts_module
except ModuleNotFoundError:
    from features.interim_acts.routes import register_interim_acts_module


register_interim_acts_module(app, {
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "lock_settlement": _lock_legacy_work_settlement,
    "require_legacy_work": work_settlement_guards.require_legacy_work,
    "require_legacy_interim": work_settlement_guards.require_legacy_interim,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "require_roles": require_roles,
    "contract_roles": CONTRACT_ROLES,
    "finance_roles": FINANCE_ROLES,
    "delete_roles": (*LEADERSHIP_ROLES, "бухгалтер"),
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
    "visible_project_names": visible_project_names,
    "package_access_filter": package_access_filter,
    "require_project_access": require_project_access,
    "has_package_access": has_package_access,
    "require_row_project_access": require_row_project_access,
    "confirmed_execution_total_for_act": _confirmed_execution_total_for_act,
    "resolve_project_payment_actor": _resolve_project_payment_actor,
    "daily_work_act_source_type": DAILY_WORK_ACT_SOURCE_TYPE,
    "interim_act_locked_statuses": INTERIM_ACT_LOCKED_STATUSES,
    "log_audit": log_audit,
})

try:
    from backend.features.supplier_invoice_templates.routes import register_supplier_invoice_templates_module
except ModuleNotFoundError:
    from features.supplier_invoice_templates.routes import register_supplier_invoice_templates_module


register_supplier_invoice_templates_module(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "warehouse_roles": WAREHOUSE_ROLES,
    "supplier_invoice_template_row": _supplier_invoice_template_row,
    "supplier_invoice_template_key": _supplier_invoice_template_key,
    "scan_invoice_supplier_name": _scan_invoice_supplier_name,
    "resolve_work_company_context": _resolve_work_company_context,
    "log_audit": log_audit,
})


try:
    from backend.features.warehouse_distribution import register_warehouse_distribution_module
except ModuleNotFoundError:
    from features.warehouse_distribution import register_warehouse_distribution_module

register_warehouse_distribution_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "apply_movement": _apply_warehouse_movement,
    "movement_model": WarehouseMovementModel,
    "detect_cable_info": _detect_cable_info,
    "normalize_unit": _norm_base_unit,
    "finance_roles": FINANCE_ROLES,
})

try:
    from backend.features.document_versions.routes import register_document_versions_module
except ModuleNotFoundError:
    from features.document_versions.routes import register_document_versions_module


register_document_versions_module(app, {
    "record_scope": project_record_scope,
    "get_current_user": get_current_user,
    "package_access_filter": package_access_filter,
    "project_document_roles": PROJECT_DOCUMENT_ROLES,
})

try:
    from backend.features.online_presence.routes import register_online_presence_module
except ModuleNotFoundError:
    from features.online_presence.routes import register_online_presence_module


register_online_presence_module(app, {
    "get_current_user": participant_or_company_user,
})

try:
    from backend.features.project_payment_access.routes import register_project_payments_module
except ModuleNotFoundError:
    from features.project_payment_access.routes import register_project_payments_module


register_project_payments_module(app, {
    "lock_settlement": _lock_legacy_work_settlement,
    "require_legacy_project_payment": work_settlement_guards.require_legacy_project_payment,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "finance_roles": FINANCE_ROLES,
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "client_account_roles": CLIENT_ACCOUNT_ROLES,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "resolve_project_payment_actor": _resolve_project_payment_actor,
    "positive_int_or_none": _positive_int_or_none,
    "require_project_access": require_project_access,
    "has_package_access": has_package_access,
})


try:
    from backend.features.vk_notifications.routes import register_vk_notifications_module
except ModuleNotFoundError:
    from features.vk_notifications.routes import register_vk_notifications_module

register_vk_notifications_module(app, {
    "VK_TOKEN": VK_TOKEN,
    "get_current_user": get_current_user,
    "get_db": get_db
})


try:
    from backend.features.accountable_payments.routes import register_accountable_payments_module
except ModuleNotFoundError:
    from features.accountable_payments.routes import register_accountable_payments_module


register_accountable_payments_module(app, {
    'receipt_project_access': has_project_access,
    'cash_book': True,
    "require_legacy_interim": work_settlement_guards.require_legacy_interim,
    "has_package_access": has_package_access,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "require_roles": require_roles,
    "finance_roles": FINANCE_ROLES,
})


try:
    from backend.features.own_expenses.routes import register_own_expenses_module
except ModuleNotFoundError:
    from features.own_expenses.routes import register_own_expenses_module


register_own_expenses_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "require_roles": require_roles,
    "own_expense_roles": OWN_EXPENSE_ROLES,
    "own_expense_review_roles": OWN_EXPENSE_REVIEW_ROLES,
    "finance_roles": FINANCE_ROLES,
    "leadership_roles": LEADERSHIP_ROLES,
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
    "warehouse_roles": WAREHOUSE_ROLES,
    "own_expense_no_project_category": OWN_EXPENSE_NO_PROJECT_CATEGORY,
    "require_project_access": require_project_access,
    "user_project_names": user_project_names,
    "safe_project_list": _safe_project_list,
    "safe_float": _safe_float,
    "supply_work_package": _supply_work_package,
    "create_warehouse_invoice_record": _create_warehouse_invoice_record,
})

try:
    from backend.features.materials.routes import register_materials_module
except ModuleNotFoundError:
    from features.materials.routes import register_materials_module


register_materials_module(app, {
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "require_roles": require_roles,
    "main_warehouse_write_roles": MAIN_WAREHOUSE_WRITE_ROLES,
    "material_price_history_roles": MATERIAL_PRICE_HISTORY_ROLES,
    "finance_roles": FINANCE_ROLES,
    "user_project_names": user_project_names,
    "package_access_filter": package_access_filter,
    "can_see_warehouse_data": can_see_warehouse_data,
    "require_project_or_warehouse_access": require_project_or_warehouse_access,
    "has_package_access": has_package_access,
    "limit_offset_sql": limit_offset_sql,
    "norm_base_unit": _norm_base_unit,
    "log_audit": log_audit,
})

try:
    from backend.features.projects.routes import register_projects_module
except ModuleNotFoundError:
    from features.projects.routes import register_projects_module


register_projects_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "require_roles": require_roles,
    "leadership_roles": LEADERSHIP_ROLES,
    "project_card_write_roles": PROJECT_CARD_WRITE_ROLES,
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
    "project_public_select": PROJECT_PUBLIC_SELECT,
    "project_access_helpers": _project_access_helpers,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "require_project_access": require_project_access,
    "log_audit": log_audit,
})

try:
    from backend.features.rooms.routes import register_rooms_module
except ModuleNotFoundError:
    from features.rooms.routes import register_rooms_module


register_rooms_module(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "read_roles": (*PROJECT_DOCUMENT_ROLES, *PLATFORM_STAFF_ROLES),
    "write_roles": PROJECT_WRITE_ROLES,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "full_view_roles": ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик"),
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "run_project_ai_control_safely": _run_project_ai_control_safely,
})

try:
    from backend.features.supplier_access.procurement_scope import authorize_procurement_document, procurement_read_cursor, explicit_supplier_targets
    from backend.features.supplier_access.directory_routes import register_supplier_directory_module
except ModuleNotFoundError:
    from features.supplier_access.procurement_scope import authorize_procurement_document, procurement_read_cursor, explicit_supplier_targets
    from features.supplier_access.directory_routes import register_supplier_directory_module


register_supplier_directory_module(app, {
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "client_account_roles": CLIENT_ACCOUNT_ROLES,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "require_roles": require_roles,
    "supply_roles": SUPPLY_ROLES,
    "warehouse_roles": WAREHOUSE_ROLES,
    "finance_roles": FINANCE_ROLES,
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
    "leadership_roles": LEADERSHIP_ROLES,
    "current_supplier_ids": current_supplier_ids,
    "supplier_relation_metadata": _supplier_relation_metadata,
    "supplier_find_match": _supplier_find_match,
    "remember_supplier_alias": _remember_supplier_alias,
    "remember_supplier_duplicate_alias": _remember_supplier_duplicate_alias,
    "supplier_related_ids": supplier_related_ids,
    "row_get": _row_get,
    "log_audit": log_audit,
})

try:
    from backend.features.staff.routes import register_staff_module
except ModuleNotFoundError:
    from features.staff.routes import register_staff_module


register_staff_module(app, {
    "send_email": _send_email,
    "skip_password_reset_email": _should_skip_password_reset_email,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "require_roles": require_roles,
    "staff_view_roles": STAFF_VIEW_ROLES,
    "staff_manage_roles": STAFF_MANAGE_ROLES,
    "staff_full_view_roles": STAFF_FULL_VIEW_ROLES,
    "user_project_names": user_project_names,
    "safe_project_list": _safe_project_list,
    "prepare_user_access_scope": _prepare_user_access_scope,
    "date_or_none": _date_or_none,
    "log_audit": log_audit,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
})

try:
    from backend.features.supplier_offers.routes import register_supplier_offers_module
except ModuleNotFoundError:
    from features.supplier_offers.routes import register_supplier_offers_module


# Inert until schema rehearsal and the deal-document rollout checkpoint.
automatic_supplier_contract_reuse = None
if os.getenv("SUPPLIER_DEAL_PARTIES_ENABLED", "0") == "1":
    try:
        from backend.features.supplier_deal_parties.routes import register_supplier_deal_parties_module
    except ModuleNotFoundError:
        from features.supplier_deal_parties.routes import register_supplier_deal_parties_module
    supplier_deal_dependencies = {
        "get_db": get_db,
        "get_current_user": get_current_user,
        "resolve_resource_company_actor": resolve_resource_company_actor,
        "current_supplier_ids": current_supplier_access_ids,
        "require_project_access": require_project_or_warehouse_access,
        "has_package_access": has_package_access,
        "platform_staff_roles": PLATFORM_STAFF_ROLES,
        "client_account_roles": CLIENT_ACCOUNT_ROLES,
    }
    register_supplier_deal_parties_module(app, supplier_deal_dependencies)
    # Separate checkpoint: requires migration 0010; never enabled implicitly.
    if os.getenv("SUPPLIER_CONTRACT_SNAPSHOTS_ENABLED", "0") == "1":
        try:
            from backend.features.supplier_deal_parties.contracts import register_supplier_contracts_module
        except ModuleNotFoundError:
            from features.supplier_deal_parties.contracts import register_supplier_contracts_module
        register_supplier_contracts_module(app, supplier_deal_dependencies)
        try:
            from backend.features.supplier_deal_parties.automatic_reuse import build_automatic_reuse
        except ModuleNotFoundError:
            from features.supplier_deal_parties.automatic_reuse import build_automatic_reuse
        automatic_supplier_contract_reuse = build_automatic_reuse(supplier_deal_dependencies)
        if os.getenv('SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED', '0') == '1':
            try:
                from backend.features.supplier_deal_parties.document_routes import register_document_contract_routes
            except ModuleNotFoundError:
                from features.supplier_deal_parties.document_routes import register_document_contract_routes
            register_document_contract_routes(app, supplier_deal_dependencies)
            if os.getenv('SUPPLIER_LEGACY_CONTRACT_BINDING_ENABLED', '0') == '1':
                try:
                    from backend.features.supplier_deal_parties.legacy_binding_routes import register_legacy_binding_routes
                except ModuleNotFoundError:
                    from features.supplier_deal_parties.legacy_binding_routes import register_legacy_binding_routes
                register_legacy_binding_routes(app, supplier_deal_dependencies)
            if os.getenv('SUPPLIER_LEGACY_LINE_REVIEW_ENABLED', '0') == '1':
                try:
                    from backend.features.supplier_payments.legacy_line_routes import register_legacy_line_review_routes
                except ModuleNotFoundError:
                    from features.supplier_payments.legacy_line_routes import register_legacy_line_review_routes
                register_legacy_line_review_routes(app, supplier_deal_dependencies)

try:
    from backend.features.supplier_offers.delivery_document import enrich_delivery_documents as _enrich_delivery_documents
except ModuleNotFoundError:
    from features.supplier_offers.delivery_document import enrich_delivery_documents as _enrich_delivery_documents

register_supplier_offers_module(app, {
    "automatic_contract_reuse": automatic_supplier_contract_reuse,
    "contract_bindings_enabled": (
        os.getenv('SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED', '0') == '1'
        and os.getenv('SUPPLIER_DEAL_PARTIES_ENABLED', '0') == '1'
        and os.getenv('SUPPLIER_CONTRACT_SNAPSHOTS_ENABLED', '0') == '1'
    ),
    "_update_supply_flow_status_after_delivery": _update_supply_flow_status_after_delivery,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "require_roles": require_roles,
    "SUPPLY_ROLES": SUPPLY_ROLES,
    "SUPPLY_INTERNAL_ROLES": SUPPLY_INTERNAL_ROLES,
    "LEADERSHIP_ROLES": LEADERSHIP_ROLES,
    "WORKER_EXECUTION_ROLES": WORKER_EXECUTION_ROLES,
    "PACKAGE_LIMIT_ROLES": PACKAGE_LIMIT_ROLES,
    "PLATFORM_STAFF_ROLES": PLATFORM_STAFF_ROLES,
    "CLIENT_ACCOUNT_ROLES": CLIENT_ACCOUNT_ROLES,
    "OFFERS_SELECT": OFFERS_SELECT,
    "DELIVERY_SELECT": DELIVERY_SELECT,
    "enrich_delivery_documents": _enrich_delivery_documents,
    "supplier_group_scope_ids": supplier_group_scope_ids,
    "_require_supplier_offer_visibility": _require_supplier_offer_visibility,
    "_log_supplier_offer_event": _log_supplier_offer_event,
    "_supplier_offer_event_payload": _supplier_offer_event_payload,
    "_ensure_supplier_offer_events_table": _ensure_supplier_offer_events_table,
    "_ensure_supply_request_recipients_table": _ensure_supply_request_recipients_table,
    "_ensure_supply_runtime_columns": _ensure_supply_runtime_columns,
    "_find_existing_supplier_invoice_duplicate": _find_existing_supplier_invoice_duplicate,
    "_find_supply_request_recipient": _find_supply_request_recipient,
    "_float_or_zero": _float_or_zero,
    "_json_list_or_empty": _json_list_or_empty,
    "_norm_base_unit": _norm_base_unit,
    "_norm_key_text": _norm_key_text,
    "_normalize_supplier_ids": _normalize_supplier_ids,
    "_positive_int_or_none": _positive_int_or_none,
    "_resolve_work_company_context": _resolve_work_company_context,
    "_supply_work_package": _supply_work_package,
    "current_supplier_ids": current_supplier_access_ids,
    "supplier_owner_ids": current_supplier_ids,
    "has_package_access": has_package_access,
    "package_access_filter": package_access_filter,
    "require_project_or_warehouse_access": require_project_or_warehouse_access,
    "user_project_names": user_project_names,
})

try:
    from backend.features.expenses.routes import register_expenses_module
except ModuleNotFoundError:
    from features.expenses.routes import register_expenses_module


register_expenses_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "finance_roles": FINANCE_ROLES,
})

try:
    from backend.features.agent_jobs import register_agent_jobs_module
    from backend.features.audit_ownership.runtime import (
        insert_audit_event as insert_agent_job_audit_event,
    )
except ModuleNotFoundError:
    from features.agent_jobs import register_agent_jobs_module
    from features.audit_ownership.runtime import (
        insert_audit_event as insert_agent_job_audit_event,
    )

register_agent_jobs_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "read_roles": LEADERSHIP_ROLES,
    "cancel_roles": LEADERSHIP_ROLES,
    "insert_audit_event": insert_agent_job_audit_event,
})

try:
    from backend.features.ai_findings import register_ai_findings_module
except ModuleNotFoundError:
    from features.ai_findings import register_ai_findings_module

register_ai_findings_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "read_roles": PROJECT_DOCUMENT_ROLES,
    "write_roles": (*PROJECT_DOCUMENT_WRITE_ROLES, *WORKER_EXECUTION_ROLES),
    "update_roles": PROJECT_DOCUMENT_ROLES,
    "full_view_roles": ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик"),
    "finding_select": AI_FINDING_SELECT,
    "upsert_finding": lambda cur, payload, actor, project: _upsert_ai_finding(cur, payload, actor, project)[0],
})

try:
    from backend.features.ai_tasks import register_ai_tasks_module
except ModuleNotFoundError:
    from features.ai_tasks import register_ai_tasks_module

register_ai_tasks_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "read_roles": PROJECT_DOCUMENT_ROLES,
    "write_roles": (*PROJECT_DOCUMENT_WRITE_ROLES, *WORKER_EXECUTION_ROLES, "снабженец", "кладовщик"),
    "update_roles": PROJECT_DOCUMENT_ROLES,
    "full_view_roles": ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик"),
    "platform_task_roles": PLATFORM_STAFF_ROLES,
    "task_select": AI_TASK_SELECT,
    "insert_task": lambda cur, payload, actor, owner: _insert_ai_task(cur, payload, actor, owner),
    "close_duplicates": _close_duplicate_ai_tasks,
    "dedupe_key": _ai_task_dedupe_key,
    "system_project_name": SYSTEM_PROJECT_NAME,
})

try:
    from backend.features.project_events import register_project_events_module
except ModuleNotFoundError:
    from features.project_events import register_project_events_module

register_project_events_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "read_roles": FINANCE_ROLES,
    "full_view_roles": FINANCE_ROLES,
})

try:
    from backend.features.material_packaging import register_material_packaging_module
except ModuleNotFoundError:
    from features.material_packaging import register_material_packaging_module

register_material_packaging_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "log_audit": log_audit,
    "read_roles": WAREHOUSE_ROLES,
    "write_roles": MAIN_WAREHOUSE_WRITE_ROLES,
})

try:
    from backend.features.ai_control import register_ai_control_module
    from backend.features.ai_findings.service import resolve_project_owner as resolve_ai_control_project_owner
except ModuleNotFoundError:
    from features.ai_control import register_ai_control_module
    from features.ai_findings.service import resolve_project_owner as resolve_ai_control_project_owner

register_ai_control_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "get_ai_control_runner": get_ai_control_runner,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "resolve_project_owner": resolve_ai_control_project_owner,
    "require_project_access": require_project_access,
    "run_project_ai_control": _run_project_ai_control,
    "generate_roles": PROJECT_DOCUMENT_WRITE_ROLES,
    "run_roles": (*PROJECT_DOCUMENT_WRITE_ROLES, "кладовщик", "снабженец", *WORKER_EXECUTION_ROLES),
    "run_all_roles": (*LEADERSHIP_ROLES, "главный_инженер", "сметчик"),
    "system_actor_for_project": _ai_system_user,
})

try:
    from backend.features.ai_summary import register_ai_summary_module
except ModuleNotFoundError:
    from features.ai_summary import register_ai_summary_module

register_ai_summary_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "project_document_roles": PROJECT_DOCUMENT_ROLES,
    "full_view_roles": ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик"),
})

try:
    from backend.features.estimate_generation.routes import register_estimate_generation_module
except ModuleNotFoundError:
    from features.estimate_generation.routes import register_estimate_generation_module

register_estimate_generation_module(app, {
    "LEADERSHIP_ROLES": LEADERSHIP_ROLES,
    "ModelGatewayError": ModelGatewayError,
    "PACKAGE_LIMIT_ROLES": PACKAGE_LIMIT_ROLES,
    "YANDEX_API_KEY": YANDEX_API_KEY,
    "YANDEX_FOLDER_ID": YANDEX_FOLDER_ID,
    "_resolve_work_company_context": _resolve_work_company_context,
    "_run_project_ai_control_safely": lambda *args, **kwargs: _run_project_ai_control_safely(*args, **kwargs),
    "effective_company_actors": effective_company_actors,
    "generate_yandex_text": lambda *args, **kwargs: generate_yandex_text(*args, **kwargs),
    "get_db": get_db,
    "has_package_access": has_package_access,
    "require_project_access": require_project_access,
    "require_roles": require_company_roles,
})

try:
    from backend.features.pricelists.from_estimate_routes import register_pricelist_from_estimate_module
except ModuleNotFoundError:
    from features.pricelists.from_estimate_routes import register_pricelist_from_estimate_module

register_pricelist_from_estimate_module(app, {
    "PRICELIST_MANAGE_ROLES": PRICELIST_MANAGE_ROLES,
    "_estimate_imported_quantity": _estimate_imported_quantity,
    "_estimate_item_type_backend": _estimate_item_type_backend,
    "_estimate_scaled_unit": _estimate_scaled_unit,
    "get_db": get_db,
    "require_estimate_access": require_estimate_access,
    "require_roles": require_company_roles,
})

try:
    from backend.features.pricelists.generate_routes import register_pricelist_generation_module
except ModuleNotFoundError:
    from features.pricelists.generate_routes import register_pricelist_generation_module

register_pricelist_generation_module(app, {
    "ModelGatewayError": ModelGatewayError,
    "PRICELIST_MANAGE_ROLES": PRICELIST_MANAGE_ROLES,
    "YANDEX_API_KEY": YANDEX_API_KEY,
    "YANDEX_FOLDER_ID": YANDEX_FOLDER_ID,
    "generate_yandex_text": lambda *args, **kwargs: generate_yandex_text(*args, **kwargs),
    "get_db": get_db,
    "require_roles": require_company_roles,
})

try:
    from backend.features.work_acceptance import records as work_acceptance_records
except ModuleNotFoundError:
    from features.work_acceptance import records as work_acceptance_records

try:
    from backend.features.hidden_works.routes import register_hidden_works_module
except ModuleNotFoundError:
    from features.hidden_works.routes import register_hidden_works_module

register_hidden_works_module(app, {
    "FINANCE_ROLES": FINANCE_ROLES,
    "JOURNAL_WRITE_ROLES": JOURNAL_WRITE_ROLES,
    "ModelGatewayError": ModelGatewayError,
    "PACKAGE_LIMIT_ROLES": PACKAGE_LIMIT_ROLES,
    "PROJECT_DOCUMENT_CONTENT_WRITE_ROLES": PROJECT_DOCUMENT_CONTENT_WRITE_ROLES,
    "PROJECT_DOCUMENT_WRITE_ROLES": PROJECT_DOCUMENT_WRITE_ROLES,
    "WORKER_EXECUTION_ROLES": WORKER_EXECUTION_ROLES,
    "YANDEX_API_KEY": YANDEX_API_KEY,
    "YANDEX_FOLDER_ID": YANDEX_FOLDER_ID,
    "_lock_legacy_work_settlement": _lock_legacy_work_settlement,
    "_resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "generate_yandex_text": lambda *args, **kwargs: generate_yandex_text(*args, **kwargs),
    "get_current_user": get_current_user,
    "get_db": get_db,
    "hidden_act_internal_actor": hidden_act_internal_actor,
    "hidden_work_effective_status": hidden_work_effective_status,
    "log_audit": lambda **kwargs: log_audit(**kwargs),
    "package_access_filter": package_access_filter,
    "project_record_scope": project_record_scope,
    "require_hidden_work_actor_access": require_hidden_work_actor_access,
    "require_row_project_access": require_row_project_access,
    "save_doc_version": save_doc_version,
    "visible_project_names": visible_project_names,
    "work_acceptance_records": work_acceptance_records
})







try:
    from backend.features.estimate_chat import register_estimate_chat_module
except ModuleNotFoundError:
    from features.estimate_chat import register_estimate_chat_module

register_estimate_chat_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "estimate_visibility_filter": estimate_visibility_filter,
    "resolve_estimate_parent": resolve_estimate_parent,
    "project_document_roles": PROJECT_DOCUMENT_ROLES,
    "full_view_roles": ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик"),
    "package_limit_roles": PACKAGE_LIMIT_ROLES,
    "active_only_roles": (*WORKER_EXECUTION_ROLES, "прораб"),
    "customer_roles": ("заказчик",),
    "package_optional_roles": ("прораб",),
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
    "clear_roles": (*FINANCE_ROLES, "прораб", "главный_инженер", "сметчик"),
    "generate_answer": _generate_estimate_chat_answer,
})


try:
    from backend.features.invoice_scan.scan_helpers import (
        _close_json_prefix,
        _compact_ai_json_text,
        _extract_invoice_scan_pdf_text,
        _invoice_scan_ai_content,
        _invoice_scan_json_format,
        _invoice_scan_pdf_bytes,
        _invoice_scan_pdftoppm_bin,
        _parse_ai_json_object,
        _render_invoice_scan_pdf_pages,
    )
except ModuleNotFoundError:
    from features.invoice_scan.scan_helpers import (
        _close_json_prefix,
        _compact_ai_json_text,
        _extract_invoice_scan_pdf_text,
        _invoice_scan_ai_content,
        _invoice_scan_json_format,
        _invoice_scan_pdf_bytes,
        _invoice_scan_pdftoppm_bin,
        _parse_ai_json_object,
        _render_invoice_scan_pdf_pages,
    )

try:
    from backend.features.invoice_scan.routes import register_invoice_scan_module
except ModuleNotFoundError:
    from features.invoice_scan.routes import register_invoice_scan_module

register_invoice_scan_module(app, {
    "ModelGatewayError": ModelGatewayError,
    "ModelInputPart": ModelInputPart,
    "PHYSICAL_RECEIPT_ROLES": PHYSICAL_RECEIPT_ROLES,
    "YANDEX_API_KEY": YANDEX_API_KEY,
    "YANDEX_FOLDER_ID": YANDEX_FOLDER_ID,
    "_find_supplier_invoice_template": _find_supplier_invoice_template,
    "_invoice_scan_ai_content": _invoice_scan_ai_content,
    "_invoice_scan_json_format": _invoice_scan_json_format,
    "_normalize_invoice_totals_payload": _normalize_invoice_totals_payload,
    "_parse_ai_json_object": _parse_ai_json_object,
    "_resolve_work_company_context": _resolve_work_company_context,
    "_scan_invoice_supplier_name": _scan_invoice_supplier_name,
    "_supplier_invoice_template_json": _supplier_invoice_template_json,
    "_supplier_invoice_template_row": _supplier_invoice_template_row,
    "generate_yandex_parts": lambda *args, **kwargs: generate_yandex_parts(*args, **kwargs),
    "generate_yandex_text": lambda *args, **kwargs: generate_yandex_text(*args, **kwargs),
    "get_db": get_db,
    "require_roles": require_roles
})
try:
    from backend.features.invoice_scan.routes import scan_invoice
except ModuleNotFoundError:
    from features.invoice_scan.routes import scan_invoice

try:
    from backend.features.platform_admin import (
        PLATFORM_MANAGE_ROLES,
        PLATFORM_VIEW_ROLES,
        get_platform_tariff,
        register_client_contract_routes,
        register_company_feature_routes,
        register_licensor_profile_routes,
        register_platform_admin_routes,
        write_platform_audit,
    )
except ModuleNotFoundError:
    from features.platform_admin import (
        PLATFORM_MANAGE_ROLES,
        PLATFORM_VIEW_ROLES,
        get_platform_tariff,
        register_client_contract_routes,
        register_company_feature_routes,
        register_licensor_profile_routes,
        register_platform_admin_routes,
        write_platform_audit,
    )

from backend.features.marketing.pilot import register_pilot
register_pilot(app, get_db, require_roles, company_scoped_user, write_platform_audit)

register_platform_admin_routes(app, {
    "send_email": _send_email,
    "skip_password_reset_email": _should_skip_password_reset_email,
    "log_audit": log_audit,
    "auth_secret": AUTH_SECRET,
    "app_public_url": APP_PUBLIC_URL,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "require_roles": require_roles,
    "save_upload_file": save_upload_file,
    "save_upload_bytes": save_upload_bytes,
    "yandex_api_key": YANDEX_API_KEY,
    "yandex_folder_id": YANDEX_FOLDER_ID,
})

register_company_feature_routes(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "require_roles": require_roles,
    "manage_roles": PLATFORM_MANAGE_ROLES,
    "write_audit": write_platform_audit,
})

register_licensor_profile_routes(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "view_roles": PLATFORM_VIEW_ROLES,
    "manage_roles": PLATFORM_MANAGE_ROLES,
    "write_audit": write_platform_audit,
})

register_client_contract_routes(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "view_roles": PLATFORM_VIEW_ROLES,
    "manage_roles": PLATFORM_MANAGE_ROLES,
    "tariff_for_plan": get_platform_tariff,
    "write_audit": write_platform_audit,
    "save_upload_bytes": save_upload_bytes,
})

try:
    from backend.features.client_account import register_client_account_routes
except ModuleNotFoundError:
    from features.client_account import register_client_account_routes

register_client_account_routes(app, {
    "get_db": get_db,
    "require_roles": require_roles,
})

try:
    from backend.features.company_context import register_company_context_module
    from backend.features.company_context.service import effective_company_user, resolve_request_company_context
except ModuleNotFoundError:
    from features.company_context import register_company_context_module
    from features.company_context.service import effective_company_user, resolve_request_company_context

register_company_context_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "client_account_roles": CLIENT_ACCOUNT_ROLES,
})

try:
    from backend.features.company_data_export import register_company_data_export_routes
except ModuleNotFoundError:
    from features.company_data_export import register_company_data_export_routes

register_company_data_export_routes(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "resolve_request_company_context": resolve_request_company_context,
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "client_account_roles": CLIENT_ACCOUNT_ROLES,
    "manage_roles": PLATFORM_MANAGE_ROLES,
})

try:
    from backend.features.pd_incidents import register_pd_incident_routes
except ModuleNotFoundError:
    from features.pd_incidents import register_pd_incident_routes

register_pd_incident_routes(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "write_audit": write_platform_audit,
    "send_email": _send_email,
})

try:
    from backend.features.company_messages import register_company_messages_module
except ModuleNotFoundError:
    from features.company_messages import register_company_messages_module

register_company_messages_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_request_company_context": resolve_request_company_context,
    "effective_company_user": effective_company_user,
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "client_account_roles": CLIENT_ACCOUNT_ROLES,
})

try:
    from backend.features.crm import register_crm_module
except ModuleNotFoundError:
    from features.crm import register_crm_module

register_crm_module(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "leadership_roles": LEADERSHIP_ROLES,
    "log_audit": log_audit,
    "prepare_user_access_scope": _prepare_user_access_scope,
    "supplier_find_match": _supplier_find_match,
    "supplier_update_missing_fields": _update_supplier_missing_fields,
    "supplier_remember_alias": _remember_supplier_alias,
    "app_public_url": APP_PUBLIC_URL,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "resolve_resource_company_actor": resolve_resource_company_actor,
})

try:
    from backend.features.document_recognition import register_document_recognition_module
except ModuleNotFoundError:
    from features.document_recognition import register_document_recognition_module

register_document_recognition_module(app, {
    "require_roles": require_roles,
    "access_roles": (
        *LEADERSHIP_ROLES,
        *PROJECT_DOCUMENT_ROLES,
        *WAREHOUSE_ROLES,
        "менеджер_crm",
        "бухгалтер",
    ),
    "yandex_api_key": YANDEX_API_KEY,
    "yandex_folder_id": YANDEX_FOLDER_ID,
    "upload_dir": UPLOAD_DIR,
    "log_audit": log_audit,
    "get_db": get_db,
    "resolve_work_company_context": _resolve_work_company_context,
    "open_local_file": lambda file_url: open_document_local_file(UPLOAD_DIR, file_url, MAX_UPLOAD_BYTES),
    "open_s3_object": lambda storage_key: open_document_s3_object(
        key=storage_key,
        endpoint_url=S3_ENDPOINT_URL,
        bucket=S3_BUCKET,
        region=S3_REGION,
        access_key=S3_ACCESS_KEY_ID,
        secret_key=S3_SECRET_ACCESS_KEY,
        max_bytes=MAX_UPLOAD_BYTES,
    ),
    "s3_enabled": _s3_enabled,
})

try:
    from backend.features.project_launch import register_project_launch_module
except ModuleNotFoundError:
    from features.project_launch import register_project_launch_module

register_project_launch_module(app, {
    "get_db": get_db,
    "authenticated": get_current_user,
    "scope": project_record_scope,
    "require_roles": require_roles,
    "require_project_access": require_project_access,
    "read_roles": tuple(role for role in PROJECT_DOCUMENT_ROLES if role != "заказчик"),
    "write_roles": PROJECT_DOCUMENT_WRITE_ROLES,
    "log_audit": log_audit,
})

try:
    from backend.features.document_access import register_document_access_module
    from backend.features.document_access.service import delete_document_local_file, open_document_local_file
    from backend.features.document_access.storage import (
        delete_s3_object as delete_document_s3_object,
        open_s3_object as open_document_s3_object,
    )
    from backend.features.project_access.service import (
        require_project_parent_access as require_document_project_parent_access,
        resolve_project_parent as resolve_document_project_parent,
    )
except ModuleNotFoundError:
    from features.document_access import register_document_access_module
    from features.document_access.service import delete_document_local_file, open_document_local_file
    from features.document_access.storage import (
        delete_s3_object as delete_document_s3_object,
        open_s3_object as open_document_s3_object,
    )
    from features.project_access.service import (
        require_project_parent_access as require_document_project_parent_access,
        resolve_project_parent as resolve_document_project_parent,
    )

document_access_dependencies = {
    "supplier_contract_files_enabled": (
        os.getenv("SUPPLIER_DEAL_PARTIES_ENABLED", "0") == "1"
        and os.getenv("SUPPLIER_CONTRACT_SNAPSHOTS_ENABLED", "0") == "1"
    ),
    "staff_manage_roles": STAFF_MANAGE_ROLES,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_resource_company_actor": resolve_resource_company_actor,
    "resolve_project_parent": resolve_document_project_parent,
    "require_project_parent_access": require_document_project_parent_access,
    "project_full_view_roles": BRIGADE_FULL_VIEW_ROLES,
    "leadership_roles": LEADERSHIP_ROLES,
    "finance_roles": FINANCE_ROLES,
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "client_account_roles": CLIENT_ACCOUNT_ROLES,
    "upload_dir": UPLOAD_DIR,
    "s3_prefixes": (S3_PREFIX, *S3_LEGACY_PREFIXES),
    "s3_urls_for_key": _s3_allowed_object_urls,
    "s3_enabled": _s3_enabled,
    "open_local_file": lambda file_url: open_document_local_file(UPLOAD_DIR, file_url, MAX_UPLOAD_BYTES),
    "delete_local_file": lambda file_url, missing_ok=False: delete_document_local_file(
        UPLOAD_DIR,
        file_url,
        missing_ok=missing_ok,
    ),
    "open_s3_object": lambda storage_key: open_document_s3_object(
        key=storage_key,
        endpoint_url=S3_ENDPOINT_URL,
        bucket=S3_BUCKET,
        region=S3_REGION,
        access_key=S3_ACCESS_KEY_ID,
        secret_key=S3_SECRET_ACCESS_KEY,
        max_bytes=MAX_UPLOAD_BYTES,
    ),
    "max_upload_bytes": MAX_UPLOAD_BYTES,
    "delete_s3_object": lambda storage_key: delete_document_s3_object(
        key=storage_key,
        endpoint_url=S3_ENDPOINT_URL,
        bucket=S3_BUCKET,
        region=S3_REGION,
        access_key=S3_ACCESS_KEY_ID,
        secret_key=S3_SECRET_ACCESS_KEY,
    ),
    "protected_legacy_uploads_enabled": not PUBLIC_UPLOADS_MOUNT_ENABLED,
}
register_document_access_module(app, document_access_dependencies)
if (os.getenv('SUPPLIER_DEAL_PARTIES_ENABLED') == '1'
        and os.getenv('SUPPLIER_CONTRACT_SNAPSHOTS_ENABLED') == '1'):
    try:
        from backend.features.supplier_deal_parties.supplier_originals import register_supplier_originals
    except ModuleNotFoundError:
        from features.supplier_deal_parties.supplier_originals import register_supplier_originals
    register_supplier_originals(app, {**supplier_deal_dependencies, **document_access_dependencies})


# Text-only preview is an independent opt-in, not an automatic OCR rollout.
if (os.getenv("SUPPLIER_DEAL_PARTIES_ENABLED", "0") == "1"
        and os.getenv("SUPPLIER_CONTRACT_SNAPSHOTS_ENABLED", "0") == "1"
        and os.getenv("SUPPLIER_CONTRACT_RECOGNITION_ENABLED", "0") == "1"):
    try:
        from backend.features.supplier_deal_parties.contract_recognition import register_contract_recognition
    except ModuleNotFoundError:
        from features.supplier_deal_parties.contract_recognition import register_contract_recognition
    supplier_deal_dependencies['recognize_contract'] = register_contract_recognition(
        app, {**supplier_deal_dependencies, **document_access_dependencies})


try:
    from backend.features.project_records import register_project_records_module
except ModuleNotFoundError:
    from features.project_records import register_project_records_module

register_project_records_module(app, {
    "get_current_user": get_current_user,
    "record_scope": project_record_scope,
    "get_db": get_db,
    "require_roles": require_roles,
    "require_project_access": require_project_access,
    "require_row_project_access": require_row_project_access,
    "visible_project_names": visible_project_names,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_user": effective_company_user,
    "effective_company_actors": effective_company_actors,
    "full_view_roles": ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик"),
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "read_roles": PROJECT_DOCUMENT_ROLES,
    "write_roles": PROJECT_DOCUMENT_WRITE_ROLES,
    "worker_execution_roles": WORKER_EXECUTION_ROLES,
    "yandex_api_key": YANDEX_API_KEY,
    "yandex_folder_id": YANDEX_FOLDER_ID,
})

try:
    from backend.features.public_site import LeadEmailNotifier, register_public_site_routes
except ModuleNotFoundError:
    from features.public_site import LeadEmailNotifier, register_public_site_routes

public_site_lead_email_notifier = LeadEmailNotifier(
    os.environ,
    get_db=get_db,
    send_email=_send_email,
)

register_public_site_routes(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "require_company_roles": require_company_roles,
    "leadership_roles": LEADERSHIP_ROLES,
    "require_project_access": require_project_access,
    "log_audit": log_audit,
    "project_public_select": PROJECT_PUBLIC_SELECT,
    "system_project_name": SYSTEM_PROJECT_NAME,
    "public_lead_rate_limit_seconds": PUBLIC_LEAD_RATE_LIMIT_SECONDS,
    "public_lead_last_submit": _PUBLIC_LEAD_LAST_SUBMIT,
    "public_site_company_id": PUBLIC_SITE_COMPANY_ID,
    "public_site_lead_uploads_enabled": PUBLIC_SITE_LEAD_UPLOADS_ENABLED,
    "enqueue_public_site_lead_email": public_site_lead_email_notifier.enqueue,
    "save_upload_bytes": save_upload_bytes,
    "delete_local_file": lambda file_url, missing_ok=False: delete_document_local_file(
        UPLOAD_DIR,
        file_url,
        missing_ok=missing_ok,
    ),
    "delete_s3_object": lambda storage_key: delete_document_s3_object(
        key=storage_key,
        endpoint_url=S3_ENDPOINT_URL,
        bucket=S3_BUCKET,
        region=S3_REGION,
        access_key=S3_ACCESS_KEY_ID,
        secret_key=S3_SECRET_ACCESS_KEY,
    ),
})

try:
    from backend.features.estimate_distribution import register_estimate_distribution_module
    from backend.features.work_assignment import register_work_assignment_module
    from backend.features.brigade_lineage.snapshot_service import ensure_estimate_snapshot_lineages
except ModuleNotFoundError:
    from features.estimate_distribution import register_estimate_distribution_module
    from features.work_assignment import register_work_assignment_module
    from features.brigade_lineage.snapshot_service import ensure_estimate_snapshot_lineages

register_work_assignment_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_estimate_mutation_actor": _resolve_estimate_mutation_actor,
    "resolve_brigade_contractor_user": resolve_brigade_contractor_user,
    "grant_brigade_contractor_scope": grant_brigade_contractor_scope,
    "ensure_estimate_snapshot_lineages": ensure_estimate_snapshot_lineages,
    "assign_roles": LEADERSHIP_ROLES,
    "project_scoped_roles": PROJECT_SCOPED_ACCESS_ROLES,
    "package_required_roles": WORK_PACKAGE_REQUIRED_ACCESS_ROLES,
    "log_audit": log_audit,
})

register_estimate_distribution_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_estimate_mutation_actor": _resolve_estimate_mutation_actor,
    "resolve_brigade_contractor_user": resolve_brigade_contractor_user,
    "grant_brigade_contractor_scope": grant_brigade_contractor_scope,
    "ensure_estimate_snapshot_lineages": ensure_estimate_snapshot_lineages,
    "write_estimate_contract_item": write_estimate_contract_item,
    "assign_roles": LEADERSHIP_ROLES,
    "project_scoped_roles": PROJECT_SCOPED_ACCESS_ROLES,
    "package_required_roles": WORK_PACKAGE_REQUIRED_ACCESS_ROLES,
})

try:
    from backend.features.messenger import register_messenger_module
except ModuleNotFoundError:
    from features.messenger import register_messenger_module

register_messenger_module(app, {
    "dispatch_supply_recipient_email": _dispatch_supply_recipient_email,
    "get_db": get_db,
    "get_current_user": get_current_user,
    "require_roles": require_roles,
    "create_warehouse_invoice_record": _create_warehouse_invoice_record,
    "warehouse_roles": WAREHOUSE_ROLES,
    "main_warehouse_write_roles": MAIN_WAREHOUSE_WRITE_ROLES,
    "leadership_roles": LEADERSHIP_ROLES,
    "finance_roles": FINANCE_ROLES,
    "user_project_names": user_project_names,
    "supply_work_package": _supply_work_package,
    "hash_password": hash_password,
    "prepare_user_access_scope": _prepare_user_access_scope,
    "safe_project_list": _safe_project_list,
    "role_requires_2fa": _role_requires_2fa,
    "public_user": public_user,
    "create_auth_session": _create_auth_session,
    "set_auth_session_cookie": _set_auth_session_cookie,
    "enrich_worker_project_links": enrich_worker_project_links,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "scan_invoice": scan_invoice,
    "sync_supplier_invoice_from_warehouse": _sync_supplier_invoice_from_warehouse,
    "save_upload_bytes": save_upload_bytes,
    "app_public_url": APP_PUBLIC_URL,
    "max_bot_api_base": MAX_BOT_API_BASE,
    "max_bot_api_token": MAX_BOT_API_TOKEN,
    "max_file_download_path_template": MAX_FILE_DOWNLOAD_PATH_TEMPLATE,
    "max_webhook_secret": MAX_WEBHOOK_SECRET,
    "max_initdata_ttl_seconds": MAX_INITDATA_TTL_SECONDS,
})

try:
    from backend.features.marketing import register_marketing_module
except ModuleNotFoundError:
    from features.marketing import register_marketing_module

register_marketing_module(app, {
    "get_db": get_db,
    "require_roles": require_roles,
    "leadership_roles": LEADERSHIP_ROLES,
    "resolve_resource_company_actor": resolve_resource_company_actor,
    "platform_staff_roles": PLATFORM_STAFF_ROLES,
    "client_account_roles": CLIENT_ACCOUNT_ROLES,
    "log_audit": log_audit,
    "app_public_url": APP_PUBLIC_URL,
})

try:
    from backend.features.assignments import register_assignments_module
except ModuleNotFoundError:
    from features.assignments import register_assignments_module

register_assignments_module(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_work_company_context": _resolve_work_company_context,
    "effective_company_actors": effective_company_actors,
    "leadership_roles": LEADERSHIP_ROLES,
    "full_view_roles": ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик"),
    "platform_task_roles": PLATFORM_STAFF_ROLES,
    "assignment_roles": (
        *PROJECT_DOCUMENT_ROLES,
        *WORKER_EXECUTION_ROLES,
        "снабженец",
        "кладовщик",
    ),
})

try:
    from backend.features.work_material_accounting.routes import register_material_accounting
except ModuleNotFoundError:
    from features.work_material_accounting.routes import register_material_accounting

register_material_accounting(app, {
    "get_db": get_db,
    "get_current_user": get_current_user,
    "resolve_mutation": _resolve_work_journal_mutation,
    "has_package_access": has_package_access,
    "personal_balance": _personal_material_balance,
    "material_key": _material_control_key_resolved,
    "norm_unit": _norm_base_unit,
})

try:
    from backend.features.work_material_accounting.settlement_routes import register_contract_settlement
except ModuleNotFoundError:
    from features.work_material_accounting.settlement_routes import register_contract_settlement

register_contract_settlement(app, {
    "get_db": get_db, "get_current_user": get_current_user,
    "lock_actor": _lock_brigade_settlement_actor,
    "resolve_contract": _resolve_brigade_contract_actor, "has_package_access": has_package_access,
})


try:
    from backend.features.work_acceptance.routes import register_work_acceptance
    from backend.features.work_acceptance import records as work_acceptance_records
except ModuleNotFoundError:
    from features.work_acceptance.routes import register_work_acceptance
    from features.work_acceptance import records as work_acceptance_records

register_work_acceptance(app, {
    "get_db": get_db, "get_current_user": get_current_user,
    "resolve_mutation": _resolve_work_journal_mutation, "has_package_access": has_package_access,
    "personal_balance": _personal_material_balance, "material_key": _material_control_key_resolved,
    "norm_unit": _norm_base_unit, "estimate_keys": _estimate_item_key_candidates,
    "force_material_package": _force_work_material_package,
    "work_material_items": _work_material_items,
    "work_material_map": _work_material_map,
    "scale_work_materials": _scale_work_materials,
    "estimate_norm_materials": _estimate_norm_materials_for_acceptance,
    "apply_material_work_writeoff": _apply_material_work_writeoff,
    "recalculate_contract": _recalculate_contract_item_done_from_work_journal,
    "recalculate_estimate": _recalculate_estimate_item_done_from_work_journal,
    "sync_room": _sync_room_work_from_journal, "sync_hidden": _sync_hidden_work_act_from_journal,
    "locked_act_statuses": INTERIM_ACT_LOCKED_STATUSES,
})

# Routes remain disabled unless SUPPLIER_PAYMENTS_ENABLED=1. Activation follows
# the payment/receipt release checks; registering the router performs no writes.
try:
    from backend.features.supplier_payments.access import build_payment_access, build_payment_membership
    from backend.features.supplier_payments.documents import build_document_resolver
    from backend.features.supplier_payments.routes import register_supplier_payment_routes
    from backend.features.supplier_payments.allocation_access import build_allocation_access
    from backend.features.supplier_payments.allocation_routes import register_supplier_allocation_routes
    from backend.features.supplier_payments.allocation_schema import require_allocation_schema
except ModuleNotFoundError:
    from features.supplier_payments.access import build_payment_access, build_payment_membership
    from features.supplier_payments.documents import build_document_resolver
    from features.supplier_payments.routes import register_supplier_payment_routes
    from features.supplier_payments.allocation_access import build_allocation_access
    from features.supplier_payments.allocation_routes import register_supplier_allocation_routes
    from features.supplier_payments.allocation_schema import require_allocation_schema

_supplier_payment_access_deps = {
    'resolve_resource_company_actor': resolve_resource_company_actor,
    'finance_roles': FINANCE_ROLES, 'platform_staff_roles': PLATFORM_STAFF_ROLES,
    'client_account_roles': CLIENT_ACCOUNT_ROLES,
    'require_project_access': require_project_access, 'has_package_access': has_package_access,
}
register_supplier_payment_routes(app, {
    'get_db': get_db, 'get_current_user': get_current_user,
    'resolve_documents': build_document_resolver(build_payment_access(_supplier_payment_access_deps)),
    'authorize_write': build_payment_access(_supplier_payment_access_deps, operation='update'),
    'authorize_read': build_payment_access(_supplier_payment_access_deps, operation='read'),
})

# Both allocation routes and linked refunds remain hidden unless the allocation
# feature is enabled. The refund worker separately gates new refund operations.
register_supplier_allocation_routes(app, {
    'get_db': get_db, 'get_current_user': get_current_user,
    'resolve_documents_read': build_document_resolver(build_payment_access(_supplier_payment_access_deps, operation='read')),
    'resolve_documents': build_document_resolver(build_payment_access(_supplier_payment_access_deps)),
    'authorize_allocation_write': build_allocation_access(_supplier_payment_access_deps, operation='update'),
    'authorize_allocation_read': build_allocation_access(_supplier_payment_access_deps, operation='read'),
    'require_allocation_schema': require_allocation_schema,
})

# Shared physical receipt preview/confirmation. No schema or live flag changes.
try:
    from backend.features.warehouse_receipts.resolver import register_warehouse_receipt_resolver
    from backend.features.warehouse_receipts.confirmation import register_receipt_confirmation
    from backend.features.material_traceability.guards import lock_distribution_compatible_stock as _receipt_lock_stock
except ModuleNotFoundError:
    from features.warehouse_receipts.resolver import register_warehouse_receipt_resolver
    from features.warehouse_receipts.confirmation import register_receipt_confirmation
    from features.material_traceability.guards import lock_distribution_compatible_stock as _receipt_lock_stock

_receipt_workflow_deps = {
    'get_db': get_db, 'get_current_user': get_current_user,
    'resolve_work_company_context': _resolve_work_company_context,
    'effective_company_actors': effective_company_actors,
    'fulfilment_visibility': lambda cur, user, company, project, package, company_id, mode: _fulfilment_visibility(
        cur, user, company, project, package, company_id, mode, receipt_only=True),
    'warehouse_roles': PHYSICAL_RECEIPT_ROLES,
    'finance_read': build_payment_access(_supplier_payment_access_deps, operation='read'),
    'authorize_write': build_payment_access(_supplier_payment_access_deps, operation='update'),
    'resolve_documents': build_document_resolver(build_payment_access(_supplier_payment_access_deps)),
    'main_warehouse_roles': MAIN_WAREHOUSE_WRITE_ROLES,
    'main_finance_write': build_payment_membership(_supplier_payment_access_deps),
    'main_finance_read': build_payment_membership(_supplier_payment_access_deps, operation='read'),
    'has_package_access': has_package_access,
    'require_project_or_warehouse_access': require_project_or_warehouse_access,
    'lock_stock': _receipt_lock_stock,
    'prepare_receipt_transaction': lambda cur: None if _payment_ledger_available(cur) else _lock_legacy_supply_writer(cur),
    'receive_delivery': _receive_supply_delivery_record,
    'validate_existing_delivery': lambda identity, **kwargs: _receive_supply_delivery_record(
        identity, {}, read_only_replay=True, **kwargs),
}
register_warehouse_receipt_resolver(app, _receipt_workflow_deps)
register_receipt_confirmation(app, _receipt_workflow_deps)
