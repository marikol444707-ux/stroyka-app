"""Read-only document resolver for the default-off payment HTTP routes.

Caller owns an explicit READ COMMITTED transaction and already holds the engine
company advisory lock (1735289201, company_id). All physical link writers must
share that protocol before runtime activation: row locks cannot prevent phantom
reverse links. No DDL, baselines, payments, commits, or eligibility decisions.
"""
import json

from fastapi import HTTPException
from psycopg2.errors import CheckViolation

from .commands import positive_id
from .contract_context import load_invoice_contract
from ..supplier_deal_parties.payment_schedule import schedule_paid_amount
from ..supplier_finance_scope import main_warehouse_pair


TABLES = {'invoice': ('supplier_invoices', 'warehouse_invoice_id'),
          'warehouse': ('warehouse_invoices', 'supplier_invoice_id')}


def _require(condition):
    if not condition:
        raise HTTPException(409, 'Принадлежность, связи или реквизиты документов требуют сверки')


def _warehouse_package(raw):
    try:
        items = json.loads(raw) if isinstance(raw, str) else raw
    except (ValueError, TypeError):
        raise HTTPException(409, 'Пакет накладной требует сверки')
    _require(isinstance(items, list) and bool(items))
    packages = set()
    for item in items:
        _require(isinstance(item, dict))
        values = [item[key] for key in ('workPackage', 'work_package') if key in item]
        _require(bool(values) and all(isinstance(value, str) for value in values))
        # Do not discard empty/malformed lines or collapse conflicting aliases.
        _require(len(set(values)) == 1)
        packages.add(values[0])
    _require(len(packages) == 1)
    package = packages.pop()
    # 0017 validates warehouse baseline against literal ''. Never erase a real
    # item/invoice package to make that schema accept a document.
    _require(package == '')
    return package


def warehouse_payment_package(cur, raw, *, legacy_literal=False):
    """Validate persisted items from an already locked row using 0019 SQL.

    No stored-baseline fallback. Before 0019, the document resolver retains its
    strict explicit-empty rule; attachment projection retains its literal ''.
    """
    if cur.connection.autocommit:
        raise RuntimeError('Package validation requires the document transaction')
    cur.execute("SELECT to_regprocedure('public.supplier_payment_warehouse_package(text)') IS NOT NULL AS available")
    if not cur.fetchone()['available']:
        return '' if legacy_literal else _warehouse_package(raw)
    # A savepoint converts the helper's 23514 into a domain conflict without
    # leaving read-only callers with an aborted transaction. Outer writes still
    # roll back on HTTPException; no prior mutation is committed here.
    # psycopg decodes JSONB into lists/dicts; text-backed legacy rows stay raw.
    # Both storage types must pass the same strict database package validator.
    if isinstance(raw, (list, dict)):
        raw = json.dumps(raw, ensure_ascii=False, allow_nan=False)
    cur.execute('SAVEPOINT supplier_payment_package_validation')
    try:
        cur.execute('SELECT public.supplier_payment_warehouse_package(%s::text) AS package', (raw,))
        package = cur.fetchone()['package']
    except Exception as exc:
        cur.execute('ROLLBACK TO SAVEPOINT supplier_payment_package_validation')
        cur.execute('RELEASE SAVEPOINT supplier_payment_package_validation')
        if isinstance(exc, CheckViolation):
            raise HTTPException(409, 'Пакет накладной требует сверки') from None
        raise
    cur.execute('RELEASE SAVEPOINT supplier_payment_package_validation')
    return package


