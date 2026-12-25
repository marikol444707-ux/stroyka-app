"""Final customer settlement from confirmed KS-3, receipts, advances and retentions."""
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from fastapi import Depends, Header, HTTPException
import psycopg2.extras

from .act_payments import installed as payments_installed
from .advances import installed as advances_installed
from .ks_collection import checked_amount
from .snapshot import is_customer_contract
from ..customer_cabinet.record_scope import project_visibility
from ..project_payment_access.receipt_reversals import payout_label


FINANCE_ROLES = ("директор", "зам_директора", "бухгалтер")
CUSTOMER_ROLES = ("заказчик",)
CENT = Decimal("0.01")


def money(value):
    if value is None or value == "":
        return Decimal("0.00")
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, ValueError):
        raise HTTPException(409, "Сумма расчёта повреждена. Нужна сверка первичных записей")
    if not amount.is_finite():
        raise HTTPException(409, "Сумма расчёта повреждена. Нужна сверка первичных записей")
    return amount.quantize(CENT, rounding=ROUND_HALF_UP)


def text_money(value):
    return format(money(value), ".2f")


def _installed(cur, table):
    cur.execute("SELECT to_regclass(%s) IS NOT NULL AS ready", (f"public.{table}",))
    found = cur.fetchone()
    if isinstance(found, dict):
        return bool(found.get("ready"))
    return bool(found and found[0])


def _scalar(found, key):
    if found is None:
        return 0
    if isinstance(found, dict):
        return found.get(key)
    return found[0]


def statement_paid(cur, company, project, document):
    if not payments_installed(cur):
        return Decimal("0.00")
    cur.execute("""SELECT COALESCE(SUM(pp.amount),0) AS paid
                   FROM customer_act_payments k
                   JOIN project_payments pp ON pp.company_id=k.company_id AND pp.id=k.payment_id
                   WHERE k.company_id=%s AND k.project_id=%s AND k.document_id=%s""",
                (company, project, document))
    return money(_scalar(cur.fetchone(), "paid"))


def statement_credited(cur, company, project, document):
    if not advances_installed(cur):
        return Decimal("0.00")
    cur.execute("""SELECT COALESCE(SUM(amount),0) AS applied FROM customer_advance_entries
                   WHERE company_id=%s AND project_id=%s AND document_id=%s""",
                (company, project, document))
    return money(_scalar(cur.fetchone(), "applied"))


def statement_balance(cur, company, project, document, amount, retention=0):
    accepted = money(amount)
    paid = statement_paid(cur, company, project, document)
    credited = statement_credited(cur, company, project, document)
    held = money(retention)
    remaining = accepted - paid - credited - held
    return {
        "acceptedAmount": accepted,
        "paidAmount": paid,
        "advanceCredited": credited,
        "retentionAmount": held,
        "remainingDebt": remaining,
    }


def _contract_retention(cur, company, project, contract_id):
    if not _installed(cur, "project_contract_terms"):
        return Decimal("0.00"), Decimal("0.00")
    cur.execute("""SELECT payment_terms_json FROM project_contract_terms
                   WHERE company_id=%s AND project_id=%s AND document_id=%s
                   ORDER BY id DESC LIMIT 1""", (company, project, contract_id))
    found = cur.fetchone()
    terms = {}
    if found:
        raw = found["payment_terms_json"] if isinstance(found, dict) else found[0]
        terms = raw if isinstance(raw, dict) else {}
    held = Decimal("0.00")
    released = Decimal("0.00")
    # Only a confirmed retention changes the payable remainder. A printed
    # template percent is not a primary record.
    if terms.get("retentionConfirmed") is True:
        held = money(terms.get("retentionAmount") or terms.get("retentionOutstanding") or 0)
        released = money(terms.get("retentionReleased") or 0)
    outstanding = held - released
    if outstanding < 0:
        outstanding = Decimal("0.00")
    return outstanding, released


def _snapshot(doc):
    snap = doc.get("party_snapshot_json") or {}
    return snap if isinstance(snap, dict) else {}


def _confirmed_ks3(doc):
    snap = _snapshot(doc)
    signer = snap.get("frozenBy") or {}
    included = snap.get("includedKs2")
    return (
        doc.get("doc_type") == "Акт КС-3"
        and doc.get("side") == "customer"
        and doc.get("sign_status") == "Подписан"
        and snap.get("documentKind") == "customerWorkAct"
        and snap.get("bothSignaturesVerified") is True
        and signer.get("role") == "директор"
        and isinstance(included, list) and included
        and doc.get("party_snapshot_hash")
    )


def _ks3_matches_ks2(doc):
    included = _snapshot(doc).get("includedKs2") or []
    try:
        total = sum((checked_amount(item.get("amount")) for item in included), Decimal("0.00"))
        return total == money(doc.get("amount"))
    except HTTPException:
        return False


