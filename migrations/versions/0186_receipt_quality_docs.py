"""Store receipt quality documents and explicit email-only RFQ permissions."""
from alembic import op

revision = "0186_receipt_quality_docs"
down_revision = "0185_referral_partners"
branch_labels = None
depends_on = None

SCHEMA_SQL = """
ALTER TABLE public.supply_deliveries ADD COLUMN IF NOT EXISTS receipt_quality_documents JSONB;
ALTER TABLE IF EXISTS public.supply_request_recipients
    ADD COLUMN IF NOT EXISTS allow_guest_quote BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS guest_invite_id INTEGER;
ALTER TABLE IF EXISTS public.invite_codes ADD COLUMN IF NOT EXISTS guest_quote_email TEXT;
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conrelid='public.supply_deliveries'::regclass
          AND conname='supply_delivery_quality_documents_shape'
    ) THEN
        ALTER TABLE public.supply_deliveries ADD CONSTRAINT supply_delivery_quality_documents_shape
            CHECK (CASE WHEN receipt_quality_documents IS NULL THEN TRUE
                        WHEN jsonb_typeof(receipt_quality_documents)='array'
                        THEN jsonb_array_length(receipt_quality_documents) BETWEEN 1 AND 10
                        ELSE FALSE END);
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.preserve_receipt_quality_documents()
RETURNS TRIGGER LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF OLD.receipt_quality_documents IS NOT NULL
       AND NEW.receipt_quality_documents IS DISTINCT FROM OLD.receipt_quality_documents THEN
        RAISE EXCEPTION 'Receipt quality documents are immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_trigger WHERE tgrelid='public.supply_deliveries'::regclass
          AND tgname='supply_delivery_quality_documents_immutable'
    ) THEN
        CREATE TRIGGER supply_delivery_quality_documents_immutable
        BEFORE UPDATE OF receipt_quality_documents ON public.supply_deliveries
        FOR EACH ROW EXECUTE FUNCTION public.preserve_receipt_quality_documents();
    END IF;
END;
$$;
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute(SCHEMA_SQL)


def downgrade():
    # Earlier app versions ignore the optional evidence. Keep review history.
    pass
