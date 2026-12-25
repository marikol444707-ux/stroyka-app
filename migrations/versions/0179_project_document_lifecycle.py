"""Keep project-document versions, review decisions and archive separately."""
from alembic import op

revision = "0179_project_document_lifecycle"
down_revision = "0178_customer_ks2_volumes"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    try:
        from backend.features.project_records.lifecycle_schema import SCHEMA_SQL
    except ModuleNotFoundError:
        from features.project_records.lifecycle_schema import SCHEMA_SQL
    op.execute(SCHEMA_SQL)


def downgrade():
    # Keep signed copies, review history and archive stamps through rollback.
    pass
