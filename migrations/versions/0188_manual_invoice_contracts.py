# rollback-compatible: previous app still writes unbound invoices; KP bindings keep the old identity rules.
"""Allow a manual supplier invoice without a quote to keep a checked contract."""
from alembic import op

revision = "0188_manual_invoice_contracts"
down_revision = "0187_receipt_order_header"
branch_labels = None
depends_on = None

# Release rehearsals start from a 0142 dump whose supplier_invoices stub has only id.
# Production catalogs already have the 0044 binding columns and constraint.
_BINDING_COLUMNS = '''
    SELECT 1 FROM information_schema.columns
     WHERE table_schema='public' AND table_name='supplier_invoices'
       AND column_name='contract_version_id'
'''


def upgrade():
    op.execute(f'''DO $$ BEGIN
        IF EXISTS ({_BINDING_COLUMNS})
           AND to_regclass('public.supplier_contract_versions') IS NOT NULL THEN
            ALTER TABLE public.supplier_invoices
                DROP CONSTRAINT IF EXISTS supplier_invoices_contract_owner,
                DROP CONSTRAINT IF EXISTS supplier_invoices_contract_company_fk;
            ALTER TABLE public.supplier_invoices
                ADD CONSTRAINT supplier_invoices_contract_owner CHECK (
                    contract_version_id IS NULL OR (
                        company_id IS NOT NULL AND supplier_id IS NOT NULL AND (
                            (offer_id IS NOT NULL AND request_id IS NOT NULL)
                            OR (offer_id IS NULL AND request_id IS NULL)
                        )
                    )
                );
            IF EXISTS (
                SELECT 1 FROM pg_indexes
                 WHERE schemaname='public' AND indexname='uq_contract_registry_version_owner'
            ) THEN
                ALTER TABLE public.supplier_invoices
                    ADD CONSTRAINT supplier_invoices_contract_company_fk
                    FOREIGN KEY (contract_version_id, company_id)
                    REFERENCES public.supplier_contract_versions(id, company_id);
            END IF;
        END IF;
    END $$''')
    op.execute('''CREATE OR REPLACE FUNCTION public.guard_supplier_document_contract() RETURNS trigger
        LANGUAGE plpgsql AS $$
        DECLARE legacy_allowed BOOLEAN := FALSE;
        BEGIN
        IF TG_OP='DELETE' THEN
            IF OLD.contract_version_id IS NOT NULL THEN
                RAISE EXCEPTION 'Bound supplier documents cannot be deleted';
            END IF;
            RETURN OLD;
        END IF;
        IF TG_OP='UPDATE' THEN
            IF TG_TABLE_NAME='supplier_invoices' AND OLD.contract_version_id IS NULL
               AND NEW.contract_version_id IS NOT NULL THEN
                SELECT EXISTS (
                    SELECT 1 FROM public.supplier_legacy_contract_bindings b
                    JOIN public.supplier_offers o ON o.id=b.offer_id AND o.company_id=b.company_id
                    JOIN public.supply_requests r ON r.id=o.request_id AND r.company_id=o.company_id
                    JOIN public.supplier_contract_versions v ON v.id=b.contract_version_id
                    JOIN public.supplier_deal_parties p ON p.offer_id=o.id AND p.company_id=o.company_id
                        AND p.version=v.party_version
                    WHERE b.invoice_id=NEW.id AND b.company_id=NEW.company_id AND b.offer_id=NEW.offer_id
                      AND b.contract_version_id=NEW.contract_version_id
                      AND o.status='Утверждено' AND OLD.status IN ('На утверждении','Утверждён')
                      AND o.supplier_id=OLD.supplier_id AND o.request_id=OLD.request_id
                      AND r.project=OLD.project_name AND r.work_package=OLD.work_package
                      AND p.request_id=OLD.request_id AND p.supplier_id=OLD.supplier_id
                      AND v.reviewed_at IS NOT NULL AND length(btrim(v.reviewed_by))>0
                      AND v.id=(SELECT id FROM public.supplier_contract_versions WHERE offer_id=o.id ORDER BY version DESC LIMIT 1)
                      AND p.version=(SELECT MAX(version) FROM public.supplier_deal_parties WHERE offer_id=o.id)
                      AND OLD.paid_amount=0 AND OLD.amount>0 AND OLD.amount::text NOT IN ('NaN','Infinity')
                      AND OLD.warehouse_invoice_id IS NULL
                      AND (to_jsonb(OLD)-'contract_version_id')=(to_jsonb(NEW)-'contract_version_id')
                      AND NOT EXISTS(SELECT 1 FROM public.warehouse_invoices WHERE supplier_invoice_id=OLD.id)
                      AND NOT EXISTS(SELECT 1 FROM public.supply_deliveries WHERE source_supplier_invoice_id=OLD.id OR offer_id=OLD.offer_id)
                      AND NOT EXISTS(SELECT 1 FROM public.supplier_payment_documents WHERE document_kind='invoice' AND document_id=OLD.id)
                      AND NOT EXISTS(SELECT 1 FROM public.supplier_invoice_line_specs WHERE invoice_id=OLD.id)
                ) INTO legacy_allowed;
            END IF;
            IF (OLD.contract_version_id IS DISTINCT FROM NEW.contract_version_id AND NOT legacy_allowed) OR
               (OLD.contract_version_id IS NOT NULL AND
                (OLD.company_id,OLD.offer_id,OLD.request_id,OLD.supplier_id) IS DISTINCT FROM
                (NEW.company_id,NEW.offer_id,NEW.request_id,NEW.supplier_id)) THEN
                RAISE EXCEPTION 'Document contract identity is immutable';
            END IF;
            IF TG_TABLE_NAME='supply_deliveries' AND OLD.contract_version_id IS NOT NULL THEN
                IF OLD.source_supplier_invoice_id IS DISTINCT FROM NEW.source_supplier_invoice_id THEN
                    RAISE EXCEPTION 'Shipment source invoice is immutable';
                END IF;
            END IF;
        END IF;
        IF NEW.contract_version_id IS NOT NULL THEN
            IF TG_TABLE_NAME='supplier_invoices' AND NEW.offer_id IS NULL THEN
                IF NEW.request_id IS NOT NULL OR NEW.company_id IS NULL OR NEW.supplier_id IS NULL THEN
                    RAISE EXCEPTION 'Contract does not match document identity';
                END IF;
                -- Current archive and latest-version rules apply only when the binding is created.
                -- Later invoice updates keep the saved version even after the contract is retired.
                IF TG_OP='INSERT' THEN
                    IF NOT EXISTS (
                        SELECT 1 FROM public.supplier_contract_versions v
                        LEFT JOIN public.supplier_contract_registry_versions m
                          ON m.contract_version_id=v.id AND m.company_id=v.company_id
                        LEFT JOIN public.supplier_contract_registry r
                          ON r.id=m.registry_id AND r.company_id=m.company_id
                        LEFT JOIN public.supplier_offers o
                          ON o.id=v.offer_id AND o.company_id=v.company_id
                        WHERE v.id=NEW.contract_version_id AND v.company_id=NEW.company_id
                          AND COALESCE(r.supplier_id, o.supplier_id)=NEW.supplier_id
                          AND v.reviewed_at IS NOT NULL AND length(btrim(COALESCE(v.reviewed_by,'')))>0
                          AND COALESCE(r.archived, FALSE)=FALSE
                          AND (r.id IS NULL OR NOT EXISTS (
                              SELECT 1 FROM public.supplier_contract_registry_versions n
                              WHERE n.registry_id=r.id AND n.company_id=r.company_id
                                AND n.contract_version_id>v.id))
                          AND (v.offer_id IS NULL OR NOT EXISTS (
                              SELECT 1 FROM public.supplier_contract_versions n
                              WHERE n.offer_id=v.offer_id AND n.version>v.version))
                          AND (v.snapshot_json->'buyer'->>'companyId')::int = NEW.company_id
                          AND (v.snapshot_json->'supplier'->>'supplierId')::int = NEW.supplier_id
                    ) THEN
                        RAISE EXCEPTION 'Contract does not match document identity';
                    END IF;
                ELSIF OLD.contract_version_id IS NULL THEN
                    IF NOT EXISTS (
                        SELECT 1 FROM public.supplier_contract_versions v
                        LEFT JOIN public.supplier_contract_registry_versions m
                          ON m.contract_version_id=v.id AND m.company_id=v.company_id
                        LEFT JOIN public.supplier_contract_registry r
                          ON r.id=m.registry_id AND r.company_id=m.company_id
                        LEFT JOIN public.supplier_offers o
                          ON o.id=v.offer_id AND o.company_id=v.company_id
                        WHERE v.id=NEW.contract_version_id AND v.company_id=NEW.company_id
                          AND COALESCE(r.supplier_id, o.supplier_id)=NEW.supplier_id
                          AND v.reviewed_at IS NOT NULL AND length(btrim(COALESCE(v.reviewed_by,'')))>0
                          AND COALESCE(r.archived, FALSE)=FALSE
                          AND (r.id IS NULL OR NOT EXISTS (
                              SELECT 1 FROM public.supplier_contract_registry_versions n
                              WHERE n.registry_id=r.id AND n.company_id=r.company_id
                                AND n.contract_version_id>v.id))
                          AND (v.offer_id IS NULL OR NOT EXISTS (
                              SELECT 1 FROM public.supplier_contract_versions n
                              WHERE n.offer_id=v.offer_id AND n.version>v.version))
                          AND (v.snapshot_json->'buyer'->>'companyId')::int = NEW.company_id
                          AND (v.snapshot_json->'supplier'->>'supplierId')::int = NEW.supplier_id
                    ) THEN
                        RAISE EXCEPTION 'Contract does not match document identity';
                    END IF;
                ELSIF NOT EXISTS (
                    SELECT 1 FROM public.supplier_contract_versions v
                    LEFT JOIN public.supplier_contract_registry_versions m
                      ON m.contract_version_id=v.id AND m.company_id=v.company_id
                    LEFT JOIN public.supplier_contract_registry r
                      ON r.id=m.registry_id AND r.company_id=m.company_id
                    LEFT JOIN public.supplier_offers o
                      ON o.id=v.offer_id AND o.company_id=v.company_id
                    WHERE v.id=NEW.contract_version_id AND v.company_id=NEW.company_id
                      AND COALESCE(r.supplier_id, o.supplier_id)=NEW.supplier_id
                      AND v.reviewed_at IS NOT NULL AND length(btrim(COALESCE(v.reviewed_by,'')))>0
                      AND (v.snapshot_json->'buyer'->>'companyId')::int = NEW.company_id
                      AND (v.snapshot_json->'supplier'->>'supplierId')::int = NEW.supplier_id
                ) THEN
                    RAISE EXCEPTION 'Contract does not match document identity';
                END IF;
            ELSIF NOT EXISTS (
                SELECT 1 FROM public.supplier_contract_versions v JOIN public.supplier_deal_parties p
                  ON p.offer_id=v.offer_id AND p.company_id=v.company_id AND p.version=v.party_version
                WHERE v.id=NEW.contract_version_id AND v.company_id=NEW.company_id
                  AND v.offer_id=NEW.offer_id AND p.request_id=NEW.request_id AND p.supplier_id=NEW.supplier_id
            ) THEN
                RAISE EXCEPTION 'Contract does not match document identity';
            END IF;
        END IF;
        RETURN NEW;
        END $$''')


