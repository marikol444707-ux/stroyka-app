"""Estimate response, reconciliation and material-norm helpers.

Moved verbatim from backend/main.py. main.py re-exports these names so existing
callers, registrations and tests keep working. Names that still live in main.py
are installed by bind_main_dependencies before any call. Those call wrappers
read main.py's current function, so a test that replaces a helper on main.py is
still the one that runs. This module does not import backend.main.
"""

from fastapi import HTTPException
from decimal import Decimal
from ..money import cents
import json
import re


# Filled by bind_main_dependencies. The names stay so the moved bodies are unchanged.
ESTIMATE_CHANGE_APPROVED_STATUSES = None
WORKER_EXECUTION_ROLES = None
_estimate_import_line_total_backend = None
_estimate_item_key_candidates = None
_float_or_zero = None
_norm_base_unit = None
_norm_key_text = None
_normalize_estimate_adjustment_rows = None
_positive_int_or_none = None
require_estimate_access = None


def bind_main_dependencies(**deps):
    globals().update(deps)


_PROJECTION_KINDS = {
    "work": "work", "работа": "work", "работы": "work", "works": "work",
    "material": "material", "материал": "material", "материалы": "material", "materials": "material",
    "equipment": "equipment", "оборудование": "equipment", "механизмы": "equipment",
    "transport": "transport", "транспорт": "transport", "delivery": "transport", "доставка": "transport",
    "note": "note", "примечание": "note", "adjustment": "adjustment", "корректировка": "adjustment",
    "overhead": "overhead", "накладные": "overhead", "other": "other", "прочее": "other",
}


def _worker_estimate_item_kind_for_sanitize(item):
    item = item or {}
    # Keep restricted-role projection aligned with the canonical backend
    # classifier so imported resource rows survive price redaction.
    try:
        canonical_kind = _estimate_item_type_backend(item)
    except (NameError, TypeError, ValueError):
        canonical_kind = None
    if canonical_kind:
        return canonical_kind
    # Fallback for isolated imports where the canonical dependency is not bound.
    for key in ("itemType", "type"):
        kind = _PROJECTION_KINDS.get(str(item.get(key) or "").strip().lower())
        if kind:
            return kind
    try:
        price_work = float(item.get("priceWork") or 0)
        price_material = float(item.get("priceMaterial") or 0)
    except (TypeError, ValueError):
        price_work = 0
        price_material = 0
    if price_work > 0:
        return "work"
    if price_material > 0 and price_work <= 0:
        return "material"
    category = str(item.get("category") or item.get("materialCategory") or item.get("material_category") or "").strip().lower()
    if category or item.get("itemType") or item.get("type"):
        text = " ".join(str(item.get(key) or "").strip().lower() for key in ("name", "category", "materialCategory", "material_category", "itemType", "type"))
        work_markers = ("работ", "монтаж", "устрой", "установ", "демонтаж", "разбор", "ремонт", "кладк", "стяж", "окраск", "грунтов", "штукатур", "шпаклев", "облицов", "погруз", "доставк", "вывоз")
        material_marker = any(marker in text for marker in ("материал", "цемент", "щебень", "кирпич", "кабель", "саморез", "песок", "плитка", "гипсокартон", "грунтовка"))
        if (category or material_marker) and not any(marker in text for marker in work_markers):
            return "material"
    return "work"


LIMITED_ROLES = {"менеджер_crm", "прораб", "снабженец", "кладовщик", "технадзор", "стройконтроль"}


def project_sections(role, sections):
    if role not in LIMITED_ROLES:
        return sections
    result = []
    for section in sections:
        rows = []
        for item in section.get("items") or []:
            materials_only = role in ("снабженец", "кладовщик")
            if materials_only and _worker_estimate_item_kind_for_sanitize(item) != "material":
                continue
            projected = {key: item[key] for key in (
                "id", "name", "unit", "quantity", "doneQuantity", "itemType", "type", "sourceCode",
                "workPackage", "sectionName", "estimateItemKey", "hiddenWork", "comment", "isImported",
                "parentWorkKey", "parentWorkName", "workKey", "workName", "resourceRole",
                "category", "materialCategory", "material_category",
            ) if key in item}
            if materials_only:
                # The client cannot infer the kind from prices after redaction.
                projected["itemType"] = "material"
            rows.append(projected)
        if role == "прораб":
            result.append({**{key: section[key] for key in ("id", "name") if key in section}, "items": rows})
        elif rows:
            result.append({"id": section.get("id"), "name": section.get("name"), "items": rows})
    return result



def project_accounting_material_sections(sections):
    """Keep complete estimate rows for accountant material reconciliation.

    This is a finance-only projection: plan/material prices remain available for
    reconciliation, while the UI receives a marker to preserve source units and
    quantities from imported estimates.
    """
    fields = (
        "id", "name", "unit", "quantity", "doneQuantity", "itemType", "type",
        "sourceCode", "workPackage", "sectionName", "estimateItemKey",
        "hiddenWork", "comment", "isImported", "parentWorkKey", "parentWorkName",
        "workKey", "workName", "resourceRole", "category", "materialCategory",
        "material_category", "priceSmeta", "price_smeta", "priceWork",
        "priceMaterial", "totalWork", "totalMaterial", "lineTotal",
        "currentTotal", "total", "sum", "amount", "totalSum", "price",
        "pricePerUnit", "baseUnitPrice", "purchasePrice", "supplierPrice",
        "priceSupplier", "customerPricePerUnit", "customerTotal",
    )
    result = []
    for section in sections or []:
        if not isinstance(section, dict):
            continue
        items = []
        for item in section.get("items") or []:
            if not isinstance(item, dict):
                continue
            projected = {key: item[key] for key in fields if key in item}
            projected["_materialReconciliationView"] = True
            items.append(projected)
        if items:
            result.append({
                key: section[key] for key in ("id", "name") if key in section
            } | {"items": items})
    return result


