"""Delete a client-company user from the platform owner's cabinet.

An account with no business rows is removed. An account that already appears
on a request, document, work journal, payment or any other real foreign key
is hidden instead: it cannot sign in, its email is freed, and its name stays
so old records still show who did the work. Sessions are closed either way.
Passwords and tokens are never written to the platform journal.
"""
import re
from datetime import datetime

import psycopg2
import psycopg2.extras
from fastapi import Depends, HTTPException

CONFIRM_WORD = "УДАЛИТЬ"
MAX_BATCH = 100
# Account rows we remove together with an empty user. They are not business history.
IDENTITY_TABLES = frozenset({
    "user_sessions",
    "user_company_roles",
    "master_profiles",
})
# These point at a person but were added without a foreign key. A request or a
# work-journal line must still keep the account (and therefore the name).
EXTRA_BUSINESS_COLUMNS = (
    ("supply_requests", "requested_by_id"),
    ("supply_requests", "prorab_id"),
    ("supply_requests", "director_id"),
    ("work_journal", "master_id"),
    ("work_journal", "created_by_user_id"),
)
_IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def _routes():
    try:
        from backend.features.platform_admin import routes
    except ModuleNotFoundError:
        from features.platform_admin import routes
    return routes


def _access():
    try:
        from backend.features.platform_admin import client_user_access as access
    except ModuleNotFoundError:
        from features.platform_admin import client_user_access as access
    return access


def _log_audit():
    try:
        from backend.core.shared import log_audit
    except ModuleNotFoundError:
        from core.shared import log_audit
    return log_audit


def _quote(name):
    if not _IDENT.match(str(name or "")):
        raise HTTPException(status_code=500, detail="Некорректное имя таблицы в базе")
    return '"' + str(name) + '"'


def _detail(exc):
    detail = getattr(exc, "detail", None)
    if isinstance(detail, str) and detail.strip():
        return detail.strip()
    return "Не удалось удалить пользователя"


def _require_reason(value):
    text = str(value or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="Укажите причину удаления")
    if len(text) > 500:
        raise HTTPException(status_code=400, detail="Причина слишком длинная")
    return text


def _clean_ids(value):
    if isinstance(value, int) and not isinstance(value, bool):
        value = [value]
    if isinstance(value, str) and value.strip():
        value = [value]
    if not isinstance(value, (list, tuple)) or isinstance(value, (str, bytes)):
        raise HTTPException(status_code=400, detail="Выберите пользователя")
    ids = []
    for item in value:
        try:
            number = int(item)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Некорректный пользователь")
        if number <= 0:
            raise HTTPException(status_code=400, detail="Некорректный пользователь")
        if number not in ids:
            ids.append(number)
    if not ids:
        raise HTTPException(status_code=400, detail="Выберите пользователя")
    if len(ids) > MAX_BATCH:
        raise HTTPException(
            status_code=400,
            detail="За один раз можно удалить не больше 100 пользователей",
        )
    return ids


def _company_arg(value):
    if value in (None, ""):
        return None
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Некорректная компания")
    if number <= 0:
        raise HTTPException(status_code=400, detail="Некорректная компания")
    return number


def _actor_id(actor):
    try:
        return int((actor or {}).get("id"))
    except (TypeError, ValueError):
        return None


def _confirm_matches(confirm, email, many):
    text = str(confirm or "").strip()
    if text == CONFIRM_WORD:
        return True
    if many:
        return False
    mail = str(email or "").strip().lower()
    return bool(mail) and "@" in mail and text.lower() == mail


def email_is_taken(cur, email):
    """Same lookup registration uses: the address is free when no row has it."""
    normalized = str(email or "").strip().lower()
    if not normalized:
        return False
    cur.execute("SELECT id FROM users WHERE LOWER(email)=%s", (normalized,))
    return cur.fetchone() is not None


