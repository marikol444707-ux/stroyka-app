"""Classify the 14 adapter source groups.

A stored row does not confirm that a source is ready. Each group records
company, project, version, as-of date, allowed role and source. Empty lists
need an explicit confirmation; a missing group is incomplete; unconfirmed
sources require reconciliation.
"""
from decimal import Decimal
from types import MappingProxyType

from .invariants import (
    AdapterInvariantError,
    conclusion_is_current,
    money,
    obligation_balance,
)


DATASET_STATUSES = (
    "complete",
    "incomplete",
    "confirmed_empty",
    "contradictory",
    "stale",
    "reconciliation_required",
)

STATUS_LABELS = MappingProxyType({
    "complete": "Полный набор",
    "incomplete": "Неполный набор",
    "confirmed_empty": "Подтверждённо пустой список",
    "contradictory": "Противоречивый набор",
    "stale": "Устаревший набор",
    "reconciliation_required": "Требуется сверка",
    "restricted": "Недоступно для роли",
})

SOURCE_GROUPS = (
    "projects",
    "supply_requests",
    "estimates",
    "audit_log",
    "project_documents",
    "project_contract_terms",
    "supplier_offers",
    "supply_deliveries",
    "supplier_invoices",
    "freight_receipts",
    "payments",
    "ai_tasks",
    "returns",
    "payment_corrections",
)

GROUP_CHECKS = MappingProxyType({
    "projects": ("object", "obligations", "remainder_date"),
    "supply_requests": ("version", "decision", "author", "authority"),
    "estimates": ("active_estimate", "needed_lines"),
    "audit_log": ("author", "basis", "decision_cancellation"),
    "project_documents": ("object", "contract_side"),
    "project_contract_terms": ("amount", "term", "revision", "document"),
    "supplier_offers": ("supplier", "item", "unit", "price", "selection"),
    "supply_deliveries": ("addressee", "line_receipt"),
    "supplier_invoices": ("request", "amount", "corrections", "unlinked_invoices"),
    "freight_receipts": ("cost_or_absence_confirmation",),
    "payments": ("posting", "allocation", "date"),
    "ai_tasks": ("executor_id", "request_link"),
    "returns": ("batch", "order", "quantity", "status", "date"),
    "payment_corrections": ("original_payment", "cancel_amount", "basis"),
})

REQUIRED_RECORD_FIELDS = MappingProxyType({
    "projects": ("id", "name", "obligations", "remainder_date"),
    "supply_requests": ("id", "version", "decision", "author", "authority"),
    "estimates": ("id", "version", "status", "lines"),
    "audit_log": ("id", "author", "basis"),
    "project_documents": ("id", "project_id", "side"),
    "project_contract_terms": ("id", "amount", "term", "revision", "document_id"),
    "supplier_offers": ("id", "supplier_id", "item", "unit", "price", "selected"),
    "supply_deliveries": ("id", "addressee", "lines"),
    "supplier_invoices": ("id", "amount"),
    "freight_receipts": ("id", "confirmation"),
    "payments": ("id", "posted", "allocated", "date", "amount"),
    "ai_tasks": ("id", "executor_id", "request_id"),
    "returns": ("id", "batch", "order_id", "quantity", "status", "date"),
    "payment_corrections": ("id", "original_payment_id", "cancel_amount", "basis"),
})

METADATA_FIELDS = (
    "company_id",
    "project_id",
    "version",
    "as_of",
    "allowed_role",
    "source",
)

LEADERSHIP_ROLES = frozenset({"директор", "зам_директора"})
FINANCE_ROLES = frozenset({"директор", "зам_директора", "бухгалтер"})
SUPPLY_ROLES = frozenset({
    "директор", "зам_директора", "снабженец", "кладовщик", "прораб", "бухгалтер",
})
ESTIMATE_ROLES = frozenset({
    "директор", "зам_директора", "сметчик", "прораб", "главный_инженер", "бухгалтер",
})
PROJECT_ROLES = frozenset({
    "директор", "зам_директора", "бухгалтер", "снабженец", "сметчик", "прораб",
    "главный_инженер", "кладовщик", "мастер", "бригадир",
})

