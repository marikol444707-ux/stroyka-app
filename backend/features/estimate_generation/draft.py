"""Validate the entire response before the route writes a single draft."""
import json
import math
import re
import time


def _text(value):
    if not isinstance(value, str) or not value.strip() or "\x00" in value:
        raise ValueError("missing text")
    value.encode("utf-8")
    return value.strip()


def _number(value):
    if isinstance(value, str):
        value = value.strip().replace(",", ".")
        if not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", value):
            raise ValueError("invalid number")
    elif type(value) not in (int, float):
        raise ValueError("invalid number")
    number = float(value)
    if not math.isfinite(number) or number < 0:
        raise ValueError("invalid amount")
    return number


def _catalog_rates(pricelist_items):
    """Only an unambiguous exact name and unit can override a model estimate."""
    rates = {}
    for item in pricelist_items:
        key = (item["name"].strip(), item["unit"].strip())
        rate = item["price"]
        if not math.isfinite(rate) or rate <= 0 or rates.get(key, rate) != rate:
            rates[key] = None
        else:
            rates[key] = rate
    return rates


def parse_draft(raw, name_hint, pricelist_items=()):
    text = _text(raw).lstrip("\ufeff").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.I)
        text = text.removesuffix("```").strip()
    data = json.loads(text)
    if not isinstance(data, dict) or not isinstance(data.get("sections"), list) or not data["sections"]:
        raise ValueError("no sections")
    name = _text(data.get("name") or name_hint or "Сгенерированная смета")
    sections = []
    rates = _catalog_rates(pricelist_items)
    next_id = time.time_ns() // 1_000_000
    for section in data["sections"]:
        if not isinstance(section, dict) or not isinstance(section.get("items"), list) or not section["items"]:
            raise ValueError("empty section")
        items = []
        sections.append({"id": next_id, "name": _text(section.get("name")), "items": items})
        next_id += 1
        for row in section["items"]:
            if not isinstance(row, dict):
                raise ValueError("invalid item")
            qty = _number(row.get("quantity"))
            work = _number(row.get("priceWork", 0))
            material = _number(row.get("priceMaterial", 0))
            kind = row.get("itemType", "material" if material else "work")
            if not qty or kind not in ("material", "work") or not math.isfinite(qty * (work + material)):
                raise ValueError("invalid quantity or type")
            if (kind == "work" and (not work or material)) or (kind == "material" and (not material or work)):
                raise ValueError("inconsistent prices")
            title, unit = _text(row.get("name")), _text(row.get("unit"))
            rate = rates.get((title, unit))
            if rate is not None:
                if not math.isfinite(qty * rate):
                    raise ValueError("invalid catalog total")
                work, material = (rate, 0) if kind == "work" else (0, rate)
            items.append({"id": next_id, "name": title, "unit": unit,
                          "quantity": qty, "priceWork": work, "priceMaterial": material, "itemType": kind})
            next_id += 1
    return name, sections
