"""Project only ruble-denominated rates. Multipliers retain all digits."""
from alembic import op

revision = '0151_site_rate_money'
down_revision = '0150_supply_money'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("""
        DO $migration$
        BEGIN
            IF (SELECT count(*) FROM information_schema.columns
                WHERE table_schema='public' AND table_name='site_price_rules'
                AND column_name IN ('value','value_type','unit')) = 3 THEN
                ALTER TABLE public.site_price_rules ADD COLUMN IF NOT EXISTS value_money NUMERIC(14,2)
                GENERATED ALWAYS AS (CASE WHEN value_type='rate' AND left(unit,1)='₽'
                    AND abs(value) < 1000000000000 THEN round(value::numeric,2) END) STORED;
            END IF;
        END $migration$
    """)


def downgrade():
    # Old binaries read value, keeping the projection is safe on rollback.
    pass
