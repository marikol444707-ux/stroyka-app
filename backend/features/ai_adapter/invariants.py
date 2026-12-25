"""Deterministic money and freshness checks for the AI adapter.

The model never calculates these values. Repeated reserve or payment rows
are counted once. A changed decision makes the previous conclusion stale.
"""
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP


class AdapterInvariantError(ValueError):
    pass


def money(value):
    try:
        result = Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except (InvalidOperation, ValueError, TypeError) as error:
        raise AdapterInvariantError("invalid money amount") from error
    if not result.is_finite():
        raise AdapterInvariantError("invalid money amount")
    return result


def _unique_by_id(rows, *, id_key="id", amount_key="amount"):
    unique = {}
    duplicates = []
    contradictions = []
    for row in rows or []:
        if not isinstance(row, dict):
            raise AdapterInvariantError("row must be an object")
        key = row.get(id_key)
        if key in (None, ""):
            raise AdapterInvariantError("row id is required")
        amount = money(row.get(amount_key, 0))
        if key in unique:
            duplicates.append(key)
            if unique[key] != amount:
                contradictions.append(key)
            continue
        unique[key] = amount
    return unique, duplicates, contradictions


def unique_reserves(reserves):
    """Count each reserve once. Same id with a different amount is a contradiction."""
    unique, duplicates, contradictions = _unique_by_id(reserves)
    total = sum(unique.values(), Decimal("0.00"))
    return {
        "total": total,
        "ids": tuple(unique),
        "duplicateIds": tuple(duplicates),
        "contradictoryIds": tuple(contradictions),
        "countedOnce": not contradictions,
    }


def signed_payment_amount(row):
    """Keep cash direction: payment +, refund -, reversal follows the original kind."""
    amount = money(row.get("amount", 0))
    kind = str(row.get("kind") or "payment").strip()
    original_kind = str(row.get("original_kind") or row.get("originalKind") or "").strip() or None
    if kind == "credit" or row.get("cash") is False:
        return Decimal("0.00")
    if amount < 0:
        return amount
    if kind == "refund" or (kind == "reversal" and original_kind == "payment"):
        return -amount
    if kind == "reversal" and original_kind == "refund":
        return amount
    if kind == "reversal" and original_kind == "credit":
        return Decimal("0.00")
    if kind == "reversal" and not original_kind:
        raise AdapterInvariantError("reversal original kind is required")
    return amount


def unique_payments(payments):
    unique, duplicates, contradictions = _unique_by_id(payments)
    posted_ids = []
    signed = {}
    seen = set()
    rows_by_id = {}
    for row in payments or []:
        key = row.get("id")
        if key not in rows_by_id:
            rows_by_id[key] = row
    for row in payments or []:
        key = row.get("id")
        if key in seen or key not in unique:
            continue
        seen.add(key)
        if row.get("posted") is False:
            continue
        kind = str(row.get("kind") or "payment").strip()
        if kind == "credit" or row.get("cash") is False:
            continue
        posted_ids.append(key)
        signed[key] = signed_payment_amount(row)
    paid = sum((signed[key] for key in posted_ids), Decimal("0.00"))
    return {
        "paid": paid,
        "ids": tuple(unique),
        "duplicateIds": tuple(duplicates),
        "contradictoryIds": tuple(contradictions),
    }


def obligation_balance(obligation, payments, reserves=None):
    """Obligation 1000 and payment 400 leave remainder 600; paid + remainder = 1000.

    Reserves reduce free remainder but stay inside the same obligation total:
    paid + reserved + free = obligation. Each reserve id is applied once.
    """
    obligation_amount = money(obligation)
    payment_info = unique_payments(payments)
    reserve_info = unique_reserves(reserves or [])
    paid = payment_info["paid"]
    reserved = reserve_info["total"]
    remainder = obligation_amount - paid
    free = remainder - reserved
    balanced = paid + remainder == obligation_amount
    reserve_balanced = paid + reserved + free == obligation_amount
    return {
        "obligation": obligation_amount,
        "paid": paid,
        "remainder": remainder,
        "reserved": reserved,
        "free": free,
        "balanced": balanced and reserve_balanced,
        "paymentDuplicateIds": payment_info["duplicateIds"],
        "paymentContradictoryIds": payment_info["contradictoryIds"],
        "reserveDuplicateIds": reserve_info["duplicateIds"],
        "reserveContradictoryIds": reserve_info["contradictoryIds"],
        "reserveCountedOnce": reserve_info["countedOnce"],
    }


def conclusion_is_current(previous_conclusion, current_decision_version):
    if not previous_conclusion:
        return True
    previous_version = None
    if isinstance(previous_conclusion, dict):
        previous_version = previous_conclusion.get("decisionVersion") or previous_conclusion.get(
            "decision_version"
        )
    if previous_version in (None, "") or current_decision_version in (None, ""):
        return False
    return str(previous_version) == str(current_decision_version)