def downgrade():
    op.execute(f'''DO $$ BEGIN
        IF EXISTS ({_BINDING_COLUMNS}) THEN
            IF EXISTS (SELECT 1 FROM public.supplier_invoices
                       WHERE contract_version_id IS NOT NULL AND offer_id IS NULL) THEN
                RAISE EXCEPTION 'Cannot remove manual invoice contract bindings';
            END IF;
            ALTER TABLE public.supplier_invoices
                DROP CONSTRAINT IF EXISTS supplier_invoices_contract_company_fk,
                DROP CONSTRAINT IF EXISTS supplier_invoices_contract_owner;
            ALTER TABLE public.supplier_invoices
                ADD CONSTRAINT supplier_invoices_contract_owner CHECK (contract_version_id IS NULL OR
                    (company_id IS NOT NULL AND offer_id IS NOT NULL AND request_id IS NOT NULL AND supplier_id IS NOT NULL));
        END IF;
    END $$''')
    op.execute('''CREATE OR REPLACE FUNCTION public.guard_supplier_document_contract() RETURNS trigger
        LANGUAGE plpgsql AS $$
        DECLARE legacy_allowed BOOLEAN := FALSE;
        BEGIN
        IF TG_OP='DELETE' THEN
            IF OLD.contract_version_id IS NOT NULL THEN
                RAISE EXCEPTION 'Bound supplier documents cannot be deleted';
            END IF;
            RETURN OLD;
        END IF;
        IF TG_OP='UPDATE' THEN
            IF TG_TABLE_NAME='supplier_invoices' AND OLD.contract_version_id IS NULL
               AND NEW.contract_version_id IS NOT NULL THEN
                SELECT EXISTS (
                    SELECT 1 FROM public.supplier_legacy_contract_bindings b
                    JOIN public.supplier_offers o ON o.id=b.offer_id AND o.company_id=b.company_id
                    JOIN public.supply_requests r ON r.id=o.request_id AND r.company_id=o.company_id
                    JOIN public.supplier_contract_versions v ON v.id=b.contract_version_id
                    JOIN public.supplier_deal_parties p ON p.offer_id=o.id AND p.company_id=o.company_id
                        AND p.version=v.party_version
                    WHERE b.invoice_id=NEW.id AND b.company_id=NEW.company_id AND b.offer_id=NEW.offer_id
                      AND b.contract_version_id=NEW.contract_version_id
                      AND o.status='Утверждено' AND OLD.status IN ('На утверждении','Утверждён')
                      AND o.supplier_id=OLD.supplier_id AND o.request_id=OLD.request_id
                      AND r.project=OLD.project_name AND r.work_package=OLD.work_package
                      AND p.request_id=OLD.request_id AND p.supplier_id=OLD.supplier_id
                      AND v.reviewed_at IS NOT NULL AND length(btrim(v.reviewed_by))>0
                      AND v.id=(SELECT id FROM public.supplier_contract_versions WHERE offer_id=o.id ORDER BY version DESC LIMIT 1)
                      AND p.version=(SELECT MAX(version) FROM public.supplier_deal_parties WHERE offer_id=o.id)
                      AND OLD.paid_amount=0 AND OLD.amount>0 AND OLD.amount::text NOT IN ('NaN','Infinity')
                      AND OLD.warehouse_invoice_id IS NULL
                      AND (to_jsonb(OLD)-'contract_version_id')=(to_jsonb(NEW)-'contract_version_id')
                      AND NOT EXISTS(SELECT 1 FROM public.warehouse_invoices WHERE supplier_invoice_id=OLD.id)
                      AND NOT EXISTS(SELECT 1 FROM public.supply_deliveries WHERE source_supplier_invoice_id=OLD.id OR offer_id=OLD.offer_id)
                      AND NOT EXISTS(SELECT 1 FROM public.supplier_payment_documents WHERE document_kind='invoice' AND document_id=OLD.id)
                      AND NOT EXISTS(SELECT 1 FROM public.supplier_invoice_line_specs WHERE invoice_id=OLD.id)
                ) INTO legacy_allowed;
            END IF;
            IF (OLD.contract_version_id IS DISTINCT FROM NEW.contract_version_id AND NOT legacy_allowed) OR
               (OLD.contract_version_id IS NOT NULL AND
                (OLD.company_id,OLD.offer_id,OLD.request_id,OLD.supplier_id) IS DISTINCT FROM
                (NEW.company_id,NEW.offer_id,NEW.request_id,NEW.supplier_id)) THEN
                RAISE EXCEPTION 'Document contract identity is immutable';
            END IF;
            IF TG_TABLE_NAME='supply_deliveries' AND OLD.contract_version_id IS NOT NULL THEN
                IF OLD.source_supplier_invoice_id IS DISTINCT FROM NEW.source_supplier_invoice_id THEN
                    RAISE EXCEPTION 'Shipment source invoice is immutable';
                END IF;
            END IF;
        END IF;
        IF NEW.contract_version_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.supplier_contract_versions v JOIN public.supplier_deal_parties p
              ON p.offer_id=v.offer_id AND p.company_id=v.company_id AND p.version=v.party_version
            WHERE v.id=NEW.contract_version_id AND v.company_id=NEW.company_id
              AND v.offer_id=NEW.offer_id AND p.request_id=NEW.request_id AND p.supplier_id=NEW.supplier_id
        ) THEN RAISE EXCEPTION 'Contract does not match document identity'; END IF;
        RETURN NEW;
        END $$''')
