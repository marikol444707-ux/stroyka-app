"""Per-viewer delivery preferences and opt-in attribution to existing supply offers."""
from alembic import op

revision = '0171_marketing_delivery'
down_revision = '0170_marketing_portal'
branch_labels = None
depends_on = None

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS marketing_delivery (
    trial_id UUID NOT NULL,
    company_id INTEGER NOT NULL,
    viewer INTEGER NOT NULL CHECK(viewer>0),
    ticket UUID NOT NULL UNIQUE,
    revision INTEGER NOT NULL,
    opened_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    visible_at TIMESTAMPTZ,
    hidden BOOLEAN NOT NULL DEFAULT false,
    complained BOOLEAN NOT NULL DEFAULT false,
    PRIMARY KEY (trial_id,company_id,viewer),
    FOREIGN KEY (trial_id,company_id) REFERENCES marketing_comparison(trial_id,company_id)
);
CREATE TABLE IF NOT EXISTS marketing_opt_out (
    company_id INTEGER NOT NULL CHECK(company_id>1),
    advertiser INTEGER NOT NULL CHECK(advertiser>=0),
    actor INTEGER NOT NULL CHECK(actor>0),
    changed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (company_id,advertiser)
);
CREATE TABLE IF NOT EXISTS marketing_rfq (
    offer_id BIGINT PRIMARY KEY,
    trial_id UUID NOT NULL,
    company_id INTEGER NOT NULL,
    viewer INTEGER NOT NULL,
    supplier_id INTEGER NOT NULL CHECK(supplier_id>0),
    request_id BIGINT NOT NULL CHECK(request_id>0),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (company_id,request_id,supplier_id),
    FOREIGN KEY (trial_id,company_id,viewer) REFERENCES marketing_delivery(trial_id,company_id,viewer)
);
CREATE INDEX IF NOT EXISTS marketing_rfq_trial ON marketing_rfq(trial_id,company_id);
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(SCHEMA_SQL)


def downgrade():
    # Reverting the app leaves historical opt-outs and offer associations in place.
    pass