def _anonymous_email(cur, user_id):
    stamp = datetime.now().strftime("%Y%m%d%H%M%S%f")
    for extra in range(5):
        suffix = stamp if extra == 0 else f"{stamp}{extra}"
        email = f"deleted-{int(user_id)}-{suffix}@deleted.invalid"
        if not email_is_taken(cur, email):
            return email
    raise HTTPException(status_code=500, detail="Не удалось освободить почту")


def _catalog(cur):
    cur.execute(
        """SELECT ns.nspname AS schema_name,
                  src.relname AS table_name,
                  att.attname AS column_name
             FROM pg_constraint con
             JOIN pg_class src ON src.oid = con.conrelid
             JOIN pg_namespace ns ON ns.oid = src.relnamespace
             JOIN pg_class dst ON dst.oid = con.confrelid
             JOIN pg_namespace dns ON dns.oid = dst.relnamespace
             JOIN LATERAL unnest(con.conkey, con.confkey) AS cols(src_att, dst_att) ON TRUE
             JOIN pg_attribute att
               ON att.attrelid = src.oid AND att.attnum = cols.src_att AND NOT att.attisdropped
             JOIN pg_attribute fatt
               ON fatt.attrelid = dst.oid AND fatt.attnum = cols.dst_att AND NOT fatt.attisdropped
            WHERE con.contype = 'f'
              AND dst.relname = 'users'
              AND dns.nspname = 'public'
              AND fatt.attname = 'id'
              AND ns.nspname = 'public'
            /* user-reference-catalog */"""
    )
    rows = []
    for row in cur.fetchall() or []:
        item = dict(row)
        table = item.get("table_name") or ""
        column = item.get("column_name") or ""
        if table == "users" and column == "id":
            continue
        if not _IDENT.match(table) or not _IDENT.match(column):
            continue
        rows.append({
            "schema_name": "public",
            "table_name": table,
            "column_name": column,
        })
    return rows


def _extra_columns(cur):
    cur.execute(
        """SELECT c.table_name, c.column_name
             FROM information_schema.columns c
            WHERE c.table_schema = 'public'
              AND (
                    (c.table_name = 'supply_requests'
                     AND c.column_name IN ('requested_by_id', 'prorab_id', 'director_id'))
                 OR (c.table_name = 'work_journal'
                     AND c.column_name IN ('master_id', 'created_by_user_id'))
              )
            /* user-business-columns */"""
    )
    found = []
    allowed = set(EXTRA_BUSINESS_COLUMNS)
    for row in cur.fetchall() or []:
        item = dict(row)
        pair = (item.get("table_name") or "", item.get("column_name") or "")
        if pair in allowed:
            found.append(pair)
    return found


def _probe(cur, schema, table, column, user_id):
    cur.execute(
        f"SELECT 1 FROM {_quote(schema)}.{_quote(table)} "
        f"WHERE {_quote(column)} = %s LIMIT 1 /* user-reference-probe */",
        (int(user_id),),
    )
    return cur.fetchone() is not None


def _has_business_rows(cur, user_id):
    linked = False
    identity = []
    for ref in _catalog(cur):
        if ref["table_name"] in IDENTITY_TABLES:
            identity.append(ref)
            continue
        if _probe(cur, ref["schema_name"], ref["table_name"], ref["column_name"], user_id):
            linked = True
    if not linked:
        for table, column in _extra_columns(cur):
            if _probe(cur, "public", table, column, user_id):
                linked = True
                break
    return linked, identity


def _existing_identity_tables(cur):
    cur.execute(
        """SELECT table_name
             FROM information_schema.tables
            WHERE table_schema = 'public'
              AND table_name = ANY(%s)
            /* identity-tables */""",
        (list(IDENTITY_TABLES),),
    )
    found = set()
    for row in cur.fetchall() or []:
        name = dict(row).get("table_name")
        if name in IDENTITY_TABLES:
            found.add(name)
    return found


