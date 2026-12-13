"""Keep the authenticated author of new estimates. Never infer an ID from a name."""
from alembic import op

revision = '0144_estimate_author'
down_revision = '0143_exact_money'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("ALTER TABLE IF EXISTS estimates ADD COLUMN IF NOT EXISTS creator_user_id INTEGER")


def downgrade():
    # Preserve the attribution if the previous release is restored.
    pass
