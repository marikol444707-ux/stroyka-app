"""Tenant-local training data, kept outside operational tables."""
from alembic import op

revision = "0190_company_demo_records"
down_revision = "0189_supply_delivery_destination"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '30s'")
    op.execute("""
    DO $$
    BEGIN
      IF to_regclass('companies') IS NOT NULL THEN
        CREATE TABLE IF NOT EXISTS company_demo_records (
            company_id INT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            kind TEXT NOT NULL CHECK (kind IN ('project','estimate','request','stock','act','expense')),
            payload JSONB NOT NULL,
            is_demo BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_demo),
            PRIMARY KEY (company_id, kind)
        );
      END IF;
    END $$;
    """)


def downgrade():
    # Older releases ignore this table. Do not remove user-owned examples.
    pass
