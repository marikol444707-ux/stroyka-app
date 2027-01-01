"""Shared core, audit and document-version helpers.

Moved verbatim from backend/main.py. main.py re-exports these names so existing
callers, registrations and tests keep working. Names that still live in main.py
are installed by bind_main_dependencies before any call. Those call wrappers
read main.py's current function, so a test that replaces a helper on main.py is
still the one that runs. This module does not import backend.main.
"""

from fastapi import HTTPException
from typing import List, Optional
import psycopg2


# Filled by bind_main_dependencies. The names stay so the moved bodies are unchanged.
CLIENT_ACCOUNT_ROLES = None
MODEL_GATEWAY_PROVIDER_FAILED = None
ModelGatewayError = None
PACKAGE_LIMIT_ROLES = None
PLATFORM_STAFF_ROLES = None
YANDEX_API_KEY = None
YANDEX_FOLDER_ID = None
_norm_key_text = None
build_model_request = None
build_yandex_model_adapter = None
can_see_all_company_data = None
get_db = None
has_project_access = None
user_package_names = None
user_project_names = None


def bind_main_dependencies(**deps):
    globals().update(deps)


def has_package_access(user: dict, work_package: str = "") -> bool:
    role = user.get("role")
    if can_see_all_company_data(user) or role in ("технадзор", "стройконтроль"):
        return True
    if role == "прораб":
        return True
    packages = user_package_names(user)
    if role in PACKAGE_LIMIT_ROLES:
        if not packages:
            return False
        return bool((work_package or "Основная").strip() in packages)
    return True

def _resolve_work_company_context(
    cur,
    user: dict,
    requested_company_id=None,
    action_mode: str = "write",
    *,
    x_company_id=None,
    x_company_mode=None,
) -> dict:
    try:
        from backend.features.company_context.service import resolve_request_company_context
    except ModuleNotFoundError:
        from features.company_context.service import resolve_request_company_context
    return resolve_request_company_context(
        cur,
        user,
        requested_company_id,
        action_mode,
        x_company_id=x_company_id,
        x_company_mode=x_company_mode,
        platform_staff_roles=PLATFORM_STAFF_ROLES,
        client_account_roles=CLIENT_ACCOUNT_ROLES,
    )

def _positive_int_or_none(value):
    try:
        result = int(value)
    except Exception:
        return None
    return result if result > 0 else None

def visible_project_names(user: dict) -> Optional[List[str]]:
    if can_see_all_company_data(user):
        return None
    return user_project_names(user)

def require_project_access(user: dict, project_name: str):
    if not has_project_access(user, project_name):
        raise HTTPException(status_code=403, detail="Нет доступа к объекту")

def _row_get(row, key, index=None, default=None):
    if row is None:
        return default
    if isinstance(row, dict):
        return row.get(key, default)
    if index is not None:
        try:
            return row[index]
        except Exception:
            return default
    return default

def _float_or_zero(v):
    try:
        return float(str(v or 0).replace(" ", "").replace(",", "."))
    except Exception:
        return 0.0

def _norm_base_unit(value: str) -> str:
    import re
    text = _norm_key_text(str(value or "").replace("²", "2").replace("³", "3"))
    text = re.sub(r"^\d{2,}\s*", "", text).strip()
    compact = text.replace(" ", "")
    if compact in ("м", "мп", "пм", "погм", "погметр", "метр", "метра", "метров"):
        return "м"
    if compact in ("м2", "квм", "квадратныйметр", "квадратногометра", "квадратныхметров"):
        return "м2"
    if compact in ("м3", "кубм", "кубическийметр", "кубическогометра", "кубическихметров"):
        return "м3"
    if compact in ("шт", "штук", "штука", "штуки"):
        return "шт"
    if compact in ("лист", "листа", "листов", "лис", "лис."):
        return "лист"
    if compact in ("компл", "комплект", "комплекта", "комплектов"):
        return "компл"
    if compact in ("кг", "килограмм", "килограмма", "килограммов"):
        return "кг"
    if compact in ("л", "литр", "литра", "литров"):
        return "л"
    if compact in ("т", "тонна", "тонны", "тонн"):
        return "т"
    if compact in ("мешок", "мешка", "мешков", "мешки", "меш"):
        return "мешок"
    return text

