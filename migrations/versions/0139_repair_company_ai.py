"""Repair missing switches from 0138 without overriding any director decision."""
from alembic import op

revision = '0139_repair_company_ai'
down_revision = '0138_pd_legal_review'
branch_labels = None
depends_on = None


def upgrade():
    # 0138 inserted one row per company in a single transaction. In databases
    # where it left no marker, use the merge of the switch (PR #506) as a
    # conservative lower bound. Do not use the date of this repair.
    op.execute("""
        DO $$ BEGIN
        IF to_regclass('public.platform_company_features') IS NULL THEN RETURN; END IF;
        WITH rollout AS (
            SELECT COALESCE(MIN(created_at), TIMESTAMPTZ '2026-12-12 14:28:53+00') AS cutoff
            FROM public.platform_company_features
            WHERE feature_code='company_ai' AND settings->>'autoMigrated'='true'
              AND settings->>'repair' IS NULL
        )
        INSERT INTO public.platform_company_features
            (company_id, feature_code, enabled, monthly_fee, settings, changed_by)
        SELECT c.id, 'company_ai', TRUE, 0,
               jsonb_build_object('autoMigrated', TRUE, 'activation', 'auto_migrated', 'repair', '0139'),
               'migration'
        FROM public.companies c CROSS JOIN rollout
        WHERE c.created_at IS NOT NULL AND c.created_at < rollout.cutoff
        ON CONFLICT (company_id, feature_code) DO NOTHING;
        END $$
    """)


def downgrade():
    op.execute("""
        DO $$ BEGIN
        IF to_regclass('public.platform_company_features') IS NULL THEN RETURN; END IF;
        DELETE FROM public.platform_company_features
        WHERE feature_code='company_ai' AND settings->>'repair'='0139'
          AND changed_by='migration' AND enabled AND created_at=updated_at;
        END $$
    """)