def _sanitize_worker_estimate_sections(sections, allowed_items=None, estimate_id=None):
    money_keys = (
        "priceSmeta", "price_smeta", "priceWork", "priceMaterial", "totalWork", "totalMaterial", "lineTotal",
        "currentTotal", "total", "sum", "amount", "totalSum", "workTotal",
        "materialTotal", "workSum", "materialSum", "currentWork", "currentMaterial",
        "customerPricePerUnit", "customerTotal", "baseUnitPrice", "baseTotal",
        "baseWork", "baseMaterial", "basePrice", "baseSum", "baseAmount",
        "costCoefficient", "coefficient", "index", "indexValue", "currentIndex",
        "priceBase", "costIndex", "price", "estimatedCost", "resourceCost", "executionPricePerUnit",
        "internalPricePerUnit", "masterPricePerUnit", "contractorPricePerUnit",
        "executorPricePerUnit", "executionPriceMode", "executionCoefficient",
        "masterCoefficient", "contractorCoefficient", "priceBrigade",
        "purchasePrice", "supplierPrice", "priceSupplier",
        "margin", "profit", "marginPercent",
    )
    allowed_by_key = set()
    allowed_by_name = set()
    if allowed_items is not None:
        for row in allowed_items or []:
            item_key = str(row.get("estimate_item_key") or row.get("estimateItemKey") or "").strip()
            if item_key:
                allowed_by_key.add(item_key)
            section_name = str(row.get("estimate_section") or row.get("section") or "").strip().lower()
            description = str(row.get("description") or row.get("name") or "").strip().lower()
            if description:
                allowed_by_name.add((section_name, description))
    sanitized_sections = []
    for section_idx, section in enumerate(sections or []):
        if not isinstance(section, dict):
            continue
        items = []
        section_name = str(section.get("name") or "").strip()
        for item_idx, item in enumerate(section.get("items") or []):
            if not isinstance(item, dict):
                continue
            if _worker_estimate_item_kind_for_sanitize(item) in ("material", "equipment", "transport", "note", "adjustment"):
                continue
            if allowed_items is not None:
                item_keys = _estimate_item_key_candidates(item, estimate_id, section_idx, item_idx)
                name_key = (section_name.lower(), str(item.get("name") or "").strip().lower())
                has_allowed_key = any(item_key in allowed_by_key for item_key in item_keys)
                if item_keys and not has_allowed_key and name_key not in allowed_by_name:
                    continue
                if not item_keys and name_key not in allowed_by_name:
                    continue
            cleaned = dict(item)
            for key in money_keys:
                if key in cleaned:
                    cleaned[key] = 0
            # The cabinet must not rebuild estimateId:section:item from the
            # compacted list. A removed material or section would point the
            # next work at the previous naryad.
            explicit_key = str(cleaned.get("estimateItemKey") or cleaned.get("estimate_item_key") or "").strip()
            if estimate_id is not None and not explicit_key:
                cleaned["estimateItemKey"] = f"{int(estimate_id)}:{section_idx}:{item_idx}"
            items.append(cleaned)
        if items:
            cleaned_section = dict(section)
            cleaned_section["items"] = items
            sanitized_sections.append(cleaned_section)
    return sanitized_sections


def _worker_allowed_estimate_items_for_scopes(cur, user: dict, scopes: list[tuple[str, str]]):
    if user.get("role") not in WORKER_EXECUTION_ROLES or not scopes:
        return {}
    unique_scopes = []
    seen = set()
    for project_scope, package_scope in scopes:
        key = ((project_scope or "").strip(), (package_scope or "Основная").strip() or "Основная")
        if key[0] and key not in seen:
            seen.add(key)
            unique_scopes.append(key)
    if not unique_scopes:
        return {}
    conditions = []
    company_id = _positive_int_or_none(user.get("companyId") or user.get("company_id"))
    if not company_id or not _positive_int_or_none(user.get("id")):
        return {}
    # New assignments store the authenticated user id.  Older demo data may
    # still contain the linked staff id in contractor_id; accept that legacy
    # value only through an active, same-company user_company_roles mapping.
    params = [company_id, user['id'], user['id']]
    for project_scope, package_scope in unique_scopes:
        conditions.append("(bc.project_name=%s AND COALESCE(NULLIF(bci.work_package,''),'Основная')=%s)")
        params.extend([project_scope, package_scope])
    cur.execute(f"""SELECT bc.project_name,
                           COALESCE(NULLIF(bci.work_package,''),'Основная') AS work_package,
                           COALESCE(bci.estimate_section,'') AS estimate_section,
                           COALESCE(bci.description,'') AS description,
                           COALESCE(bci.estimate_item_key,'') AS estimate_item_key
                    FROM brigade_contract_items bci
                    JOIN brigade_contracts bc ON bc.id=bci.contract_id
                    WHERE COALESCE(bc.status,'') <> 'Аннулирован'
                      AND bc.company_id=%s
                      AND (bc.contractor_id=%s OR EXISTS (
                          SELECT 1 FROM user_company_roles legacy_link
                           WHERE legacy_link.company_id=bc.company_id
                             AND legacy_link.user_id=%s
                             AND legacy_link.staff_id=bc.contractor_id
                             AND COALESCE(legacy_link.active, TRUE) IS TRUE
                             -- A legacy staff reference is only safe when the
                             -- numeric id is not also a real user id.  If it
                             -- collides, the canonical user-id path above is
                             -- the only permitted interpretation.
                             AND NOT EXISTS (
                                 SELECT 1 FROM users canonical_user
                                  WHERE canonical_user.id=bc.contractor_id
                             )
                      ))
                      AND ({" OR ".join(conditions)})""", tuple(params))
    allowed = {}
    for row in cur.fetchall() or []:
        project_scope = row[0] if not isinstance(row, dict) else row.get("project_name")
        package_scope = row[1] if not isinstance(row, dict) else row.get("work_package")
        estimate_section = row[2] if not isinstance(row, dict) else row.get("estimate_section")
        description = row[3] if not isinstance(row, dict) else row.get("description")
        estimate_item_key = row[4] if not isinstance(row, dict) else row.get("estimate_item_key")
        allowed.setdefault((project_scope or "", package_scope or "Основная"), []).append({
            "estimate_section": estimate_section or "",
            "description": description or "",
            "estimate_item_key": estimate_item_key or "",
        })
    return allowed


def _sanitize_worker_estimate_total(user: dict, total):
    return 0 if user.get("role") in LIMITED_ROLES or user.get("role") in WORKER_EXECUTION_ROLES else float(total or 0)


def _estimate_item_total_for_summary(item: dict) -> float:
    item = item or {}
    qty = _safe_float(item.get("quantity"))
    if item.get("isImported"):
        line_total = _safe_float(item.get("lineTotal") or item.get("currentTotal"))
        if line_total:
            return line_total
        work_total = _safe_float(item.get("totalWork") or item.get("workTotal") or item.get("workSum"))
        material_total = _safe_float(item.get("totalMaterial") or item.get("materialTotal") or item.get("materialSum"))
        if work_total or material_total:
            return work_total + material_total
        for field in ("lineTotal", "currentTotal", "total", "amount", "sum", "totalSum", "estimatedCost"):
            total = _safe_float(item.get(field))
            if total:
                return total
    work = _safe_float(item.get("priceWork"))
    material = _safe_float(item.get("priceMaterial"))
    if min(qty, work, material) < 0:
        return 0
    return float(cents(Decimal(str(qty)) * (Decimal(str(work)) + Decimal(str(material)))))


def _estimate_sections_total_for_summary(sections) -> float:
    total = Decimal(0)
    for sec in sections or []:
        for item in (sec or {}).get("items", []) or []:
            total += cents(_estimate_item_total_for_summary(item))
    return float(total)


