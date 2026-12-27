"""user_consents stores each accepted legal document with request metadata."""

USER_CONSENTS_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS user_consents (
    id SERIAL PRIMARY KEY,
    user_id INT,
    company_id INT,
    doc_type VARCHAR(40) NOT NULL,
    doc_version VARCHAR(120) NOT NULL,
    accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ip_address VARCHAR(80),
    user_agent TEXT,
    lead_id INT
);
ALTER TABLE user_consents ADD COLUMN IF NOT EXISTS lead_id INT;
CREATE INDEX IF NOT EXISTS idx_user_consents_user_id ON user_consents(user_id);
CREATE INDEX IF NOT EXISTS idx_user_consents_company_id ON user_consents(company_id);
CREATE INDEX IF NOT EXISTS idx_user_consents_doc_type ON user_consents(doc_type);
CREATE INDEX IF NOT EXISTS idx_user_consents_lead_id ON user_consents(lead_id);
"""
