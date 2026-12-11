"""Payment lock: view-only, then login disabled. Existing companies stay active."""
from alembic import op

revision = "0131_company_payment_access"
down_revision = "0130_invite_link_issues"
branch_labels = None
depends_on = None


def upgrade():
    op.execute(
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS payment_access_status VARCHAR(20) NOT NULL DEFAULT 'active'"
    )
    op.execute("ALTER TABLE companies ADD COLUMN IF NOT EXISTS payment_read_only_since DATE")
    op.execute(
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS payment_grace_days INT NOT NULL DEFAULT 14"
    )
    op.execute("ALTER TABLE companies ADD COLUMN IF NOT EXISTS payment_suspend_on DATE")
    op.execute(
        """UPDATE companies
              SET payment_access_status='active'
            WHERE payment_access_status IS NULL OR payment_access_status=''"""
    )
    op.execute("UPDATE companies SET payment_grace_days=14 WHERE payment_grace_days IS NULL")
    op.execute(
        """DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='companies_payment_access_status_check') THEN
                ALTER TABLE companies ADD CONSTRAINT companies_payment_access_status_check
                    CHECK (payment_access_status IN ('active', 'read_only', 'suspended'));
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='companies_payment_grace_days_check') THEN
                ALTER TABLE companies ADD CONSTRAINT companies_payment_grace_days_check
                    CHECK (payment_grace_days BETWEEN 1 AND 365);
            END IF;
        END $$"""
    )
    op.execute(
        """CREATE INDEX IF NOT EXISTS idx_companies_payment_suspend_on
           ON companies (payment_suspend_on)
           WHERE payment_access_status='read_only'"""
    )


def downgrade():
    op.execute("DROP INDEX IF EXISTS idx_companies_payment_suspend_on")
    op.execute("ALTER TABLE companies DROP CONSTRAINT IF EXISTS companies_payment_grace_days_check")
    op.execute("ALTER TABLE companies DROP CONSTRAINT IF EXISTS companies_payment_access_status_check")
    op.execute("ALTER TABLE companies DROP COLUMN IF EXISTS payment_suspend_on")
    op.execute("ALTER TABLE companies DROP COLUMN IF EXISTS payment_grace_days")
    op.execute("ALTER TABLE companies DROP COLUMN IF EXISTS payment_read_only_since")
    op.execute("ALTER TABLE companies DROP COLUMN IF EXISTS payment_access_status")
