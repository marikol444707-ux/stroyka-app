"""Settlement stages for supplier goods returns. Startup DDL, no Alembic revision."""

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS supplier_goods_return_settlements (
    id BIGSERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    source_kind TEXT NOT NULL CHECK (source_kind IN ('delivery', 'main')),
    return_id BIGINT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('credit', 'refund', 'replace')),
    status TEXT NOT NULL CHECK (status IN (
        'credited', 'awaiting_cash', 'refunded', 'awaiting_replacement', 'replaced')),
    document_number TEXT NOT NULL CHECK (btrim(document_number) <> ''),
    document_date DATE NOT NULL,
    actor_id INTEGER NOT NULL REFERENCES users(id),
    request_id UUID NOT NULL,
    confirmation_document_number TEXT,
    confirmation_document_date DATE,
    confirmation_actor_id INTEGER REFERENCES users(id),
    confirmation_request_id UUID,
    credit_operation_id BIGINT,
    refund_operation_id BIGINT,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (company_id, source_kind, return_id),
    UNIQUE (company_id, request_id)
);
CREATE INDEX IF NOT EXISTS supplier_goods_return_settlements_return
    ON supplier_goods_return_settlements (company_id, source_kind, return_id);
CREATE UNIQUE INDEX IF NOT EXISTS supplier_goods_return_settlements_confirmation_request
    ON supplier_goods_return_settlements (company_id, confirmation_request_id)
    WHERE confirmation_request_id IS NOT NULL;
"""

SCHEMA_UPGRADE_SQL = """
ALTER TABLE supplier_goods_return_settlements
    ADD COLUMN IF NOT EXISTS confirmation_document_number TEXT,
    ADD COLUMN IF NOT EXISTS confirmation_document_date DATE,
    ADD COLUMN IF NOT EXISTS confirmation_actor_id INTEGER REFERENCES users(id),
    ADD COLUMN IF NOT EXISTS confirmation_request_id UUID;
CREATE UNIQUE INDEX IF NOT EXISTS supplier_goods_return_settlements_confirmation_request
    ON supplier_goods_return_settlements (company_id, confirmation_request_id)
    WHERE confirmation_request_id IS NOT NULL;
"""


def ensure_goods_return_settlement_schema(cur):
    """Create settlement tables. Call from startup or isolated test setup, never from GET."""
    cur.execute("SELECT to_regclass('companies') IS NOT NULL AND to_regclass('users') IS NOT NULL AS ready")
    row = cur.fetchone()
    if not row:
        return
    ready = row['ready'] if isinstance(row, dict) else row[0]
    if not ready:
        return
    cur.execute(SCHEMA_SQL)
    cur.execute(SCHEMA_UPGRADE_SQL)


def settlements_ready(cur):
    cur.execute("SELECT to_regclass('supplier_goods_return_settlements') IS NOT NULL AS ready")
    row = cur.fetchone()
    if not row:
        return False
    return bool(row['ready'] if isinstance(row, dict) else row[0])
