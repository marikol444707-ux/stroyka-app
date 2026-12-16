"""Receipts against KS-3 with a unique, confirmed set of KS-2 originals."""
from alembic import op

revision = "0153_customer_act_payments"
down_revision = "0152_hidden_act_review"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("""
        CREATE TABLE customer_ks3_items (
            company_id BIGINT NOT NULL,
            project_id BIGINT NOT NULL,
            ks3_id BIGINT NOT NULL REFERENCES project_documents(id),
            ks2_id BIGINT PRIMARY KEY REFERENCES project_documents(id),
            ks2_hash VARCHAR(64) NOT NULL,
            ks2_file_id BIGINT NOT NULL UNIQUE REFERENCES file_ownership(id),
            CHECK (ks3_id <> ks2_id)
        )
    """)
    op.execute("CREATE INDEX customer_ks3_by_document ON customer_ks3_items(company_id,project_id,ks3_id)")
    op.execute("""
        CREATE TABLE customer_act_payments (
            payment_id BIGINT PRIMARY KEY REFERENCES project_payments(id),
            company_id BIGINT NOT NULL,
            project_id BIGINT NOT NULL,
            document_id BIGINT NOT NULL REFERENCES project_documents(id),
            snapshot_hash VARCHAR(64) NOT NULL,
            command_id UUID,
            reverses_id BIGINT UNIQUE REFERENCES customer_act_payments(payment_id),
            CHECK ((command_id IS NULL) <> (reverses_id IS NULL)),
            recorded_by BIGINT NOT NULL,
            recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            UNIQUE (company_id, command_id)
        )
    """)
    op.execute("CREATE INDEX customer_act_payments_by_act ON customer_act_payments(company_id,project_id,document_id)")


def downgrade():
    raise RuntimeError("Retain customer receipt history on application rollback")
