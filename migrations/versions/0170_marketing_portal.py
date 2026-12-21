"""Isolated demo advertiser proposals and fixed company-level comparison cohorts."""
from alembic import op

revision = '0170_marketing_portal'
down_revision = '0169_marketing_partners'
branch_labels = None
depends_on = None

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS marketing_proposals (
    id UUID PRIMARY KEY,
    advertiser_id INTEGER NOT NULL CHECK(advertiser_id>1),
    partner TEXT NOT NULL,
    owner_id INTEGER NOT NULL CHECK(owner_id>0),
    workspace INTEGER CHECK(workspace>0),
    submitted_by INTEGER NOT NULL CHECK(submitted_by>0),
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    starts DATE NOT NULL,
    ends DATE NOT NULL CHECK(ends BETWEEN starts AND starts+30),
    creative JSONB NOT NULL,
    alternative TEXT NOT NULL,
    minimum INTEGER NOT NULL CHECK(minimum BETWEEN 5 AND 1000),
    trial_id UUID UNIQUE REFERENCES marketing_partner_trials(id),
    rejection TEXT,
    decided_at TIMESTAMPTZ,
    CHECK (trial_id IS NULL OR rejection IS NULL)
);
CREATE INDEX IF NOT EXISTS marketing_proposals_inbox ON marketing_proposals
    (owner_id,workspace,submitted_at DESC);
CREATE INDEX IF NOT EXISTS marketing_proposals_company ON marketing_proposals
    (advertiser_id,submitted_at DESC);
CREATE TABLE IF NOT EXISTS marketing_comparison (
    trial_id UUID NOT NULL REFERENCES marketing_partner_trials(id),
    company_id INTEGER NOT NULL CHECK(company_id>1),
    ticket UUID NOT NULL UNIQUE,
    arm TEXT NOT NULL CHECK(arm IN ('A','B')),
    opened_by INTEGER NOT NULL CHECK(opened_by>0),
    opened_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    interested_at TIMESTAMPTZ,
    PRIMARY KEY(trial_id,company_id)
);
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(SCHEMA_SQL)


def downgrade():
    # No destructive rollback of submitted materials or approvals.
    pass
