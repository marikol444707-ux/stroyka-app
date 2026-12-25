"""Quality remarks, supervisor acts and warranty close evidence."""
from alembic import op

revision = "0180_quality_remarks_warranty"
down_revision = "0179_project_document_lifecycle"
branch_labels = None
depends_on = None

SCHEMA_SQL = """
ALTER TABLE warranty_defects ADD COLUMN IF NOT EXISTS close_reason TEXT;
ALTER TABLE warranty_defects ADD COLUMN IF NOT EXISTS fix_photo_url TEXT;
ALTER TABLE supervisor_acts ADD COLUMN IF NOT EXISTS work_journal_id INT;
ALTER TABLE supervisor_acts ADD COLUMN IF NOT EXISTS inspection_order_id INT;
ALTER TABLE supervisor_acts ADD COLUMN IF NOT EXISTS prescription_id INT;
ALTER TABLE supervisor_acts ADD COLUMN IF NOT EXISTS content_revision INT DEFAULT 1;
ALTER TABLE supervisor_acts ADD COLUMN IF NOT EXISTS reviewed_revision INT;
ALTER TABLE supervisor_acts ADD COLUMN IF NOT EXISTS review_decision TEXT;
ALTER TABLE supervisor_acts ADD COLUMN IF NOT EXISTS review_reason TEXT;
ALTER TABLE supervisor_acts ADD COLUMN IF NOT EXISTS reviewed_by TEXT;
ALTER TABLE supervisor_acts ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP;
ALTER TABLE inspection_orders ADD COLUMN IF NOT EXISTS responsible VARCHAR(255);
ALTER TABLE inspection_orders ADD COLUMN IF NOT EXISTS priority TEXT;
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS work_journal_id INT;
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute(SCHEMA_SQL)


def downgrade():
    # Keep close evidence, act links and review revisions through rollback.
    pass
