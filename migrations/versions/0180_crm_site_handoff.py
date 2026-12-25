"""Keep CRM stage history and one accepted candidate card per company."""
from alembic import op

revision = "0180_crm_site_handoff"
down_revision = "0179_project_document_lifecycle"
branch_labels = None
depends_on = None

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS crm_lead_stage_history (
    id SERIAL PRIMARY KEY,
    company_id INT NOT NULL,
    lead_id INT NOT NULL,
    from_stage VARCHAR(80) NOT NULL DEFAULT '',
    to_stage VARCHAR(80) NOT NULL,
    changed_by VARCHAR(255) NOT NULL DEFAULT '',
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_crm_lead_stage_history_lead
    ON crm_lead_stage_history (company_id, lead_id, id);

DO $$
BEGIN
    IF to_regclass('public.crm_job_candidates') IS NOT NULL THEN
        ALTER TABLE crm_job_candidates
            ADD COLUMN IF NOT EXISTS lead_id INT;
        IF EXISTS (
            SELECT 1 FROM information_schema.columns
             WHERE table_schema='public' AND table_name='crm_job_candidates' AND column_name='company_id'
        ) THEN
            CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_job_candidates_lead
                ON crm_job_candidates (company_id, lead_id)
                WHERE lead_id IS NOT NULL;
        END IF;
    END IF;

    IF to_regclass('public.crm_leads') IS NOT NULL THEN
        IF EXISTS (
            SELECT 1 FROM information_schema.columns
             WHERE table_schema='public' AND table_name='crm_leads' AND column_name='project_id'
        ) THEN
            IF NOT EXISTS (
                SELECT 1 FROM crm_leads
                 WHERE project_id IS NOT NULL
                 GROUP BY project_id
                HAVING COUNT(*) > 1
            ) THEN
                CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_leads_project_id
                    ON crm_leads (project_id)
                    WHERE project_id IS NOT NULL;
            END IF;
        END IF;
    END IF;

    IF EXISTS (
            SELECT 1 FROM information_schema.columns
             WHERE table_schema='public' AND table_name='projects' AND column_name='public_status'
       )
       AND EXISTS (
            SELECT 1 FROM information_schema.columns
             WHERE table_schema='public' AND table_name='projects' AND column_name='public_show_on_site'
       ) THEN
        UPDATE projects
           SET public_status='Опубликован'
         WHERE COALESCE(public_show_on_site,false)=true
           AND COALESCE(NULLIF(BTRIM(public_status),''),'Черновик') IN ('Черновик','');
    END IF;
END $$;
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute(SCHEMA_SQL)
    op.execute(SCHEMA_SQL)


def downgrade():
    # Keep stage history, accepted candidate links and publication stamps.
    pass
