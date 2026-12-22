"""Private generation requests, including durable reservations for uncertain outcomes."""
from alembic import op

revision = '0166_marketing_ai'
down_revision = '0165_marketing_drafts'
branch_labels = None
depends_on = None

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS marketing_ai_jobs (
    id UUID PRIMARY KEY,
    author_id INTEGER NOT NULL CHECK (author_id > 0),
    company_id INTEGER CHECK (company_id > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    finished_at TIMESTAMPTZ,
    kind TEXT NOT NULL CHECK (kind IN ('copy','image')),
    fingerprint TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'yandex',
    model TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending','unknown','rejected','ready','reconciled')),
    reserved_kop INTEGER NOT NULL CHECK (reserved_kop > 0),
    estimated_kop INTEGER CHECK (estimated_kop >= 0),
    usage JSONB,
    result JSONB
);
CREATE INDEX IF NOT EXISTS marketing_ai_period_idx ON marketing_ai_jobs (created_at);
CREATE INDEX IF NOT EXISTS marketing_ai_owner_idx
    ON marketing_ai_jobs (author_id, company_id, created_at DESC);
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(SCHEMA_SQL)


def downgrade():
    # Previous versions ignore this ledger. Never discard outstanding reservations.
    pass
