OPEN_ASSIGNMENT_WHERE = (
    "archived_at IS NULL AND status NOT IN ('Закрыто','Отклонено','Отменено','Исправлено')"
)

ASSIGNMENT_SOURCE_SCHEMA_SQL = f"""
ALTER TABLE IF EXISTS ai_tasks
    ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS archived_by_id INTEGER,
    ADD COLUMN IF NOT EXISTS source_type VARCHAR(100),
    ADD COLUMN IF NOT EXISTS source_id TEXT;
ALTER TABLE IF EXISTS ai_task_reports
    ADD COLUMN IF NOT EXISTS request_key TEXT;
UPDATE ai_tasks
   SET source_type='finding', source_id=finding_id::text
 WHERE finding_id IS NOT NULL
   AND COALESCE(source_type,'')=''
   AND COALESCE(source_id,'')='';
UPDATE ai_tasks
   SET source_type='prescription',
       source_id=substring(dedupe_key FROM 14)
 WHERE COALESCE(source_type,'')=''
   AND dedupe_key LIKE 'PRESCRIPTION:%';
UPDATE ai_tasks
   SET source_type='prescription',
       source_id=split_part(dedupe_key, ':', 2)
 WHERE COALESCE(source_type,'')=''
   AND dedupe_key LIKE 'PRESCRIPTION_REVIEW:%';
-- Historical open duplicates stay open for reconciliation. Unique indexes are
-- created only when the current data already has at most one open row.
DO $$
BEGIN
  IF to_regclass('public.ai_tasks') IS NULL THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM ai_tasks
     WHERE owner_scope='company'
       AND company_id IS NOT NULL
       AND COALESCE(source_type,'')<>''
       AND COALESCE(source_id,'')<>''
       AND {OPEN_ASSIGNMENT_WHERE}
     GROUP BY company_id, source_type, source_id
    HAVING COUNT(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_tasks_open_source
        ON ai_tasks (company_id, source_type, source_id)
        WHERE owner_scope='company'
          AND company_id IS NOT NULL
          AND COALESCE(source_type,'')<>''
          AND COALESCE(source_id,'')<>''
          AND {OPEN_ASSIGNMENT_WHERE};
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM ai_tasks
     WHERE owner_scope='company'
       AND company_id IS NOT NULL
       AND finding_id IS NOT NULL
       AND {OPEN_ASSIGNMENT_WHERE}
     GROUP BY company_id, finding_id
    HAVING COUNT(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_tasks_open_finding
        ON ai_tasks (company_id, finding_id)
        WHERE owner_scope='company'
          AND company_id IS NOT NULL
          AND finding_id IS NOT NULL
          AND {OPEN_ASSIGNMENT_WHERE};
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_task_reports_request
    ON ai_task_reports (task_id, request_key)
    WHERE COALESCE(request_key,'')<>'';
"""


OPEN_ASSIGNMENT_DUPLICATES_SQL = f"""
SELECT company_id,
       source_type,
       source_id,
       finding_id,
       ARRAY_AGG(id ORDER BY id) AS task_ids,
       ARRAY_AGG(status ORDER BY id) AS statuses
  FROM ai_tasks
 WHERE owner_scope='company'
   AND company_id IS NOT NULL
   AND {OPEN_ASSIGNMENT_WHERE}
   AND (
        (COALESCE(source_type,'')<>'' AND COALESCE(source_id,'')<>'')
        OR finding_id IS NOT NULL
   )
 GROUP BY company_id, source_type, source_id, finding_id
HAVING COUNT(*) > 1
"""


def list_open_assignment_duplicates(cur):
    cur.execute(OPEN_ASSIGNMENT_DUPLICATES_SQL)
    return list(cur.fetchall() or [])



def ensure_assignments_schema(get_db):
    conn = get_db()
    cur = conn.cursor()
    try:
        cur.execute(
            """
            ALTER TABLE IF EXISTS ai_tasks
                ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
                ADD COLUMN IF NOT EXISTS archived_by_id INTEGER;
            CREATE TABLE IF NOT EXISTS ai_task_reports (
                id SERIAL PRIMARY KEY,
                task_id INT NOT NULL,
                report_text TEXT,
                status VARCHAR(100) DEFAULT 'Отчет отправлен',
                author_id INT,
                author_name VARCHAR(255),
                author_role VARCHAR(100),
                owner_scope TEXT,
                company_id INT,
                project_id INT,
                request_key TEXT,
                CONSTRAINT ck_ai_task_reports_owner_scope CHECK (
                    (owner_scope IS NULL AND company_id IS NULL AND project_id IS NULL) OR
                    (owner_scope='company' AND company_id IS NOT NULL AND project_id IS NOT NULL) OR
                    (owner_scope='platform' AND company_id IS NULL AND project_id IS NULL)
                ),
                created_at TIMESTAMP DEFAULT NOW()
            );
            CREATE INDEX IF NOT EXISTS idx_ai_task_reports_task_id ON ai_task_reports(task_id);
            CREATE INDEX IF NOT EXISTS idx_ai_task_reports_created ON ai_task_reports(created_at);

            CREATE TABLE IF NOT EXISTS ai_task_attachments (
                id SERIAL PRIMARY KEY,
                report_id INT NOT NULL,
                task_id INT NOT NULL,
                file_url TEXT,
                file_type VARCHAR(100),
                file_name VARCHAR(255),
                source VARCHAR(100),
                owner_scope TEXT,
                company_id INT,
                project_id INT,
                CONSTRAINT ck_ai_task_attachments_owner_scope CHECK (
                    (owner_scope IS NULL AND company_id IS NULL AND project_id IS NULL) OR
                    (owner_scope='company' AND company_id IS NOT NULL AND project_id IS NOT NULL) OR
                    (owner_scope='platform' AND company_id IS NULL AND project_id IS NULL)
                ),
                created_at TIMESTAMP DEFAULT NOW()
            );
            CREATE INDEX IF NOT EXISTS idx_ai_task_attachments_report_id ON ai_task_attachments(report_id);
            CREATE INDEX IF NOT EXISTS idx_ai_task_attachments_task_id ON ai_task_attachments(task_id);

            ALTER TABLE ai_tasks ADD COLUMN IF NOT EXISTS created_by TEXT;
            ALTER TABLE ai_tasks ADD COLUMN IF NOT EXISTS created_by_id INT;
            """
        )
        cur.execute(ASSIGNMENT_SOURCE_SCHEMA_SQL)
        conn.commit()
    finally:
        cur.close()
        conn.close()
