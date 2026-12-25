"""Director-only closing check for signed customer statements, by immutable IDs."""
from .act_payments import installed
from .settlement import load_project_settlement, money


def customer_statement_warnings(cur, company, project):
    if not installed(cur):
        return []
    settlement = load_project_settlement(cur, company, project)
    warnings = []
    unpaid = [row for contract in settlement["contracts"] for row in contract["statements"]
              if row["confirmed"] and money(row["remainingDebt"]) > 0]
    unverified = [row for contract in settlement["contracts"] for row in contract["statements"]
                  if not row["confirmed"] or row["issues"]]
    if unpaid:
        warnings.append({"code": "customerKs", "label": "Остаток по подтверждённым КС-3",
                         "count": len(unpaid), "amount": settlement["remainingDebt"]})
    if unverified or settlement["issues"]:
        warnings.append({"code": "customerKsReview", "label": "КС-3 требуют сверки",
                         "count": len(unverified) or len(settlement["issues"])})
    return warnings
