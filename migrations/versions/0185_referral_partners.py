"""Attribute new client companies and accrue partner commission on confirmed payments."""
from alembic import op

revision = "0185_referral_partners"
down_revision = "0184_ks_requisites"
branch_labels = None
depends_on = None

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS public.referral_partners (
    id SERIAL PRIMARY KEY,
    name VARCHAR(160) NOT NULL,
    contacts VARCHAR(500) NOT NULL,
    requisites VARCHAR(2000) NOT NULL,
    rate NUMERIC(5,2) NOT NULL CHECK (rate > 0 AND rate <= 100),
    code VARCHAR(20) NOT NULL UNIQUE,
    portal_token_hash VARCHAR(64) UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.demo_requests ADD COLUMN IF NOT EXISTS referral_partner_id INTEGER
    REFERENCES public.referral_partners(id),
    ADD COLUMN IF NOT EXISTS onboarding_consent_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS public.referral_company_attributions (
    company_id INTEGER PRIMARY KEY REFERENCES public.companies(id),
    partner_id INTEGER NOT NULL REFERENCES public.referral_partners(id),
    rate NUMERIC(5,2) NOT NULL CHECK (rate > 0 AND rate <= 100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS referral_company_attributions_partner_idx
    ON public.referral_company_attributions(partner_id, company_id);
CREATE TABLE IF NOT EXISTS public.referral_commissions (
    id SERIAL PRIMARY KEY,
    partner_id INTEGER NOT NULL REFERENCES public.referral_partners(id),
    company_id INTEGER NOT NULL REFERENCES public.referral_company_attributions(company_id),
    payment_id INTEGER NOT NULL UNIQUE REFERENCES public.company_payments(id),
    payment_amount NUMERIC(10,2) NOT NULL CHECK (payment_amount > 0),
    rate NUMERIC(5,2) NOT NULL CHECK (rate > 0 AND rate <= 100),
    amount NUMERIC(10,2) NOT NULL CHECK (amount >= 0),
    accrued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    paid_at TIMESTAMPTZ,
    payout_reference VARCHAR(200),
    CHECK ((paid_at IS NULL) = (payout_reference IS NULL))
);
CREATE INDEX IF NOT EXISTS referral_commissions_partner_idx
    ON public.referral_commissions(partner_id, id DESC);

CREATE OR REPLACE FUNCTION public.accrue_referral_commission()
RETURNS TRIGGER LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF NEW.status = 'paid' AND NEW.amount > 0 THEN
        INSERT INTO public.referral_commissions
            (partner_id, company_id, payment_id, payment_amount, rate, amount)
        SELECT a.partner_id, a.company_id, NEW.id, NEW.amount, a.rate,
               ROUND(NEW.amount * a.rate / 100, 2)
          FROM public.referral_company_attributions a
         WHERE a.company_id = NEW.company_id
        ON CONFLICT (payment_id) DO NOTHING;
    END IF;
    RETURN NEW;
END;
$$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger
                   WHERE tgname='accrue_referral_commission'
                     AND tgrelid='public.company_payments'::regclass) THEN
        CREATE TRIGGER accrue_referral_commission
        AFTER INSERT OR UPDATE OF status ON public.company_payments
        FOR EACH ROW EXECUTE FUNCTION public.accrue_referral_commission();
    END IF;
END;
$$;
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute(SCHEMA_SQL)


def downgrade():
    # Keep attributed customers and financial history across an application rollback.
    pass
