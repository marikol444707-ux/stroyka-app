"""Additive lifecycle columns for project documents and AOSR returns."""

SCHEMA_SQL = """
ALTER TABLE IF EXISTS project_documents
    ADD COLUMN IF NOT EXISTS content_version INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS review_status VARCHAR(40) NOT NULL DEFAULT 'Черновик',
    ADD COLUMN IF NOT EXISTS review_reason TEXT,
    ADD COLUMN IF NOT EXISTS review_assignee_id INTEGER,
    ADD COLUMN IF NOT EXISTS review_due_at DATE,
    ADD COLUMN IF NOT EXISTS submitted_version INTEGER,
    ADD COLUMN IF NOT EXISTS signed_scan_url TEXT,
    ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS archived_by_id INTEGER,
    ADD COLUMN IF NOT EXISTS client_request_id UUID;
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='project_documents' AND column_name='company_id'
    ) THEN
        CREATE UNIQUE INDEX IF NOT EXISTS idx_project_documents_client_request
            ON project_documents(company_id, client_request_id)
            WHERE client_request_id IS NOT NULL;
    END IF;
END $$;
CREATE TABLE IF NOT EXISTS project_document_reviews (
    id BIGSERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL,
    project_id INTEGER NOT NULL,
    document_id INTEGER NOT NULL,
    content_version INTEGER NOT NULL,
    actor_id INTEGER NOT NULL,
    actor_role TEXT NOT NULL,
    decision TEXT NOT NULL CHECK (decision IN ('submit', 'approve', 'return', 'archive', 'restore')),
    reason TEXT NOT NULL DEFAULT '',
    assignee_id INTEGER,
    due_at DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_project_document_reviews_lookup
    ON project_document_reviews(company_id, document_id, id DESC);
ALTER TABLE IF EXISTS hidden_act_reviews
    ADD COLUMN IF NOT EXISTS assignee_role TEXT,
    ADD COLUMN IF NOT EXISTS due_at DATE;
"""


def apply_schema(execute):
    execute(SCHEMA_SQL)


def ensure_project_document_lifecycle_schema(cur):
    apply_schema(cur.execute)
