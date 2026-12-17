"""Remember successful extra work commands without rewriting prior work."""
from alembic import op

revision = '0157_extra_work_requests'
down_revision = '0156_main_goods_returns'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    # Keep the receipt even when a work is later deleted. A late retry must
    # never re-create that work. The original application ignores this table.
    op.execute("""
        CREATE TABLE unexpected_work_requests (
            company_id BIGINT NOT NULL,
            project_id BIGINT NOT NULL,
            actor_id BIGINT NOT NULL,
            request_id UUID NOT NULL,
            payload_hash TEXT NOT NULL,
            work_id BIGINT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            PRIMARY KEY (company_id, project_id, actor_id, request_id)
        )
    """)


def downgrade():
    raise RuntimeError('Keep extra work request receipts on application rollback')