def _delete_link(cur, schema, table, column, user_id):
    cur.execute(
        f"DELETE FROM {_quote(schema)}.{_quote(table)} "
        f"WHERE {_quote(column)} = %s /* detach-user-reference */",
        (int(user_id),),
    )


def _open_sessions(cur, user_id):
    cur.execute(
        """SELECT COUNT(*) AS sessions
             FROM user_sessions
            WHERE user_id = %s AND revoked_at IS NULL
            /* count-open-sessions */""",
        (int(user_id),),
    )
    row = cur.fetchone() or {}
    if isinstance(row, dict):
        return int(row.get("sessions") or 0)
    return int(row[0] or 0)


def _director_block(cur, target):
    active = target.get("active") is not False and not target.get("deleted_at")
    company_id = target.get("company_id")
    try:
        company_id = int(company_id) if company_id not in (None, "") else None
    except (TypeError, ValueError):
        company_id = None
    user_id = int(target["id"])
    cur.execute(
        """WITH places AS (
               SELECT %s::int AS company_id
                WHERE %s = 'директор' AND %s IS TRUE AND %s IS NOT NULL
               UNION
               SELECT ucr.company_id
                 FROM user_company_roles ucr
                WHERE ucr.user_id = %s
                  AND ucr.role = 'директор'
                  AND COALESCE(ucr.active, TRUE) = TRUE
                  AND %s IS TRUE
           )
           SELECT c.name
             FROM places p
             JOIN companies c ON c.id = p.company_id
            WHERE NOT EXISTS (
                  SELECT 1
                    FROM users other
                   WHERE other.id <> %s
                     AND other.deleted_at IS NULL
                     AND COALESCE(other.active, TRUE) = TRUE
                     AND other.role = 'директор'
                     AND other.company_id = p.company_id
                  UNION ALL
                  SELECT 1
                    FROM user_company_roles m
                    JOIN users other ON other.id = m.user_id
                   WHERE other.id <> %s
                     AND m.company_id = p.company_id
                     AND m.role = 'директор'
                     AND COALESCE(m.active, TRUE) = TRUE
                     AND other.deleted_at IS NULL
                     AND COALESCE(other.active, TRUE) = TRUE
            )
            LIMIT 1
            /* active-director-guard */""",
        (
            company_id,
            target.get("role") or "",
            bool(active),
            company_id,
            user_id,
            bool(active),
            user_id,
            user_id,
        ),
    )
    row = cur.fetchone()
    if not row:
        return
    name = row.get("name") if isinstance(row, dict) else row[0]
    label = str(name or "").strip() or "без названия"
    raise HTTPException(
        status_code=400,
        detail=(
            f"Нельзя удалить последнего активного директора компании «{label}». "
            "Сначала назначьте другого директора."
        ),
    )


def _guard(cur, target, actor, confirm, company_id, many):
    access = _access()
    routes = _routes()
    if target.get("deleted_at"):
        raise HTTPException(status_code=400, detail="Пользователь уже удалён")
    actor_id = _actor_id(actor)
    if actor_id is not None and actor_id == int(target["id"]):
        raise HTTPException(status_code=400, detail="Нельзя удалить свою учётную запись")
    if (target.get("role") or "") in routes.CLIENT_USER_EXCLUDED_ROLES:
        raise HTTPException(status_code=400, detail="Пользователей платформы удалять нельзя")
    if access.PROTECTED_COMPANY_ID in access._company_ids(target):
        raise HTTPException(status_code=400, detail="Пользователей системной компании удалять нельзя")
    if company_id is not None and company_id not in access._company_ids(target):
        raise HTTPException(status_code=400, detail="Пользователь не относится к выбранной компании")
    if not _confirm_matches(confirm, target.get("email"), many):
        if many:
            raise HTTPException(status_code=400, detail="Для нескольких пользователей введите слово УДАЛИТЬ")
        raise HTTPException(
            status_code=400,
            detail="Чтобы подтвердить удаление, введите почту пользователя или слово УДАЛИТЬ",
        )
    _director_block(cur, target)


