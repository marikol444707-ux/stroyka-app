"""Isolated demo placements and their immutable operation journal."""
from alembic import op

revision = '0169_marketing_partners'
down_revision = '0168_marketing_results'
branch_labels = None
depends_on = None

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS marketing_partner_trials (
    id UUID PRIMARY KEY,
    draft_id UUID NOT NULL,
    version INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    snapshot JSONB NOT NULL,
    starts DATE NOT NULL,
    ends DATE NOT NULL CHECK (ends BETWEEN starts AND starts + 30),
    revision INTEGER NOT NULL CHECK (revision > 0),
    state JSONB NOT NULL,
    FOREIGN KEY (draft_id, version) REFERENCES marketing_draft_versions(draft_id, version)
);
CREATE INDEX IF NOT EXISTS marketing_partner_draft_idx ON marketing_partner_trials(draft_id,version);
CREATE TABLE IF NOT EXISTS marketing_partner_events (
    trial_id UUID NOT NULL REFERENCES marketing_partner_trials(id),
    revision INTEGER NOT NULL,
    operation UUID NOT NULL,
    actor_id INTEGER NOT NULL CHECK (actor_id > 0),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    command JSONB NOT NULL,
    bank_ref TEXT UNIQUE,
    PRIMARY KEY(trial_id, revision),
    UNIQUE(trial_id, operation)
);
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(SCHEMA_SQL)


def downgrade():
    # Retain snapshots and operation history across an application rollback.
    pass
