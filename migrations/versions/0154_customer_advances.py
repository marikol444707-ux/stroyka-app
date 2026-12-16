"""Append-only settlement of an existing customer receipt against signed KS-3s."""
from alembic import op

revision = "0154_customer_advances"
down_revision = "0153_customer_act_payments"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("""
        CREATE TABLE customer_advance_entries (
            id BIGSERIAL PRIMARY KEY,
            company_id BIGINT NOT NULL,
            project_id BIGINT NOT NULL,
            payment_id BIGINT NOT NULL REFERENCES project_payments(id),
            payment_hash VARCHAR(64) NOT NULL,
            contract_id BIGINT NOT NULL REFERENCES project_documents(id),
            contract_hash VARCHAR(64) NOT NULL,
            rate_bps INTEGER NOT NULL CHECK(rate_bps BETWEEN 1 AND 10000),
            document_id BIGINT NOT NULL REFERENCES project_documents(id),
            snapshot_hash VARCHAR(64) NOT NULL,
            amount NUMERIC(14,2) NOT NULL,
            reverses_id BIGINT UNIQUE REFERENCES customer_advance_entries(id),
            command_id UUID NOT NULL,
            command_hash VARCHAR(64) NOT NULL,
            recorded_by BIGINT NOT NULL,
            recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            CHECK ((amount>0 AND reverses_id IS NULL) OR (amount<0 AND reverses_id IS NOT NULL)),
            UNIQUE(company_id, command_id)
        )
    """)
    op.execute("CREATE INDEX customer_advance_by_act ON customer_advance_entries(company_id,project_id,document_id)")
    op.execute("CREATE INDEX customer_advance_by_source ON customer_advance_entries(company_id,payment_id)")
    op.execute("CREATE INDEX customer_advance_by_contract ON customer_advance_entries(company_id,contract_id)")


def downgrade():
    raise RuntimeError("Keep advance settlement history on application rollback")