def _estimate_work_packages(sections, header_package="Основная"):
    values = []

    def add(value):
        value = str(value or "").strip()
        if value and value not in values:
            values.append(value)

    add(header_package)
    for section in sections or []:
        if not isinstance(section, dict):
            continue
        add(section.get("workPackage") or section.get("work_package"))
        for item in section.get("items") or []:
            if not isinstance(item, dict):
                continue
            add(item.get("workPackage") or item.get("work_package"))
    return values


def _estimate_response_payload_from_row(r, sections, *, sections_loaded: bool, total_override=None):
    summary_total = (
        _estimate_sections_total_for_summary(sections)
        if total_override is None
        else round(_safe_float(total_override), 2)
    )
    work_packages = []
    for section in sections or []:
        if not isinstance(section, dict):
            continue
        for item in section.get("items") or []:
            if not isinstance(item, dict):
                continue
            package = str(item.get("workPackage") or item.get("work_package") or "").strip()
            if package and package not in work_packages:
                work_packages.append(package)
    header_package = str(r[7] or "Основная").strip() or "Основная"
    if header_package not in work_packages:
        work_packages.insert(0, header_package)
    return {
        "id": r[0],
        "companyId": r[13],
        "revision": int(r[14]),
        "projectId": r[1],
        "projectName": r[2],
        "name": r[3],
        "version": r[4],
        "sections": sections if sections_loaded else [],
        "sectionsLoaded": bool(sections_loaded),
        "summaryTotal": summary_total,
        "total": summary_total,
        "smetaType": r[6] or "Заказчик",
        "workPackage": r[7] or "Основная",
        "workPackages": work_packages,
        "isTemplate": bool(r[8]),
        "status": r[9] or "Черновик",
        "createdAt": str(r[10]) if r[10] else "",
        "versionCount": int(r[11] or 0),
        "latestVersionAt": str(r[12]) if r[12] else "",
    }

def _estimate_reconciliation_text_key(value):
    return re.sub(r"[^a-zа-я0-9]+", " ", str(value or "").lower().replace("ё", "е")).strip()


def _estimate_reconciliation_item_sums(item, section_name=""):
    item = item or {}
    qty = _safe_float(item.get("quantity"))
    try:
        item_type = _estimate_item_type_backend(item, section_name)
    except Exception:
        item_type = str(item.get("itemType") or item.get("type") or "").strip().lower() or "work"
    if item_type == "note":
        return 0.0, 0.0, 0.0
    if item_type == "adjustment":
        for field in ("lineTotal", "currentTotal", "total", "sum", "amount", "totalSum", "estimatedCost"):
            if item.get(field) is not None:
                total = _safe_float(item.get(field))
                if total:
                    return 0.0, 0.0, total
        return 0.0, 0.0, 0.0
    if item.get("isImported"):
        work_total = _safe_float(item.get("totalWork") or item.get("workTotal") or item.get("workSum"))
        material_total = _safe_float(item.get("totalMaterial") or item.get("materialTotal") or item.get("materialSum"))
        if work_total or material_total:
            return work_total, material_total, work_total + material_total
        line_total = _safe_float(
            item.get("lineTotal")
            or item.get("currentTotal")
            or item.get("total")
            or item.get("sum")
            or item.get("amount")
            or item.get("totalSum")
            or item.get("estimatedCost")
        )
        if line_total:
            if item_type in ("material", "equipment", "transport"):
                return 0.0, line_total, line_total
            return line_total, 0.0, line_total
    work = qty * _safe_float(item.get("priceWork"))
    material = qty * _safe_float(item.get("priceMaterial"))
    return work, material, work + material


def _estimate_reconciliation_rows(estimate_id, sections):
    grouped = {}
    for section_idx, section in enumerate(sections or []):
        if not isinstance(section, dict):
            continue
        section_name = section.get("name") or "Без раздела"
        for item_idx, item in enumerate(section.get("items") or []):
            if not isinstance(item, dict):
                continue
            try:
                item_type = _estimate_item_type_backend(item, section_name)
            except Exception:
                item_type = str(item.get("itemType") or item.get("type") or "").strip().lower() or "work"
            if item_type == "note":
                continue
            qty = _safe_float(item.get("quantity"))
            work_sum, material_sum, total = _estimate_reconciliation_item_sums(item, section_name)
            unit = str(item.get("unit") or "").strip()
            name = str(item.get("name") or item.get("description") or "Без названия").strip()
            key = "|".join([
                _estimate_reconciliation_text_key(section_name),
                _estimate_reconciliation_text_key(name),
                _estimate_reconciliation_text_key(unit),
            ]) or "row:" + str(section_idx) + ":" + str(item_idx)
            row = {
                "key": key,
                "section": section_name,
                "name": name,
                "itemType": item_type,
                "unit": unit,
                "qty": qty,
                "workSum": work_sum,
                "materialSum": material_sum,
                "sum": total,
                "unitPrice": (total / qty) if qty else 0,
            }
            if key not in grouped:
                grouped[key] = row
                continue
            prev = grouped[key]
            merged_qty = _safe_float(prev.get("qty")) + qty
            merged_sum = _safe_float(prev.get("sum")) + total
            grouped[key] = {
                **prev,
                "section": prev.get("section") if prev.get("section") == section_name else "Несколько разделов",
                "qty": merged_qty,
                "workSum": _safe_float(prev.get("workSum")) + work_sum,
                "materialSum": _safe_float(prev.get("materialSum")) + material_sum,
                "sum": merged_sum,
                "unitPrice": (merged_sum / merged_qty) if merged_qty else 0,
            }
    return list(grouped.values())


def _load_estimate_reconciliation_source(cur, estimate_id, current_user):
    require_estimate_access(cur, estimate_id, current_user)
    cur.execute("""SELECT id, project_id, project_name, name, version, sections_json,
                          COALESCE(smeta_type,'Заказчик'), COALESCE(NULLIF(work_package,''),'Основная'),
                          COALESCE(status,'Черновик'), created_at, company_id
                   FROM estimates WHERE id=%s""", (estimate_id,))
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Смета не найдена")
    try:
        sections = json.loads(row[5]) if row[5] else []
    except Exception:
        sections = []
    sections, _ = _normalize_estimate_adjustment_rows(sections)
    total = _estimate_sections_total_for_summary(sections)
    return row, sections, total