GROUP_ROLES = MappingProxyType({
    "projects": PROJECT_ROLES,
    "supply_requests": SUPPLY_ROLES | frozenset({"мастер", "бригадир"}),
    "estimates": ESTIMATE_ROLES,
    "audit_log": LEADERSHIP_ROLES | frozenset({"бухгалтер"}),
    "project_documents": PROJECT_ROLES | frozenset({"технадзор"}),
    "project_contract_terms": FINANCE_ROLES | frozenset({"сметчик", "главный_инженер"}),
    "supplier_offers": SUPPLY_ROLES,
    "supply_deliveries": SUPPLY_ROLES | frozenset({"мастер"}),
    "supplier_invoices": FINANCE_ROLES | frozenset({"снабженец"}),
    "freight_receipts": FINANCE_ROLES | frozenset({"снабженец"}),
    "payments": FINANCE_ROLES,
    "ai_tasks": LEADERSHIP_ROLES | frozenset({"снабженец", "прораб"}),
    "returns": SUPPLY_ROLES,
    "payment_corrections": FINANCE_ROLES,
})

STATUS_PRIORITY = (
    "contradictory",
    "stale",
    "incomplete",
    "reconciliation_required",
    "confirmed_empty",
    "complete",
)


class AdapterContractError(ValueError):
    pass


def _positive_int(value):
    if isinstance(value, bool):
        return None
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None
    return number if number > 0 else None


def _text(value):
    if value is None:
        return ""
    return str(value).strip()


def _group_payload(raw):
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise AdapterContractError("source group must be an object")
    return raw


def role_may_read(group, role):
    allowed = GROUP_ROLES.get(group) or frozenset()
    return _text(role) in allowed


def _missing_fields(group, record):
    missing = []
    for field in REQUIRED_RECORD_FIELDS[group]:
        value = record.get(field)
        if field == "lines":
            if not isinstance(value, list) or not value:
                missing.append(field)
            continue
        if field in {"selected", "posted", "allocated"}:
            if not isinstance(value, bool):
                missing.append(field)
            continue
        if value in (None, ""):
            missing.append(field)
    if group == "supplier_invoices":
        linked = record.get("request_id") not in (None, "")
        unlinked = record.get("unlinked") is True
        if not linked and not unlinked:
            missing.append("request")
        if record.get("corrections") is None:
            missing.append("corrections")
    if group == "freight_receipts":
        confirmation = _text(record.get("confirmation"))
        if confirmation not in {"cost", "no_delivery"}:
            missing.append("confirmation")
        if confirmation == "cost" and record.get("amount") in (None, ""):
            missing.append("amount")
    if group == "audit_log" and record.get("cancelled") is True and not _text(record.get("cancellation_basis")):
        missing.append("decision_cancellation")
    if group == "estimates" and _text(record.get("status")) not in {"Активная", "active"}:
        missing.append("active_estimate")
    return missing


def _record_company_ids(records):
    found = set()
    for record in records:
        company_id = _positive_int(record.get("company_id"))
        if company_id:
            found.add(company_id)
    return found


