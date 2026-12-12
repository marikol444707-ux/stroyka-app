def ensure_company_data_export_schema(cur):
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
