"""Install expense owner columns and budget-adjustment receipts on existing catalogs."""
from alembic import op

revision = "0175_fresh_runtime_schema"
down_revision = "0174_company_records"
branch_labels = None
depends_on = None


def _dbapi_connection(bind):
    proxied = getattr(bind, "connection", bind)
    return getattr(proxied, "dbapi_connection", proxied)


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    bind = op.get_bind()
    connection = _dbapi_connection(bind)
    try:
        from backend.features.accounting_exception_checks.schema_contract import (
            ensure_accounting_ownership_schema,
        )
        from backend.features.project_budget_adjustments.schema import (
            ensure_runtime_schema,
        )
    except ModuleNotFoundError:
        from features.accounting_exception_checks.schema_contract import (
            ensure_accounting_ownership_schema,
        )
        from features.project_budget_adjustments.schema import (
            ensure_runtime_schema,
        )

    import psycopg2.extras

    cursor = connection.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    try:
        ensure_accounting_ownership_schema(cursor)
        # Existing production catalogs already converted by the guarded E6
        # cutover stay unchanged. Remaining float budgets convert only when
        # every stored value is finite, non-negative and exact to the cent.
        ensure_runtime_schema(cursor, allow_budget_conversion=True)
    finally:
        cursor.close()


def downgrade():
    # Ownership columns and immutable budget receipts must survive application rollback.
    pass