def _contradictions(group, records, extras):
    issues = []
    if group == "projects":
        for record in records:
            try:
                obligations = money(record.get("obligations"))
                paid = money(record.get("paid", 0))
                remainder = record.get("remainder")
                if remainder not in (None, ""):
                    remainder_amount = money(remainder)
                    if paid + remainder_amount != obligations:
                        issues.append("project remainder does not match obligations and payments")
            except AdapterInvariantError:
                issues.append("project money values are invalid")
    if group == "supplier_offers":
        selected = [record for record in records if record.get("selected") is True]
        if len(selected) > 1:
            issues.append("more than one supplier offer is selected")
    if group == "supply_deliveries":
        for record in records:
            lines = record.get("lines") or []
            if not isinstance(lines, list):
                issues.append("delivery lines must be a list")
                continue
            for line in lines:
                if not isinstance(line, dict):
                    issues.append("delivery line must be an object")
                    continue
                received = line.get("received_quantity")
                planned = line.get("planned_quantity")
                if received not in (None, "") and planned not in (None, ""):
                    try:
                        if money(received) > money(planned) and line.get("allow_overage") is not True:
                            issues.append("received quantity exceeds planned quantity")
                    except AdapterInvariantError:
                        issues.append("delivery quantities are invalid")
    if group == "supplier_invoices":
        linked_ids = set()
        for record in records:
            request_id = record.get("request_id")
            if record.get("unlinked") is True and request_id not in (None, ""):
                issues.append("invoice is marked unlinked and linked at the same time")
            if request_id not in (None, ""):
                linked_ids.add(request_id)
            corrections = record.get("corrections") or []
            if corrections and not isinstance(corrections, list):
                issues.append("invoice corrections must be a list")
                continue
            try:
                amount = money(record.get("amount"))
                correction_total = sum(
                    (money(item.get("amount", 0)) for item in corrections if isinstance(item, dict)),
                    Decimal("0.00"),
                )
                stated = record.get("amount_after_corrections")
                if stated not in (None, "") and money(stated) != amount + correction_total:
                    issues.append("invoice amount does not match corrections")
            except AdapterInvariantError:
                issues.append("invoice money values are invalid")
        known_requests = extras.get("request_ids")
        if known_requests is not None:
            for request_id in linked_ids:
                if request_id not in known_requests:
                    issues.append("invoice is linked to a missing request")
    if group == "payments":
        for record in records:
            if record.get("posted") is True and record.get("allocated") is False:
                issues.append("posted payment is not allocated")
            if record.get("posted") is False and record.get("allocated") is True:
                issues.append("unposted payment is marked allocated")
    if group == "payment_corrections":
        payment_ids = extras.get("payment_ids")
        for record in records:
            original = record.get("original_payment_id")
            if payment_ids is not None and original not in payment_ids:
                issues.append("payment correction refers to a missing payment")
            try:
                if money(record.get("cancel_amount")) <= 0:
                    issues.append("payment correction amount must be positive")
            except AdapterInvariantError:
                issues.append("payment correction amount is invalid")
    if group == "freight_receipts":
        confirmations = {_text(record.get("confirmation")) for record in records}
        if "cost" in confirmations and "no_delivery" in confirmations:
            issues.append("freight cost and absence of delivery cannot both be confirmed")
    if group == "returns":
        for record in records:
            try:
                if money(record.get("quantity")) <= 0:
                    issues.append("return quantity must be positive")
            except AdapterInvariantError:
                issues.append("return quantity is invalid")
    return issues


def _classify_group(name, raw, *, company_id, project_id, role, expected_version):
    payload = _group_payload(raw)
    metadata = {
        "company_id": company_id,
        "project_id": project_id,
        "version": None,
        "as_of": None,
        "allowed_role": role,
        "source": name,
    }
    if payload is None or payload.get("present") is False:
        return {
            "group": name,
            "status": "incomplete",
            "statusLabel": STATUS_LABELS["incomplete"],
            "checks": list(GROUP_CHECKS[name]),
            "metadata": metadata,
            "records": [],
            "unlinked": [],
            "issues": ["required source group is missing"],
            "rowPresenceConfirmsReadiness": False,
        }

    for field in METADATA_FIELDS:
        if field in payload and payload.get(field) not in (None, ""):
            metadata[field] = payload.get(field)
    metadata["company_id"] = _positive_int(metadata.get("company_id")) or company_id
    metadata["project_id"] = _positive_int(metadata.get("project_id")) or project_id
    metadata["source"] = _text(metadata.get("source")) or name
    metadata["allowed_role"] = _text(metadata.get("allowed_role")) or role

    records = payload.get("records")
    if records is None:
        records = []
    if not isinstance(records, list):
        raise AdapterContractError(name + " records must be a list")
    unlinked = payload.get("unlinked") or []
    if unlinked and not isinstance(unlinked, list):
        raise AdapterContractError(name + " unlinked must be a list")

    issues = []
    group_company = _positive_int(payload.get("company_id"))
    if group_company and group_company != company_id:
        issues.append("source group belongs to another company")
    foreign_companies = _record_company_ids(records) - {company_id}
    if foreign_companies:
        issues.append("source records include another company")
        records = [
            record for record in records
            if _positive_int(record.get("company_id")) in (None, company_id)
        ]

    missing_metadata = [field for field in METADATA_FIELDS if metadata.get(field) in (None, "")]
    confirmed_empty = payload.get("confirmed_empty") is True
    confirmed = payload.get("confirmed") is True
    version = _text(metadata.get("version"))

    if issues:
        status = "contradictory"
    elif expected_version and version and version != str(expected_version):
        status = "stale"
        issues.append("source version is outdated")
    elif payload.get("stale") is True:
        status = "stale"
        issues.append("source is marked stale")
    elif missing_metadata:
        status = "reconciliation_required"
        issues.append("source metadata is incomplete")
    elif confirmed_empty:
        if records:
            status = "contradictory"
            issues.append("confirmed empty list still contains rows")
        elif not confirmed:
            status = "reconciliation_required"
            issues.append("empty list is not confirmed")
        else:
            status = "confirmed_empty"
    elif not records and not (name == "supplier_invoices" and unlinked):
        status = "reconciliation_required"
        issues.append("empty list is not confirmed")
    elif not confirmed:
        status = "reconciliation_required"
        issues.append("row presence does not confirm source readiness")
    else:
        field_issues = []
        checked = list(records)
        if name == "supplier_invoices":
            checked.extend(unlinked)
        for record in checked:
            if not isinstance(record, dict):
                field_issues.append("record must be an object")
                continue
            missing = _missing_fields(name, record)
            if missing:
                field_issues.append("required fields missing: " + ", ".join(missing))
        if field_issues:
            status = "reconciliation_required"
            issues.extend(field_issues)
        else:
            status = "complete"

    return {
        "group": name,
        "status": status,
        "statusLabel": STATUS_LABELS[status],
        "checks": list(GROUP_CHECKS[name]),
        "metadata": metadata,
        "records": records if status != "incomplete" else [],
        "unlinked": unlinked if name == "supplier_invoices" else [],
        "issues": issues,
        "rowPresenceConfirmsReadiness": False,
        "confirmed": confirmed,
        "confirmedEmpty": confirmed_empty,
    }


