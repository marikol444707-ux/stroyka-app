"""Pilot intent, private requests and explicit invoice attribution."""
from alembic import op

revision = '0168_marketing_results'
down_revision = '0167_marketing_pilot'
branch_labels = None
depends_on = None

SCHEMA_SQL = """
ALTER TABLE marketing_pilot_issues
    ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS opened_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS complaint_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS marketing_pilot_report_day
    ON marketing_pilot_issues (issued_day, campaign_id);
CREATE TABLE IF NOT EXISTS marketing_requests (
    id UUID PRIMARY KEY,
    issue_id UUID NOT NULL UNIQUE REFERENCES marketing_pilot_issues(id),
    campaign_id UUID NOT NULL UNIQUE REFERENCES marketing_pilot_campaigns(id),
    company_id INTEGER NOT NULL CHECK(company_id > 1),
    confirmed_at TIMESTAMPTZ NOT NULL,
    notice_version TEXT NOT NULL,
    handled_at TIMESTAMPTZ,
    billing_document_id INTEGER UNIQUE
);
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(SCHEMA_SQL)


def downgrade():
    # Preserve the audit trail when the application rolls back.
    pass