def _discover(cur, kind, document_id):
    ids = {'invoice': set(), 'warehouse': set()}
    ids[kind].add(document_id)
    rows = {}
    # A valid component has at most one invoice and one warehouse. Follow both
    # persisted directions, without company filtering that could hide corruption.
    for _ in range(3):
        before = {key: set(value) for key, value in ids.items()}
        for current, (table, link) in TABLES.items():
            other = 'warehouse' if current == 'invoice' else 'invoice'
            cur.execute(f'''SELECT * FROM {table} WHERE id=ANY(%s::int[])
                            OR {link}=ANY(%s::int[]) ORDER BY id LIMIT 3''',
                        (sorted(ids[current]), sorted(ids[other])))
            rows[current] = list(cur.fetchall())
            for row in rows[current]:
                ids[current].add(row['id'])
                if row[link] is not None:
                    _require(type(row[link]) is int and row[link] > 0)
                    ids[other].add(row[link])
            _require(all(len(values) <= 1 for values in ids.values()))
        if ids == before:
            break
    _require(all({r['id'] for r in rows[key]} == ids[key] for key in ids))
    return rows


def _snapshot(kind, row, payer, *, cur=None, validated_package=None):
    if kind == 'invoice':
        project, package = row['project_name'] or '', row['work_package'] or ''
        amount = row['amount']
        # Manual and Main Warehouse invoices keep an empty object. That is a
        # company-level debt, not a missing identity.
        _require(isinstance(project, str) and isinstance(package, str))
    else:
        project = row['project'] or row['location'] or ''
        # Only the internal bound-mixed adapter supplies a package after
        # checking immutable original scope and both current source identities.
        package = validated_package if validated_package is not None else (
            _warehouse_package(row['items']) if cur is None else warehouse_payment_package(cur, row['items']))
        amount = row['total_with_vat'] or row['total_base']
        _require(isinstance(project, str) and bool(project.strip()) and isinstance(package, str))
    _require(type(row['supplier_id']) is int and row['supplier_id'] > 0)
    try:
        amount = schedule_paid_amount(amount)
        paid = schedule_paid_amount(row['paid_amount'] if row['paid_amount'] is not None else 0)
    except ValueError:
        raise HTTPException(409, 'Суммы документа требуют сверки')
    _require(amount > 0 and paid <= amount)
    return dict(kind=kind, id=row['id'], companyId=row['company_id'],
                payerCompanyId=payer, supplierId=row['supplier_id'], projectName=project,
                workPackage=package, amount=amount, paidAmount=paid)


