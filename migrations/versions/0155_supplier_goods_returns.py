"""Record physical handovers independently from invoice adjustments."""
from alembic import op

revision = '0155_supplier_goods_returns'
down_revision = '0154_customer_advances'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("""
        CREATE TABLE supplier_goods_returns (
            id BIGSERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES companies(id),
            project_id INTEGER NOT NULL REFERENCES projects(id),
            delivery_id INTEGER NOT NULL REFERENCES supply_deliveries(id),
            warehouse_invoice_id INTEGER NOT NULL REFERENCES warehouse_invoices(id),
            supplier_invoice_id INTEGER NOT NULL REFERENCES supplier_invoices(id),
            supplier_id INTEGER NOT NULL,
            material_id INTEGER NOT NULL,
            material_name TEXT NOT NULL,
            unit TEXT NOT NULL,
            quantity NUMERIC(14,4) NOT NULL CHECK(quantity>0),
            amount NUMERIC(14,2) NOT NULL CHECK(amount>0),
            document_number TEXT NOT NULL CHECK(btrim(document_number)<>''),
            handed_on DATE NOT NULL,
            actor_id INTEGER NOT NULL REFERENCES users(id),
            request_id UUID NOT NULL,
            recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            UNIQUE(company_id,request_id),
            UNIQUE(company_id,delivery_id,document_number),
            UNIQUE(company_id,id)
        )
    """)
    op.execute("""
        CREATE TABLE supplier_goods_return_credits (
            operation_id BIGINT PRIMARY KEY REFERENCES supplier_payment_operations(id),
            company_id INTEGER NOT NULL,
            return_id BIGINT NOT NULL,
            document_number TEXT NOT NULL CHECK(btrim(document_number)<>''),
            FOREIGN KEY(company_id,return_id) REFERENCES supplier_goods_returns(company_id,id)
        )
    """)
    op.execute('CREATE INDEX goods_returns_invoice ON supplier_goods_returns(company_id,supplier_invoice_id)')
    op.execute('CREATE INDEX goods_returns_credit ON supplier_goods_return_credits(company_id,return_id)')


def downgrade():
    raise RuntimeError('Preserve recorded handovers and linked adjustments on application rollback')
