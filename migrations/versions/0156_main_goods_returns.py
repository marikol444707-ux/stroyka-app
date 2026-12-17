"""Standalone main-warehouse receipts have no project or delivery. Never invent either."""
from alembic import op

revision = '0156_main_goods_returns'
down_revision = '0155_supplier_goods_returns'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute("""
        CREATE TABLE supplier_main_goods_returns (
            id BIGSERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES companies(id),
            warehouse_invoice_id INTEGER NOT NULL REFERENCES warehouse_invoices(id),
            supplier_invoice_id INTEGER NOT NULL REFERENCES supplier_invoices(id),
            supplier_id INTEGER NOT NULL,
            lot_id INTEGER NOT NULL REFERENCES warehouse_receipt_lots(id),
            line_index INTEGER NOT NULL CHECK(line_index>=0),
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
            UNIQUE(company_id,warehouse_invoice_id,line_index,document_number),
            UNIQUE(company_id,supplier_invoice_id,id)
        )
    """)
    op.execute("""
        CREATE TABLE supplier_main_return_credits (
            return_id BIGINT PRIMARY KEY,
            company_id INTEGER NOT NULL,
            supplier_invoice_id INTEGER NOT NULL,
            document_number TEXT NOT NULL CHECK(btrim(document_number)<>''),
            document_date DATE NOT NULL,
            actor_id INTEGER NOT NULL REFERENCES users(id),
            request_id UUID NOT NULL,
            recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
            UNIQUE(company_id,request_id),
            UNIQUE(company_id,supplier_invoice_id,document_number),
            FOREIGN KEY(company_id,supplier_invoice_id,return_id)
                REFERENCES supplier_main_goods_returns(company_id,supplier_invoice_id,id)
        )
    """)
    op.execute("""
        CREATE FUNCTION supplier_main_return_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'Preserve supplier return evidence' USING ERRCODE='23514';
        END $$""")
    for table in ('supplier_main_goods_returns', 'supplier_main_return_credits'):
        op.execute(f"""CREATE TRIGGER immutable_return BEFORE UPDATE OR DELETE ON {table}
                       FOR EACH ROW EXECUTE FUNCTION supplier_main_return_immutable()""")
    # A main receipt has a reciprocal accounting invoice, outside the project payment ledger.
    # Preserve the mirror and cap subsequent increases even after an application rollback.
    op.execute("""
        CREATE FUNCTION supplier_main_return_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE reduced NUMERIC;
        BEGIN
            IF TG_TABLE_NAME='supplier_invoices' THEN
                IF NOT EXISTS(SELECT FROM supplier_main_goods_returns t
                    WHERE t.company_id=OLD.company_id AND t.supplier_invoice_id=OLD.id) THEN RETURN NEW; END IF;
                IF (NEW.company_id,NEW.supplier_id,NEW.warehouse_invoice_id,NEW.amount,NEW.project_name,NEW.work_package)
                    IS DISTINCT FROM
                   (OLD.company_id,OLD.supplier_id,OLD.warehouse_invoice_id,OLD.amount,OLD.project_name,OLD.work_package)
                   OR NEW.status='Аннулирован' THEN
                    RAISE EXCEPTION 'Invoice has physical returns' USING ERRCODE='23514';
                END IF;
                IF COALESCE(NEW.paid_amount,0)>COALESCE(OLD.paid_amount,0) THEN
                    SELECT COALESCE(sum(t.amount),0) INTO reduced FROM supplier_main_goods_returns t
                    JOIN supplier_main_return_credits c ON c.company_id=t.company_id AND c.return_id=t.id
                    WHERE t.company_id=OLD.company_id AND t.supplier_invoice_id=OLD.id;
                    IF NEW.paid_amount>OLD.amount-reduced THEN
                        RAISE EXCEPTION 'Payment exceeds adjusted invoice' USING ERRCODE='23514';
                    END IF;
                END IF;
            ELSE
                IF NOT EXISTS(SELECT FROM supplier_main_goods_returns t
                    WHERE t.company_id=OLD.company_id AND t.warehouse_invoice_id=OLD.id) THEN RETURN NEW; END IF;
                IF (NEW.company_id,NEW.supplier_id,NEW.supplier_invoice_id,NEW.project,NEW.location,
                    NEW.warehouse_target,NEW.items::text,NEW.total_with_vat,NEW.status)
                    IS DISTINCT FROM
                   (OLD.company_id,OLD.supplier_id,OLD.supplier_invoice_id,OLD.project,OLD.location,
                    OLD.warehouse_target,OLD.items::text,OLD.total_with_vat,OLD.status) THEN
                    RAISE EXCEPTION 'Receipt has physical returns' USING ERRCODE='23514';
                END IF;
            END IF;
            RETURN NEW;
        END $$""")
    for table in ('supplier_invoices', 'warehouse_invoices'):
        op.execute(f"""CREATE TRIGGER main_return_source BEFORE UPDATE ON {table}
                       FOR EACH ROW EXECUTE FUNCTION supplier_main_return_guard()""")


def downgrade():
    raise RuntimeError('Keep main warehouse handovers and financial evidence on application rollback')
