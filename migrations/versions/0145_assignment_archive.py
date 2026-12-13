"""Keep the original closure decision when a company archives an assignment."""
from alembic import op

revision = "0145_assignment_archive"
down_revision = "0144_estimate_author"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("""ALTER TABLE IF EXISTS ai_tasks
        ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS archived_by_id INTEGER""")


def downgrade():
    # Retain the audit fields if the application is rolled back.
    pass
