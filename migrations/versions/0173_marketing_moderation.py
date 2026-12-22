"""Owner decisions on a demo advertiser. The most recent revision sets its status."""
from alembic import op

revision = '0173_marketing_moderation'
down_revision = '0172_marketing_audience'
branch_labels = None
depends_on = None

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS marketing_moderation (
    owner_id INTEGER NOT NULL CHECK(owner_id>0),
    workspace INTEGER CHECK(workspace>0),
    advertiser_id INTEGER NOT NULL CHECK(advertiser_id>1),
    partner TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK(revision>0),
    blocked BOOLEAN NOT NULL,
    reason TEXT NOT NULL CHECK(length(reason) BETWEEN 4 AND 240),
    stopped INTEGER NOT NULL CHECK(stopped>=0),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS marketing_moderation_revision
    ON marketing_moderation (owner_id,coalesce(workspace,0),advertiser_id,revision DESC);
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(SCHEMA_SQL)


def downgrade():
    # Preserve the decision log. Turn off portal delivery before rolling back.
    pass
