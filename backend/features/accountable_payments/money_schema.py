"""Company money accounts and internal transfers. Startup DDL, no Alembic revision."""

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS company_money_accounts (
    id BIGSERIAL PRIMARY KEY,
    company_id BIGINT NOT NULL CHECK (company_id > 0),
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('cash', 'bank')),
    balance NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (balance >= 0),
    opened BOOLEAN NOT NULL DEFAULT FALSE,
    opening_command_id UUID,
    opening_payload_hash TEXT,
    opening_actor_id BIGINT,
    UNIQUE (company_id, code),
    UNIQUE (company_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS company_money_opening_command
    ON company_money_accounts (company_id, opening_command_id)
    WHERE opening_command_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS company_money_transfers (
    id BIGSERIAL PRIMARY KEY,
    company_id BIGINT NOT NULL CHECK (company_id > 0),
    command_id UUID NOT NULL,
    payload_hash TEXT NOT NULL,
    actor_id BIGINT NOT NULL,
    actor_name TEXT NOT NULL,
    from_account_id BIGINT NOT NULL,
    to_account_id BIGINT NOT NULL,
    amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
    from_balance NUMERIC(14,2) NOT NULL CHECK (from_balance >= 0),
    to_balance NUMERIC(14,2) NOT NULL CHECK (to_balance >= 0),
    company_total NUMERIC(18,2) NOT NULL CHECK (company_total >= 0),
    note TEXT NOT NULL,
    reverses_id BIGINT,
    cash_event_id BIGINT,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (company_id, command_id),
    UNIQUE (company_id, id),
    CHECK (from_account_id <> to_account_id),
    FOREIGN KEY (company_id, from_account_id) REFERENCES company_money_accounts(company_id, id),
    FOREIGN KEY (company_id, to_account_id) REFERENCES company_money_accounts(company_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS company_money_transfer_storno_once
    ON company_money_transfers (company_id, reverses_id)
    WHERE reverses_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS company_money_transfers_company_id
    ON company_money_transfers (company_id, id DESC);
"""

ACCOUNT_COLUMNS = (
    ('opening_command_id', 'UUID'),
    ('opening_payload_hash', 'TEXT'),
    ('opening_actor_id', 'BIGINT'),
)

CASH_KIND_SQL = """
DO $$
DECLARE
    rec RECORD;
BEGIN
    IF to_regclass('company_cash_events') IS NULL THEN
        RETURN;
    END IF;
    FOR rec IN
        SELECT conname
          FROM pg_constraint
         WHERE conrelid = 'company_cash_events'::regclass
           AND contype = 'c'
           AND pg_get_constraintdef(oid) LIKE '%kind%'
           AND pg_get_constraintdef(oid) LIKE '%deposit%'
           AND pg_get_constraintdef(oid) NOT LIKE '%transfer_in%'
    LOOP
        EXECUTE format('ALTER TABLE company_cash_events DROP CONSTRAINT %I', rec.conname);
    END LOOP;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'company_cash_events'::regclass
           AND conname = 'company_cash_events_kind_check'
    ) THEN
        ALTER TABLE company_cash_events
            ADD CONSTRAINT company_cash_events_kind_check
            CHECK (kind IN ('open','deposit','issue','return','close','transfer_in','transfer_out'));
    END IF;
END $$;
"""


def _cell(row, key, index=0):
    if isinstance(row, dict):
        return row[key]
    return row[index]


def _table_columns(cur, table):
    cur.execute("""SELECT column_name FROM information_schema.columns
                    WHERE table_schema = current_schema() AND table_name = %s""", (table,))
    return {_cell(row, 'column_name') for row in cur.fetchall()}


def _numeric_precision(cur, table, column):
    cur.execute("""SELECT numeric_precision FROM information_schema.columns
                    WHERE table_schema = current_schema()
                      AND table_name = %s AND column_name = %s""", (table, column))
    row = cur.fetchone()
    return None if not row else _cell(row, 'numeric_precision')


def ensure_company_money_schema(cur):
    """Create or widen money tables. Call only from startup, never from cash requests."""
    cur.execute("ALTER TABLE IF EXISTS project_payments ADD COLUMN IF NOT EXISTS money_account_code TEXT")
    cur.execute(SCHEMA_SQL)
    existing = _table_columns(cur, 'company_money_accounts')
    for name, definition in ACCOUNT_COLUMNS:
        if name not in existing:
            cur.execute(f'ALTER TABLE company_money_accounts ADD COLUMN {name} {definition}')
    precision = _numeric_precision(cur, 'company_money_transfers', 'company_total')
    if precision is not None and int(precision) < 18:
        cur.execute('ALTER TABLE company_money_transfers ALTER COLUMN company_total TYPE NUMERIC(18,2)')
    cur.execute(CASH_KIND_SQL)