def _customer_cash(cur, company, project_name):
    excluded = []
    for table in ("supplier_payment_operations", "tool_deduction_events"):
        if _installed(cur, table):
            excluded.append(
                f" AND NOT EXISTS (SELECT 1 FROM {table} op WHERE op.company_id=p.company_id"
                f" AND op.project_payment_id=p.id)")
    cur.execute("""SELECT p.id,p.amount,p.note FROM project_payments p
                   WHERE p.company_id=%s AND p.project_name=%s
                     AND p.company_scope_verified=TRUE""" + "".join(excluded),
                (company, project_name))
    prepared = []
    reversed_ids = set()
    for row in cur.fetchall():
        item = row if isinstance(row, dict) else {"id": row[0], "amount": row[1], "note": row[2]}
        prepared.append(item)
        note = str(item.get("note") or "")
        if note.startswith("Сторно платежа #"):
            try:
                reversed_ids.add(int(note.split("#", 1)[1].split(":", 1)[0]))
            except ValueError:
                pass
    incoming = Decimal("0.00")
    for item in prepared:
        amount = money(item.get("amount"))
        if item["id"] in reversed_ids or payout_label(item.get("note")):
            continue
        if amount > 0:
            incoming += amount
    return incoming


def _project_payment_totals(cur, company, project):
    linked = Decimal("0.00")
    if payments_installed(cur):
        cur.execute("""SELECT COALESCE(SUM(pp.amount),0) AS paid
                       FROM customer_act_payments k
                       JOIN project_payments pp ON pp.company_id=k.company_id AND pp.id=k.payment_id
                       WHERE k.company_id=%s AND k.project_id=%s""", (company, project))
        linked = money(_scalar(cur.fetchone(), "paid"))
    credited = Decimal("0.00")
    if advances_installed(cur):
        cur.execute("""SELECT COALESCE(SUM(amount),0) AS applied FROM customer_advance_entries
                       WHERE company_id=%s AND project_id=%s""", (company, project))
        credited = money(_scalar(cur.fetchone(), "applied"))
    return linked, credited


def _document_row(row):
    if isinstance(row, dict):
        return row
    return {
        "id": row[0], "doc_type": row[1], "side": row[2], "number": row[3], "amount": row[4],
        "sign_status": row[5], "basis_contract_document_id": row[6],
        "party_snapshot_json": row[7], "party_snapshot_hash": row[8], "contract_version": row[9],
        "revises_document_id": row[10] if len(row) > 10 else None,
    }


def _resolve_group(basis_id, latest, agreement_parent, current_contracts):
    if not basis_id:
        return None
    if basis_id in agreement_parent:
        parent = agreement_parent[basis_id]
        if parent:
            return latest.get(parent, parent)
        if len(current_contracts) == 1:
            return current_contracts[0]["id"]
        return basis_id
    return latest.get(basis_id, basis_id)


def _statement_group(doc, latest, agreement_parent, current_contracts, group_ids):
    column = _positive(doc.get("basis_contract_document_id"))
    snapshot = _positive((_snapshot(doc).get("contractBasis") or {}).get("documentId"))
    column_group = _resolve_group(column, latest, agreement_parent, current_contracts)
    snapshot_group = _resolve_group(snapshot, latest, agreement_parent, current_contracts)
    if column and snapshot and column_group != snapshot_group:
        return None, "Основание КС-3 расходится со снимком договора"
    group = column_group or snapshot_group
    if not group or group not in group_ids:
        return None, "КС-3 не привязана к подписанному договору объекта"
    return group, None


def _latest_revision(contracts):
    children = {}
    by_id = {doc["id"]: doc for doc in contracts}
    for doc in contracts:
        parent = doc.get("revises_document_id")
        if parent:
            children.setdefault(parent, []).append(doc["id"])
    latest = {}
    for doc in contracts:
        current = doc["id"]
        seen = set()
        while children.get(current) and current not in seen:
            seen.add(current)
            current = max(children[current], key=lambda item: (
                by_id[item].get("contract_version") or 1, item))
        latest[doc["id"]] = current
    return latest


