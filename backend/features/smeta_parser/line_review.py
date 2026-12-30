"""Reconcile simple quantity × rate tables, never indexed ЛСР resource rows."""
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP


def _rounded(quantity, price):
    return (Decimal(str(quantity)) * Decimal(str(price))).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def line_amount(quantity, price):
    try:
        return float(_rounded(quantity, price))
    except InvalidOperation:
        return None


def review_simple_lines(items):
    accepted = []
    problems = []
    for row in items:
        qty, rate, total = row["rawQuantity"], row["baseUnitPrice"], row["lineTotal"]
        adjustment = total is not None and total < 0
        if not qty or (qty < 0 and not adjustment):
            problems.append({"row": row["sourceRow"], "reason": "строка пропущена, проверьте количество"})
            continue
        if rate is not None and rate < 0 and not adjustment:
            problems.append({"row": row["sourceRow"], "reason": "строка пропущена, проверьте знак цены"})
            continue
        accepted.append(row)
        if adjustment:
            reason = "проверьте отрицательную корректировку"
        elif rate is None or total is None:
            reason = "цены не распознаны"
        else:
            try:
                expected = _rounded(qty, rate)
                actual = _rounded(1, total)
            except InvalidOperation:
                reason = "проверьте числовые значения"
            else:
                if expected == actual:
                    continue
                reason = f"количество × цена = {expected:.2f} ₽, в файле {actual:.2f} ₽".replace(".", ",")
        problems.append({"row": row["sourceRow"], "reason": reason})
    if not problems:
        return accepted, {}
    summary = ". ".join(f"Строка {p['row']} — {p['reason']}" for p in problems[:5])
    skipped = len(items) - len(accepted)
    if skipped:
        summary = f"Пропущено строк — {skipped}. " + summary
    return accepted, {"requiresReview": True, "lineIssues": problems,
                      "warning": f"Сверьте с оригиналом. Строк с замечаниями — {len(problems)}. {summary}."}
