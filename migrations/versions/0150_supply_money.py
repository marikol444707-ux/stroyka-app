"""Add exact projections. Keep legacy writers and historical records intact."""
from alembic import op

revision = '0150_supply_money'
down_revision = '0149_company_settings'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("""
        DO $migration$
        DECLARE
          entry record;
          target regclass;
          additions text[];
        BEGIN
          FOR entry IN SELECT * FROM (VALUES
            ('projects', ARRAY['budget']),
            ('supplier_offers', ARRAY['price_per_unit','total_price']),
            ('supply_history', ARRAY['price_per_unit','total_price']),
            ('supplier_catalog', ARRAY['price']),
            ('tools', ARRAY['cost']),
            ('warehouse_main', ARRAY['price'])
          ) AS sources(relation, cols)
          LOOP
            target := to_regclass('public.' || entry.relation);
            IF target IS NULL THEN CONTINUE; END IF;
            SELECT array_agg(format(
              'ADD COLUMN IF NOT EXISTS %I numeric(14,2) GENERATED ALWAYS AS
               (CASE WHEN abs(round(%I::numeric,2)) < 1000000000000
                     THEN round(%I::numeric,2) END) STORED',
              a.attname || '_money', a.attname, a.attname) ORDER BY a.attnum)
              INTO additions FROM pg_attribute a
              WHERE a.attrelid=target AND a.attname=ANY(entry.cols) AND NOT a.attisdropped
                AND a.atttypid IN ('double precision'::regtype,'real'::regtype)
                AND NOT EXISTS (SELECT FROM pg_attribute b WHERE b.attrelid=target
                    AND b.attname=a.attname || '_money' AND NOT b.attisdropped);
            IF cardinality(additions)>0 THEN
              EXECUTE format('ALTER TABLE %s %s',target,array_to_string(additions,', '));
            END IF;
          END LOOP;
        END $migration$
    """)


def downgrade():
    # An application rollback continues using the original columns.
    pass
