"""Resolve legacy ownership only from unambiguous parent records."""
from alembic import op

revision = "0140_tenant_boundaries"
down_revision = "0139_repair_company_ai"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("""
    ALTER TABLE IF EXISTS pricelists ADD COLUMN IF NOT EXISTS company_id integer;
    ALTER TABLE IF EXISTS pricelists ADD COLUMN IF NOT EXISTS ownership_review boolean DEFAULT false;
    ALTER TABLE IF EXISTS material_norms ADD COLUMN IF NOT EXISTS company_id integer;
    ALTER TABLE IF EXISTS material_norm_overrides ADD COLUMN IF NOT EXISTS company_id integer;
    ALTER TABLE IF EXISTS material_norm_overrides ADD COLUMN IF NOT EXISTS ownership_review boolean DEFAULT false;
    DO $$ BEGIN
      IF to_regclass('public.projects') IS NULL THEN RETURN; END IF;
      IF to_regclass('public.pricelists') IS NOT NULL AND to_regclass('public.brigade_contracts') IS NOT NULL THEN
        WITH links AS (
          SELECT (to_jsonb(p)->>'pricelist_id')::int AS id, p.company_id FROM projects p
          UNION ALL
          SELECT (to_jsonb(b)->>'pricelist_id')::int, b.company_id FROM brigade_contracts b
        ), owners AS (
          SELECT id,min(company_id) AS company_id FROM links
          WHERE id IS NOT NULL GROUP BY id HAVING count(DISTINCT company_id)=1 AND count(*)=count(company_id)
        )
        UPDATE pricelists p SET company_id=o.company_id FROM owners o
        WHERE p.id=o.id AND p.company_id IS NULL AND NOT p.ownership_review;
      END IF;
      IF to_regclass('public.pricelists') IS NOT NULL THEN
        UPDATE pricelists SET ownership_review=true WHERE company_id IS NULL;
      END IF;
      IF to_regclass('public.material_norm_overrides') IS NOT NULL THEN
        IF to_regclass('public.estimates') IS NOT NULL THEN
          UPDATE material_norm_overrides m SET company_id=e.company_id FROM estimates e
          WHERE m.company_id IS NULL AND NOT m.ownership_review AND e.id=m.estimate_id
            AND e.project_name=m.project_name AND e.company_id IS NOT NULL;
        END IF;
        UPDATE material_norm_overrides m SET company_id=p.owner FROM (
          SELECT name, min(company_id) AS owner FROM projects
          GROUP BY name HAVING count(*)=1 AND min(company_id) IS NOT NULL
        ) p WHERE m.company_id IS NULL AND NOT m.ownership_review AND m.estimate_id IS NULL AND m.project_name=p.name;
        UPDATE material_norm_overrides SET ownership_review=true WHERE company_id IS NULL;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM projects WHERE company_id IS NOT NULL AND name IS NOT NULL
                     GROUP BY company_id, name HAVING count(*)>1) THEN
        CREATE UNIQUE INDEX IF NOT EXISTS projects_company_name_unique ON projects(company_id,name);
      ELSE
        RAISE EXCEPTION 'Duplicate project names within company require manual review';
      END IF;
    END $$;
    """)


def downgrade():
    # Ownership evidence must survive a rollback of the application.
    pass
