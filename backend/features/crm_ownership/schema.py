"""Additive CRM storage schema; existing ownership is never inferred here."""

# The children may not exist until the CRM module is registered. The same
# helper can safely run during baseline initialization, registration or upgrade.
CRM_OWNER_SCHEMA_SQL = """
DO $$ BEGIN
    IF to_regclass('public.crm_leads') IS NOT NULL THEN
        ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS company_id INT;
        ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS project_id INT;
        CREATE INDEX IF NOT EXISTS idx_crm_leads_company ON crm_leads(company_id,id);
        CREATE INDEX IF NOT EXISTS idx_crm_leads_company_project ON crm_leads(company_id,project_id);
    END IF;
    IF to_regclass('public.crm_lead_documents') IS NOT NULL THEN
        ALTER TABLE crm_lead_documents ADD COLUMN IF NOT EXISTS company_id INT;
        ALTER TABLE crm_lead_documents ADD COLUMN IF NOT EXISTS project_id INT;
        CREATE INDEX IF NOT EXISTS idx_crm_lead_documents_company_lead ON crm_lead_documents(company_id,lead_id);
        CREATE INDEX IF NOT EXISTS idx_crm_lead_documents_company_project ON crm_lead_documents(company_id,project_id);
    END IF;
    IF to_regclass('public.crm_lead_tasks') IS NOT NULL THEN
        ALTER TABLE crm_lead_tasks ADD COLUMN IF NOT EXISTS company_id INT;
        ALTER TABLE crm_lead_tasks ADD COLUMN IF NOT EXISTS project_id INT;
        CREATE INDEX IF NOT EXISTS idx_crm_lead_tasks_company_lead ON crm_lead_tasks(company_id,lead_id);
        CREATE INDEX IF NOT EXISTS idx_crm_lead_tasks_company_project ON crm_lead_tasks(company_id,project_id);
    END IF;
END $$;
"""


def ensure_crm_owner_schema(cur):
    # Keep nullable columns and leave validation/backfill to the separately
    # reviewed ownership migration. Never update any existing CRM record.
    cur.execute(CRM_OWNER_SCHEMA_SQL)
