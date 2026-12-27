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
    user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_user_consents_user_id ON user_consents(user_id);
CREATE INDEX IF NOT EXISTS idx_user_consents_company_id ON user_consents(company_id);
CREATE INDEX IF NOT EXISTS idx_user_consents_doc_type ON user_consents(doc_type);
"""
