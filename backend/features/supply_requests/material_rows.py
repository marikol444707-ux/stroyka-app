"""Use the same estimate resource identity for suggestions and request checks."""


def row_package(item, section, header):
    for source in (item, section):
        for field in ("workPackage", "work_package"):
            value = str(source.get(field) or "").strip()
            if value:
                return value
    return str(header or "").strip() or "Основная"


def is_supply_material(item, section_name, classify):
    kind = str(item.get("itemType") or item.get("type") or item.get("kind") or "").strip().lower()
    if kind not in {"work", "работа", "works", "работы", "material", "материал", "materials", "материалы",
                    "equipment", "оборудование", "delivery", "доставка", "transport", "other", "прочее",
                    "adjustment", "корректировка", "note", "примечание", "overhead", "накладные"}:
        # Some imports put a trade category such as Общестрой into both type fields.
        try:
            if float(item.get("priceWork") or 0) > 0:
                return False
            if float(item.get("priceMaterial") or 0) > 0:
                return True
        except (ValueError, TypeError):
            pass
    return classify(item, section_name) == "material"


def package_sections(estimates, parse_sections, requested):
    groups = {}
    count = 0
    for estimate in estimates:
        applicable = requested == "Основная"
        for section in parse_sections(estimate.get("sections_json")):
            for item in section.get("items") or []:
                if not isinstance(item, dict):
                    continue
                package = row_package(item, section, estimate.get("work_package"))
                if requested != "Основная" and package != requested:
                    continue
                applicable = True
                by_section = groups.setdefault(package, {})
                by_section.setdefault(section.get("name") or "", []).append(item)
        if applicable:
            count += 1
    return groups, count
