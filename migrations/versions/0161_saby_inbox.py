"""Company inbox for unassigned seller XML, independent of posted documents."""
from alembic import op

revision = '0161_saby_inbox'
down_revision = '0160_saby_exchange'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("""
        CREATE TABLE saby_inbox (
            id BIGSERIAL PRIMARY KEY,
            company_id BIGINT NOT NULL,
            owner_key TEXT NOT NULL,
            source_key TEXT NOT NULL,
            remote_id TEXT NOT NULL,
            digest TEXT NOT NULL,
            filename TEXT NOT NULL,
            party TEXT NOT NULL, number TEXT NOT NULL, doc_date TEXT NOT NULL, amount TEXT NOT NULL,
            original BYTEA NOT NULL CHECK(octet_length(original) BETWEEN 1 AND 2097152),
            created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            UNIQUE(company_id,digest),
            UNIQUE(company_id,source_key)
        )
    """)
    op.execute("CREATE INDEX saby_pending ON saby_inbox(company_id,owner_key,id)")


def downgrade():
    raise RuntimeError('Keep pending originals on application rollback')
