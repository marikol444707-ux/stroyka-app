"""Identifiers shared by the worker's filtered estimate and the full journal."""


def statement_keys(owner, section_index, item_index, item):
    """Only estimate-scoped identifiers. A label is not a contractual line key."""
    keys = (f"{owner}:{section_index}:{item_index}", item.get("id"), item.get("workKey"),
            item.get("estimateItemKey"), item.get("estimate_item_key"))
    return {str(key) for key in keys if key is not None and str(key) != ""}


def journal_item_keys(estimate_id, section_idx, item_idx, section_name, item_name, item=None):
    item = item or {}
    candidates = [
        item.get("estimateItemKey"),
        item.get("estimate_item_key"),
        item.get("workKey"),
        item.get("work_key"),
        item.get("key"),
        item.get("id"),
        f"{estimate_id}:{section_idx}:{item_idx}",
        f"{section_idx}:{item_idx}",
        f"{section_name or ''}|{item_name or ''}",
    ]
    return list(dict.fromkeys(str(value).strip() for value in candidates if value is not None and str(value).strip()))
