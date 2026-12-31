"""Validate the stored customer plan before writing progress or a snapshot."""
import json
import math
from copy import deepcopy

from fastapi import HTTPException
from .calculations import _estimate_sections_total_for_summary

PROGRESS_ROLES = {"прораб", "главный_инженер"}
PLAN_DENIED = "Можно менять только выполненный объём и комментарии"


def material_source(material, quantity, *, v2):
    """V1 spends only signed personal stock. Never infer a warehouse allocation."""
    source = material.get("workPackage") or material.get("work_package") or ""
    if not isinstance(source, str):
        raise HTTPException(400, "Проверьте пакет материала")
    fields = {}
    if v2:
        fields = {key: material.get(key) for key in
                  ("personalQuantity", "warehouseQuantity", "warehouseMaterialId")}
    if source.strip():
        fields["workPackage"] = source.strip()
        if not v2:
            fields["personalQuantity"] = quantity
    return fields


def submissions(estimate_id, sections, requested, can_edit):
    """Resolve only explicitly submitted increments against the locked full estimate."""
    if not isinstance(requested, dict) or not requested:
        raise HTTPException(400, "Укажите объём сдачи")
    resolved = {}
    seen = set()
    for si, section in enumerate(sections):
        for ii, item in enumerate(section.get("items", [])):
            key = str(item.get("estimateItemKey") or item.get("estimate_item_key") or f"{estimate_id}:{si}:{ii}")
            if key not in requested:
                continue
            if key in seen:
                raise HTTPException(409, "Неоднозначный ключ работы в смете")
            seen.add(key)
            if not can_edit(section.get("name", ""), dict(item, estimateItemKey=key)):
                raise HTTPException(403, "Работа не назначена исполнителю")
            try:
                value = float(requested[key])
                remaining = float(item.get("quantity") or 0) - float(item.get("doneQuantity") or 0)
                if not math.isfinite(value) or value <= 0 or value > remaining + 1e-6:
                    raise ValueError
            except (TypeError, ValueError, OverflowError):
                raise HTTPException(400, "Проверьте объём сдачи и остаток работы") from None
            resolved[si,ii] = value
    if seen != set(requested):
        raise HTTPException(409, "Строка сметы изменилась. Обновите данные")
    return resolved


def progress_sections(old, data, previous, *, projected=False):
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
    patch = "progressOnly" in data
    if patch and (data["progressOnly"] is not True or set(data) != {"sections", "progressOnly", "expectedRevision"}):
        deny()
    incoming = data.get("sections", old)
    if not isinstance(incoming, list) or len(incoming) != len(old):
        deny()
    result = deepcopy(old)
    if projected and "sections" in data and not patch:
        from .calculations import project_sections
        reference = project_sections("прораб", old)
    else:
        reference = old
    for section, visible, proposed in zip(result, reference, incoming):
        if not isinstance(proposed, dict):
            deny()
        items = section.get("items", [])
        edits = proposed.get("items", [])
        if not isinstance(edits, list) or len(items) != len(edits):
            deny()
        if patch:
            if set(proposed) != {"items"}:
                deny()
        elif {**visible, "items": [], "_idx": None} != {**proposed, "items": [], "_idx": None}:
            deny()
        for item, shown, edit in zip(items, visible.get("items", []), edits):
            if not isinstance(edit, dict):
                deny()
            if patch:
                if (set(edit) - {"estimateItemKey", "doneQuantity", "comment"}
                        or edit.get("estimateItemKey") != item.get("estimateItemKey")):
                    deny()
            elif {**shown, "_idx": None, "doneQuantity": None, "comment": None} != {**edit, "_idx": None, "doneQuantity": None, "comment": None}:
                deny()
            if "doneQuantity" in edit:
                try:
                    value = float(edit["doneQuantity"] or 0)
                    if not math.isfinite(value) or value < 0 or value > float(item.get("quantity") or 0):
                        raise ValueError()
                except (TypeError, ValueError):
                    raise HTTPException(400, "Проверьте выполненный объём")
                if value < float(item.get("doneQuantity") or 0):
                    raise HTTPException(403, "Уменьшить выполнение может руководство")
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
    def money(value):
        try:
            return f"{float(value or 0):,.2f}".replace(",", " ").replace(".", ",")
        except (ValueError, TypeError, OverflowError):
            return "нет данных"
    changes = []
    labels = {"priceWork":"работа", "priceMaterial":"материал", "lineTotal":"сумма"}
    for si, (prev, new) in enumerate(zip(old, sections)):
        for idx, (a, b) in enumerate(zip(prev.get("items", []), new.get("items", []))):
            for key in ("priceWork", "priceMaterial", "lineTotal"):
                if a.get(key) != b.get(key):
                    changes.append(f"{si+1}.{idx+1} {labels[key]} {money(a.get(key))} → {money(b.get(key))}")
    if money(before) == money(after):
        return
    description = f"Итог {money(before)} → {money(after)}. Изменение {money(after-before)}. " + ", ".join(changes)
    cur.execute("""INSERT INTO audit_log(user_id,user_name,user_role,action,entity_type,entity_id,
                     description,project_name,owner_scope,company_id,project_id)
                   VALUES (%s,%s,%s,'update','estimate',%s,%s,%s,'company',%s,%s)""",
                (actor.get("id"), author, actor["role"], estimate_id, description, scope.get("projectName"),
                 scope["companyId"], scope.get("projectId")))
