"""Stable supplement numbering per customer project, including archived approvals."""
from alembic import op

revision = '0141_agreement_numbers'
down_revision = '0140_tenant_boundaries'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
    ALTER TABLE IF EXISTS unexpected_works ADD COLUMN IF NOT EXISTS agreement_number integer;
    DO $$ BEGIN
        IF to_regclass('public.unexpected_works') IS NULL OR NOT EXISTS (
          SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='unexpected_works'
          AND column_name='approved_at') THEN RETURN; END IF;
        WITH ordered AS (
            SELECT id, coalesce(max(agreement_number) OVER w,0) +
                count(*) FILTER (WHERE agreement_number IS NULL) OVER (PARTITION BY company_id,project_id
                                    ORDER BY approved_at NULLS LAST,id) AS seq
            FROM unexpected_works
            WHERE company_id IS NOT NULL AND project_id IS NOT NULL
              AND (agreement_number IS NOT NULL OR status IN ('Утверждено','Утверждено отдельной допработой','Включено в новую смету'))
            WINDOW w AS (PARTITION BY company_id,project_id)
        )
        UPDATE unexpected_works u SET agreement_number=ordered.seq FROM ordered
        WHERE ordered.id=u.id AND u.agreement_number IS NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS unexpected_agreement_idx
          ON unexpected_works(company_id,project_id,agreement_number) WHERE agreement_number IS NOT NULL;
    END $$;
    """)


def downgrade():
    pass
