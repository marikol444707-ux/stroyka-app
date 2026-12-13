"""Stable supplement numbering per customer project, preserving the old printed order."""
from alembic import op

revision = '0141_agreement_numbers'
down_revision = '0140_tenant_boundaries'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("""
    ALTER TABLE IF EXISTS unexpected_works ADD COLUMN IF NOT EXISTS agreement_number integer;
    DO $$ BEGIN
        IF to_regclass('public.unexpected_works') IS NULL OR NOT EXISTS (
          SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='unexpected_works'
          AND column_name='approved_at') THEN RETURN; END IF;
        -- The old screen filtered approved rows in descending ID order,
        -- then printed length - index. Never renumber a previously assigned set.
        WITH ordered AS (
            SELECT id,row_number() OVER (PARTITION BY company_id,project_id ORDER BY id) AS seq
            FROM unexpected_works u
            WHERE company_id IS NOT NULL AND project_id IS NOT NULL
              AND status IN ('Утверждено','Утверждено отдельной допработой')
              AND NOT EXISTS (SELECT FROM unexpected_works n WHERE n.company_id=u.company_id
                              AND n.project_id=u.project_id AND n.agreement_number IS NOT NULL)
        )
        UPDATE unexpected_works u SET agreement_number=ordered.seq FROM ordered
        WHERE ordered.id=u.id AND u.agreement_number IS NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS unexpected_agreement_idx
          ON unexpected_works(company_id,project_id,agreement_number) WHERE agreement_number IS NOT NULL;
    END $$;
    """)


def downgrade():
    pass