def _soft_delete(cur, target, email):
    user_id = int(target["id"])
    cur.execute(
        """UPDATE users
              SET active = FALSE,
                  deleted_at = NOW(),
                  locked_until = NULL,
                  reset_token = NULL,
                  reset_token_expires = NULL,
                  email = %s
            WHERE id = %s
              AND deleted_at IS NULL
            /* soft-delete-user */""",
        (email, user_id),
    )
    cur.execute(
        """UPDATE user_sessions
              SET revoked_at = NOW()
            WHERE user_id = %s AND revoked_at IS NULL""",
        (user_id,),
    )
    revoked = int(getattr(cur, "rowcount", 0) or 0)
    cur.execute(
        """UPDATE user_company_roles
              SET active = FALSE
            WHERE user_id = %s
            /* hide-membership */""",
        (user_id,),
    )
    target["active"] = False
    target["deleted_at"] = datetime.now().isoformat(timespec="seconds")
    target["email"] = email
    target["reset_token"] = None
    return revoked


def _hard_delete(cur, user_id, identity_refs):
    cur.execute("SAVEPOINT client_user_hard_delete")
    try:
        seen = set()
        for ref in identity_refs:
            key = (ref["schema_name"], ref["table_name"], ref["column_name"])
            if key in seen:
                continue
            seen.add(key)
            _delete_link(cur, ref["schema_name"], ref["table_name"], ref["column_name"], user_id)
        present = _existing_identity_tables(cur)
        for table, column in (
            ("user_sessions", "user_id"),
            ("user_company_roles", "user_id"),
            ("master_profiles", "user_id"),
        ):
            if table not in present:
                continue
            key = ("public", table, column)
            if key in seen:
                continue
            seen.add(key)
            _delete_link(cur, "public", table, column, user_id)
        cur.execute(
            "DELETE FROM users WHERE id = %s /* hard-delete-user */",
            (int(user_id),),
        )
        cur.execute("RELEASE SAVEPOINT client_user_hard_delete")
        return True
    except psycopg2.IntegrityError:
        cur.execute("ROLLBACK TO SAVEPOINT client_user_hard_delete")
        return False


def _write_journal(cur, actor, target, reason, mode, sessions_revoked, original_email, company_id):
    routes = _routes()
    actor_id = _actor_id(actor)
    name = target.get("name") or original_email or ""
    when = datetime.now().isoformat(timespec="seconds")
    details = {
        "reason": reason,
        "at": when,
        "actorUserId": actor_id,
        "actorName": (actor or {}).get("name") or "",
        "actorRole": (actor or {}).get("role") or "",
        "targetUserId": int(target["id"]),
        "targetName": target.get("name") or "",
        "targetEmail": original_email or "",
        "targetRole": target.get("role") or "",
        "companyId": company_id,
        "companyName": target.get("company_name") or "",
        "mode": mode,
        "sessionsRevoked": int(sessions_revoked or 0),
        "emailReleased": True,
    }
    routes._system_write_audit(
        cur,
        actor or {},
        "client_user_deleted",
        "user",
        int(target["id"]),
        name,
        platform_account_id=target.get("user_platform_account_id") or target.get("platform_account_id"),
        company_id=company_id,
        details=details,
    )
    audit_company = None
    try:
        if company_id is not None and int(company_id) != _access().PROTECTED_COMPANY_ID:
            audit_company = int(company_id)
    except (TypeError, ValueError):
        audit_company = None
    if mode == "hard":
        description = "Учётная запись удалена полностью"
    else:
        description = "Учётная запись скрыта, почта освобождена, документы остаются"
    if reason:
        description = description + " — " + reason
    _log_audit()(
        user_id=actor_id,
        user_name=(actor or {}).get("name") or "",
        user_role=(actor or {}).get("role") or "",
        action="client_user_deleted",
        entity_type="user",
        entity_id=int(target["id"]),
        description=description,
        owner_scope="company" if audit_company else None,
        company_id=audit_company,
    )
    return when


