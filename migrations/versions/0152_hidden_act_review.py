"""Internal review history, independent of legal signatures and payment."""
from alembic import op

revision = "0152_hidden_act_review"
down_revision = "0151_site_rate_money"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("""
        CREATE TABLE hidden_act_reviews (
            id BIGSERIAL PRIMARY KEY,
            company_id BIGINT NOT NULL,
            project_id BIGINT NOT NULL,
            act_id BIGINT NOT NULL,
            journal_id BIGINT NOT NULL,
            content_hash VARCHAR(64) NOT NULL,
            actor_id BIGINT NOT NULL,
            actor_role TEXT NOT NULL,
            decision TEXT NOT NULL CHECK (decision IN ('approve', 'return', 'resubmit')),
            next_role TEXT NOT NULL,
            reason TEXT NOT NULL DEFAULT '',
            reviewed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            CHECK (decision <> 'return' OR length(btrim(reason)) > 0)
        )
    """)
    op.execute("CREATE INDEX hidden_act_review_lookup ON hidden_act_reviews(company_id,act_id,id DESC)")


def downgrade():
    # Keep signed-off history through an application rollback.
    raise RuntimeError("Internal review history must be retained. Roll back the application separately.")
