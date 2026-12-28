"""Company switch for Yandex Cloud AI.

New companies stay off until their director confirms the transfer notice.
Companies that already existed when this switch was added are turned on by
the migration and marked as auto-migrated, so current work is not interrupted.
"""
import datetime as dt
import json

import psycopg2.extras
from fastapi import Depends, Header, HTTPException, Request, Response
from fastapi.responses import JSONResponse

from .tariffs import STARTER_PLAN
from .module_billing import ai_module_paid

AI_FEATURE_CODE = "company_ai"
AI_MODULE_REQUIRED_DETAIL = "Для тарифа «Старт» подключите 12 ИИ-помощников на оплаченный период. Согласие на передачу данных оформляется отдельно."
AI_ACK_TEXT = "Ознакомлен: данные передаются ООО „Яндекс.Облако“ (РФ) по поручению"
AI_ACK_VERSION = "yandex-cloud-ack-v1"
AI_DISABLED_CODE = "company_ai_disabled"
AI_DISABLED_DETAIL = (
    "Функция ИИ выключена для этой компании. "
    "Включить её может только директор в разделе «Настройки»: "
    "нужно отметить ознакомление, что данные передаются ООО «Яндекс.Облако» (РФ) по поручению."
)
DIRECTOR_ROLE = "директор"

# Routes that send company data to a model. Mixed screens that only add an
# explanation keep their own check and are not listed here.
_AI_PREFIXES = (
    "/ai-chat",
    "/ai-control",
    "/ai-findings",
    "/ai-generate-estimate",
    "/ai-generate-pricelist",
    "/director-agent",
    "/document-recognition",
    "/estimate-chat",
    "/project-ai-summary",
    "/scan-invoice",
)


def _settings(value):
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except (TypeError, ValueError):
            value = {}
    return value if isinstance(value, dict) else {}


def _normalized_path(path):
    normalized = str(path or "").split("?", 1)[0].strip() or "/"
    if len(normalized) > 1 and normalized.endswith("/"):
        normalized = normalized[:-1]
    return normalized


def is_company_ai_path(path):
    normalized = _normalized_path(path)
    # The settings route must report "disabled" and allow a director to manage it.
    # It still authenticates the caller and checks the exact company and consent.
    if normalized == "/company/ai-feature":
        return False
    # Card/document text extraction stays local; the handler skips the model
    # when the company switch is off and still returns heuristic fields.
    if normalized in ("/document-recognition/analyze", "/company-requisites/parse"):
        return False
    # These routes manage assignments and reports locally, without calling a model.
    import re
    if re.fullmatch(r"/ai-tasks(?:/[0-9]+(?:/(?:accept|reports|close))?)?", normalized):
        return False
    # Dataset classification stays local and does not call a model.
    if normalized == "/ai-adapter/dataset" or normalized.startswith("/ai-adapter/"):
        return False
    if any(normalized == prefix or normalized.startswith(prefix + "/") for prefix in _AI_PREFIXES):
        return True
    parts = [part for part in normalized.split("/") if part]
    if any(part.startswith("ai-") for part in parts):
        return True
    return normalized.endswith("/material-norm-suggestions/generate")


def _undefined_table(error):
    try:
        import psycopg2
        if isinstance(error, psycopg2.errors.UndefinedTable):
            return True
    except Exception:
        pass
    text = str(error or "").lower()
    return "platform_company_features" in text and "does not exist" in text


def _enabled_value(row):
    if not row:
        return False
    if isinstance(row, dict):
        return bool(row.get("enabled"))
    return bool(row[0])


def company_ai_entitled(cur, company_id):
    """Legacy/included plans retain existing access; new Starter requires paid period."""
    cur.execute("SELECT plan FROM public.companies WHERE id=%s", (int(company_id),))
    company = cur.fetchone()
    if not company:
        return False
    plan = company.get("plan") if isinstance(company, dict) else company[0]
    if plan != STARTER_PLAN:
        return True
    try:
        return ai_module_paid(cur, int(company_id))
    except Exception:
        # A billing-schema or connection error cannot grant a paid module.
        return False


def company_ai_is_enabled(cur, company_id):
    """False when the company has no switch row. A missing table keeps today's behaviour."""
    if not company_id:
        return False
    cur.execute(
        """SELECT enabled FROM public.platform_company_features
            WHERE company_id=%s AND feature_code=%s""",
        (int(company_id), AI_FEATURE_CODE),
    )
    return _enabled_value(cur.fetchone()) and company_ai_entitled(cur, company_id)


