"""Read priced summary rows in GRAND estimates without distributing charges to resources."""
import re
from collections import Counter, defaultdict
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP


_CENT = Decimal("0.01")
_GROUPS = {
    "материалы": "material",
    "эксплуатация машин и механизмов": "machine",
    "инженерное оборудование": "equipment",
    "оборудование": "equipment",
}
_DESCRIPTIONS = {
    "machine": "эксплуатация машин",
    "material": "материалы",
    "equipment": "оборудование",
    "transport": "перевозка",
}


def _cell(row, column):
    return row[column] if column is not None and 0 <= column < len(row) else None


def _text(value):
    return " ".join(str(value or "").lower().replace("ё", "е").split()).rstrip(":")


def _number(value):
    try:
        n = Decimal(str(value).replace(",", "."))
        if n.is_finite() and abs(n) < 10**14:
            return n
    except InvalidOperation:
        pass
    return None


def _rub(value):
    n = _number(value)
    return n.quantize(_CENT, rounding=ROUND_HALF_UP) if n is not None else None


def _charge(kind, name, amount, row):
    return {
        "section": "Начисления по смете", "name": name, "unit": "компл",
        "rawUnit": "компл", "unitFactor": 1, "quantity": 1, "rawQuantity": 1,
        "totalWork": 0, "totalMaterial": 0, "type": "overhead", "importKind": kind,
        "sourceRow": row, "sourceCode": f"Строка {row}", "lineTotalSource": "workbook_" + kind,
        "total": float(amount), "lineTotal": float(amount), "currentTotal": float(amount),
    }


def contract_charges(rows):
    """Contract templates put the net amount in K, with no position number."""
    found = defaultdict(list)
    for i, row in enumerate(rows, 1):
        if _text(_cell(row, 0)):
            continue
        name = str(_cell(row, 1) or _cell(row, 4) or "").strip()
        value = _rub(_cell(row, 10))
        if _cell(row, 9) is not None and not (
                _number(_cell(row, 8)) == 1 and _rub(_cell(row, 9)) == value):
            continue
        if not value:
            continue
        if _text(name) == "корректировка сметной стоимости":
            found["contract_change"].append(_charge("contract_change", name, value, i))
        if _text(name) == "непредвиденные затраты" and value > 0:
            found["reserve"].append(_charge("reserve", name, value, i))
    return [lines[0] for lines in found.values() if len(lines) == 1]


def _indexed_groups(summary, cols):
    groups = defaultdict(list)
    for i, name, row in summary:
        index = _number(_cell(row, cols.get("cost_index")))
        if index is None or not 0 < index < 10000:
            continue
        if name in ("строительные работы", "монтажные работы"):
            return {}
        kind = _GROUPS.get(name)
        if name.startswith("транспортные расходы (перевозка)"):
            kind = "transport"
        if not kind:
            continue
        base = _rub(_cell(row, cols.get("cost_total")))
        current = _rub(_cell(row, cols.get("cost_current_total")))
        if base is None or current is None or _rub(base * index) != current:
            return {}
        groups[kind].append((i, base, index, current))
    return groups


def _group_effects(rows, items, cols, groups):
    # Use M from each rate once, even when the rate also lists individual resources.
    # The printed base may differ from the sum of rounded details in that rate.
    base, current, counts = Counter(), Counter(), Counter()
    for row in rows:
        code = _text(_cell(row, cols["name"]))
        if code not in ("эм", "м"):
            continue
        kind = "material" if code == "м" else "machine"
        base[kind] += _rub(_cell(row, cols["cost_total"])) or 0
    for item in items:
        if item["type"] == "work":
            parts = item.get("costComponents", {})
            for part, kind in (("machine", "machine"), ("auxiliary_material", "material")):
                if parts.get(part):
                    current[kind] += _rub(parts[part])
                    counts[kind] += 1
            continue
        kind = item.get("resourceRole", item["type"])
        if kind == "adjustment":
            kind = "material"
        if kind not in groups:
            continue
        if item.get("sourceNumbered"):
            base[kind] += _rub(item.get("baseTotal")) or 0
        current[kind] += _rub(item["total"])
        counts[kind] += 1

    effects = []
    for kind, lines in groups.items():
        if not counts[kind] or not base[kind] or base[kind] != sum(b for _, b, _, _ in lines):
            continue
        indexed = sum(v for _, _, _, v in lines)
        effect = indexed - current[kind]
        # A missing resource or a large change of index requires manual review.
        if not effect or abs(effect) > abs(indexed) * Decimal("0.0002") + _CENT * counts[kind]:
            continue
        item = _charge("summary_index", "Сводный индекс — " + _DESCRIPTIONS[kind], effect, lines[0][0])
        item["indexSources"] = [
            {"row": i, "base": float(b), "index": float(k), "current": float(v)}
            for i, b, k, v in lines
        ]
        effects.append(item)
    return effects


def _extra_charges(summary, cols, subtotal):
    values = [(i, name, _rub(_cell(row, cols["cost_current_total"]))) for i, name, row in summary]
    result = []
    for offset, (i, name, amount) in enumerate(values):
        if not amount or amount <= 0:
            continue
        if name.startswith("компенсация ндс при усн") and offset + 1 < len(values):
            _, label, gross = values[offset + 1]
            bases = [v for _, key, v in values[:offset] if key == "всего"]
            if bases and bases[-1] == subtotal and label == "всего по смете" and subtotal + amount == gross:
                result.append(_charge("usn_compensation", "Компенсация НДС при УСН", amount, i))
        inflation = re.fullmatch(r"индекс фактической инфляции (\d+[,.]\d+)", name)
        if not inflation or offset + 2 >= len(values):
            continue
        _, label, after = values[offset + 1]
        j, tender_label, tender = values[offset + 2]
        factor = re.fullmatch(r"с учетом тендерного коэффициента ктенд\.?\s*=\s*(\d+[,.]\d+)", tender_label)
        if not factor or label != "всего с учетом доп. работ и затрат" or after != subtotal + amount:
            continue
        k1, k2 = _number(inflation[1]), _number(factor[1])
        if (k1 and k2 and tender and _rub(subtotal * (k1 - 1)) == amount and _rub(after * k2) == tender):
            result.append(_charge("inflation", "Индекс фактической инфляции " + inflation[1], amount, i))
            result.append(_charge("tender", "Тендерный коэффициент " + factor[1], tender - after, j))
    return result if len({x["importKind"] for x in result}) == len(result) else []


def lsr_charges(rows, items, cols):
    if not items or cols.get("cost_current_total") is None or cols.get("name") is None:
        return []
    headers = [i for i, row in enumerate(rows) if _text(_cell(row, cols["name"])) == "итоги по смете"]
    if len(headers) != 1 or any(item.get("sourceRow", 0) > headers[0] for item in items):
        return []
    start = headers[0] + 1
    summary = [(i, _text(_cell(row, cols["name"])), row) for i, row in enumerate(rows[start:], start + 1)]
    groups = _indexed_groups(summary, cols)
    charges = _group_effects(rows[:start], items, cols, groups) if groups else []
    subtotal = sum(_rub(t["total"]) for t in items + charges)
    return charges + _extra_charges(summary, cols, subtotal)
