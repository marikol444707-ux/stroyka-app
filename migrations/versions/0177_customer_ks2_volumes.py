"""Occupy accepted journal volume on customer KS-2 drafts and signed copies."""
from alembic import op

revision = "0177_customer_ks2_volumes"
down_revision = "0176_staff_assignment_history"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("""
        CREATE TABLE IF NOT EXISTS customer_ks2_volumes (
            company_id BIGINT NOT NULL,
            project_id BIGINT NOT NULL,
            ks2_id BIGINT NOT NULL REFERENCES project_documents(id),
            journal_id BIGINT NOT NULL,
            quantity NUMERIC(14,6) NOT NULL CHECK (quantity > 0),
            PRIMARY KEY (ks2_id, journal_id)
        )
    """)
    op.execute("""
        CREATE INDEX IF NOT EXISTS customer_ks2_volumes_journal
            ON customer_ks2_volumes(company_id, project_id, journal_id)
    """)


def downgrade():
    raise RuntimeError("Retain KS-2 volume occupancy on application rollback")
