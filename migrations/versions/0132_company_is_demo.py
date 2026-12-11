"""Mark the owner's sample company. Existing companies stay real clients.

The column is only a flag. Nothing in this migration inserts a company,
users or example documents. The sample company appears when the platform
owner presses the button in the cabinet.
"""
from alembic import op

revision = "0132_company_is_demo"
down_revision = "0131_company_payment_access"
branch_labels = None
depends_on = None


def upgrade():
    op.execute(
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT FALSE"
    )
    op.execute(
        """DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint WHERE conname='companies_sample_demo_not_owner'
            ) THEN
                ALTER TABLE companies ADD CONSTRAINT companies_sample_demo_not_owner
                    CHECK (NOT (id = 1 AND is_demo));
            END IF;
        END $$"""
    )
    op.execute(
        """CREATE UNIQUE INDEX IF NOT EXISTS companies_one_sample_demo
           ON companies ((1))
           WHERE is_demo IS TRUE AND id <> 1"""
    )


def downgrade():
    op.execute("DROP INDEX IF EXISTS companies_one_sample_demo")
    op.execute("ALTER TABLE companies DROP CONSTRAINT IF EXISTS companies_sample_demo_not_owner")
    op.execute("ALTER TABLE companies DROP COLUMN IF EXISTS is_demo")
