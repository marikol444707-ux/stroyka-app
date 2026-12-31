"""Per-position norms for resources explicitly nested in an active GRAND rate."""
import json
import math
from collections import Counter


def _key(text):
    return " ".join(str(text or "").casefold().replace("ё", "е").split())


def _positive(value):
    try:
        qty = float(value)
        return qty if math.isfinite(qty) and qty > 0 else 0
    except (TypeError, ValueError, OverflowError):
        return 0


def _flat_position_norms(items, work_index, work_qty, unit_key):
    """Derive norms for ordinary, non-GRAND estimates.

    Flat estimates store a work row followed by its material rows without the
    imported GRAND lineage fields.  Keep the fallback deliberately local to
    the contiguous block after the selected work so another work line cannot
    donate its materials.
    """
    work = items[work_index]
    plan = _positive(work.get("quantity"))
    if not plan or not _positive(work_qty):
        return {}
    values = {}
    for item in items[work_index + 1:]:
        if not isinstance(item, dict):
            continue
        item_type = str(item.get("itemType") or item.get("type") or "").casefold()
        if item_type in ("work", "работа"):
            break
        if item_type not in ("material", "материал", "resource", "ресурс"):
            continue
        if item.get("resourceRole") not in (None, "", "material", "материал"):
            continue
        name = str(item.get("name") or item.get("description") or "").strip()
        unit = str(item.get("unit") or "").strip()
        item_qty = _positive(item.get("quantity"))
        if not name or not unit or not item_qty:
            continue
        key = _key(name), unit_key(unit)
        values[key] = values.get(key, 0) + item_qty * float(work_qty) / plan
    return {key: round(value, 6) for key, value in values.items() if math.isfinite(value) and value > 0}


def load_position_norms(cur, *, company_id, project_id, estimate_id, estimate_item_key,
                        work_name, section_name, work_qty, work_unit, item_keys, unit_key):
    from ..estimates.calculations import _work_no_material_norm_reason

    if not all((company_id, project_id, estimate_id, estimate_item_key, work_name, work_unit, _positive(work_qty))):
        return {}
    if _work_no_material_norm_reason(work_name, section_name):
        return {}
    cur.execute("""SELECT sections_json FROM estimates
                   WHERE id=%s AND company_id=%s AND project_id=%s AND status='Активная'""",
                (estimate_id, company_id, project_id))
    record = cur.fetchone()
    if not record:
        return {}
    sections = record.get("sections_json") if isinstance(record, dict) else record[0]
    if isinstance(sections, str):
        try:
            sections = json.loads(sections)
        except ValueError:
            return {}
    matches, keys = [], Counter()
    for si, section in enumerate(sections or []):
        if not isinstance(section, dict):
            continue
        items = section.get("items") or []
        for ti, t in enumerate(items):
            if not isinstance(t, dict) or str(t.get("itemType") or t.get("type") or "").casefold() not in ("work", "работа"):
                continue
            keys[t.get("workKey")] += 1
            if str(estimate_item_key) in item_keys(t, estimate_id, si, ti):
                matches.append((section.get("name"), items, ti))
    if len(matches) != 1:
        return {}
    section, items, ti = matches[0]
    work = items[ti]
    parent = work.get("workKey")
    plan = _positive(work.get("quantity"))
    if (not parent or keys[parent] != 1 or not plan or not work.get("isImported")
            or work.get("sourceNumbered") is not True or not _positive(work.get("sourceRow"))
            or _key(section) != _key(section_name) or _key(work.get("name")) != _key(work_name)
            or unit_key(work.get("unit")) != unit_key(work_unit)):
        # A regular flat estimate has no GRAND lineage metadata.  For that
        # format, derive only the material rows immediately following the
        # uniquely matched work and stop at the next work row.
        if (work.get("isImported") or _key(section) != _key(section_name)
                or _key(work.get("name")) != _key(work_name)
                or unit_key(work.get("unit")) != unit_key(work_unit)):
            return {}
        return _flat_position_norms(items, ti, work_qty, unit_key)

    # Numbered items can refer to a different activity. A deduction or a
    # substitution makes the affected resource unsuitable as an automatic limit.
    quantities, blocked = Counter(), set()
    for t in items:
        if not isinstance(t, dict) or t.get("parentWorkKey") != parent:
            continue
        name, unit = _key(t.get("name")), unit_key(t.get("unit"))
        if not name or not unit or name.startswith(("мусор строительный", "строительный мусор")):
            continue
        qty = _positive(t.get("quantity"))
        if (not qty or not t.get("isImported") or t.get("sourceNumbered") is not False
                or t.get("itemType") != "material" or t.get("importKind") != "resource"
                or t.get("resourceRole") != "material"
                or _positive(t.get("sourceRow")) <= _positive(work.get("sourceRow"))):
            blocked.add((name, unit))
            continue
        quantities[name, unit] += qty
    return {k: round(qty * float(work_qty) / plan, 6) for k, qty in quantities.items()
            if k not in blocked and math.isfinite(qty * float(work_qty) / plan)}


def position_norm(norms, material, unit_key):
    name_key = _key(material.get("name"))
    unit = unit_key(material.get("unit"))
    value = norms.get((name_key, unit))
    # One imported estimate family uses the known GKL unit typo `л` while
    # warehouse/edited rows use `лист`. Keep the alias narrow: ordinary
    # litre/material units must still require an exact unit match.
    if value is None and {unit, "л", "лист"} == {"л", "лист"} and (
        "гкл" in name_key or "гипсокарт" in name_key
    ):
        value = norms.get((name_key, "л")) or norms.get((name_key, "лист"))
    if value:
        return {"normQuantity": value, "normSource": "Ресурс позиции активной сметы",
                "normRuleId": None, "normThicknessMm": "", "autoNorm": True}
    return None
