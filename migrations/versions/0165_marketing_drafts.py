"""Private versioned banner drafts. No customer-facing publications."""
from alembic import op

revision = '0165_marketing_drafts'
down_revision = '0164_supplier_return_batches'
branch_labels = None
depends_on = None

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS marketing_draft_versions (
    draft_id UUID NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    author_id INTEGER NOT NULL CHECK (author_id > 0),
    company_id INTEGER CHECK (company_id > 0),
    saved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    content JSONB NOT NULL,
    PRIMARY KEY (draft_id, version)
);
CREATE INDEX IF NOT EXISTS marketing_drafts_author_idx
    ON marketing_draft_versions (author_id, company_id, draft_id, version DESC);
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(SCHEMA_SQL)


def downgrade():
    # Previous releases ignore these drafts. Preserve them during rollback.
    pass
