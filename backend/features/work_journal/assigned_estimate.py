"""Restore only the exact estimate line of an assignment issued from a snapshot."""

from fastapi import HTTPException

from . import helpers
from ..brigade_lineage.canonical import parse_sections
from ..brigade_lineage.snapshot_service import LineageResolutionError, resolve_snapshot_item


def assigned_estimate(cur, project, item, estimate_id, line_key):
    if item.get("issued_source") != "estimate":
        return estimate_id, line_key

    cur.execute("""SELECT v.estimate_id, i.source_section_index, i.source_item_index,
                          i.source_item_key, v.sections_json AS issued, e.sections_json AS current_sections
                   FROM brigade_contract_items i
                   JOIN brigade_contracts b ON b.id=i.contract_id
                   JOIN estimate_versions v ON v.id=i.source_estimate_version_id
                   JOIN estimates e ON e.id=v.estimate_id AND e.company_id=b.company_id
                   WHERE i.id=%s AND b.id=%s AND b.company_id=%s AND b.project_id=e.project_id AND e.project_id=%s
                     AND i.source_type='estimate' AND e.status='Активная'
                     AND NOT COALESCE(e.is_template, false)
                   FOR SHARE OF i,e""",
                (item["id"], item["contract_id"], project["companyId"], project["id"]))
    row = cur.fetchone()
    conflict = "Назначение не совпадает с действующей строкой сметы. Обновите работы и проверьте назначение."
    if (not row or (estimate_id is not None and estimate_id != row["estimate_id"])
            or (line_key and line_key != row["source_item_key"])):
        raise HTTPException(409, conflict)
    # Positional keys can be reused after a reorder. Never bind a different work
    # because the index survived, or pick a namesake from a neighbouring section.
    coords = dict(estimate_id=row["estimate_id"], section_index=row["source_section_index"],
                  item_index=row["source_item_index"], expected_item_key=row["source_item_key"])
    try:
        issued = resolve_snapshot_item(sections=row["issued"], **coords)
        current = resolve_snapshot_item(sections=row["current_sections"], **coords)
    except LineageResolutionError as exc:
        raise HTTPException(409, conflict) from exc
    if (current.section.get("name") != issued.section.get("name") or
            any(current.item.get(k) != issued.item.get(k)
                for k in ("id", "workKey", "name", "description", "unit"))):
        raise HTTPException(409, conflict)
    # The journal loader also knows historical aliases such as code, workKey
    # and id. Refuse collisions before it can pick an earlier line by accident.
    hits = 0
    for si, section in enumerate(parse_sections(row["current_sections"])):
        if not isinstance(section, dict):
            continue
        for ii, candidate in enumerate(section.get("items") or []):
            if isinstance(candidate, dict) and row["source_item_key"] in helpers._estimate_item_key_candidates(
                    candidate, row["estimate_id"], si, ii):
                hits += 1
    if hits != 1:
        raise HTTPException(409, conflict)
    return row["estimate_id"], row["source_item_key"]
