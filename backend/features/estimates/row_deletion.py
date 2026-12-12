"""Tell a save that drops estimate rows apart from an edit of the same rows."""


def _text(value):
    return str(value or "").strip()


def _item_identity(section, item):
    item = item if isinstance(item, dict) else {}
    section = section if isinstance(section, dict) else {}
    item_id = item.get("id")
    if item_id not in (None, ""):
        return ("id", str(item_id))
    for field in ("estimateItemKey", "estimate_item_key", "itemKey", "key"):
        token = _text(item.get(field))
        if token:
            return ("key", token)
    section_id = section.get("id")
    if section_id not in (None, ""):
        section_token = ("section-id", str(section_id))
    else:
        section_token = ("section", _text(section.get("name")).casefold())
    return (
        "fallback",
        section_token,
        _text(item.get("name")).casefold(),
        _text(item.get("unit")).casefold(),
    )


def _row_counts(sections):
    counts = {}
    for section in sections if isinstance(sections, list) else []:
        if not isinstance(section, dict):
            continue
        for item in section.get("items") or []:
            if not isinstance(item, dict):
                continue
            identity = _item_identity(section, item)
            counts[identity] = counts.get(identity, 0) + 1
    return counts


def foreman_removed_estimate_rows(old_sections, new_sections) -> bool:
    """True when a saved tree no longer contains a row that was there before."""
    old_counts = _row_counts(old_sections)
    new_counts = _row_counts(new_sections)
    return any(new_counts.get(identity, 0) < count for identity, count in old_counts.items())