def _build_estimate_reconciliation_diff(base_estimate_id, base_sections, base_total, next_estimate_id, next_sections, next_total):
    base_rows = _estimate_reconciliation_rows(base_estimate_id, base_sections)
    next_rows = _estimate_reconciliation_rows(next_estimate_id, next_sections)
    base_map = {r["key"]: r for r in base_rows}
    next_map = {r["key"]: r for r in next_rows}
    added, removed, changed = [], [], []
    for next_row in next_rows:
        base_row = base_map.get(next_row["key"])
        if not base_row:
            added.append({**next_row, "impact": _safe_float(next_row.get("sum"))})
            continue
        qty_changed = abs(_safe_float(next_row.get("qty")) - _safe_float(base_row.get("qty"))) > 0.0001
        price_changed = abs(_safe_float(next_row.get("unitPrice")) - _safe_float(base_row.get("unitPrice"))) > 0.01
        sum_changed = abs(_safe_float(next_row.get("sum")) - _safe_float(base_row.get("sum"))) > 0.5
        if qty_changed or price_changed or sum_changed:
            changed.append({
                "base": base_row,
                "next": next_row,
                "impact": _safe_float(next_row.get("sum")) - _safe_float(base_row.get("sum")),
            })
    for base_row in base_rows:
        if base_row["key"] not in next_map:
            removed.append({**base_row, "impact": -_safe_float(base_row.get("sum"))})
    sort_key = lambda row: abs(_safe_float(row.get("impact")))
    return {
        "added": sorted(added, key=sort_key, reverse=True),
        "removed": sorted(removed, key=sort_key, reverse=True),
        "changed": sorted(changed, key=sort_key, reverse=True),
        "baseTotal": round(_safe_float(base_total), 2),
        "nextTotal": round(_safe_float(next_total), 2),
        "impact": round(_safe_float(next_total) - _safe_float(base_total), 2),
        "nextRows": next_rows,
    }


def _estimate_reconciliation_name_score(left, right):
    a = _estimate_reconciliation_text_key(left)
    b = _estimate_reconciliation_text_key(right)
    if not a or not b:
        return 0
    if a == b:
        return 1
    if a in b or b in a:
        return 0.92
    aw = [w for w in a.split(" ") if len(w) > 3]
    bw = [w for w in b.split(" ") if len(w) > 3]
    if not aw or not bw:
        return 0
    return len([w for w in aw if w in bw]) / max(len(aw), len(bw))


def _estimate_reconciliation_find_candidate(change, rows):
    names = [str(change.get(k) or "").strip() for k in ("estimate_item_name", "description")]
    names = [n for idx, n in enumerate(names) if n and n not in names[:idx]]
    if not names:
        return None
    unit_key = _estimate_reconciliation_text_key(change.get("unit"))
    section_key = _estimate_reconciliation_text_key(change.get("section_name"))
    best = None
    for row in rows or []:
        row_unit_key = _estimate_reconciliation_text_key(row.get("unit"))
        if unit_key and row_unit_key and unit_key != row_unit_key:
            continue
        section_bonus = 0.08 if section_key and section_key == _estimate_reconciliation_text_key(row.get("section")) else 0
        score = min(0.99, max(_estimate_reconciliation_name_score(name, row.get("name")) for name in names) + section_bonus)
        if score >= 0.72 and (not best or score > best["score"]):
            best = {"row": row, "score": score}
    return best


def _estimate_reconciliation_change_required(change):
    change_type = change.get("change_type") or "Работа вне сметы"
    base = _safe_float(change.get("base_quantity"))
    delta = _safe_float(change.get("delta_quantity") or change.get("quantity"))
    raw = _safe_float(change.get("new_required_quantity"))
    if raw <= 0 and (base > 0 or delta > 0):
        raw = max(0, base - delta) if change_type == "Исключение объёма" else base + delta
    return raw or delta


