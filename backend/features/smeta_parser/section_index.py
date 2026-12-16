"""Verify section-indexed GRAND exports with alternate, greyed-out positions.

Colours alone are never sufficient. Keep the original parser result unless
each position, each section, all indexed groups and the reserve agree.
"""
from collections import defaultdict
from decimal import Decimal
from io import BytesIO
import re

from .grand_totals import _cell, _charge, _number, _rub, _text


_GROUPS = ("строительные работы", "монтажные работы", "инженерное оборудование")


def section_index_header(rows, columns):
    if (columns.get("name"), columns.get("cost_total"), columns.get("cost_index"),
            columns.get("cost_current_total")) != (2, 11, 12, 13):
        return None
    headers = [i for i, r in enumerate(rows) if _text(_cell(r, 2)) == "итоги по смете"]
    if len(headers) != 1:
        return None
    if any(_text(_cell(r, 2)) in _GROUPS[:2] and _number(_cell(r, 12))
           for r in rows[headers[0] + 1:]):
        return headers[0]
    return None


def grey_positions(contents):
    import openpyxl
    wb = openpyxl.load_workbook(BytesIO(contents), read_only=True, data_only=True, keep_links=False)
    try:
        sheet = wb.active
        sheet.reset_dimensions()
        grey = set()
        for i, row in enumerate(sheet.iter_rows(max_col=3), 1):
            if not re.match(r"^\d+", _text(row[0].value)):
                continue
            color = getattr(row[2].font, "color", None)
            if color and color.type == "rgb" and color.rgb == "FF7F7F7F":
                grey.add(i)
        return grey
    finally:
        wb.close()


def _verify_sections(rows, items, grey):
    by_row = defaultdict(list)
    for item in items:
        if not item.get("sourceRow"):
            return None
        by_row[item["sourceRow"]].append(item)
    positions, excluded, active = [], [], []
    current = None
    for i, row in enumerate(rows, 1):
        name = _text(_cell(row, 2))
        if re.match(r"^\d+", _text(_cell(row, 0))) and _cell(row, 1) and name and not name.isdigit():
            if current is not None:
                return None
            current = i
            positions.append((i, []))
        if i in by_row:
            if current is None:
                return None
            positions[-1][1].extend(by_row.pop(i))
        if name == "всего по позиции":
            if current is None or not positions[-1][1]:
                return None
            if sum(_rub(t["total"]) for t in positions[-1][1]) != _rub(_cell(row, 11)):
                return None
            current = None
        if name.startswith("всего по разделу "):
            if current is not None or not positions:
                return None
            included = [t for k, block in positions if k not in grey for t in block]
            if not included or sum(_rub(t["total"]) for t in included) != _rub(_cell(row, 11)):
                return None
            active.extend(included)
            excluded.extend(k for k, block in positions if k in grey and sum(_rub(t["total"]) for t in block))
            positions = []
    if by_row or positions or not active or not excluded:
        return None
    return active, excluded


def review_section_index(rows, items, header, grey, declared):
    verified = _verify_sections(rows[:header], items, grey)
    if not verified:
        return None
    active, excluded = verified
    base = sum(_rub(t["total"]) for t in active)
    charges = []
    base_sum, indexed_sum = Decimal(0), Decimal(0)
    summary = [(i, _text(_cell(r, 2)), _rub(_cell(r, 11)), _number(_cell(r, 12)), _rub(_cell(r, 13)))
               for i, r in enumerate(rows[header + 1:], header + 2)]
    indexes = set()
    for i, name, amount, idx, current in summary:
        if idx is None:
            continue
        if name not in _GROUPS or not amount or not current or not 1 < idx < 1000 or _rub(amount * idx) != current:
            return None
        indexes.add(idx)
        base_sum += amount
        indexed_sum += current
        charges.append(_charge("section_index", f"Индекс {idx} — {name}", current - amount, i))
    if len(indexes) != 1 or base_sum != base:
        return None
    totals = [(b, c) for _, label, b, _, c in summary if label == "всего"]
    if totals != [(base, indexed_sum)]:
        return None
    reserves = [j for j, (_, label, *_) in enumerate(summary) if label.startswith("непредвиденные затраты")]
    if len(reserves) != 1 or reserves[0] + 3 >= len(summary):
        return None
    i, name, _, _, reserve = summary[reserves[0]]
    pct = re.fullmatch(r"непредвиденные затраты (\d+(?:[,.]\d+)?)%", name)
    if not pct or not reserve or _rub(indexed_sum * (_number(pct[1]) or 0) / 100) != reserve:
        return None
    _, label, _, _, after = summary[reserves[0] + 1]
    j, text, _, _, price = summary[reserves[0] + 2]
    _, last, _, _, final = summary[reserves[0] + 3]
    factor = _number(text)
    if (label != "всего с непредвиденными" or after != indexed_sum + reserve
            or not factor or not 0 < factor <= 1 or _rub(after * factor) != price
            or last != "всего по смете" or price != final or final != _rub(declared)):
        return None
    charges.append(_charge("reserve", name.capitalize(), reserve, i))
    charges.append(_charge("tender", "Коэффициент по смете " + text, price - after, j))
    return active + charges, excluded
