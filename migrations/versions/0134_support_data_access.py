"""Support staff can open a timed, audited view of one client company.

The session names that company explicitly. It does not grant access to any
other company, and company 1 is not a special case. Passwords, tokens and
invite codes stay out of this table: the reason is the staff member's note.
"""
from alembic import op

revision = "0134_support_data_access"
down_revision = "0133_company_is_demo"
branch_labels = None
depends_on = None


def upgrade():
    op.execute(
        """CREATE TABLE IF NOT EXISTS support_data_access_sessions (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL,
            platform_account_id INTEGER,
            actor_user_id INTEGER NOT NULL,
            actor_name VARCHAR(255),
            actor_role VARCHAR(100) NOT NULL,
            reason TEXT NOT NULL,
            access_mode VARCHAR(20) NOT NULL DEFAULT 'read',
            status VARCHAR(20) NOT NULL DEFAULT 'active',
            expires_at TIMESTAMP NOT NULL,
            opened_at TIMESTAMP NOT NULL DEFAULT NOW(),
            closed_at TIMESTAMP,
            closed_by_user_id INTEGER,
            closed_by_name VARCHAR(255),
            CONSTRAINT support_data_access_mode_chk CHECK (access_mode IN ('read', 'write')),
            CONSTRAINT support_data_access_status_chk CHECK (status IN ('active', 'closed', 'expired'))
        )"""
    )
    op.execute(
        """CREATE INDEX IF NOT EXISTS idx_support_data_access_company
           ON support_data_access_sessions (company_id, status, expires_at)"""
    )
    op.execute(
        """CREATE INDEX IF NOT EXISTS idx_support_data_access_actor
           ON support_data_access_sessions (actor_user_id, status, expires_at)"""
    )


def downgrade():
    op.execute("DROP TABLE IF EXISTS support_data_access_sessions")
