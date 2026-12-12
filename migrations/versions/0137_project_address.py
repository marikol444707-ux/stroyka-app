"""Store the construction-site address on the project card.

The column is empty for objects created before the field existed.
"""
from alembic import op

revision = "0137_project_address"
down_revision = "0136_norm_suggestion_company"
branch_labels = None
depends_on = None


def upgrade():
    op.execute(
        """DO $$
        BEGIN
            IF EXISTS (
                SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = 'projects'
            ) THEN
                ALTER TABLE projects ADD COLUMN IF NOT EXISTS address TEXT;
            END IF;
        END $$"""
    )


def downgrade():
    op.execute("ALTER TABLE projects DROP COLUMN IF EXISTS address")