def platform_ai_switches(cur, company_ids):
    """Read only the stored company switches for the owner portfolio.

    Missing schema is unknown, even if a legacy runtime keeps AI enabled.
    Missing row on a current schema means the company switch is disabled.
    This does not measure AI Core readiness or grant permission to change it.
    """
    if not company_ids:
        return {}
    cur.execute("SELECT to_regclass('public.platform_company_features') AS relation")
    if not cur.fetchone()["relation"]:
        return {cid: "unknown" for cid in company_ids}
    cur.execute("""SELECT company_id, enabled FROM public.platform_company_features
                   WHERE feature_code=%s AND company_id=ANY(%s)""",
                (AI_FEATURE_CODE, list(company_ids)))
    rows = {row["company_id"]: row["enabled"] for row in cur.fetchall()}
    return {cid: "enabled" if rows.get(cid) else "disabled" for cid in company_ids}


def company_ai_enabled_connection(get_db, company_id):
    """Read the switch on its own connection. A database that predates the table stays on."""
    if not company_id:
        return False
    conn = None
    try:
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            return company_ai_is_enabled(cur, company_id)
        finally:
            cur.close()
    except Exception as error:
        if _undefined_table(error):
            return True
        return False
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


def company_ai_public(row, *, can_manage, entitled=True):
    settings = _settings((row or {}).get("settings"))
    enabled = bool((row or {}).get("enabled"))
    return {
        "enabled": enabled and entitled,
        "consentEnabled": enabled,
        "commerciallyAvailable": bool(entitled),
        "autoMigrated": bool(settings.get("autoMigrated")),
        "canManage": bool(can_manage),
        "acknowledgementText": AI_ACK_TEXT,
        "acknowledgementVersion": AI_ACK_VERSION,
        "acknowledgedAt": settings.get("acknowledgedAt"),
        "acknowledgedBy": settings.get("acknowledgedBy") or "",
        "hint": AI_MODULE_REQUIRED_DETAIL if not entitled else ("" if enabled else AI_DISABLED_DETAIL),
    }


def _require_director(user):
    if str((user or {}).get("role") or "") != DIRECTOR_ROLE:
        raise HTTPException(status_code=403, detail="Включить или выключить ИИ может только директор компании.")


def _company_access_for_user(cur, user, header):
    try:
        home = int(user.get("company_id") or user.get("companyId") or 0)
    except (TypeError, ValueError):
        home = 0
    if header not in (None, ""):
        try:
            company_id = int(header)
        except (TypeError, ValueError):
            raise HTTPException(status_code=422, detail="Некорректный идентификатор компании")
    else:
        company_id = home
    if company_id < 1:
        raise HTTPException(status_code=409, detail="Компания не выбрана")
    cur.execute(
        """SELECT role, active FROM public.user_company_roles
            WHERE user_id=%s AND company_id=%s""",
        (user.get("id"), company_id),
    )
    membership = cur.fetchone()
    if membership is None and company_id == home:
        return company_id, user.get("role")  # Legacy home account without separate membership
    # Match the membership loader's COALESCE(active, TRUE) for legacy rows.
    if not membership or membership.get("active") is False:
        raise HTTPException(status_code=403, detail="Нет доступа к этой компании")
    return company_id, membership.get("role")


def _load_ai_row(cur, company_id):
    cur.execute(
        """SELECT enabled, settings, changed_by, updated_at
             FROM public.platform_company_features
            WHERE company_id=%s AND feature_code=%s""",
        (int(company_id), AI_FEATURE_CODE),
    )
    return cur.fetchone()


def _request_company_id(user, request):
    header = request.headers.get("x-company-id") if request else None
    if header not in (None, ""):
        try:
            return int(header)
        except (TypeError, ValueError):
            return None
    try:
        company_id = int((user or {}).get("company_id") or (user or {}).get("companyId") or 0)
    except (TypeError, ValueError):
        return None
    return company_id or None


