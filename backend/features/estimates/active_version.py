"""Keep one current approved estimate version per company, object and folder.

A folder is the existing estimate group: customer/materials type plus work
package. Historical estimate rows stay addressable by id, so journal, acts and
KS documents keep their original links after a newer version is approved.
"""

ACTIVE_STATUS = "Активная"
ARCHIVE_STATUS = "Архив"
DEFAULT_TYPE = "Заказчик"
DEFAULT_PACKAGE = "Основная"
UNIQUE_INDEX_NAME = "uq_estimates_one_active_group"

REPAIR_DUPLICATE_ACTIVE_SQL = """
WITH ranked AS (
    SELECT id,
           ROW_NUMBER() OVER (
               PARTITION BY company_id,
                            project_id,
                            COALESCE(smeta_type, 'Заказчик'),
                            COALESCE(NULLIF(work_package, ''), 'Основная')
               ORDER BY id DESC
           ) AS rn
      FROM estimates
     WHERE status = 'Активная'
       AND company_id IS NOT NULL
       AND project_id IS NOT NULL
       AND NOT COALESCE(is_template, FALSE)
)
UPDATE estimates AS current_row
   SET status = 'Архив'
  FROM ranked
 WHERE current_row.id = ranked.id
   AND ranked.rn > 1
   AND current_row.status = 'Активная'
"""

CREATE_UNIQUE_INDEX_SQL = """
CREATE UNIQUE INDEX IF NOT EXISTS uq_estimates_one_active_group
    ON estimates (
        company_id,
        project_id,
        (COALESCE(smeta_type, 'Заказчик')),
        (COALESCE(NULLIF(work_package, ''), 'Основная'))
    )
    WHERE status = 'Активная'
      AND company_id IS NOT NULL
      AND project_id IS NOT NULL
      AND COALESCE(is_template, FALSE) = FALSE
"""

APPLY_ONE_ACTIVE_SQL = REPAIR_DUPLICATE_ACTIVE_SQL + ";\n" + CREATE_UNIQUE_INDEX_SQL


def _positive_int(value):
    try:
        result = int(value)
    except (TypeError, ValueError):
        return None
    return result if result > 0 else None


def _row_values(row):
    if row is None:
        return None, None, None
    if isinstance(row, dict):
        return row.get("id"), row.get("revision"), row.get("previous_revision")
    return row[0], row[1], row[2]


def estimate_folder(smeta_type, work_package):
    folder_type = str(smeta_type or DEFAULT_TYPE).strip() or DEFAULT_TYPE
    folder_package = str(work_package or DEFAULT_PACKAGE).strip() or DEFAULT_PACKAGE
    return folder_type, folder_package


def lock_estimate_folder(cur, company_id, project_id):
    company_id = _positive_int(company_id)
    project_id = _positive_int(project_id)
    if not company_id or not project_id:
        return False
    cur.execute("SELECT pg_advisory_xact_lock(%s, %s)", (company_id, project_id))
    return True


def supersede_other_active_estimates(
    cur,
    *,
    company_id,
    project_id,
    smeta_type,
    work_package,
    keep_id=None,
):
    """Archive every other current approved estimate in the same folder."""
    company_id = _positive_int(company_id)
    project_id = _positive_int(project_id)
    if not company_id or not project_id:
        return []
    lock_estimate_folder(cur, company_id, project_id)
    folder_type, folder_package = estimate_folder(smeta_type, work_package)
    params = [company_id, project_id, folder_type, folder_package]
    keep_sql = ""
    keep_id = _positive_int(keep_id)
    if keep_id:
        keep_sql = " AND id<>%s"
        params.append(keep_id)
    cur.execute(
        f"""UPDATE estimates
               SET status='Архив'
             WHERE company_id=%s
               AND project_id=%s
               AND COALESCE(smeta_type,'Заказчик')=%s
               AND COALESCE(NULLIF(work_package,''),'Основная')=%s
               AND status='Активная'
               AND NOT COALESCE(is_template, FALSE)
               {keep_sql}
         RETURNING id, revision, revision - 1 AS previous_revision""",
        tuple(params),
    )
    affected = []
    for row in cur.fetchall() or []:
        estimate_id, revision, previous_revision = _row_values(row)
        if estimate_id is None:
            continue
        affected.append({
            "id": estimate_id,
            "revision": revision,
            "previousRevision": previous_revision,
            "status": ARCHIVE_STATUS,
        })
    return affected


def is_active_estimate_conflict(error):
    message = str(error or "")
    return UNIQUE_INDEX_NAME in message or "uq_estimates_one_active_group" in message


def apply_one_active_estimate_schema(cur):
    """Idempotent repair plus unique index for startup and migrations."""
    cur.execute(
        """
        DO $$
        BEGIN
            IF to_regclass('public.estimates') IS NULL THEN
                RETURN;
            END IF;
            IF NOT EXISTS (
                SELECT 1 FROM information_schema.columns
                 WHERE table_schema='public' AND table_name='estimates'
                   AND column_name='company_id'
            ) THEN
                RETURN;
            END IF;
            """
        + REPAIR_DUPLICATE_ACTIVE_SQL
        + ";\n"
        + CREATE_UNIQUE_INDEX_SQL
        + ";\n"
        + """
        END $$;
        """
    )