def _estimate_reconciliation_change_items(
    cur,
    reconciliation_id,
    company_id,
    project_id,
    work_package,
    base_estimate_id,
    next_estimate_id,
    diff,
):
    cols = """id, description, unit, quantity, price, total, change_type, estimate_id,
              section_name, estimate_item_name, base_quantity, new_required_quantity,
              delta_quantity, included_in_estimate_id, reason, status"""
    cur.execute(f"""SELECT {cols} FROM unexpected_works
                   WHERE company_id=%s AND project_id=%s
                     AND (status = ANY(%s) OR status='Включено в новую смету')
                     AND COALESCE(status,'') <> 'Аннулировано'
                   ORDER BY id""", (company_id, project_id, list(ESTIMATE_CHANGE_APPROVED_STATUSES)))
    changes = cur.fetchall() or []
    priority_rows = [
        *[{**r, "_kind": "Добавлена"} for r in diff.get("added", [])],
        *[{**x.get("next", {}), "_kind": "Изменена"} for x in diff.get("changed", [])],
        *[{**r, "_kind": "Найдена"} for r in diff.get("nextRows", [])],
    ]
    inserted = 0
    for r in changes:
        change = {
            "id": r[0],
            "description": r[1] or "",
            "unit": r[2] or "",
            "quantity": _safe_float(r[3]),
            "price": _safe_float(r[4]),
            "total": _safe_float(r[5]),
            "change_type": r[6] or "Работа вне сметы",
            "estimate_id": r[7],
            "section_name": r[8] or "",
            "estimate_item_name": r[9] or "",
            "base_quantity": _safe_float(r[10]),
            "new_required_quantity": _safe_float(r[11]),
            "delta_quantity": _safe_float(r[12]),
            "included_in_estimate_id": r[13],
            "reason": r[14] or "",
            "status": r[15] or "",
        }
        if change["estimate_id"] and int(change["estimate_id"]) not in (int(base_estimate_id), int(next_estimate_id)):
            continue
        change_scope = (change["section_name"] or "").strip()
        if not change["estimate_id"] and change_scope and work_package and change_scope not in (work_package, "Основная"):
            continue
        candidate = _estimate_reconciliation_find_candidate(change, priority_rows)
        required_qty = _estimate_reconciliation_change_required(change)
        signed_total = -abs(change["total"]) if change["change_type"] == "Исключение объёма" else change["total"]
        included = str(change.get("included_in_estimate_id") or "") == str(next_estimate_id)
        decision = "Остаётся отдельной допработой"
        confidence = 0
        if included:
            decision = "Включено в новую смету"
            confidence = 1
        elif candidate:
            confidence = _safe_float(candidate.get("score"))
            candidate_qty = _safe_float(candidate["row"].get("qty"))
            if change["change_type"] == "Исключение объёма":
                decision = "Проверить исключение объёма в новой смете"
            elif not required_qty or candidate_qty >= required_qty * 0.95:
                decision = "Проверить включение в новую смету"
            else:
                decision = "Проверить частичное включение в новую смету"
        target_row = candidate["row"] if candidate else None
        cur.execute("""INSERT INTO estimate_reconciliation_items
                       (reconciliation_id, item_type, section_name, item_name, unit,
                        base_quantity, next_quantity, base_unit_price, next_unit_price,
                        base_total, next_total, impact, decision, confidence, notes,
                        old_row_json, new_row_json, unexpected_work_id)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (reconciliation_id, "estimate_change", change["section_name"],
                     change["estimate_item_name"] or change["description"], change["unit"],
                     change["base_quantity"], _safe_float(target_row.get("qty")) if target_row else 0,
                     change["price"], _safe_float(target_row.get("unitPrice")) if target_row else 0,
                     change["base_quantity"] * change["price"], _safe_float(target_row.get("sum")) if target_row else 0,
                     signed_total, decision, confidence, change["reason"],
                     json.dumps(change, ensure_ascii=False),
                     json.dumps(target_row or {}, ensure_ascii=False),
                     change["id"]))
        inserted += 1
    return inserted


def _estimate_reconciliation_item_payload(r):
    return {
        "id": r[0],
        "reconciliationId": r[1],
        "itemType": r[2] or "",
        "sectionName": r[3] or "",
        "itemName": r[4] or "",
        "unit": r[5] or "",
        "baseQuantity": float(r[6] or 0),
        "nextQuantity": float(r[7] or 0),
        "baseUnitPrice": float(r[8] or 0),
        "nextUnitPrice": float(r[9] or 0),
        "baseTotal": float(r[10] or 0),
        "nextTotal": float(r[11] or 0),
        "impact": float(r[12] or 0),
        "decision": r[13] or "",
        "confidence": float(r[14] or 0),
        "notes": r[15] or "",
        "oldRow": json.loads(r[16]) if r[16] else {},
        "newRow": json.loads(r[17]) if r[17] else {},
        "unexpectedWorkId": r[18],
        "createdAt": str(r[19]) if r[19] else "",
    }


def _estimate_reconciliation_payload(r, items=None):
    payload = {
        "id": r[0],
        "projectName": r[1] or "",
        "workPackage": r[2] or "Основная",
        "smetaType": r[3] or "Заказчик",
        "baseEstimateId": r[4],
        "nextEstimateId": r[5],
        "baseEstimateName": r[6] or "",
        "nextEstimateName": r[7] or "",
        "baseVersion": r[8] or "",
        "nextVersion": r[9] or "",
        "baseTotal": float(r[10] or 0),
        "nextTotal": float(r[11] or 0),
        "impact": float(r[12] or 0),
        "changedCount": int(r[13] or 0),
        "addedCount": int(r[14] or 0),
        "removedCount": int(r[15] or 0),
        "status": r[16] or "Черновик",
        "notes": r[17] or "",
        "createdBy": r[18] or "",
        "approvedBy": r[19] or "",
        "approvedAt": str(r[20]) if r[20] else "",
        "createdAt": str(r[21]) if r[21] else "",
        "updatedAt": str(r[22]) if r[22] else "",
    }
    if len(r) > 23:
        payload["itemCount"] = int(r[23] or 0)
        payload["reviewCount"] = int(r[24] or 0)
    if items is not None:
        payload["items"] = items
    return payload

def _norm_list(value):
    if isinstance(value, list):
        return [str(v).strip() for v in value if str(v).strip()]
    if not value:
        return []
    if isinstance(value, str):
        raw = value.strip()
        if not raw:
            return []
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list):
                return [str(v).strip() for v in parsed if str(v).strip()]
        except Exception:
            pass
        return [v.strip() for v in raw.replace("\n", ",").split(",") if v.strip()]
    return []

def _safe_float(value, default=0.0):
    try:
        if value is None or value == "":
            return default
        if isinstance(value, str):
            text = value.strip().replace("\xa0", " ").replace(" ", "").replace(",", ".")
            if not text:
                return default
            return float(text)
        return float(value)
    except Exception:
        return default

def _estimate_item_type_backend(item: dict, section_name: str = "") -> str:
    raw = str(item.get("itemType") or item.get("type") or item.get("kind") or "").lower()
    text = _norm_key_text((item.get("name") or "") + " " + section_name)
    source_code = str(item.get("sourceCode") or item.get("obosn") or item.get("code") or "").strip()
    material_markers = ("смесь", "ротбанд", "кнауф", "цемент", "цементн", "штукатурка", "штукатурк", "шпатлевка", "шпатлевк", "шпаклевка", "шпаклевк", "пескобетон", "наливн", "ровнител", "затир", "клей", "краска", "акрил", "грунтовка", "грунтовк", "кабель", "провод", "гофра", "лист гкл", "гклв", "гипрок", "гвлв", "гипсовол", "аквапан", "профиль", "саморез", "шуруп", "самонар", "анкер", "болт", "гайк", "шайб", "прессшайб", "дюб", "кирпич", "бетон", "плитка", "плитк", "керамическ", "керамогранит", "гранит", "livorno", "ливорно", "axima", "аксима", "пвх", "уголок", "подвес", "маяк", "рейк", "лента", "серпян", "панель", "плинтус", "наличник", "металлочереп", "черепиц", "монтеррей", "кровл", "кроншт", "направл", "фитинг", "муфт", "тройник", "отвод", "нипп", "переход", "заглуш", "коллект", "клапан", "американ", "воздухоотвод", "радиатор", "бимет", "светиль", "светодиод", "прожектор", "ламп", "розет", "выключ", "автомат", "узо", "щит", "ппр", "ppr", "полипроп", "канализ", "доска", "брус", "фанер", "осп", "osb", "гвозд", "шпил", "перфолента")
    strong_work_markers = ("монтаж", "установка", "устройство", "демонтаж", "разбор", "разборка", "прокладка", "замена", "подключение", "снятие", "очистка", "ремонт", "облицовка", "окраска", "кладка", "стяжка", "отбивка", "отбивк", "грунтование")
    source_looks_work = bool(re.match(r"^(ГЭСН|ФЕР|ТЕР)", source_code, re.I))
    source_looks_resource = bool(re.match(r"^\d{2,}[-/]\d+", source_code) or re.match(r"^\d{3,}$", source_code) or re.match(r"^(ТЦ_|ФСБЦ|ФССЦ)", source_code, re.I))
    total_work = _float_or_zero(item.get("totalWork") or item.get("workTotal") or item.get("workSum"))
    total_material = _float_or_zero(item.get("totalMaterial") or item.get("materialTotal") or item.get("materialSum"))
    line_total = _estimate_import_line_total_backend(item)
    imported_work_money_only = bool(item.get("isImported")) and raw in ("work", "работа", "works", "работы") and total_work > 0 and total_material <= 0 and line_total >= 0
    if item.get("isImported") and item.get("importKind") == "aggregate_material" and total_material > 0 and total_work <= 0:
        return "material"
    if raw in ("adjustment", "корректировка", "note", "примечание", "overhead", "накладные"):
        return "other"
    if imported_work_money_only and not source_looks_resource:
        return "work"
    if raw in ("work", "работа", "works", "работы") and item.get("isImported") and source_looks_work:
        return "work"
    if raw in ("work", "работа", "works", "работы") and item.get("isImported"):
        if (source_looks_resource or any(m in text for m in material_markers)) and not any(w in text for w in strong_work_markers):
            return "material"
    if raw in ("work", "работа", "works", "работы"):
        return "work"
    if raw in ("material", "материал", "materials", "материалы") or "материал" in raw:
        return "material"
    if raw in ("equipment", "оборудование", "delivery", "доставка", "transport", "other", "прочее"):
        return "other"
    if any(m in text for m in material_markers) and not any(w in text for w in strong_work_markers):
        return "material"
    return "work"

def _round_norm_qty(qty) -> float:
    q = _safe_float(qty)
    if q <= 0:
        return 0
    if q >= 100:
        import math
        return float(math.ceil(q))
    if q >= 10:
        return round(q, 1)
    return round(q, 2)

def _convert_norm_material_qty(material_name: str, qty, from_unit: str, to_unit: str):
    import re
    from_key = _norm_base_unit(from_unit)
    to_key = _norm_base_unit(to_unit)
    q = _safe_float(qty)
    if from_key == to_key:
        return q, "единицы совпадают"
    name = _norm_key_text(material_name or "")
    if {from_key, to_key} == {"т", "кг"}:
        return (q * 1000, "1 т = 1000 кг") if from_key == "т" else (q / 1000, "1000 кг = 1 т")
    if any(w in name for w in ("краск", "эмал", "грунтов", "лак")) and {from_key, to_key} == {"л", "кг"}:
        density = 1.4
        return (q * density, "1 л ≈ 1.4 кг") if from_key == "л" else (q / density, "1 кг ≈ 0.71 л")
    if "цемент" in name and {from_key, to_key} == {"мешок", "кг"}:
        return (q * 50, "1 мешок = 50 кг") if from_key == "мешок" else (q / 50, "50 кг = 1 мешок")
    if any(w in name for w in ("штукатур", "шпаклев", "шпатлев", "клей", "пескобетон", "стяжк", "смесь")) and {from_key, to_key} == {"мешок", "кг"}:
        return (q * 25, "1 мешок ≈ 25 кг") if from_key == "мешок" else (q / 25, "25 кг ≈ 1 мешок")
    if "бетон" in name:
        if from_key == "м3" and to_key == "т":
            return q * 2.4, "1 м3 ≈ 2.4 т"
        if from_key == "т" and to_key == "м3":
            return q / 2.4, "1 т ≈ 0.42 м3"
    if any(w in name for w in ("арматур", "арм")) and {from_key, to_key} == {"м", "кг"}:
        weights = {6: 0.222, 8: 0.395, 10: 0.617, 12: 0.888, 14: 1.21, 16: 1.58, 18: 2.0, 20: 2.47, 22: 2.98, 25: 3.85, 28: 4.83, 32: 6.31}
        m = re.search(r"(?:Ø|Ф|ф)?\s*(\d{1,2})\s*мм", material_name or "")
        diameter = int(m.group(1)) if m else None
        factor = weights.get(diameter)
        if factor:
            return (q * factor, f"1 м ≈ {factor:g} кг") if from_key == "м" else (q / factor, f"1 кг ≈ {1/factor:.3f} м")
    return None

def _sql_norm_unit(column: str = "unit") -> str:
    # Keep SQL lookup normalization equivalent to _norm_base_unit().
    if not all(ch.isalnum() or ch in "._" for ch in column):
        column = "unit"
    raw = "LOWER(REPLACE(REPLACE(REPLACE(REPLACE(TRIM(COALESCE(" + column + ",'')),'²','2'),'³','3'),'.',''),' ',''))"
    return (
        "(CASE "
        "WHEN " + raw + " IN ('лист','листа','листов','лис') THEN 'лист' "
        "WHEN " + raw + " IN ('меш','мешок','мешка','мешков','мешки') THEN 'мешок' "
        "WHEN " + raw + " IN ('мп','пм','погм','погметр','метр','метра','метров') THEN 'м' "
        "WHEN " + raw + " IN ('квм','квадратныйметр','квадратногометра','квадратныхметров') THEN 'м2' "
        "WHEN " + raw + " IN ('кубм','кубическийметр','кубическогометра','кубическихметров') THEN 'м3' "
        "ELSE " + raw + " END)"
    )

def _estimate_scaled_unit(value: str) -> tuple[int, str]:
    import re
    raw = str(value or "").strip().replace("\xa0", " ")
    raw = re.sub(r"\s+", " ", raw)
    m = re.match(r"^(\d{2,})\s*(.+)$", raw)
    if not m:
        return 1, raw
    factor = int(m.group(1) or 1)
    return (factor, m.group(2).strip()) if factor >= 10 else (1, raw)

def _estimate_imported_quantity(item: dict) -> float:
    qty = _safe_float(item.get("quantity"))
    if not item.get("isImported"):
        return qty
    unit_factor = _safe_float(item.get("unitFactor") or item.get("unit_factor"), 1)
    unit_factor = unit_factor if unit_factor > 0 else 1
    unit_scale, _ = _estimate_scaled_unit(item.get("unit") or "")
    raw_unit_scale, _ = _estimate_scaled_unit(item.get("rawUnit") or item.get("raw_unit") or "")
    factor = max(unit_factor, unit_scale, raw_unit_scale, 1)
    if factor <= 1:
        return qty
    source = None
    for key in ("rawQuantity", "raw_quantity", "quantityFinal", "quantity_final", "quantityBase", "quantity_base"):
        if item.get(key) not in (None, ""):
            source = _safe_float(item.get(key))
            break
    source = qty if source is None else source
    expected = source if abs(source) >= factor else source * factor
    if qty == 0:
        return expected
    inflated = abs(qty) > max(1000, abs(expected) * 10)
    scaled_unit_visible = unit_scale > 1 or raw_unit_scale > 1
    if inflated or scaled_unit_visible:
        return expected
    return qty

def _estimate_material_plan_issue_backend(item: dict, section_name: str = "") -> str:
    if _estimate_item_type_backend(item, section_name) != "material":
        return ""
    qty = _estimate_imported_quantity(item)
    unit = _norm_base_unit(item.get("unit") or "")
    raw_qty_present = any(item.get(key) not in (None, "") for key in ("rawQuantity", "raw_quantity", "quantityFinal", "quantity_final", "quantityBase", "quantity_base"))
    unit_factor = _safe_float(item.get("unitFactor") or item.get("unit_factor"), 1)
    unit_scale, _ = _estimate_scaled_unit(item.get("unit") or "")
    raw_unit_scale, _ = _estimate_scaled_unit(item.get("rawUnit") or item.get("raw_unit") or "")
    has_scale = unit_factor > 1 or unit_scale > 1 or raw_unit_scale > 1
    if qty <= 0:
        return "Количество материала не задано или меньше нуля"
    if item.get("isImported") and has_scale and not raw_qty_present and abs(_safe_float(item.get("quantity"))) > max(100000, abs(qty) * 100):
        return "Импортная ресурсная строка потеряла исходный объём. Проверьте строку перед закупкой"
    if abs(qty) > 10000000:
        return "Подозрительно большое количество. Проверь импорт сметы и исходную единицу измерения"
    if unit in ("шт", "компл") and abs(qty) > 1000000:
        return "Подозрительно большое штучное количество. Проверь ресурсную строку сметы"
    if not unit or unit == "1":
        return "Не распознана единица измерения материала"
    return ""


def _work_no_material_norm_reason(work_name: str = "", section_name: str = "") -> str:
    text = _norm_key_text((work_name or "") + " " + (section_name or ""))
    if any(w in text for w in ("демонтаж", "разбор", "разборка", "снятие", "отбивка")):
        return "Демонтажная/разборочная работа — материал по норме не требуется."
    if any(w in text for w in ("очистка", "обеспыливание", "пробивка", "погрузка", "перевозка", "затаривание")):
        return "Подготовительная или транспортная операция — материал по норме не требуется."
    if "без стоимости оборудования" in text or "ранее демонтирован" in text:
        return "Установка ранее демонтированного оборудования — новый материал по норме не требуется."
    return ""


def _norm_spec_text(value: str = "") -> str:
    import re
    text = str(value or "").lower().replace("ё", "е").replace(",", ".")
    text = text.replace("×", "х").replace("x", "х").replace("Ø", " диаметр ").replace("ø", " диаметр ")
    text = text.replace("–", "-").replace("—", "-")
    return re.sub(r"\s+", " ", text).strip()

def _norm_spec_num(value):
    try:
        return round(float(str(value or "").replace(",", ".")), 3)
    except Exception:
        return None

def _norm_unique_nums(items):
    return sorted({float(x) for x in items if x is not None})

def _norm_extract_diameters(value: str = "") -> list[float]:
    import re
    text = _norm_spec_text(value)
    out = []
    for m in re.finditer(r"(?:диаметр(?:ом)?|диам\.?|ф)\D{0,45}(\d{1,3}(?:\.\d+)?)(?:\s*х\s*(\d{1,3}(?:\.\d+)?))?", text):
        for raw in (m.group(1), m.group(2)):
            n = _norm_spec_num(raw)
            if n is not None and 6 <= n <= 250:
                out.append(n)
    return _norm_unique_nums(out)

def _norm_extract_rect_sizes(value: str = "") -> list[str]:
    import re
    text = _norm_spec_text(value)
    out = []
    for m in re.finditer(r"(\d{1,4})\s*х\s*(\d{1,4})(?:\s*х\s*(\d{1,4}))?\s*мм", text):
        nums = [int(x) for x in m.groups() if x]
        if len(nums) >= 2 and all(0 < n <= 2000 for n in nums):
            out.append("х".join(str(n) for n in nums))
    return sorted(set(out))

def _norm_extract_cable_sections(value: str = "") -> list[str]:
    import re
    text = _norm_spec_text(value)
    out = []
    for m in re.finditer(r"(\d{1,2})\s*х\s*(\d{1,2}(?:\.\d+)?)(?:\s*х\s*(\d{1,2}(?:\.\d+)?))?(?=\s*(?:мм2|мм²|кв\.?\s*мм|ок|нг|fr|ls|hf|$))", text):
        parts = []
        for raw in (m.group(1), m.group(2), m.group(3)):
            if not raw:
                continue
            n = _norm_spec_num(raw)
            if n is not None:
                parts.append(str(n).rstrip("0").rstrip(".").replace(".", ","))
        if len(parts) >= 2:
            out.append("х".join(parts))
    return sorted(set(out))

def _norm_specs_overlap(left: list, right: list) -> bool:
    return not left or not right or any(v in right for v in left)

def _norm_rule_specific_enough(rule: dict, work_text: str) -> bool:
    text = _norm_key_text(work_text or "")
    words = text.split()
    has_cable_word = any(
        w.startswith("кабел") or w.startswith("гофр") or (w.startswith("провод") and not w.startswith("трубопровод"))
        for w in words
    )
    rule_key = _norm_key_text(rule.get("rule_key") or "")
    material_text = _norm_key_text(" ".join(_norm_list(rule.get("material_keywords"))))
    material_words = material_text.split()
    is_cable_rule = (
        "cable" in rule_key or
        any(w in material_text for w in ("кабел", "utp", "ftp", "гофр", "кабель канал")) or
        any(w.startswith("провод") and not w.startswith("трубопровод") for w in material_words)
    )
    if is_cable_rule and "проклад" in text and not has_cable_word:
        return False
    if "cable_line" in rule_key and any(w in text for w in ("труба гофр", "гофрирован", "кабель канал", "короб", "лоток", "металлорукав")) and not any(w in text for w in ("затягивание", "прокладка кабел", "прокладка провод", "провод в короб", "кабель в короб")):
        return False
    if "pipe_insulation" in rule_key and not any(w in text for w in ("изоляц", "теплоизоляц", "утепл", "энергофлекс")):
        return False
    return True

def _norm_material_unit_compatible(rule: dict, material_name: str = "", material_unit: str = "") -> bool:
    rule_unit = _norm_base_unit(rule.get("material_unit") or "")
    unit = _norm_base_unit(material_unit or "")
    if not rule_unit or not unit or rule_unit == unit:
        return True
    material_text = _norm_key_text(material_name or "")
    pair = {rule_unit, unit}
    if pair == {"кг", "мешок"} and any(w in material_text for w in ("цемент", "штукатур", "шпаклев", "шпатлев", "клей", "пескобетон", "стяжк", "смесь")):
        return True
    if pair == {"л", "кг"} and any(w in material_text for w in ("краск", "эмал", "грунтов", "лак")):
        return True
    if pair == {"т", "кг"}:
        return True
    if pair == {"м", "кг"} and any(w in material_text for w in ("арматур", "арм")):
        return True
    return False

def _norm_material_family_compatible(rule: dict, material_name: str = "") -> bool:
    rule_key = _norm_key_text(rule.get("rule_key") or "")
    rule_text = _norm_key_text(" ".join([rule_key, rule.get("name") or "", " ".join(_norm_list(rule.get("material_keywords")))]))
    material_text = _norm_key_text(material_name or "")
    def has(words):
        return any(w in material_text for w in words)
    fitting_words = ("муфта", "угольник", "угол", "тройник", "переход", "кран", "фитинг", "отвод", "вентиль", "клапан")
    pipe_words = ("труба", "трубы", "трубн", "ppr", "pprc", "ppr c", "ppr-c", "полипропилен")
    pipe_clamp_words = ("хомут", "кронштейн", "клипс", "клипса", "скоба", "держатель", "опора", "подвес", "консоль")
    insulation_words = ("изоляц", "теплоизоляц", "утепл", "утеплител", "минераловат", "минвата", "вата", "изовер", "технониколь", "пенополиэтилен", "энергофлекс")
    fastener_words = ("дюбел", "дюбель", "саморез", "шуруп", "анкер", "гвозд", "болт")
    cable_words = ("кабель", "провод", "utp", "ftp", "sftp", "f-utp", "u-utp", "кпс", "ксвв", "кспв", "квп", "ввг", "nym", "frls", "frhf")
    cable_protection_words = ("кабель канал", "короб", "гофр", "гофра", "гофрирован", "труба пнд", "труба пвх", "трубы гибкие", "лоток", "металлорукав")
    cable_fastener_words = ("скоб", "хомут", "крепеж", "креплен", "клипс", "держатель", "дюбел", "дюбель", "саморез", "анкер", "болт", "шуруп")
    if "cable_fasteners" in rule_key:
        return has(cable_fastener_words)
    if "cable_line" in rule_key:
        return has(cable_words) and not has(cable_protection_words) and not has(cable_fastener_words)
    if "cable_protection" in rule_key:
        return has(cable_protection_words)
    if "cable_channel_box" in rule_key:
        return has(("кабель канал", "короб"))
    if "pipe_pp" in rule_key:
        return has(pipe_words) and not has(fitting_words) and not has(pipe_clamp_words) and not has(fastener_words)
    if "pipe_fittings" in rule_key:
        return has(fitting_words)
    if "pipe_clamps" in rule_key:
        return has(pipe_clamp_words)
    if "pipe_insulation" in rule_key:
        return has(insulation_words) and not has(fastener_words)
    if "thermal_insulation_board" in rule_key:
        return has(insulation_words) and not has(fastener_words)
    if "thermal_insulation_fasteners" in rule_key:
        return has(fastener_words) and has(("теплоизоляц", "изоляц"))
    if "radiator_connection_kit" in rule_key:
        return has(("комплект монтаж", "комплект подключ", "подключения радиатор", "радиаторный комплект"))
    if "radiator_mount" in rule_key:
        return has(("кронштейн", "консоль", "крепление радиатор", "крепеж радиатор", "комплект крепления"))
    if "изоляция труб" in rule_text:
        return has(insulation_words) and not has(fastener_words)
    if "трубопровод" in rule_text and has(fastener_words) and not has(pipe_clamp_words):
        return False
    return True

def _norm_material_spec_compatible(rule: dict, work_text: str = "", material_name: str = "") -> bool:
    rule_key = _norm_key_text(rule.get("rule_key") or "")
    work_diameters = _norm_extract_diameters(work_text)
    material_diameters = _norm_extract_diameters(material_name)
    diameter_rules = ("pipe_pp", "pipe_fittings", "pipe_clamps", "pipe_insulation", "cable_protection")
    if any(k in rule_key for k in diameter_rules) and not _norm_specs_overlap(work_diameters, material_diameters):
        return False
    if "cable_line" in rule_key and not _norm_specs_overlap(_norm_extract_cable_sections(work_text), _norm_extract_cable_sections(material_name)):
        return False
    if ("cable_channel_box" in rule_key or "cable_protection" in rule_key) and not _norm_specs_overlap(_norm_extract_rect_sizes(work_text), _norm_extract_rect_sizes(material_name)):
        return False
    return True

def _norm_rule_matches(rule: dict, work_name: str, section_name: str, material_name: str, work_unit: str = "", material_unit: str = "") -> bool:
    work_text = _norm_key_text((work_name or "") + " " + (section_name or ""))
    mat_text = _norm_key_text(material_name or "")
    work_words = _norm_list(rule.get("work_keywords"))
    block_words = _norm_list(rule.get("block_work_keywords"))
    material_words = _norm_list(rule.get("material_keywords"))
    if _work_no_material_norm_reason(work_name, section_name):
        return False
    if work_unit and rule.get("work_unit") and _norm_base_unit(work_unit) != _norm_base_unit(rule.get("work_unit")):
        return False
    if not _norm_rule_specific_enough(rule, work_text):
        return False
    if not _norm_material_unit_compatible(rule, material_name, material_unit):
        return False
    if not _norm_material_family_compatible(rule, material_name):
        return False
    if not _norm_material_spec_compatible(rule, (work_name or "") + " " + (section_name or ""), material_name):
        return False
    return (
        any(_norm_key_text(w) and _norm_key_text(w) in work_text for w in work_words) and
        not any(_norm_key_text(w) and _norm_key_text(w) in work_text for w in block_words) and
        any(_norm_key_text(w) and _norm_key_text(w) in mat_text for w in material_words)
    )


def _cursor_rows_as_dicts(cur, rows, columns=None):
    if columns is None:
        columns = [d[0] for d in (cur.description or [])]
    out = []
    for row in rows:
        if isinstance(row, dict):
            out.append(dict(row))
        else:
            out.append({columns[i]: row[i] for i in range(min(len(columns), len(row)))})
    return out

def _load_active_norm_rules(cur, project_name: str = "", estimate_id: int = None, *, company_id=None):
    cur.execute("""SELECT id, rule_key, name, work_keywords, block_work_keywords, material_keywords,
                          work_unit, material_unit, qty_per_unit, thickness_base_mm,
                          default_thickness_mm, label
                   FROM material_norms WHERE active=TRUE AND company_id IS NULL ORDER BY id""")
    base_rules = _cursor_rows_as_dicts(cur, cur.fetchall())
    if not project_name or not company_id:
        return base_rules
    params = [company_id, project_name]
    estimate_clause = ""
    if estimate_id:
        estimate_clause = "AND (estimate_id IS NULL OR estimate_id=%s)"
        params.append(estimate_id)
    cur.execute(f"""SELECT * FROM material_norm_overrides
                    WHERE active=TRUE AND company_id=%s AND project_name=%s {estimate_clause}
                    ORDER BY CASE WHEN estimate_id IS NULL THEN 1 ELSE 0 END, id DESC""", tuple(params))
    overrides = []
    for r in _cursor_rows_as_dicts(cur, cur.fetchall()):
        overrides.append({
            "id": r.get("base_norm_id"),
            "override_id": r.get("id"),
            "base_norm_id": r.get("base_norm_id"),
            "rule_key": "override_" + str(r.get("id")),
            "name": r.get("material_name") or r.get("label") or "Поправка нормы",
            "work_keywords": r.get("work_keywords"),
            "block_work_keywords": r.get("block_work_keywords"),
            "material_keywords": r.get("material_keywords"),
            "work_unit": r.get("work_unit"),
            "material_unit": r.get("material_unit"),
            "qty_per_unit": r.get("qty_per_unit"),
            "thickness_base_mm": r.get("thickness_base_mm"),
            "default_thickness_mm": r.get("default_thickness_mm"),
            "label": r.get("label") or ("Поправка объекта: " + str(r.get("qty_per_unit") or 0)),
            "project_name": r.get("project_name"),
            "estimate_id": r.get("estimate_id"),
            "reason": r.get("reason"),
        })
    return overrides + base_rules