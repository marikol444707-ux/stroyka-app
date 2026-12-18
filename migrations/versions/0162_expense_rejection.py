"""Keep a reviewer's reason separate from the submitted expense and the approver."""
from alembic import op

revision = "0162_expense_rejection"
down_revision = "0161_saby_inbox"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("ALTER TABLE IF EXISTS public.own_expenses ADD COLUMN IF NOT EXISTS rejection_reason TEXT")


def downgrade():
    # Older builds ignore the nullable field. Preserve existing explanations on rollback.
    pass
