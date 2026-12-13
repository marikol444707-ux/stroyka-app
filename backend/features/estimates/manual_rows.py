"""Validation before adjustment classification so two negatives never form a charge."""
from fastapi import HTTPException
from ..input_validation import number


def validated_sections(sections):
    if not isinstance(sections, list):
        raise HTTPException(400, "Проверьте разделы сметы")
    for section in sections:
        if not isinstance(section, dict) or not isinstance(section.get("items", []), list):
            raise HTTPException(400, "Проверьте строки раздела")
        for item in section.get("items", []):
            if not isinstance(item, dict):
                raise HTTPException(400, "Проверьте строку сметы")
            kind = item.get("itemType") or item.get("type")
            if kind == "note":
                continue
            # Signed resource corrections are part of the imported document.
            if item.get("isImported") and kind in ("material", "equipment", "transport", "adjustment"):
                if item.get("lineTotal") is not None and number(item["lineTotal"]) < 0:
                    continue
            for key in ("quantity", "price", "priceWork", "priceMaterial"):
                if key not in item or (key != "quantity" and item[key] in ("", None)):
                    continue
                raw = item[key]
                value = raw.strip().replace(",", ".") if isinstance(raw, str) else raw
                qty = key == "quantity"
                imported_total = item.get("isImported") and (item.get("lineTotal") or item.get("currentTotal"))
                parsed = number(value, "Количество" if qty else "Цена", minimum=0,
                                positive=bool(qty and not imported_total))
                if isinstance(raw, str):
                    item[key] = parsed
    return sections
