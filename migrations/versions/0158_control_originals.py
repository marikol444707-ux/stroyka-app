"""Single-use director decisions for construction control originals."""
from alembic import op

revision = '0158_control_originals'
down_revision = '0157_extra_work_requests'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("""
        CREATE TABLE control_original_requests (
            id BIGSERIAL PRIMARY KEY,
            company_id BIGINT NOT NULL, project_id BIGINT NOT NULL,
            document_id BIGINT NOT NULL, file_id BIGINT NOT NULL,
            requester_id BIGINT NOT NULL, requester_name TEXT NOT NULL,
            version_key TEXT NOT NULL,
            requested_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            decision_by BIGINT, decided_at TIMESTAMPTZ, issued_at TIMESTAMPTZ,
            state TEXT NOT NULL DEFAULT 'pending'
                CHECK (state IN ('pending', 'approved', 'denied', 'issued')),
            CHECK (decision_by IS NULL OR decision_by <> requester_id)
        )
    """)
    op.execute("""CREATE UNIQUE INDEX control_original_open
        ON control_original_requests(company_id,project_id,document_id,requester_id,version_key)
        WHERE state IN ('pending','approved')""")


def downgrade():
    raise RuntimeError('Keep original issue audit records on application rollback')
