"""Demo request routes.

GET /demo-requests, public POST /demo-request and PUT /demo-requests/{id}
keep their URLs and payloads. Listing prospect contacts is limited to
platform view roles; changes are limited to platform manage roles.
The public landing-page POST stays unauthenticated.
Platform audit writing comes from the platform_admin feature.
"""

from contextlib import closing

import psycopg2.extras
from fastapi import Depends, HTTPException

from ..referral_partners.service import find_partner_id, normalized_code

try:
    from backend.features.platform_admin import (
        PLATFORM_MANAGE_ROLES,
        PLATFORM_VIEW_ROLES,
        write_platform_audit,
    )
except ModuleNotFoundError:
    from features.platform_admin import (
        PLATFORM_MANAGE_ROLES,
        PLATFORM_VIEW_ROLES,
        write_platform_audit,
    )


def register_demo_requests_module(app, deps):
    get_db = deps["get_db"]
    require_roles = deps["require_roles"]

    @app.get("/demo-requests")
    def list_demo_requests(_current_user: dict = Depends(require_roles(*PLATFORM_VIEW_ROLES))):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        cur.execute("SELECT * FROM demo_requests ORDER BY created_at DESC LIMIT 200")
        rows = [dict(r) for r in cur.fetchall()]
        conn.close()
        return rows

    @app.post("/demo-request")
    def create_demo_request(data: dict):
        """Публичный endpoint — приходит с лендинга / формы на сайте."""
        if not isinstance(data, dict):
            data = {}
        name = str(data.get("contactName") or data.get("companyName") or "").strip()
        contact = str(data.get("phone") or data.get("email") or "").strip()
        if not name or not contact:
            raise HTTPException(status_code=422, detail="Укажите имя и телефон или почту")
        code = normalized_code(data.get("referralCode"))
        onboarding = "referralCode" in data
        if onboarding and data.get("contactConsent") is not True:
            raise HTTPException(422, "Подтвердите согласие на обработку контактных данных")
        values = (
            data.get("companyName"), data.get("contactName"), data.get("phone"),
            data.get("email"), data.get("employeesCount"), data.get("projectsCount"),
            data.get("comment"), "company-onboarding" if onboarding else data.get("source") or "landing",
        )
        with closing(get_db()) as conn, closing(conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)) as cur:
            if onboarding:
                partner_id = find_partner_id(cur, code) if code else None
                cur.execute(
                    """INSERT INTO demo_requests (company_name, contact_name, phone, email,
                                                   employees_count, projects_count, comment, source,
                                                   referral_partner_id, onboarding_consent_at)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,NOW()) RETURNING id""",
                    (*values, partner_id),
                )
            else:
                cur.execute(
                    """INSERT INTO demo_requests (company_name, contact_name, phone, email,
                                                   employees_count, projects_count, comment, source)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                    values,
                )
            new_id = cur.fetchone()["id"]
        return {"id": new_id, "ok": True, "message": "Заявка принята, с вами свяжутся в течение рабочего дня"}

    @app.put("/demo-requests/{id}")
    def update_demo_request(id: int, data: dict, current_user: dict = Depends(require_roles(*PLATFORM_MANAGE_ROLES))):
        from datetime import datetime
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        cur.execute("SELECT * FROM demo_requests WHERE id=%s", (id,))
        before = cur.fetchone()
        if not before:
            conn.close()
            raise HTTPException(status_code=404, detail="demo request not found")
        sets, vals = [], []
        for k, c in [('status','status'),('notes','notes'),('assignedCompanyId','assigned_company_id')]:
            if k in data:
                sets.append(c + "=%s"); vals.append(data[k])
        if data.get('status') in ('Обработана','Отклонена'):
            sets.append("processed_at=%s"); vals.append(datetime.now())
        if not sets:
            conn.close()
            return {"ok": False}
        vals.append(id)
        cur.execute("UPDATE demo_requests SET " + ", ".join(sets) + " WHERE id=%s", vals)
        cur.execute("SELECT * FROM demo_requests WHERE id=%s", (id,))
        after = cur.fetchone()
        write_platform_audit(cur, current_user, "demo_request_updated", "demo_request", id,
            after.get("company_name"), company_id=after.get("assigned_company_id"),
            details={"request": data, "beforeStatus": before.get("status"), "afterStatus": after.get("status")})
        conn.close()
        return {"ok": True}

    @app.post("/demo-requests/{id}/create-company")
    def create_company_from_demo_request(id: int, data: dict = None,
                                         current_user: dict = Depends(require_roles(*PLATFORM_MANAGE_ROLES))):
        """Create a client company from the request, or return the one already created."""
        from .convert import convert_demo_request
        return convert_demo_request(get_db, current_user, id, data or {})