def _overall_status(group_results, extra_status=None):
    statuses = [item["status"] for item in group_results]
    if extra_status:
        statuses.append(extra_status)
    for status in STATUS_PRIORITY:
        if status == "confirmed_empty":
            visible = [item for item in group_results if item["status"] != "restricted"]
            if visible and all(item["status"] == "confirmed_empty" for item in visible) and extra_status in (None, "confirmed_empty"):
                return "confirmed_empty"
            continue
        if status == "complete":
            if statuses and all(item in {"complete", "confirmed_empty", "restricted"} for item in statuses):
                return "complete"
            continue
        if status in statuses:
            return status
    return "incomplete"


def classify_dataset(snapshot, *, company_id, project_id, role):
    """Return a role-filtered classification of the 14 source groups."""
    company_id = _positive_int(company_id)
    project_id = _positive_int(project_id)
    role = _text(role)
    if not company_id:
        raise AdapterContractError("company_id is required")
    if not project_id:
        raise AdapterContractError("project_id is required")
    if not role:
        raise AdapterContractError("role is required")
    if not isinstance(snapshot, dict):
        raise AdapterContractError("snapshot must be an object")

    snapshot_company = _positive_int(snapshot.get("company_id"))
    if snapshot_company and snapshot_company != company_id:
        raise AdapterContractError("snapshot company_id does not match the authorized company")
    snapshot_project = _positive_int(snapshot.get("project_id"))
    if snapshot_project and snapshot_project != project_id:
        raise AdapterContractError("snapshot project_id does not match the requested project")

    groups_in = snapshot.get("groups")
    if groups_in is None:
        groups_in = {}
    if not isinstance(groups_in, dict):
        raise AdapterContractError("groups must be an object")

    expected_versions = snapshot.get("current_versions") or {}
    classified = []
    visible = []
    restricted = []
    request_ids = set()
    payment_ids = set()

    supply = groups_in.get("supply_requests") or {}
    if isinstance(supply, dict):
        for record in supply.get("records") or []:
            if isinstance(record, dict) and record.get("id") not in (None, ""):
                request_ids.add(record.get("id"))
    payments_group = groups_in.get("payments") or {}
    if isinstance(payments_group, dict):
        for record in payments_group.get("records") or []:
            if isinstance(record, dict) and record.get("id") not in (None, ""):
                payment_ids.add(record.get("id"))

    extras = {"request_ids": request_ids or None, "payment_ids": payment_ids or None}

    for name in SOURCE_GROUPS:
        if not role_may_read(name, role):
            restricted.append(name)
            classified.append({
                "group": name,
                "status": "restricted",
                "statusLabel": STATUS_LABELS["restricted"],
                "checks": list(GROUP_CHECKS[name]),
                "metadata": {
                    "company_id": company_id,
                    "project_id": project_id,
                    "version": None,
                    "as_of": None,
                    "allowed_role": role,
                    "source": name,
                },
                "records": [],
                "unlinked": [],
                "issues": ["role cannot read this source group"],
                "rowPresenceConfirmsReadiness": False,
            })
            continue
        result = _classify_group(
            name,
            groups_in.get(name),
            company_id=company_id,
            project_id=project_id,
            role=role,
            expected_version=expected_versions.get(name),
        )
        if result["status"] in {"complete", "confirmed_empty"}:
            checked_records = list(result["records"])
            if name == "supplier_invoices":
                checked_records.extend(result.get("unlinked") or [])
            contradictions = _contradictions(name, checked_records, extras)
            if contradictions:
                result["status"] = "contradictory"
                result["statusLabel"] = STATUS_LABELS["contradictory"]
                result["issues"] = list(result["issues"]) + contradictions
        classified.append(result)
        visible.append(result)

    extra_status = None
    extra_issues = []
    ledger = snapshot.get("ledger") or {}
    balance = None
    if ledger and role_may_read("payments", role):
        try:
            payments = ledger.get("payments") or []
            reserves = ledger.get("reserves") or []
            if ledger.get("obligationConfirmed") is False or ledger.get("reservesConfirmed") is False:
                extra_status = extra_status or "reconciliation_required"
                extra_issues.append("obligation or reserve source is not confirmed")
            if ledger.get("obligation") not in (None, "") and ledger.get("obligationConfirmed") is not False:
                reserves_for_balance = reserves if ledger.get("reservesConfirmed") is not False else []
                balance = obligation_balance(ledger.get("obligation"), payments, reserves_for_balance)
                if not balance["balanced"]:
                    extra_status = "contradictory"
                    extra_issues.append("obligation, payments and remainder do not balance")
                if balance["paymentContradictoryIds"] or balance["reserveContradictoryIds"]:
                    extra_status = "contradictory"
                    extra_issues.append("repeated money rows disagree")
                if ledger.get("stated_remainder") not in (None, ""):
                    if money(ledger.get("stated_remainder")) != balance["remainder"]:
                        extra_status = "contradictory"
                        extra_issues.append("stated remainder does not match obligation minus payments")
        except AdapterInvariantError:
            extra_status = "contradictory"
            extra_issues.append("ledger money values are invalid")

    current_decision = snapshot.get("decision_version") or snapshot.get("decisionVersion")
    previous = snapshot.get("previous_conclusion") or snapshot.get("previousConclusion")
    current_conclusion = None
    if previous and not conclusion_is_current(previous, current_decision):
        extra_status = extra_status or "stale"
        extra_issues.append("decision change makes the previous conclusion stale")
        current_conclusion = {
            "decisionVersion": current_decision,
            "previousDecisionVersion": (
                previous.get("decisionVersion") or previous.get("decision_version")
                if isinstance(previous, dict) else None
            ),
            "current": False,
        }
    elif current_decision:
        current_conclusion = {
            "decisionVersion": current_decision,
            "current": True,
        }

    status = _overall_status(visible, extra_status)
    return {
        "companyId": company_id,
        "projectId": project_id,
        "role": role,
        "status": status,
        "statusLabel": STATUS_LABELS[status],
        "groups": classified,
        "visibleGroups": [item["group"] for item in visible],
        "restrictedGroups": restricted,
        "ledger": None if balance is None else {
            "obligation": str(balance["obligation"]),
            "paid": str(balance["paid"]),
            "remainder": str(balance["remainder"]),
            "reserved": str(balance["reserved"]),
            "free": str(balance["free"]),
            "balanced": balance["balanced"],
            "reserveCountedOnce": balance["reserveCountedOnce"],
            "reserveDuplicateIds": list(balance["reserveDuplicateIds"]),
            "paymentDuplicateIds": list(balance["paymentDuplicateIds"]),
        },
        "conclusion": current_conclusion,
        "issues": extra_issues,
        "rowPresenceConfirmsReadiness": False,
    }