def load_project_settlement(cur, company, project_id):
    cur.execute("""SELECT id,company_id,name,client_id FROM projects
                   WHERE id=%s AND company_id=%s""", (project_id, company))
    project = cur.fetchone()
    if not project:
        raise HTTPException(404, "Объект не найден")
    if not isinstance(project, dict):
        project = {"id": project[0], "company_id": project[1], "name": project[2], "client_id": project[3]}
    cur.execute("""SELECT id,doc_type,side,number,amount,sign_status,basis_contract_document_id,
                          party_snapshot_json,party_snapshot_hash,contract_version,revises_document_id
                   FROM project_documents
                   WHERE company_id=%s AND project_id=%s AND side='customer'
                   ORDER BY id""", (company, project_id))
    documents = [_document_row(row) for row in cur.fetchall()]
    signed_bases = [doc for doc in documents if is_customer_contract(doc.get("side"), doc.get("doc_type"))
                    and doc.get("sign_status") == "Подписан"]
    contracts = [doc for doc in signed_bases
                 if "соглаш" not in str(doc.get("doc_type") or "").casefold()]
    agreements = [doc for doc in signed_bases
                  if "соглаш" in str(doc.get("doc_type") or "").casefold()]
    latest = _latest_revision(contracts)
    current_contracts = [doc for doc in contracts if latest.get(doc["id"]) == doc["id"]]
    agreement_parent = {doc["id"]: doc.get("basis_contract_document_id") for doc in agreements}
    statements = [doc for doc in documents if doc.get("doc_type") == "Акт КС-3"]
    cash = _customer_cash(cur, company, project["name"])
    linked_paid, credited_total = _project_payment_totals(cur, company, project_id)
    unlinked = cash - linked_paid - credited_total
    issues = []
    contract_rows = []
    independent_accepted = Decimal("0.00")
    independent_paid = Decimal("0.00")
    independent_credited = Decimal("0.00")
    independent_retention = Decimal("0.00")
    ks3_ready = _installed(cur, "customer_ks3_items")
    groups = list(current_contracts)
    for agreement in agreements:
        parent = agreement.get("basis_contract_document_id")
        if (parent and latest.get(parent)) or (not parent and len(current_contracts) == 1):
            continue
        if any(agreement["id"] in (
                doc.get("basis_contract_document_id"),
                (_snapshot(doc).get("contractBasis") or {}).get("documentId"))
               for doc in statements):
            groups.append(agreement)
    group_ids = {doc["id"] for doc in groups}
    assigned = {group_id: [] for group_id in group_ids}
    for doc in statements:
        group, issue = _statement_group(doc, latest, agreement_parent, current_contracts, group_ids)
        if issue:
            issues.append(issue)
            continue
        assigned[group].append(doc)
    for contract in groups:
        chain = {doc["id"] for doc in contracts if latest.get(doc["id"]) == contract["id"]}
        chain.add(contract["id"])
        extras = [item for item in agreements
                  if item.get("basis_contract_document_id") in chain
                  or (len(current_contracts) == 1 and not item.get("basis_contract_document_id")
                      and contract in current_contracts)]
        contract_amount = money(contract.get("amount"))
        if contract in current_contracts:
            for extra in extras:
                contract_amount += money(extra.get("amount"))
        retention, released = _contract_retention(cur, company, project_id, contract["id"])
        accepted = Decimal("0.00")
        paid = Decimal("0.00")
        credited = Decimal("0.00")
        statement_rows = []
        for doc in assigned[contract["id"]]:
            confirmed = _confirmed_ks3(doc)
            reviewed = False
            if confirmed and ks3_ready:
                cur.execute("""SELECT 1 FROM customer_ks3_items
                               WHERE company_id=%s AND project_id=%s AND ks3_id=%s LIMIT 1""",
                            (company, project_id, doc["id"]))
                reviewed = bool(cur.fetchone())
            amount = money(doc.get("amount"))
            snap_amount = None
            snap_doc = _snapshot(doc).get("document") or {}
            if snap_doc:
                try:
                    snap_amount = money(snap_doc.get("amount"))
                except HTTPException:
                    snap_amount = None
            balance = statement_balance(cur, company, project_id, doc["id"], amount, 0)
            row_issues = []
            if doc.get("sign_status") == "Подписан" and (not confirmed or not reviewed):
                row_issues.append("КС-3 требует подтверждения директора и состава КС-2")
            if snap_amount is not None and snap_amount != amount:
                row_issues.append("Сумма КС-3 расходится с зафиксированным снимком")
            if confirmed and not _ks3_matches_ks2(doc):
                row_issues.append("Сумма КС-3 не совпадает с включёнными КС-2")
            if balance["remainingDebt"] < 0:
                row_issues.append("Остаток по КС-3 отрицательный")
            usable = bool(confirmed and reviewed and not row_issues)
            if usable:
                accepted += amount
                paid += balance["paidAmount"]
                credited += balance["advanceCredited"]
            statement_rows.append({
                "documentId": doc["id"],
                "number": doc.get("number") or "",
                "amount": text_money(amount),
                "paidAmount": text_money(balance["paidAmount"]),
                "advanceCredited": text_money(balance["advanceCredited"]),
                "remainingDebt": text_money(balance["remainingDebt"] if usable else amount),
                "confirmed": usable,
                "issues": row_issues,
            })
            issues.extend(row_issues)
        remaining = accepted - paid - credited - retention
        independent_accepted += accepted
        independent_paid += paid
        independent_credited += credited
        independent_retention += retention
        contract_rows.append({
            "contractId": contract["id"],
            "number": contract.get("number") or "",
            "version": contract.get("contract_version") or 1,
            "contractAmount": text_money(contract_amount),
            "acceptedAmount": text_money(accepted),
            "paidAmount": text_money(paid),
            "advanceCredited": text_money(credited),
            "retentionAmount": text_money(retention),
            "retentionReleased": text_money(released),
            "remainingDebt": text_money(remaining),
            "unclosedByActs": text_money(contract_amount - accepted if contract_amount >= accepted else 0),
            "statements": statement_rows,
        })
    remaining_total = independent_accepted - independent_paid - independent_credited - independent_retention
    recomputed = independent_accepted - linked_paid - credited_total - independent_retention
    reconciled = remaining_total == recomputed and unlinked == cash - linked_paid - credited_total
    if remaining_total != recomputed:
        issues.append("Итог расчёта не совпал с независимым пересчётом первичных записей")
        reconciled = False
    if any(money(row["remainingDebt"]) < 0 for row in contract_rows):
        issues.append("Остаток долга отрицательный")
        reconciled = False
    unique_issues = []
    for item in issues:
        if item not in unique_issues:
            unique_issues.append(item)
    return {
        "companyId": company,
        "projectId": project_id,
        "projectName": project["name"],
        "contractAmount": text_money(sum((money(row["contractAmount"]) for row in contract_rows), Decimal("0.00"))),
        "acceptedAmount": text_money(independent_accepted),
        "paidAmount": text_money(independent_paid),
        "advanceCredited": text_money(independent_credited),
        "retentionAmount": text_money(independent_retention),
        "cashReceived": text_money(cash),
        "unlinkedAmount": text_money(unlinked),
        "remainingDebt": text_money(remaining_total),
        "reconciled": reconciled and not unique_issues,
        "issues": unique_issues,
        "contracts": contract_rows,
        "independent": {
            "acceptedAmount": text_money(independent_accepted),
            "paidAmount": text_money(linked_paid),
            "advanceCredited": text_money(credited_total),
            "remainingDebt": text_money(recomputed),
        },
    }


