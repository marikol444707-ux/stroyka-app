"""Optional per-company clock and structured journal metadata. Previous applications ignore these fields."""
from alembic import op

revision = '0149_company_settings'
down_revision = '0148_api_error_owner'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("ALTER TABLE IF EXISTS companies ADD COLUMN IF NOT EXISTS display_timezone text")
    op.execute("ALTER TABLE IF EXISTS tb_journal ADD COLUMN IF NOT EXISTS attendance jsonb")
    op.execute("ALTER TABLE IF EXISTS project_payments ADD COLUMN IF NOT EXISTS npd_receipt jsonb")
    op.execute("ALTER TABLE IF EXISTS salary_payments ADD COLUMN IF NOT EXISTS npd_receipt jsonb")


def downgrade():
    pass
