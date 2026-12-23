"""Quantity shared by manual and journal-generated hidden work acts."""
import math

from fastapi import HTTPException


def require_act_quantity(value):
    # The journal uses float8, while the act stores NUMERIC(14,4). Allow
    # floating-point noise from subtraction but never round a volume to zero.
    quantity = float(value)
    if not math.isfinite(quantity) or abs(quantity) >= 10_000_000_000:
        raise HTTPException(422, 'Объём вне допустимого диапазона АОСР. Проверьте запись журнала.')
    stored = round(quantity, 4)
    if quantity != stored and (not stored or abs(quantity - stored) > max(1e-12, math.ulp(quantity))):
        raise HTTPException(422, 'АОСР допускает до четырёх знаков после запятой. Проверьте объём и единицу измерения в журнале.')
