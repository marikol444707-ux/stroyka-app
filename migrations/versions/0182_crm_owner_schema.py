"""Ensure CRM ownership columns without assigning existing records."""

from alembic import op
from backend.features.crm_ownership.schema import CRM_OWNER_SCHEMA_SQL

revision = "0182_crm_owner_schema"
down_revision = "0181_quality_remarks_warranty"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute(CRM_OWNER_SCHEMA_SQL)


def downgrade():
    # Never remove ownership evidence during rollback.
    pass