def delete_one_client_user(cur, actor, user_id, reason, confirm, company_id=None, many=False):
    reason = _require_reason(reason)
    company_id = _company_arg(company_id)
    target = _access().load_client_user(cur, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Пользователь не найден")
    _guard(cur, target, actor, confirm, company_id, many)
    original_email = target.get("email") or ""
    original_name = target.get("name") or ""
    linked, identity_refs = _has_business_rows(cur, int(target["id"]))
    open_sessions = _open_sessions(cur, int(target["id"]))
    mode = "soft"
    if not linked and _hard_delete(cur, int(target["id"]), identity_refs):
        mode = "hard"
        sessions_revoked = open_sessions
    else:
        released = _anonymous_email(cur, int(target["id"]))
        sessions_revoked = _soft_delete(cur, target, released)
        if sessions_revoked == 0:
            sessions_revoked = open_sessions
    kept_company = target.get("company_id")
    try:
        kept_company = int(kept_company) if kept_company not in (None, "") else company_id
    except (TypeError, ValueError):
        kept_company = company_id
    _write_journal(cur, actor, target, reason, mode, sessions_revoked, original_email, kept_company)
    return {
        "ok": True,
        "userId": int(target["id"]),
        "name": original_name,
        "mode": mode,
        "emailReleased": original_email,
        "sessionsRevoked": int(sessions_revoked or 0),
        "companyId": kept_company,
    }


def delete_client_users(cur, actor, user_ids, reason, confirm, company_id=None):
    """Delete every requested user. A refusal of one does not undo the others."""
    reason = _require_reason(reason)
    ids = _clean_ids(user_ids)
    company = _company_arg(company_id)
    many = len(ids) > 1
    if many and company is None:
        raise HTTPException(
            status_code=400,
            detail="Массовое удаление доступно только внутри одной компании",
        )
    if many and str(confirm or "").strip() != CONFIRM_WORD:
        raise HTTPException(status_code=400, detail="Для нескольких пользователей введите слово УДАЛИТЬ")
    results = []
    for user_id in ids:
        try:
            results.append(delete_one_client_user(cur, actor, user_id, reason, confirm, company, many))
        except HTTPException as exc:
            results.append({"ok": False, "userId": user_id, "detail": _detail(exc)})
    return {"ok": all(item.get("ok") for item in results), "results": results}


def register_client_user_delete(app, deps):
    get_db = deps["get_db"]
    require_roles = deps["require_roles"]

    @app.post("/system/client-users/delete")
    def system_delete_client_users(data: dict, current_user: dict = Depends(require_roles("system_owner"))):
        payload = data or {}
        reason = _require_reason(payload.get("reason"))
        confirm = payload.get("confirm")
        company = _company_arg(payload.get("companyId", payload.get("company_id")))
        ids = _clean_ids(payload.get("userIds", payload.get("user_ids")))
        many = len(ids) > 1
        if many and company is None:
            raise HTTPException(
                status_code=400,
                detail="Массовое удаление доступно только внутри одной компании",
            )
        if many and str(confirm or "").strip() != CONFIRM_WORD:
            raise HTTPException(status_code=400, detail="Для нескольких пользователей введите слово УДАЛИТЬ")
        results = []
        for user_id in ids:
            conn = get_db()
            try:
                conn.autocommit = False
            except Exception:
                pass
            try:
                cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
                results.append(
                    delete_one_client_user(cur, current_user, user_id, reason, confirm, company, many)
                )
                conn.commit()
            except HTTPException as exc:
                conn.rollback()
                results.append({"ok": False, "userId": user_id, "detail": _detail(exc)})
            finally:
                conn.close()
        return {"ok": all(item.get("ok") for item in results), "results": results}
