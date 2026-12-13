"""Support scoped error logging on databases upgraded from 0002."""

from alembic import op

revision = "0148_api_error_owner"
down_revision = "0147_project_agreements"
branch_labels = None
depends_on = None


def upgrade():
    # The manual ownership tool may already have installed some or all columns.
    # Historical records must stay unassigned until the separate ownership review.
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("""ALTER TABLE api_errors
        ADD COLUMN IF NOT EXISTS owner_scope TEXT,
        ADD COLUMN IF NOT EXISTS company_id INT,
        ADD COLUMN IF NOT EXISTS project_id INT""")
    op.execute("""DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='api_errors'::regclass
                       AND conname='ck_api_errors_owner_scope') THEN
            ALTER TABLE api_errors ADD CONSTRAINT ck_api_errors_owner_scope CHECK (
                (owner_scope IS NULL AND company_id IS NULL AND project_id IS NULL)
                OR (owner_scope IS NOT NULL AND (
                    (owner_scope='company' AND company_id IS NOT NULL)
                    OR (owner_scope IN ('platform','legacy') AND company_id IS NULL AND project_id IS NULL)
                ))
            ) NOT VALID;
        END IF;
    END $$""")


def downgrade():
    # Never remove pre-existing ownership information on an application rollback.
    pass
