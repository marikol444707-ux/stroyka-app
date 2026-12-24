"""Keep one current approved estimate version per company object folder."""
from alembic import op

revision = "0177_one_active_estimate"
down_revision = "0176_staff_assignment_history"
branch_labels = None
depends_on = None

# rollback-compatible: additive unique index, folder normalization and archive of duplicate active rows

APPLY_SQL = """
DO $$
BEGIN
    IF to_regclass('public.estimates') IS NULL THEN
        RETURN;
    END IF;
    IF (
        SELECT count(*) FROM information_schema.columns
         WHERE table_schema='public' AND table_name='estimates'
           AND column_name IN ('company_id','project_id','status','smeta_type','work_package','is_template')
    ) <> 6 THEN
        RETURN;
    END IF;
    UPDATE estimates
       SET smeta_type = COALESCE(NULLIF(BTRIM(COALESCE(smeta_type, '')), ''), 'Заказчик'),
           work_package = COALESCE(NULLIF(BTRIM(COALESCE(work_package, '')), ''), 'Основная')
     WHERE smeta_type IS DISTINCT FROM COALESCE(NULLIF(BTRIM(COALESCE(smeta_type, '')), ''), 'Заказчик')
        OR work_package IS DISTINCT FROM COALESCE(NULLIF(BTRIM(COALESCE(work_package, '')), ''), 'Основная');
    WITH ranked AS (
        SELECT id,
               ROW_NUMBER() OVER (
                   PARTITION BY company_id,
                                project_id,
                                COALESCE(NULLIF(BTRIM(COALESCE(smeta_type, '')), ''), 'Заказчик'),
                                COALESCE(NULLIF(BTRIM(COALESCE(work_package, '')), ''), 'Основная')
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
       AND current_row.status = 'Активная';
    DROP INDEX IF EXISTS uq_estimates_one_active_group;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_estimates_one_active_group
        ON estimates (
            company_id,
            project_id,
            (COALESCE(NULLIF(BTRIM(COALESCE(smeta_type, '')), ''), 'Заказчик')),
            (COALESCE(NULLIF(BTRIM(COALESCE(work_package, '')), ''), 'Основная'))
        )
        WHERE status = 'Активная'
          AND company_id IS NOT NULL
          AND project_id IS NOT NULL
          AND COALESCE(is_template, FALSE) = FALSE;
END $$;
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute(APPLY_SQL)


def downgrade():
    # Previous application versions can keep the additive index. Duplicate
    # active rows archived by upgrade stay archived so history is preserved.
    pass
