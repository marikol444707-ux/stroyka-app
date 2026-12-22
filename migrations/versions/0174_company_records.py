"""Company payroll adjustments, daily weather and voluntary geolocation."""
from alembic import op

revision = '0174_company_records'
down_revision = '0173_marketing_moderation'
branch_labels = None
depends_on = None

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS company_records (
    id BIGSERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL CHECK (company_id>0),
    kind TEXT NOT NULL CHECK (kind IN ('bonus','deduct','extras','weather','geo')),
    record_key TEXT NOT NULL,
    project_id INTEGER,
    author_id INTEGER NOT NULL CHECK (author_id>0),
    author_name TEXT NOT NULL,
    payload JSONB NOT NULL CHECK (jsonb_typeof(payload)='object'),
    revision BIGINT NOT NULL DEFAULT 1,
    imported BOOLEAN NOT NULL DEFAULT FALSE,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (company_id,kind,record_key),
    CHECK (kind!='weather' OR project_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS company_records_project_idx
    ON company_records(company_id,project_id,kind);
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(SCHEMA_SQL)


def downgrade():
    # The previous client can coexist with this additive table. Keep the records.
    pass
