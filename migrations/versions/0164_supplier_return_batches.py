"""Physical supplier handovers for stock-only lots and atomic multi-receipt acts."""
from alembic import op

revision = '0164_supplier_return_batches'
down_revision = '0163_module_billing'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("""
        CREATE TABLE supplier_return_batches (
            id BIGSERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES companies(id),
            request_id UUID NOT NULL,
            actor_id INTEGER NOT NULL REFERENCES users(id),
            supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
            supplier_name TEXT NOT NULL,
            document_number TEXT NOT NULL CHECK (btrim(document_number)<>''),
            handed_on DATE NOT NULL,
            payload JSONB NOT NULL,
            result JSONB NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE(company_id,request_id),
            UNIQUE(company_id,supplier_id,document_number)
        )
    """)
    op.execute("""
        CREATE TABLE supplier_stock_handovers (
            id BIGSERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL,
            request_id UUID NOT NULL,
            warehouse_invoice_id INTEGER NOT NULL REFERENCES warehouse_invoices(id),
            line_index INTEGER NOT NULL CHECK (line_index>=0),
            lot_id INTEGER NOT NULL REFERENCES warehouse_receipt_lots(id),
            quantity NUMERIC(14,4) NOT NULL CHECK (quantity>0),
            unit TEXT NOT NULL,
            material_name TEXT NOT NULL,
            UNIQUE(company_id,request_id,lot_id),
            FOREIGN KEY(company_id,request_id) REFERENCES supplier_return_batches(company_id,request_id)
                DEFERRABLE INITIALLY DEFERRED
        )
    """)
    op.execute("CREATE INDEX stock_handover_lot ON supplier_stock_handovers(company_id,lot_id)")
    for table in ('supplier_return_batches', 'supplier_stock_handovers'):
        op.execute(f"""CREATE TRIGGER immutable_return BEFORE UPDATE OR DELETE ON {table}
                       FOR EACH ROW EXECUTE FUNCTION supplier_main_return_immutable()""")


def downgrade():
    raise RuntimeError('Keep physical handovers and act identities on application rollback')
