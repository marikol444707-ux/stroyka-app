def ensure_pd_incident_schema(cur):
    cur.execute(
        """CREATE TABLE IF NOT EXISTS platform_pd_incidents (
            id SERIAL PRIMARY KEY,
            detected_at TIMESTAMP NOT NULL,
            affected_companies_json TEXT NOT NULL,
            categories_json TEXT NOT NULL,
            description TEXT NOT NULL,
            status VARCHAR(30) NOT NULL DEFAULT 'recorded',
            created_by_user_id INTEGER,
            created_by_name VARCHAR(255),
            created_at TIMESTAMP NOT NULL DEFAULT NOW()
        )"""
    )
    cur.execute(
        """CREATE INDEX IF NOT EXISTS idx_platform_pd_incidents_detected
           ON platform_pd_incidents (detected_at DESC, id DESC)"""
    )
    cur.execute(
        """CREATE TABLE IF NOT EXISTS platform_pd_incident_notices (
            id SERIAL PRIMARY KEY,
            incident_id INTEGER NOT NULL,
            company_id INTEGER NOT NULL,
            director_user_id INTEGER,
            director_name VARCHAR(255),
            director_email VARCHAR(255),
            delivery_status VARCHAR(30) NOT NULL,
            error_text TEXT,
            sent_at TIMESTAMP,
            created_at TIMESTAMP NOT NULL DEFAULT NOW()
        )"""
    )
    cur.execute(
        """CREATE INDEX IF NOT EXISTS idx_platform_pd_incident_notices_incident
           ON platform_pd_incident_notices (incident_id, id)"""
    )
