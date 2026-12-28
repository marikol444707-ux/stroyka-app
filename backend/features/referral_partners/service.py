"""Registration attribution and aggregate partner statistics."""
from datetime import date
from decimal import Decimal
import re

from fastapi import HTTPException

from ..client_account.subscription_state import billing_state


ACTIVE_SUBSCRIPTIONS = frozenset({"trial_active", "trial_expiring", "active", "payment_expiring"})


def normalized_code(value):
    if value is None or value == "":
        return None
    if isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9]{10}", value.strip()):
        return value.strip().upper()
    raise HTTPException(422, "Проверьте промокод партнёра")


def find_partner_id(cur, code):
    cur.execute("SELECT id FROM public.referral_partners WHERE code=%s", (code,))
    row = cur.fetchone()
    if not row:
        raise HTTPException(422, "Промокод партнёра не найден")
    return row["id"]


def attribute_new_company(cur, company_id, partner_id):
    """Call only after creating a company and within the same transaction."""
    cur.execute(
        """INSERT INTO public.referral_company_attributions (company_id, partner_id, rate)
           SELECT %s, id, rate FROM public.referral_partners WHERE id=%s""",
        (company_id, partner_id),
    )
    if cur.rowcount != 1:
        raise HTTPException(409, "Не удалось связать новую компанию с партнёром")


def stats(cur, partner_id):
    # Both aggregates use an exact partner id from platform auth or the private link.
    cur.execute(
        """SELECT
               (SELECT COUNT(*) FROM public.referral_company_attributions
                WHERE partner_id=%s) AS referred,
               COALESCE(SUM(amount),0) AS accrued,
               COALESCE(SUM(amount) FILTER (WHERE paid_at IS NOT NULL),0) AS paid,
               COALESCE(SUM(amount) FILTER (WHERE paid_at IS NULL),0) AS outstanding
           FROM public.referral_commissions
           WHERE partner_id=%s""",
        (partner_id, partner_id),
    )
    row = cur.fetchone()
    cur.execute(
        """SELECT c.plan, c.trial_until, c.plan_expires_at, c.payment_status, c.suspended_at
           FROM public.referral_company_attributions a
           JOIN public.companies c ON c.id=a.company_id
           WHERE a.partner_id=%s AND c.active IS TRUE AND c.payment_access_status='active'""",
        (partner_id,),
    )
    today = date.today()
    active = sum(
        billing_state(company, today=today)["status"] in ACTIVE_SUBSCRIPTIONS
        for company in cur.fetchall()
    )
    return {
        "referred": row["referred"],
        "active": active,
        **{key: format(Decimal(row[key]), ".2f") for key in ("accrued", "paid", "outstanding")},
    }
