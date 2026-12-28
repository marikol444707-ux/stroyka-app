"""Turn one demo request into a client company and a director invite.

A second call returns the same company. It does not insert another account,
another company or another invite code.
"""
from datetime import datetime

import psycopg2.extras
from fastapi import HTTPException

from ..referral_partners.service import attribute_new_company

try:
    from backend.core.shared import log_audit
    from backend.features.platform_admin.routes import (
        _system_tariff,
        _system_write_audit,
        provision_client_company,
    )
except ModuleNotFoundError:
    from core.shared import log_audit
    from features.platform_admin.routes import (
        _system_tariff,
        _system_write_audit,
        provision_client_company,
    )


def _text(value):
    return str(value or "").strip()


def _row(row):
    return dict(row) if row else None


def _trial_days(data, tariff):
    raw = data.get("trialDays")
    if raw in (None, ""):
        raw = (tariff or {}).get("trialDays") or 14
    try:
        days = int(raw)
    except (TypeError, ValueError):
        days = 0
    if days < 1 or days > 365:
        raise HTTPException(status_code=422, detail="Срок пробного тарифа — от 1 до 365 дней")
    return days


def _company_payload(request_row, data, trial_days):
    name = _text(data.get("name") or data.get("companyName") or request_row.get("company_name"))
    email = _text(data.get("contactEmail") or data.get("email") or request_row.get("email"))
    if not name:
        raise HTTPException(status_code=422, detail="Укажите название компании")
    if "@" not in email or email.endswith("."):
        raise HTTPException(status_code=422, detail="Укажите email директора, на него уйдёт приглашение")
    return {
        "name": name,
        "shortName": _text(data.get("shortName") or name),
        "inn": _text(data.get("inn")),
        "contactName": _text(data.get("contactName") or request_row.get("contact_name")),
        "contactPhone": _text(data.get("contactPhone") or data.get("phone") or request_row.get("phone")),
        "contactEmail": email,
        "plan": "demo",
        "trialDays": trial_days,
        "notes": "Создано из демо-заявки №%s" % request_row.get("id"),
        "platformAccountName": name,
    }


def _unused_director_invite(cur, company_id):
    cur.execute(
        """SELECT code, expires_at
             FROM invite_codes
            WHERE company_id=%s
              AND role='директор'
              AND COALESCE(used, FALSE)=FALSE
              AND (expires_at IS NULL OR expires_at > NOW())
            ORDER BY id DESC
            LIMIT 1""",
        (int(company_id),),
    )
    return _row(cur.fetchone())


def _linked_company(cur, company_id):
    if not company_id:
        return None
    cur.execute(
        """SELECT id, name, trial_until, platform_account_id
             FROM companies
            WHERE id=%s AND id<>1""",
        (int(company_id),),
    )
    return _row(cur.fetchone())


def _result(company, invite, *, already_created):
    code = (invite or {}).get("code") or ""
    return {
        "ok": True,
        "alreadyCreated": already_created,
        "companyId": company.get("id"),
        "companyName": company.get("name") or "",
        "trialUntil": str(company.get("trial_until") or "")[:10] or None,
        "inviteCode": code or None,
        "inviteUsed": not bool(code),
        "onboarding": {
            "code": code,
            "companyId": company.get("id"),
            "companyName": company.get("name") or "",
            "role": "директор",
            "roleLabel": "Директор компании",
            "expiresAt": str((invite or {}).get("expires_at") or "")[:19],
        } if code else None,
    }


def convert_demo_request(get_db, actor, request_id, data):
    """Create the client company once and point the request at it."""
    data = data or {}
    actor = actor or {}
    tariff = _system_tariff("demo")
    conn = get_db()
    previous_autocommit = bool(getattr(conn, "autocommit", False))
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    created = None
    try:
        if previous_autocommit:
            conn.autocommit = False
        cur.execute("SELECT * FROM demo_requests WHERE id=%s FOR UPDATE", (int(request_id),))
        request_row = _row(cur.fetchone())
        if not request_row:
            raise HTTPException(status_code=404, detail="Заявка не найдена")
        existing = _linked_company(cur, request_row.get("assigned_company_id"))
        if existing:
            invite = _unused_director_invite(cur, existing["id"])
            conn.commit()
            return _result(existing, invite, already_created=True)

        payload = _company_payload(request_row, data, _trial_days(data, tariff))
        created = provision_client_company(cur, payload, actor)
        partner_id = request_row.get("referral_partner_id")
        if partner_id:
            attribute_new_company(cur, created["id"], partner_id)
        cur.execute(
            """UPDATE demo_requests
                  SET status=%s, assigned_company_id=%s, processed_at=%s
                WHERE id=%s AND assigned_company_id IS NULL""",
            ("Обработана", created["id"], datetime.now(), int(request_id)),
        )
        if cur.rowcount != 1:
            raise HTTPException(status_code=409, detail="Заявка уже связана с компанией")
        _system_write_audit(
            cur, actor, "demo_request_company_created", "demo_request", int(request_id),
            payload["name"], company_id=created["id"],
            platform_account_id=created.get("platformAccountId"),
            details={
                "companyId": created["id"],
                "plan": "demo",
                "trialUntil": created.get("trialUntil"),
                "inviteCreated": True,
            },
        )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        if previous_autocommit:
            conn.autocommit = True
        conn.close()

    description = (
        "%s создал компанию из демо-заявки №%s, компания %s"
        % (
            actor.get("name") or actor.get("email") or "владелец",
            request_id,
            created["id"],
        )
    )
    log_audit(
        user_id=actor.get("id"),
        user_name=actor.get("name") or actor.get("email") or "",
        user_role=actor.get("role") or "",
        action="demo_request_company_created",
        entity_type="demo_request",
        entity_id=int(request_id),
        description=description,
        company_id=created["id"],
        owner_scope="platform",
    )
    return _result(
        {
            "id": created["id"],
            "name": payload["name"],
            "trial_until": created.get("trialUntil"),
        },
        {
            "code": created.get("inviteCode"),
            "expires_at": (created.get("onboarding") or {}).get("expiresAt"),
        },
        already_created=False,
    )
