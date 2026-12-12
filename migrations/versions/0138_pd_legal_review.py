"""Company AI switch and the version of a stored personal-data consent.

Existing companies stay switched on and are marked auto-migrated.
A company created after this migration has no row, which means AI is off.
"""
from alembic import op

revision = "0138_pd_legal_review"
down_revision = "0137_project_address"
branch_labels = None
depends_on = None


def upgrade():
    op.execute(
        """DO $$
        BEGIN
            IF EXISTS (
                SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = 'platform_company_features'
            ) THEN
                ALTER TABLE public.platform_company_features
                    DROP CONSTRAINT IF EXISTS chk_platform_company_features_code;
                ALTER TABLE public.platform_company_features
                    ADD CONSTRAINT chk_platform_company_features_code
                    CHECK (feature_code IN ('jev_procurement', 'company_ai'));
                INSERT INTO public.platform_company_features
                    (company_id, feature_code, enabled, monthly_fee, settings, changed_by)
                SELECT id, 'company_ai', TRUE, 0,
                       '{"autoMigrated": true, "activation": "auto_migrated"}'::jsonb,
                       'migration'
                FROM public.companies
                ON CONFLICT (company_id, feature_code) DO NOTHING;
            END IF;
            IF EXISTS (
                SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = 'pd_consents'
            ) THEN
                ALTER TABLE public.pd_consents ADD COLUMN IF NOT EXISTS consent_text_version TEXT;
                ALTER TABLE public.pd_consents ADD COLUMN IF NOT EXISTS consent_variant VARCHAR(32);
            END IF;
        END $$"""
    )


def downgrade():
    op.execute(
        """DELETE FROM public.platform_company_features
            WHERE feature_code = 'company_ai'"""
    )
    op.execute(
        """DO $$
        BEGIN
            IF EXISTS (
                SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = 'platform_company_features'
            ) THEN
                ALTER TABLE public.platform_company_features
                    DROP CONSTRAINT IF EXISTS chk_platform_company_features_code;
                ALTER TABLE public.platform_company_features
                    ADD CONSTRAINT chk_platform_company_features_code
                    CHECK (feature_code IN ('jev_procurement'));
            END IF;
        END $$"""
    )
    op.execute("ALTER TABLE public.pd_consents DROP COLUMN IF EXISTS consent_text_version")
    op.execute("ALTER TABLE public.pd_consents DROP COLUMN IF EXISTS consent_variant")
