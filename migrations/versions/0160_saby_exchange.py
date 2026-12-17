"""Private Saby inbox and reservations for creating an outgoing draft once."""
from alembic import op

revision = '0160_saby_exchange'
down_revision = '0159_company_cash'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("""
        CREATE TABLE saby_exchange (
            id BIGSERIAL PRIMARY KEY,
            company_id BIGINT NOT NULL, project_id BIGINT NOT NULL,
            actor_id BIGINT NOT NULL, actor_name TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            direction TEXT NOT NULL CHECK (direction IN ('in','out')),
            state TEXT NOT NULL CHECK (state IN ('received','creating','draft','unknown')),
            source_key TEXT NOT NULL, remote_id TEXT, local_document_id BIGINT,
            filename TEXT NOT NULL, digest TEXT NOT NULL, original BYTEA,
            party TEXT NOT NULL, number TEXT NOT NULL, doc_date TEXT NOT NULL,
            kind TEXT NOT NULL, amount TEXT NOT NULL,
            UNIQUE (company_id,direction,source_key),
            CHECK ((direction='in' AND state='received' AND original IS NOT NULL
                      AND octet_length(original) BETWEEN 1 AND 10485760 AND local_document_id IS NULL)
                OR (direction='out' AND state<>'received' AND original IS NULL AND local_document_id IS NOT NULL)),
            CHECK (state<>'draft' OR remote_id IS NOT NULL)
        )
    """)
    op.execute("CREATE UNIQUE INDEX saby_inbox_content ON saby_exchange(company_id,digest) WHERE direction='in'")
    op.execute("CREATE INDEX saby_project_history ON saby_exchange(company_id,project_id,id)")


def downgrade():
    raise RuntimeError('Keep originals and draft reservations on application rollback')
