"""Validate the stored customer plan before writing progress or a snapshot."""
import json
import math
from copy import deepcopy

from fastapi import HTTPException
from .calculations import _estimate_sections_total_for_summary

PROGRESS_ROLES = {"прораб", "главный_инженер"}
PLAN_DENIED = "Можно менять только выполненный объём и комментарии"


def progress_sections(old, data, previous):
    def deny():
        raise HTTPException(403, PLAN_DENIED)

    for key, value in previous.items():
        if key in data and data[key] != value:
            deny()
    if data.get("restoreVersionId") or data.get("_workJournalMaterials"):
        deny()
    for params in (data.get("_workJournalParams") or {}).values():
        if not isinstance(params, dict) or set(params) - {"comment"}:
            deny()
    incoming = data.get("sections", old)
    if not isinstance(incoming, list) or len(incoming) != len(old):
        deny()
    result = deepcopy(old)
    for section, proposed in zip(result, incoming):
        if not isinstance(proposed, dict):
            deny()
        items = section.get("items", [])
        edits = proposed.get("items", [])
        if not isinstance(edits, list) or len(items) != len(edits):
            deny()
        if {**section, "items": []} != {**proposed, "items": []}:
            deny()
        for item, edit in zip(items, edits):
            if not isinstance(edit, dict):
                deny()
            if {**item, "doneQuantity": None, "comment": None} != {**edit, "doneQuantity": None, "comment": None}:
                deny()
            if "doneQuantity" in edit:
                try:
                    value = float(edit["doneQuantity"] or 0)
                    if not math.isfinite(value) or value < 0 or value > float(item.get("quantity") or 0):
                        raise ValueError()
                except (TypeError, ValueError):
                    raise HTTPException(400, "Проверьте выполненный объём")
                item["doneQuantity"] = value
            if "comment" in edit:
                if not isinstance(edit["comment"], str):
                    raise HTTPException(400, "Укажите комментарий текстом")
                item["comment"] = edit["comment"]
    return result


def save_history(cur, scope, actor, estimate_id, version, comment, old, sections):
    before = _estimate_sections_total_for_summary(old)
    after = _estimate_sections_total_for_summary(sections)
    author = actor.get("name") or str(actor["id"])
    cur.execute("""INSERT INTO estimate_versions (estimate_id,version_label,sections_json,total,comment,created_by)
                   VALUES (%s,%s,%s,%s,%s,%s)""",
                (estimate_id, version, json.dumps(sections, ensure_ascii=False), after, comment, author))
    changes = []
    for si, (prev, new) in enumerate(zip(old, sections)):
        for idx, (a, b) in enumerate(zip(prev.get("items", []), new.get("items", []))):
            for key in ("priceWork", "priceMaterial", "lineTotal"):
                if a.get(key) != b.get(key):
                    changes.append(f"{si+1}.{idx+1} {key} {a.get(key)} → {b.get(key)}")
    description = f"Итог {before} → {after}. Изменение {round(after-before, 2)}. " + ", ".join(changes)
    cur.execute("""INSERT INTO audit_log(user_id,user_name,user_role,action,entity_type,entity_id,
                     description,project_name,owner_scope,company_id,project_id)
                   VALUES (%s,%s,%s,'update','estimate',%s,%s,%s,'company',%s,%s)""",
                (actor.get("id"), author, actor["role"], estimate_id, description, scope.get("projectName"),
                 scope["companyId"], scope.get("projectId")))
