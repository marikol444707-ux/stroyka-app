"""Append-only cash operations, one active shift per company."""
from alembic import op

revision = '0159_company_cash'
down_revision = '0158_control_originals'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("""
        CREATE TABLE company_cash_shifts (
            id BIGSERIAL PRIMARY KEY, company_id BIGINT NOT NULL,
            opened_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            opened_by BIGINT NOT NULL, opening NUMERIC(14,2) NOT NULL CHECK(opening>=0),
            closed_at TIMESTAMPTZ, closed_by BIGINT, closing NUMERIC(14,2) CHECK(closing>=0),
            UNIQUE(company_id,id),
            CHECK ((closed_at IS NULL)=(closed_by IS NULL) AND (closed_at IS NULL)=(closing IS NULL))
        )
    """)
    op.execute("""CREATE UNIQUE INDEX company_cash_open ON company_cash_shifts(company_id)
                  WHERE closed_at IS NULL""")
    op.execute("""
        CREATE TABLE company_cash_events (
            id BIGSERIAL PRIMARY KEY, company_id BIGINT NOT NULL, shift_id BIGINT NOT NULL,
            command_id UUID NOT NULL, payload_hash TEXT NOT NULL,
            actor_id BIGINT NOT NULL, actor_name TEXT NOT NULL,
            occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            kind TEXT NOT NULL CHECK(kind IN ('open','deposit','issue','return','close')),
            amount NUMERIC(14,2) NOT NULL CHECK(amount>=0),
            balance NUMERIC(14,2) NOT NULL CHECK(balance>=0),
            payment_id BIGINT, note TEXT NOT NULL,
            FOREIGN KEY(company_id,shift_id) REFERENCES company_cash_shifts(company_id,id),
            UNIQUE(company_id,command_id),
            CHECK ((kind IN ('issue','return'))=(payment_id IS NOT NULL)),
            CHECK (kind IN ('open','close') OR amount>0)
        )
    """)
    op.execute("CREATE INDEX cash_events_shift ON company_cash_events(company_id,shift_id,id)")
    op.execute("CREATE INDEX cash_events_payment ON company_cash_events(company_id,payment_id,kind)")
    op.execute("CREATE UNIQUE INDEX cash_issue_once ON company_cash_events(company_id,payment_id) WHERE kind='issue'")


def downgrade():
    raise RuntimeError('Keep the cash journal on application rollback')
