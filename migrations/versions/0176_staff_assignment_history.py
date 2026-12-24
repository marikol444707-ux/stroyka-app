"""Keep removed staff project assignments for the object-card archive."""
from alembic import op

revision = "0176_staff_assignment_history"
down_revision = "0175_fresh_runtime_schema"
branch_labels = None
depends_on = None

SCHEMA_SQL = """
ALTER TABLE IF EXISTS staff
    ADD COLUMN IF NOT EXISTS assigned_project_history JSONB NOT NULL DEFAULT '[]'::jsonb;
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(SCHEMA_SQL)
    op.execute(SCHEMA_SQL)


def downgrade():
    pass