def log_audit(
    user_name="",
    user_role="",
    action="",
    entity_type="",
    entity_id=None,
    description="",
    project_name="",
    user_id=None,
    owner_scope=None,
    company_id=None,
    project_id=None,
):
    """Запись действия в audit_log. Тихо игнорирует ошибки чтобы не ломать основные операции."""
    conn = None
    cur = None
    try:
        try:
            from backend.features.audit_ownership.runtime import insert_audit_event
        except ModuleNotFoundError:
            from features.audit_ownership.runtime import insert_audit_event
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        result = insert_audit_event(
            cur,
            user_id=user_id,
            user_name=user_name,
            user_role=user_role,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            description=description,
            project_name=project_name,
            owner_scope=owner_scope,
            company_id=company_id,
            project_id=project_id,
        )
        conn.commit()
        if result["owner"]["scope"] == "legacy":
            print(
                "AUDIT OWNER LEGACY:",
                str(action or ""),
                str(entity_type or ""),
                entity_id,
                result["owner"].get("reason"),
            )
        return result["id"]
    except Exception as e:
        if conn:
            try:
                conn.rollback()
            except Exception:
                pass
        print("AUDIT LOG ERROR:", str(e))
        return None
    finally:
        if cur:
            try:
                cur.close()
            except Exception:
                pass
        if conn:
            try:
                conn.close()
            except Exception:
                pass

def save_doc_version(document_type, document_id, snapshot_json, changed_by="", change_reason=""):
    """Сохранить snapshot документа в document_versions. Возвращает label новой версии."""
    try:
        import json as _j
        from datetime import datetime as _dt
        conn = get_db()
        cur = conn.cursor()
        cur.execute("SELECT COUNT(*) FROM document_versions WHERE document_type=%s AND document_id=%s",
                    (document_type, document_id))
        count = cur.fetchone()[0]
        label = "v" + str(count+1) + "_" + _dt.now().strftime("%Y%m%d_%H%M%S")
        snap = snapshot_json if isinstance(snapshot_json, str) else _j.dumps(snapshot_json, ensure_ascii=False, default=str)
        company_id = None
        payload = snapshot_json if isinstance(snapshot_json, dict) else None
        if payload is None and isinstance(snap, str):
            try:
                payload = _j.loads(snap)
            except Exception:
                payload = None
        if isinstance(payload, dict):
            try:
                parsed_company = int(payload.get("company_id") or 0)
            except (TypeError, ValueError):
                parsed_company = 0
            company_id = parsed_company if parsed_company > 0 else None
        cur.execute("""INSERT INTO document_versions (document_type, document_id, company_id, version_label, snapshot_json, changed_by, change_reason)
                       VALUES (%s,%s,%s,%s,%s,%s,%s)""",
                    (document_type, document_id, company_id, label, snap, changed_by, change_reason))
        conn.commit()
        cur.close(); conn.close()
        return label
    except Exception as e:
        print("VERSION SAVE ERROR:", str(e))
        return None

def _generate_estimate_chat_answer(full_prompt: str, instructions: str) -> str:
    try:
        gateway = build_yandex_model_adapter(
            api_key=YANDEX_API_KEY,
            folder_id=YANDEX_FOLDER_ID,
        )
        request = build_model_request(
            capability="estimate_chat",
            instructions=instructions,
            input_text=full_prompt,
            temperature=0.3,
            max_output_tokens=1500,
            deadline_seconds=120,
        )
        return gateway.generate(request).output_text
    except ModelGatewayError as error:
        return "Ошибка ИИ: " + error.code
    except Exception:
        return "Ошибка ИИ: " + MODEL_GATEWAY_PROVIDER_FAILED