def build_document_resolver(authorize):
    """Inject server-side build_payment_access(...) result, never HTTP callbacks.

    The returned engine-shaped callback authenticates live owner/payer scope on
    every call, including replay. Status/receipt/deadline policy belongs ONLY to
    validate_new after replay. Returned contract evidence stays internal.
    """
    if not callable(authorize):
        raise TypeError('Server payment authorization is required')

    def resolve(cur, actor_id, company_id, command):
        positive_id(actor_id); positive_id(company_id)
        kind, document_id = command['documentKind'], positive_id(command['documentId'])
        if kind not in TABLES:
            raise HTTPException(422, 'Недопустимый вид документа')
        if cur.connection.autocommit:
            raise RuntimeError('Document resolution requires an explicit transaction')
        cur.execute('SHOW transaction_isolation')
        _require(cur.fetchone()['transaction_isolation'] == 'read committed')
        table = TABLES[kind][0]
        scope_columns = 'project_name,work_package' if kind == 'invoice' else 'project,location'
        cur.execute(f'SELECT company_id,{scope_columns} FROM {table} WHERE id=%s', (document_id,))
        root = cur.fetchone()
        if not root or root['company_id'] != company_id:
            raise HTTPException(404, 'Документ выбранной компании не найден')
        # Authorize the current owner before detailed link/contract/amount errors
        # or document row locks, including engine replay callbacks. Only raw root
        # scope is needed here; exact warehouse package auth follows SQL validation.
        # Do not parse malformed items or infer a payer before this check.
        # Access uses the stored object, not the warehouse display label.
        # Main Warehouse receipts keep project empty and location «Основной склад».
        project = (root['project_name'] if kind == 'invoice' else root['project']) or ''
        package = (root['work_package'] or '') if kind == 'invoice' else ''
        authorize(cur, actor_id, company_id, project, package, payer_company_id=company_id)
        discovered = _discover(cur, kind, document_id)
        locked = {}
        for current, (table, _) in TABLES.items():
            cur.execute(f'SELECT * FROM {table} WHERE id=ANY(%s::int[]) ORDER BY id FOR UPDATE',
                        ([row['id'] for row in discovered[current]],))
            locked[current] = list(cur.fetchall())
        _require(locked == _discover(cur, kind, document_id))
        _require(all(row['company_id'] == company_id for rows in locked.values() for row in rows))
        invoice = next(iter(locked['invoice']), None)
        warehouse = next(iter(locked['warehouse']), None)
        if warehouse and warehouse.get('selected_action') == 'supply_receipt_partial':
            raise HTTPException(409, 'Частичное поступление оплачивается по общему счёту поставщика')
        if invoice and warehouse:
            _require(invoice['warehouse_invoice_id'] == warehouse['id']
                     and warehouse['supplier_invoice_id'] == invoice['id'])
        contract = None
        payer = company_id
        if invoice:
            if invoice.get('contract_version_id') is not None:
                contract = load_invoice_contract(cur, invoice['id'], company_id)
                payer = contract['payerCompanyId']
            else:
                if invoice.get('offer_id') is not None:
                    raise HTTPException(409, 'Чтобы оплатить счёт, выберите и подтвердите договор в разделе «Договор» ниже.')
        documents = [_snapshot(current, row, payer, cur=cur)
                     for current, rows in locked.items() for row in rows]
        warehouse_pair = bool(invoice and warehouse and main_warehouse_pair(invoice, warehouse))
        identity_keys = ('supplierId', 'workPackage', 'amount', 'paidAmount')
        if not warehouse_pair:
            identity_keys = ('supplierId', 'projectName', 'workPackage', 'amount', 'paidAmount')
        _require(len({tuple(d[key] for key in identity_keys) for d in documents}) == 1)
        if warehouse_pair:
            _require(invoice['project_name'] in (None, '') and not str(invoice['project_name'] or '').strip())
        first = documents[0]
        access_project = '' if warehouse_pair or not str(first['projectName'] or '').strip() else first['projectName']
        if first['kind'] == 'warehouse' and not warehouse_pair:
            access_project = (warehouse or {}).get('project') or ''
        actor = authorize(cur, actor_id, company_id, access_project, first['workPackage'],
                          payer_company_id=payer)
        _require(isinstance(actor, dict) and isinstance(actor.get('name'), str) and bool(actor['name'].strip()))
        if kind == 'warehouse':
            cur.execute("SELECT to_regclass('public.supplier_payment_receipt_relations') AS ready")
            if cur.fetchone()['ready']:
                cur.execute('SELECT id FROM supplier_payment_receipt_relations WHERE warehouse_invoice_id=%s',
                            (document_id,))
                if cur.fetchone():
                    raise HTTPException(409, 'Эта накладная входит в поставку по счёту. Оплату оформляйте по общему счёту поставщика')
            cur.execute("SELECT to_regclass('public.supplier_receipt_exceptions') AS ready")
            if cur.fetchone()['ready']:
                cur.execute('SELECT delivery_id FROM supplier_receipt_exceptions WHERE warehouse_invoice_id=%s', (document_id,))
                if cur.fetchone():
                    raise HTTPException(409, 'Непринятая поставка не создаёт отдельного долга. Расчёты ведутся по счёту поставщика')
        ledger_documents = documents
        if warehouse_pair:
            # Invoice and Main Warehouse receipt cannot share a ledger project:
            # the invoice baseline is '' and the receipt baseline is the location.
            # Keep one debt on the invoice and update the receipt physically.
            ledger_documents = [doc for doc in documents if doc['kind'] == 'invoice']
            _require(len(ledger_documents) == 1)
        return dict(actorName=actor['name'], documents=documents, contract=contract,
                    ledgerDocuments=ledger_documents, mainWarehousePair=warehouse_pair)

    return resolve
