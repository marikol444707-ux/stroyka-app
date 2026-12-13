"""Money projections for the additive migration and compatible legacy databases."""
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import re

from fastapi import HTTPException


def amount_column(relation, column):
    """SQL identifiers come solely from application code. Never interpolate request input."""
    if not all(re.fullmatch('[a-z_]+', name) for name in (relation, column)):
        raise ValueError("Invalid money column")
    # The table-row lookup also works before the additive migration and on
    # native NUMERIC columns. Never treat an unavailable amount as zero.
    return (f"COALESCE((to_jsonb({relation})->>'{column}_money')::numeric,"
            f"round({relation}.{column}::numeric,2))")


def cents(value):
    try:
        result = Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        if not result.is_finite() or abs(result) >= 10**12:
            raise ValueError
        return result
    except (ValueError, InvalidOperation):
        raise HTTPException(400, "Проверьте сумму в акте") from None
