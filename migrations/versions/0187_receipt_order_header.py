"""Preserve an explicitly reviewed M-4 header without rewriting receipt data."""
from alembic import op

revision = "0187_receipt_order_header"
down_revision = "0186_receipt_quality_docs"
branch_labels = None
depends_on = None

SCHEMA_SQL = """
ALTER TABLE public.warehouse_invoices ADD COLUMN IF NOT EXISTS receipt_order_header JSONB;
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conrelid='public.warehouse_invoices'::regclass
            AND conname='warehouse_receipt_order_header_shape'
    ) THEN
        ALTER TABLE public.warehouse_invoices ADD CONSTRAINT warehouse_receipt_order_header_shape
            CHECK (receipt_order_header IS NULL OR
                ((jsonb_typeof(receipt_order_header) = 'object'
                 AND receipt_order_header->'companyId' = to_jsonb(company_id)
                 AND receipt_order_header->'invoiceId' = to_jsonb(id)
                 AND company_id IS NOT NULL
                 AND jsonb_typeof(receipt_order_header->'name') = 'string'
                 AND jsonb_typeof(receipt_order_header->'inn') = 'string'
                 AND jsonb_typeof(receipt_order_header->'okpo') = 'string'
                 AND receipt_order_header ?& ARRAY['companyId','invoiceId','name','inn','okpo']) IS TRUE));
    END IF;
END;
$$;
CREATE OR REPLACE FUNCTION public.preserve_receipt_order_header()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
    IF OLD.receipt_order_header IS NOT NULL
       AND (NEW.receipt_order_header IS DISTINCT FROM OLD.receipt_order_header
            OR NEW.company_id IS DISTINCT FROM OLD.company_id) THEN
        RAISE EXCEPTION 'Receipt order header is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_trigger WHERE tgrelid='public.warehouse_invoices'::regclass
            AND tgname='warehouse_receipt_order_header_immutable'
    ) THEN
        CREATE TRIGGER warehouse_receipt_order_header_immutable
        BEFORE UPDATE OF receipt_order_header, company_id ON public.warehouse_invoices
        FOR EACH ROW EXECUTE FUNCTION public.preserve_receipt_order_header();
    END IF;
END;
$$;
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute(SCHEMA_SQL)


def downgrade():
    # Earlier versions ignore the optional evidence. Do not delete saved headers.
    pass
