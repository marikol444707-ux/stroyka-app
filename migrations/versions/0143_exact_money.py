"""Preserve legacy amounts and materialize exact cents without rewriting historical values."""
from alembic import op

revision = '0143_exact_money'
down_revision = '0142_retention_status'
branch_labels = None
depends_on = None

COLUMNS = {
    "interim_acts": ("total_amount", "paid_amount"),
    "work_journal": ("price_per_unit", "total", "customer_price_per_unit", "customer_total",
                     "execution_price_per_unit", "execution_total"),
    "staff": ("salary",),
    "pricelist_items": ("price",),
    "materials": ("price",),
    "piecework": ("price_per_unit", "total"),
    "room_works": ("price_per_unit", "total"),
    "brigade_contract_items": ("price_smeta", "price_brigade"),
}


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    for table, columns in COLUMNS.items():
        # Single ALTER per relation. Generated columns backfill even immutable
        # journal rows, without firing an UPDATE or touching the original amounts.
        names = ", ".join(f"'{column}'" for column in columns)
        op.execute(f"""
        DO $migration$
        DECLARE
          target regclass := to_regclass('public.{table}');
          col text;
          additions text[] := ARRAY[]::text[];
          body text := 'BEGIN ';
        BEGIN
          IF target IS NULL THEN RETURN; END IF;
          FOR col IN
            SELECT attname FROM pg_attribute
              WHERE attrelid=target AND attname IN ({names}) AND NOT attisdropped
                AND atttypid IN ('double precision'::regtype, 'real'::regtype)
              ORDER BY attnum
          LOOP
            additions := array_append(additions, format(
              'ADD COLUMN IF NOT EXISTS %I numeric(14,2) GENERATED ALWAYS AS
               (CASE WHEN abs(round(%I::numeric,2)) < 1000000000000
                     THEN round(%I::numeric,2) END) STORED', col || '_money', col, col));
            body := body || format($code$
              IF NEW.%1$I IS NOT NULL AND (TG_OP='INSERT' OR NEW.%1$I IS DISTINCT FROM OLD.%1$I) THEN
                IF NOT (abs(round(NEW.%1$I::numeric,2)) < 1000000000000) THEN
                  RAISE EXCEPTION 'Amount outside NUMERIC(14,2)' USING ERRCODE='22003';
                END IF;
                NEW.%1$I := round(NEW.%1$I::numeric,2);
              END IF;
            $code$, col);
          END LOOP;
          IF cardinality(additions)=0 THEN RETURN; END IF;
          EXECUTE format('ALTER TABLE %s %s', target, array_to_string(additions, ', '));
          EXECUTE format('CREATE OR REPLACE FUNCTION public.round_{table}_money()
                            RETURNS trigger LANGUAGE plpgsql AS %L', body || ' RETURN NEW; END');
          IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid=target AND tgname='aa_round_money') THEN
            EXECUTE format('CREATE TRIGGER aa_round_money BEFORE INSERT OR UPDATE ON %s
                            FOR EACH ROW EXECUTE FUNCTION public.round_{table}_money()', target);
          END IF;
        END $migration$;
        """)


def downgrade():
    # The legacy fields remain available for a reader rollback.
    pass
