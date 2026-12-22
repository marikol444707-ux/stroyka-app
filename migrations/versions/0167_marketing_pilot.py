"""Owner-approved, internal demo offers only. No billing or third-party delivery."""
from alembic import op

revision = '0167_marketing_pilot'
down_revision = '0166_marketing_ai'
branch_labels = None
depends_on = None

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS marketing_pilot_campaigns (
    id UUID PRIMARY KEY,
    draft_id UUID NOT NULL,
    version INTEGER NOT NULL,
    company_id INTEGER NOT NULL CHECK (company_id > 1),
    audience TEXT NOT NULL CHECK (audience IN ('director', 'leadership')),
    starts DATE NOT NULL,
    ends DATE NOT NULL CHECK (ends BETWEEN starts AND starts + 30),
    interval_days INTEGER NOT NULL CHECK (interval_days IN (1,3,7)),
    run_id UUID NOT NULL,
    approved_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    stopped_at TIMESTAMPTZ,
    FOREIGN KEY (draft_id, version) REFERENCES marketing_draft_versions(draft_id, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS marketing_pilot_active
    ON marketing_pilot_campaigns (draft_id,company_id) WHERE stopped_at IS NULL;
CREATE INDEX IF NOT EXISTS marketing_pilot_target
    ON marketing_pilot_campaigns (company_id, run_id, ends) WHERE stopped_at IS NULL;

CREATE TABLE IF NOT EXISTS marketing_pilot_issues (
    id UUID PRIMARY KEY,
    company_id INTEGER NOT NULL CHECK (company_id > 1),
    viewer_id INTEGER NOT NULL CHECK (viewer_id > 0),
    campaign_id UUID NOT NULL REFERENCES marketing_pilot_campaigns(id),
    issued_day DATE NOT NULL,
    seen_at TIMESTAMPTZ,
    hidden_at TIMESTAMPTZ,
    UNIQUE (company_id, viewer_id, issued_day)
);
CREATE INDEX IF NOT EXISTS marketing_pilot_issues_campaign
    ON marketing_pilot_issues (campaign_id, company_id, viewer_id);
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(SCHEMA_SQL)


def downgrade():
    # Older versions ignore the scheduling and frequency records.
    pass
