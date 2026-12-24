"""Link personal receipts to existing costs and split accountable receipts."""
from alembic import op

revision = "0176_own_accountable_once"
down_revision = "0175_fresh_runtime_schema"
branch_labels = None
depends_on = None

SCHEMA_SQL = """
ALTER TABLE own_expenses ADD COLUMN IF NOT EXISTS linked_expense_id INT;
ALTER TABLE own_expenses ADD COLUMN IF NOT EXISTS linked_warehouse_invoice_id INT;
ALTER TABLE accountable_receipt_reviews ADD COLUMN IF NOT EXISTS own_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS idx_own_expenses_linked_expense_id
    ON own_expenses(linked_expense_id) WHERE linked_expense_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_own_expenses_linked_warehouse_invoice_id
    ON own_expenses(linked_warehouse_invoice_id) WHERE linked_warehouse_invoice_id IS NOT NULL;
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute(SCHEMA_SQL)


def downgrade():
    # Linked costs and split receipt amounts must survive application rollback.
    pass
