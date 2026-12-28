"""Owner workspace and a private read-only statistics page for each partner."""
from contextlib import closing
from decimal import Decimal
from hashlib import sha256
import re
import secrets

from fastapi import Depends, HTTPException, Response
from psycopg2.extras import RealDictCursor

from .service import stats


def _text(data, key, label, maximum):
    value = data.get(key)
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= maximum:
        raise HTTPException(422, f"{label} — от 1 до {maximum} символов")
    return value.strip()


def _rate(value):
    raw = str(value).strip().replace(",", ".")
    if not re.fullmatch(r"\d{1,3}(?:\.\d{1,2})?", raw) or not 0 < Decimal(raw) <= 100:
        raise HTTPException(422, "Ставка — от 0,01 до 100%")
    return Decimal(raw)


def register_referral_partners(app, deps, manage_roles, audit):
    get_db = deps["get_db"]
    require_roles = deps["require_roles"]

    @app.get("/system/referral-partners")
    def list_partners(response: Response, after: int = 0,
                      current_user: dict = Depends(require_roles(*manage_roles))):
        response.headers["Cache-Control"] = "no-store"
        with closing(get_db()) as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                """SELECT id, name, contacts, requisites, rate, code,
                          portal_token_hash IS NOT NULL AS portal_enabled
                   FROM public.referral_partners WHERE id>%s ORDER BY id LIMIT 51""",
                (after,),
            )
            rows = cur.fetchall()
            return {"partners": [dict(row) for row in rows[:50]],
                    "next": rows[49]["id"] if len(rows) > 50 else None}

    @app.post("/system/referral-partners")
    def create_partner(data: dict, current_user: dict = Depends(require_roles(*manage_roles))):
        name = _text(data, "name", "Имя партнёра", 160)
        contacts = _text(data, "contacts", "Контакты", 500)
        requisites = _text(data, "requisites", "Реквизиты", 2000)
        rate = _rate(data.get("rate"))
        with closing(get_db()) as conn:
            conn.autocommit = False
            with conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
                for _ in range(3):
                    cur.execute(
                        """INSERT INTO public.referral_partners (name,contacts,requisites,rate,code)
                           VALUES (%s,%s,%s,%s,%s) ON CONFLICT (code) DO NOTHING
                           RETURNING id, name, contacts, requisites, rate, code, FALSE AS portal_enabled""",
                        (name, contacts, requisites, rate, secrets.token_hex(5).upper()),
                    )
                    row = cur.fetchone()
                    if row:
                        break
                else:
                    raise HTTPException(503, "Не удалось создать промокод. Повторите попытку.")
                audit(cur, current_user, "referral_partner_created", "referral_partner", row["id"], name)
                return dict(row)

    @app.post("/system/referral-partners/{partner_id}/portal")
    def renew_portal(partner_id: int, response: Response,
                     current_user: dict = Depends(require_roles(*manage_roles))):
        response.headers["Cache-Control"] = "no-store"
        token = secrets.token_urlsafe(32)
        with closing(get_db()) as conn:
            conn.autocommit = False
            with conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    "UPDATE public.referral_partners SET portal_token_hash=%s WHERE id=%s RETURNING name",
                    (sha256(token.encode()).hexdigest(), partner_id),
                )
                row = cur.fetchone()
                if not row:
                    raise HTTPException(404, "Партнёр не найден")
                audit(cur, current_user, "referral_portal_renewed", "referral_partner", partner_id, row["name"])
        return {"portalToken": token}

    @app.get("/system/referral-partners/{partner_id}/accruals")
    def list_accruals(partner_id: int, response: Response, before: int | None = None,
                      current_user: dict = Depends(require_roles(*manage_roles))):
        response.headers["Cache-Control"] = "no-store"
        with closing(get_db()) as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute("SELECT id FROM public.referral_partners WHERE id=%s", (partner_id,))
            if not cur.fetchone():
                raise HTTPException(404, "Партнёр не найден")
            totals = stats(cur, partner_id)
            cur.execute(
                """SELECT r.id, r.company_id, c.name AS company_name, r.payment_id, r.payment_amount,
                          r.rate, r.amount, r.accrued_at, r.paid_at, r.payout_reference
                   FROM public.referral_commissions r JOIN public.companies c ON c.id=r.company_id
                   WHERE r.partner_id=%s AND (%s::int IS NULL OR r.id<%s)
                   ORDER BY r.id DESC LIMIT 51""",
                (partner_id, before, before),
            )
            rows = cur.fetchall()
            return {"stats": totals, "rows": [dict(row) for row in rows[:50]],
                    "next": rows[49]["id"] if len(rows) > 50 else None}

    @app.post("/system/referral-partners/{partner_id}/accruals/{accrual_id}/paid")
    def mark_paid(partner_id: int, accrual_id: int, data: dict,
                  current_user: dict = Depends(require_roles(*manage_roles))):
        reference = _text(data, "reference", "Номер или назначение выплаты", 200)
        with closing(get_db()) as conn:
            conn.autocommit = False
            with conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    """SELECT id, company_id, amount, paid_at, payout_reference
                       FROM public.referral_commissions
                       WHERE id=%s AND partner_id=%s FOR UPDATE""",
                    (accrual_id, partner_id),
                )
                row = cur.fetchone()
                if not row:
                    raise HTTPException(404, "Начисление не найдено у партнёра")
                if row["paid_at"]:
                    if row["payout_reference"] != reference:
                        raise HTTPException(409, "Выплата уже отмечена с другими реквизитами")
                    return {"ok": True}
                cur.execute(
                    """UPDATE public.referral_commissions SET paid_at=NOW(), payout_reference=%s
                       WHERE id=%s AND partner_id=%s""",
                    (reference, accrual_id, partner_id),
                )
                audit(cur, current_user, "referral_commission_paid", "referral_commission", accrual_id,
                      company_id=row["company_id"], details={"partnerId": partner_id, "amount": str(row["amount"])})
        return {"ok": True}

    @app.post("/site/referral-statistics")
    def portal_stats(data: dict, response: Response):
        response.headers["Cache-Control"] = "no-store"
        token = data.get("token")
        if not isinstance(token, str) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
            raise HTTPException(404, "Ссылка кабинета недействительна")
        with closing(get_db()) as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute("SELECT id, name FROM public.referral_partners WHERE portal_token_hash=%s",
                        (sha256(token.encode()).hexdigest(),))
            row = cur.fetchone()
            if not row:
                raise HTTPException(404, "Ссылка кабинета недействительна")
            return {"name": row["name"], "stats": stats(cur, row["id"])}