def register_company_ai(app, deps):
    """Director switch and a server-side block for model routes. No-op without a signed-in user dependency."""
    get_current_user = deps.get("get_current_user")
    get_db = deps.get("get_db")
    if get_current_user is None or get_db is None:
        return

    @app.get("/company/ai-feature")
    def read_company_ai_feature(
        response: Response,
        current_user: dict = Depends(get_current_user),
        x_company_id: str = Header(default=None, alias="X-Company-Id"),
    ):
        response.headers["Cache-Control"] = "no-store"
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            company_id, company_role = _company_access_for_user(cur, current_user, x_company_id)
            try:
                row = _load_ai_row(cur, company_id)
            except Exception as error:
                if not _undefined_table(error):
                    raise
                return {
                    **company_ai_public({"enabled": True, "settings": {}}, can_manage=False),
                    "hint": "Обновление базы ещё не применено. ИИ работает как раньше.",
                }
            return company_ai_public(
                row,
                can_manage=company_role == DIRECTOR_ROLE,
                entitled=company_ai_entitled(cur, company_id),
            )
        finally:
            cur.close()
            conn.close()

    @app.put("/company/ai-feature")
    def update_company_ai_feature(
        data: dict,
        current_user: dict = Depends(get_current_user),
        x_company_id: str = Header(default=None, alias="X-Company-Id"),
    ):
        enabled = (data or {}).get("enabled")
        if type(enabled) is not bool:
            raise HTTPException(status_code=422, detail="Поле enabled должно быть true или false")
        conn = get_db()
        previous_autocommit = conn.autocommit
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            company_id, company_role = _company_access_for_user(cur, current_user, x_company_id)
            _require_director({"role": company_role})
            cur.execute("SELECT id FROM public.companies WHERE id=%s", (company_id,))
            if cur.fetchone() is None:
                raise HTTPException(status_code=404, detail="Компания не найдена")
            entitled = company_ai_entitled(cur, company_id)
            previous = _load_ai_row(cur, company_id) or {"enabled": False, "settings": {}}
            settings = dict(_settings(previous.get("settings")))
            was_enabled = bool(previous.get("enabled"))
            if enabled and not was_enabled:
                if (data or {}).get("acknowledged") is not True:
                    raise HTTPException(
                        status_code=422,
                        detail="Чтобы включить ИИ, отметьте: " + AI_ACK_TEXT,
                    )
                settings.update({
                    "acknowledged": True,
                    "acknowledgedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
                    "acknowledgedByUserId": current_user.get("id"),
                    "acknowledgedBy": current_user.get("name") or current_user.get("email") or "",
                    "acknowledgementText": AI_ACK_TEXT,
                    "acknowledgementVersion": AI_ACK_VERSION,
                    "autoMigrated": False,
                })
            if not enabled:
                settings["disabledAt"] = dt.datetime.now(dt.timezone.utc).isoformat()
                settings["disabledByUserId"] = current_user.get("id")
            changed_by = str(current_user.get("name") or current_user.get("email") or current_user.get("id") or "")
            cur.execute(
                """INSERT INTO public.platform_company_features
                       (company_id, feature_code, enabled, monthly_fee, settings, changed_by)
                   VALUES (%s,%s,%s,0,%s,%s)
                   ON CONFLICT (company_id, feature_code) DO UPDATE SET
                       enabled=EXCLUDED.enabled,
                       settings=EXCLUDED.settings,
                       changed_by=EXCLUDED.changed_by,
                       updated_at=NOW()
                   RETURNING enabled, settings, changed_by, updated_at""",
                (company_id, AI_FEATURE_CODE, enabled, psycopg2.extras.Json(settings), changed_by),
            )
            saved = cur.fetchone()
            if not conn.autocommit:
                conn.commit()
            return {"ok": True, **company_ai_public(saved, can_manage=True, entitled=entitled)}
        except HTTPException:
            if not conn.autocommit:
                conn.rollback()
            raise
        finally:
            cur.close()
            conn.autocommit = previous_autocommit
            conn.close()

    middleware = getattr(app, "middleware", None)
    if not callable(middleware):
        return

    @app.middleware("http")
    async def company_ai_middleware(request: Request, call_next):
        path = request.url.path
        if not is_company_ai_path(path):
            return await call_next(request)
        try:
            from backend.features.platform_admin.payment_access import (
                _request_has_credentials,
                _snapshot_user,
            )
        except ModuleNotFoundError:
            from features.platform_admin.payment_access import (
                _request_has_credentials,
                _snapshot_user,
            )
        if not _request_has_credentials(request):
            return await call_next(request)
        conn = None
        cur = None
        try:
            conn = get_db()
            cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
            user = _snapshot_user(request, cur) or {}
            company_id = _request_company_id(user, request)
            if not company_id or not company_ai_is_enabled(cur, company_id):
                return JSONResponse(
                    status_code=403,
                    content={"ok": False, "code": AI_DISABLED_CODE, "detail": AI_DISABLED_DETAIL},
                    headers={"Cache-Control": "no-store"},
                )
        except Exception as error:
            if _undefined_table(error):
                return await call_next(request)
            return JSONResponse(
                status_code=403,
                content={"ok": False, "code": AI_DISABLED_CODE, "detail": AI_DISABLED_DETAIL},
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
