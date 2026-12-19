"""Optional priced service lines on platform invoices. Old rows stay unchanged."""
from alembic import op

revision = "0163_module_billing"
down_revision = "0162_expense_rejection"
branch_labels = None
depends_on = None

SCHEMA_SQL = """
ALTER TABLE IF EXISTS public.platform_billing_documents
    ADD COLUMN IF NOT EXISTS module_lines JSONB,
    ADD COLUMN IF NOT EXISTS module_payment_id INTEGER;
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(SCHEMA_SQL)


def downgrade():
    # Application rollback must retain paid service periods and their receipts.
    pass
