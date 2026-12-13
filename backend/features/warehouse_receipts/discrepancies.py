"""Keep documentary totals intact. Only accepted units enter stock and receipt lots."""
from decimal import Decimal, InvalidOperation

from fastapi import HTTPException


def apply_discrepancies(items):
    for item in items:
        if not any(item.get(key) not in (None, '') for key in ('shortage', 'defective')):
            continue
        try:
            def amount(key):
                raw = item.get(key)
                value = Decimal(str(raw if raw not in ('', None) else 0).replace(',', '.'))
                if not value.is_finite() or value < 0 or value >= 100000000 or value.as_tuple().exponent < -6:
                    raise ValueError
                return value

            shortage, defective = amount('shortage'), amount('defective')
            document = amount('documentQuantity' if 'documentQuantity' in item else 'quantity')
            accepted = document - shortage - defective
            if document <= 0 or accepted < 0:
                raise ValueError
            factor = amount('packageContentQuantity') if item.get('conversionStatus') == 'confirmed' else Decimal(1)
            if factor <= 0 or document * factor != amount('quantity'):
                raise ValueError
            stock = accepted * factor
            if stock != stock.quantize(Decimal("0.000001")):
                raise ValueError
        except (InvalidOperation, ValueError, TypeError):
            raise HTTPException(400, 'Проверьте недостачу и брак. Их сумма не может превышать количество по документу.') from None
        item.update(documentQuantity=float(document), quantity=float(stock),
                    shortage=float(shortage), defective=float(defective))
        if 'baseQuantity' in item:
            item['baseQuantity'] = float(stock)
