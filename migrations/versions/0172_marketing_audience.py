"""Opt-in demo company preferences and immutable audience restrictions for proposals."""
from alembic import op

revision = '0172_marketing_audience'
down_revision = '0171_marketing_delivery'
branch_labels = None
depends_on = None

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS marketing_panel_preferences (
    company_id INTEGER PRIMARY KEY CHECK(company_id > 1),
    place TEXT NOT NULL,
    interests TEXT[] NOT NULL,
    roles TEXT[] NOT NULL,
    revision INTEGER NOT NULL CHECK(revision > 0),
    actor INTEGER NOT NULL CHECK(actor > 0),
    changed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS marketing_proposal_targets (
    proposal_id UUID PRIMARY KEY REFERENCES marketing_proposals(id),
    target JSONB NOT NULL CHECK(jsonb_typeof(target) = 'object')
);
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(SCHEMA_SQL)


def downgrade():
    # Keep opt-ins and restrictions on rollback. Disable delivery before downgrading.
    pass
