"""Record 152-FZ consent acceptance for registration and public leads."""

from alembic import op
from backend.features.legal_consent.schema import USER_CONSENTS_SCHEMA_SQL

revision = "0183_user_consents"
down_revision = "0182_crm_owner_schema"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute(USER_CONSENTS_SCHEMA_SQL)


def downgrade():
    # Keep acceptance evidence through rollback.
    pass
