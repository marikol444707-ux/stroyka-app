"""Mark a hidden client user without removing the name from old documents.

Empty accounts are deleted outright. Accounts that already sit on a request,
document or other record stay in the table: active is turned off, deleted_at
says when, and the email is replaced so the address can be invited again.
The column is nullable. A living user keeps NULL.
"""
from alembic import op

revision = "0135_user_deleted_at"
down_revision = "0134_support_data_access"
branch_labels = None
depends_on = None


def upgrade():
    op.execute(
        """DO $$
        BEGIN
            IF EXISTS (
                SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = 'users'
            ) THEN
                ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP;
            END IF;
        END $$"""
    )


def downgrade():
    op.execute("ALTER TABLE users DROP COLUMN IF EXISTS deleted_at")