def _positive(value):
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed > 0 else None


def register_customer_settlement(app, deps):
    get_db = deps["get_db"]
    get_current_user = deps["get_current_user"]
    resolve_work_company_context = deps["resolve_work_company_context"]
    effective_company_actors = deps["effective_company_actors"]
    visible_project_names = deps["visible_project_names"]

    @app.get("/projects/{id}/customer-settlement")
    def customer_settlement(
        id: int,
        x_company_id: str | None = Header(default=None, alias="X-Company-Id"),
        x_company_mode: str | None = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            cur.execute("SELECT id,company_id,name,client_id FROM projects WHERE id=%s", (id,))
            project = cur.fetchone()
            if not project:
                raise HTTPException(404, "Объект не найден")
            company = int(project["company_id"])
            if x_company_id not in (None, "") and str(x_company_id) != str(company):
                raise HTTPException(403, "Объект принадлежит другой компании")
            context = resolve_work_company_context(
                cur, current_user, company, "read",
                x_company_id=x_company_id or str(company),
                x_company_mode=x_company_mode or "company",
            )
            actors = effective_company_actors(current_user, context)
            allowed = None
            for actor in actors:
                actor_company = _positive(actor.get("companyId") or actor.get("company_id"))
                if actor_company != company:
                    continue
                role = actor.get("role")
                if role in FINANCE_ROLES:
                    allowed = actor
                    break
                if role in CUSTOMER_ROLES:
                    where, params = project_visibility([actor], CUSTOMER_ROLES, visible_project_names)
                    cur.execute("SELECT p.id FROM projects p WHERE p.id=%s AND " + where, (id, *params))
                    if not cur.fetchone():
                        continue
                    client_id = _positive(actor.get("client_id") or actor.get("clientId")
                                          or current_user.get("client_id") or current_user.get("clientId"))
                    if client_id and project.get("client_id") and client_id != int(project["client_id"]):
                        continue
                    allowed = actor
                    break
            if not allowed:
                raise HTTPException(403, "Окончательный расчёт доступен руководителю, бухгалтеру или заказчику объекта")
            payload = load_project_settlement(cur, company, id)
            if allowed.get("role") == "заказчик":
                payload = {key: payload[key] for key in payload if key != "independent"}
            return payload
        finally:
            cur.close()
            conn.close()
