"""Persist a procurement destination separately from its accounting project."""
from alembic import op

revision = "0188_supply_delivery_destination"
down_revision = "0187_receipt_order_header"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    for table in ("supply_requests", "supply_deliveries"):
        op.execute(f"""ALTER TABLE public.{table}
            ADD COLUMN IF NOT EXISTS delivery_warehouse_target TEXT
            CHECK (delivery_warehouse_target IN ('main','object'))""")
        # A previous runtime schema may already contain the column.
        op.execute(f"""DO $$ BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_constraint
                WHERE conrelid='public.{table}'::regclass
                AND conname='{table}_destination_valid') THEN
                ALTER TABLE public.{table} ADD CONSTRAINT {table}_destination_valid
                    CHECK (delivery_warehouse_target IS NULL OR
                        (delivery_warehouse_target IN ('main','object')
                         AND (delivery_warehouse_target <> 'object' OR project <> 'Основной склад')));
            END IF;
        END $$""")


def downgrade():
    # Keep explicit decisions and existing stock / financial records. No backfill.
    pass
