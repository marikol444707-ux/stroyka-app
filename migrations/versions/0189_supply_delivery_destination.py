"""Persist a procurement destination separately from its accounting project."""
from alembic import op

revision = "0189_supply_delivery_destination"
down_revision = "0188_manual_invoice_contracts"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    # Release rehearsals start from a 0142 dump whose supply_deliveries stub has
    # only id, and which has no supply_requests table yet.
    for table in ("supply_requests", "supply_deliveries"):
        op.execute(f"""DO $$ BEGIN
            IF to_regclass('public.{table}') IS NOT NULL THEN
                ALTER TABLE public.{table}
                    ADD COLUMN IF NOT EXISTS delivery_warehouse_target TEXT
                    CHECK (delivery_warehouse_target IN ('main','object'));
                IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conrelid='public.{table}'::regclass
                    AND conname='{table}_destination_valid') THEN
                    IF EXISTS (SELECT 1 FROM information_schema.columns
                        WHERE table_schema='public' AND table_name='{table}'
                          AND column_name='project') THEN
                        ALTER TABLE public.{table} ADD CONSTRAINT {table}_destination_valid
                            CHECK (delivery_warehouse_target IS NULL OR
                                (delivery_warehouse_target IN ('main','object')
                                 AND (delivery_warehouse_target <> 'object' OR project <> 'Основной склад')));
                    ELSE
                        ALTER TABLE public.{table} ADD CONSTRAINT {table}_destination_valid
                            CHECK (delivery_warehouse_target IS NULL OR
                                delivery_warehouse_target IN ('main','object'));
                    END IF;
                END IF;
            END IF;
        END $$""")


def downgrade():
    # Keep explicit decisions and existing stock / financial records. No backfill.
    pass
