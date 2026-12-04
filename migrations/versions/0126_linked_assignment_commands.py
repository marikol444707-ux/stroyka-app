"""Remember text work assignments that were bound to one company login.

Existing manual contracts without an account are not rewritten.
"""
from alembic import op

from backend.features.contractor_identity.linked_assignment import SCHEMA_SQL

revision = "0126_linked_assignment_commands"
down_revision = "0125_project_chat_owners"
branch_labels = None
depends_on = None


def upgrade():
    op.execute(SCHEMA_SQL)


def downgrade():
    raise RuntimeError("Linked assignment receipts must not be discarded")
