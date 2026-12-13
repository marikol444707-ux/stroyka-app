"""Shared request validation and safe failure reports."""
import logging
import math

from fastapi import HTTPException


def number(value, label="Значение", *, minimum=None, positive=False):
    try:
        if isinstance(value, bool):
            raise ValueError()
        result = float(value)
        if not math.isfinite(result) or (positive and result <= 0) or (minimum is not None and result < minimum):
            raise ValueError()
    except (ValueError, TypeError, OverflowError):
        rule = "положительное число" if positive else "неотрицательное число" if minimum == 0 else "число"
        raise HTTPException(400, f"{label} — укажите {rule}") from None
    return result


def internal_error(error):
    logging.getLogger(__name__).error("Operation failed", exc_info=error)
    return "Не удалось выполнить действие, попробуйте ещё раз"
