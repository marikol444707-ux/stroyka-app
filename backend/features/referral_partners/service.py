"""Registration attribution and aggregate partner statistics."""
from decimal import Decimal
import re

from fastapi import HTTPException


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
               (SELECT COUNT(*) FROM public.referral_company_attributions a
                JOIN public.companies c ON c.id=a.company_id
                WHERE a.partner_id=%s AND c.active IS TRUE
                  AND c.payment_access_status='active') AS active,
               COALESCE(SUM(amount),0) AS accrued,
               COALESCE(SUM(amount) FILTER (WHERE paid_at IS NOT NULL),0) AS paid,
               COALESCE(SUM(amount) FILTER (WHERE paid_at IS NULL),0) AS outstanding
           FROM public.referral_commissions
           WHERE partner_id=%s""",
        (partner_id, partner_id, partner_id),
    )
    row = cur.fetchone()
    return {
        "referred": row["referred"],
        "active": row["active"],
        **{key: format(Decimal(row[key]), ".2f") for key in ("accrued", "paid", "outstanding")},
    }
