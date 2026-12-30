"""Checked supplier contracts that a manual invoice without a quote may use."""
import os

from fastapi import HTTPException

from ..supplier_deal_parties.contract_applicability import eligible_applicability
from ..supplier_deal_parties.contracts import serialize_contract
from ..supplier_deal_parties.document_bindings import contract_version_id
from ..supplier_deal_parties.payment_schedule import advance_amount


def bindings_enabled():
    return (
        os.getenv('SUPPLIER_DEAL_PARTIES_ENABLED', '0') == '1'
        and os.getenv('SUPPLIER_CONTRACT_SNAPSHOTS_ENABLED', '0') == '1'
        and os.getenv('SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED', '0') == '1'
    )


def _positive_id(value):
    return type(value) is int and value > 0


def eligible_manual_invoice_contracts(cur, company_id, supplier_id):
    if not _positive_id(company_id) or not _positive_id(supplier_id):
        return []
    cur.execute('''SELECT v.*, r.id AS registry_id, COALESCE(r.archived, FALSE) AS archived
        FROM supplier_contract_versions v
        LEFT JOIN supplier_contract_registry_versions m
          ON m.contract_version_id=v.id AND m.company_id=v.company_id
        LEFT JOIN supplier_contract_registry r
          ON r.id=m.registry_id AND r.company_id=m.company_id
        LEFT JOIN supplier_offers o ON o.id=v.offer_id AND o.company_id=v.company_id
        JOIN file_ownership f ON f.id=v.source_file_id AND f.company_id=v.company_id
        WHERE v.company_id=%s AND COALESCE(r.supplier_id, o.supplier_id)=%s
          AND v.reviewed_at IS NOT NULL AND length(btrim(COALESCE(v.reviewed_by, '')))>0
          AND COALESCE(r.archived, FALSE)=FALSE
          AND COALESCE(f.deletion_status, 'active')='active'
          AND f.project_id IS NULL
          AND (r.id IS NULL OR NOT EXISTS (
              SELECT 1 FROM supplier_contract_registry_versions n
              WHERE n.registry_id=r.id AND n.company_id=r.company_id
                AND n.contract_version_id>v.id))
          AND (v.offer_id IS NULL OR NOT EXISTS (
              SELECT 1 FROM supplier_contract_versions n
              WHERE n.offer_id=v.offer_id AND n.version>v.version))
        ORDER BY v.reviewed_at DESC, v.id DESC LIMIT 101''', (company_id, supplier_id))
    rows = cur.fetchall()
    if len(rows) >= 101:
        raise HTTPException(409, 'Список договоров этого поставщика слишком велик для выбора')
    result = []
    seen = set()
    for row in rows:
        snapshot = row.get('snapshot_json') if isinstance(row.get('snapshot_json'), dict) else {}
        if not eligible_applicability(snapshot, None):
            continue
        buyer = snapshot.get('buyer') or {}
        payer = snapshot.get('payer') or {}
        supplier = snapshot.get('supplier') or {}
        if (buyer.get('companyId') != company_id or payer.get('companyId') != company_id
                or supplier.get('supplierId') != supplier_id):
            continue
        key = (row['source_file_id'], row['snapshot_hash'])
        if key in seen:
            continue
        seen.add(key)
        item = serialize_contract(row)
        item['number'] = snapshot.get('number') or ''
        item['date'] = snapshot.get('date') or ''
        result.append(item)
    return result


def select_manual_invoice_contract(cur, company_id, supplier_id, data, amount):
    enabled = bindings_enabled()
    requested = contract_version_id(data, enabled) if 'contractVersionId' in data else None
    if not enabled:
        return None
    if isinstance(supplier_id, str) and supplier_id.isdecimal():
        supplier_id = int(supplier_id)
    if not _positive_id(supplier_id):
        if requested is not None:
            raise HTTPException(409, 'Для привязки договора укажите поставщика из каталога компании')
        return None
    choices = eligible_manual_invoice_contracts(cur, company_id, supplier_id)
    by_id = {item['id']: item for item in choices}
    if requested is None:
        if len(choices) == 1:
            requested = choices[0]['id']
        elif len(choices) > 1:
            raise HTTPException(409, 'Есть проверенные договоры с этой фирмой. Выберите один для счёта.')
        else:
            return None
    chosen = by_id.get(requested)
    if not chosen:
        cur.execute('''SELECT v.id, v.company_id, COALESCE(r.supplier_id, o.supplier_id) AS supplier_id
            FROM supplier_contract_versions v
            LEFT JOIN supplier_contract_registry_versions m
              ON m.contract_version_id=v.id AND m.company_id=v.company_id
            LEFT JOIN supplier_contract_registry r
              ON r.id=m.registry_id AND r.company_id=m.company_id
            LEFT JOIN supplier_offers o ON o.id=v.offer_id AND o.company_id=v.company_id
            WHERE v.id=%s''', (requested,))
        row = cur.fetchone()
        if not row or row['company_id'] != company_id or row['supplier_id'] != supplier_id:
            raise HTTPException(403, 'Договор не относится к этому поставщику выбранной компании')
        raise HTTPException(409, 'Выберите действующий проверенный договор этого поставщика')
    snapshot = chosen.get('snapshot') or {}
    try:
        advance_amount(snapshot, amount)
    except ValueError:
        raise HTTPException(422, 'Сумма счёта не подходит для графика оплаты')
    return chosen


def contract_column_ready(cur):
    cur.execute('''SELECT 1 FROM information_schema.columns
        WHERE table_schema='public' AND table_name='supplier_invoices'
          AND column_name='contract_version_id' ''')
    return cur.fetchone() is not None
