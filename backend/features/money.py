"""Money projections for the additive migration and compatible legacy databases."""
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import re
from weakref import WeakKeyDictionary
from psycopg2.extensions import cursor as PgCursor

from fastapi import HTTPException


# One schema lookup per query cursor. Never cache a missing column across requests.
_projections = WeakKeyDictionary()


def amount_column(relation, column, cur=None):
    """Read stored cents directly, including schemas with only some migrated tables."""
    if not all(re.fullmatch('[a-z_]+', name) for name in (relation, column)):
        raise ValueError("Invalid money column")
    fallback = f"round({relation}.{column}::numeric,2)"
    if not isinstance(cur, PgCursor):
        return fallback
    if cur not in _projections:
        with cur.connection.cursor() as meta:
            meta.execute("""SELECT c.relname,a.attname FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
                              WHERE c.relnamespace='public'::regnamespace AND NOT a.attisdropped
                                AND right(a.attname,6)='_money'""")
            _projections[cur] = set(meta.fetchall())
    table = {'bci':'brigade_contract_items', 'wj':'work_journal', 'r':'room_works', 'p':'projects', 'h':'supply_history', 'wm':'warehouse_main'}.get(relation, relation)
    if (table, column + '_money') in _projections[cur]:
        return f"COALESCE({relation}.{column}_money,{fallback})"
    return fallback


def cents(value):
    try:
        result = Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        if not result.is_finite() or abs(result) >= 10**12:
            raise ValueError
        return result
    except (ValueError, InvalidOperation):
        raise HTTPException(400, "Проверьте сумму в акте") from None
