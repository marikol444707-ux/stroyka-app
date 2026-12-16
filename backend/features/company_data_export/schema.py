def _ready(cur):
    cur.execute("""SELECT 1 WHERE to_regclass('company_data_exports') IS NOT NULL
                   AND to_regclass('idx_company_data_exports_company') IS NOT NULL""")
    return cur.fetchone() is not None


def ensure_company_data_export_schema(cur):
    # Even CREATE INDEX IF NOT EXISTS takes a ShareLock until commit.
    # Two requests then block one another at the job insert and company lock.
    if _ready(cur):
        return
    # Only first-time setup needs coordination. Zero is reserved for bootstrap.
    cur.execute("SELECT pg_advisory_xact_lock(513104, 0)")
    if _ready(cur):
        return
    cur.execute(
        """CREATE TABLE IF NOT EXISTS company_data_exports (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL,
            requested_by_user_id INTEGER,
            requested_by_name VARCHAR(255),
            requested_by_role VARCHAR(100),
            source VARCHAR(40) NOT NULL DEFAULT 'director',
            status VARCHAR(20) NOT NULL DEFAULT 'queued',
            is_async BOOLEAN NOT NULL DEFAULT FALSE,
            row_count INTEGER,
            file_count INTEGER,
            archive_path TEXT,
            archive_bytes INTEGER,
            error_text TEXT,
            download_name VARCHAR(255),
            created_at TIMESTAMP NOT NULL DEFAULT NOW(),
            finished_at TIMESTAMP,
            expires_at TIMESTAMP
        )"""
    )
    cur.execute(
        """CREATE INDEX IF NOT EXISTS idx_company_data_exports_company
           ON company_data_exports (company_id, id DESC)"""
    )
