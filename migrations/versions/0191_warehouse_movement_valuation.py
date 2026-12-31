"""Persist unit price and total for warehouse movements and their history."""

from alembic import op


revision = "0191_warehouse_movement_valuation"
down_revision = "0190_company_demo_records"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
        ALTER TABLE warehouse_movements
            ADD COLUMN IF NOT EXISTS price_per_unit NUMERIC(18,2),
            ADD COLUMN IF NOT EXISTS total NUMERIC(18,2);
        ALTER TABLE warehouse_history
            ADD COLUMN IF NOT EXISTS price_per_unit NUMERIC(18,2),
            ADD COLUMN IF NOT EXISTS total NUMERIC(18,2);
    """)


def downgrade():
    op.execute("""
        ALTER TABLE warehouse_movements
            DROP COLUMN IF EXISTS total,
            DROP COLUMN IF EXISTS price_per_unit;
        ALTER TABLE warehouse_history
            DROP COLUMN IF EXISTS total,
            DROP COLUMN IF EXISTS price_per_unit;
    """)
