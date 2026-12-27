"""Optional contractor fields for new KS documents."""
from alembic import op

revision = "0184_ks_requisites"
down_revision = "0183_user_consents"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("""ALTER TABLE IF EXISTS company_requisites
        ADD COLUMN IF NOT EXISTS okpo varchar(10),
        ADD COLUMN IF NOT EXISTS chief_accountant varchar(255)""")


def downgrade():
    # Earlier versions ignore the optional columns. Keep confirmed values.
    pass
