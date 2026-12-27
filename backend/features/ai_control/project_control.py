"""AI findings, tasks and project AI control helpers.

Moved verbatim from backend/main.py. main.py re-exports these names so existing
callers, registrations and tests keep working. Names that still live in main.py
are installed by bind_main_dependencies before any call. Those call wrappers
read main.py's current function, so a test that replaces a helper on main.py is
still the one that runs. This module does not import backend.main.
"""

from fastapi import HTTPException
import hashlib
import json
import psycopg2.extras


# Filled by bind_main_dependencies. The names stay so the moved bodies are unchanged.
SYSTEM_PROJECT_NAME = None
_estimate_imported_quantity = None
_estimate_item_type_backend = None
_estimate_material_plan_issue_backend = None
_float_or_zero = None
_norm_base_unit = None
_norm_key_text = None
_norm_list = None
_positive_int_or_none = None
_row_get = None
_supply_work_package = None
_work_no_material_norm_reason = None
build_movement_review_task = None
get_db = None
require_project_access = None


def bind_main_dependencies(**deps):
    globals().update(deps)


AI_FINDING_SELECT = """
SELECT id,
       project_name as "projectName",
       finding_type as "findingType",
       category,
       severity,
       title,
       description,
       source,
       linked_entity_type as "linkedEntityType",
       linked_entity_id as "linkedEntityId",
       suggested_action as "suggestedAction",
       assigned_role as "assignedRole",
       assigned_to as "assignedTo",
       status,
       dedupe_key as "dedupeKey",
       created_by as "createdBy",
       created_by_id as "createdById",
       created_at as "createdAt",
       updated_at as "updatedAt"
FROM ai_findings
"""

AI_TASK_REPORT_OWNER_MATCH = """
r.task_id=ai_tasks.id
AND r.owner_scope=ai_tasks.owner_scope
AND r.company_id IS NOT DISTINCT FROM ai_tasks.company_id
AND r.project_id IS NOT DISTINCT FROM ai_tasks.project_id
""".strip()

AI_TASK_SELECT = f"""
SELECT id,
       finding_id as "findingId",
       project_name as "projectName",
       title,
       description,
       assigned_role as "assignedRole",
       assigned_to as "assignedTo",
       status,
       due_date as "dueDate",
       accepted_by as "acceptedBy",
       accepted_at as "acceptedAt",
       closed_by as "closedBy",
       closed_at as "closedAt",
       action_label as "actionLabel",
       action_payload as "actionPayload",
       dedupe_key as "dedupeKey",
       source_type as "sourceType",
       source_id as "sourceId",
       COALESCE((SELECT COUNT(*) FROM ai_task_reports r WHERE {AI_TASK_REPORT_OWNER_MATCH}),0) as "reportsCount",
       COALESCE((SELECT r.report_text FROM ai_task_reports r WHERE {AI_TASK_REPORT_OWNER_MATCH} ORDER BY r.created_at DESC, r.id DESC LIMIT 1),'') as "latestReportText",
       COALESCE((SELECT r.author_name FROM ai_task_reports r WHERE {AI_TASK_REPORT_OWNER_MATCH} ORDER BY r.created_at DESC, r.id DESC LIMIT 1),'') as "latestReportAuthor",
       (SELECT r.created_at FROM ai_task_reports r WHERE {AI_TASK_REPORT_OWNER_MATCH} ORDER BY r.created_at DESC, r.id DESC LIMIT 1) as "latestReportAt",
       created_at as "createdAt",
       updated_at as "updatedAt"
FROM ai_tasks
"""

AI_TASK_CLOSED_STATUSES = ("Закрыто", "Отклонено")

def _ai_task_dedupe_from_payload(action_payload: str) -> str:
    raw = action_payload or ""
    if not raw:
        return ""
    marker_prefixes = ("ESTIMATE_NORM_REVIEW:", "ESTIMATE_DIFF_REVIEW:", "ESTIMATE_CHANGE_RECONCILE:")
    try:
        payload = json.loads(raw)
        if isinstance(payload, dict):
            key = payload.get("dedupeKey") or payload.get("marker") or ""
            if not key and payload.get("type") == "material_norm_coverage":
                parts = [
                    payload.get("estimateId") or "",
                    payload.get("sectionName") or "",
                    payload.get("workName") or "",
                    payload.get("ruleKey") or "",
                ]
                key = "material_norm_coverage:" + hashlib.sha1("|".join(map(str, parts)).encode("utf-8")).hexdigest()
            if key:
                return str(key)[:255]
    except Exception:
        pass
    for prefix in marker_prefixes:
        if prefix in raw:
            marker = raw[raw.find(prefix):].split('"')[0].split("'")[0].split()[0]
            return marker[:255]
    return ""

def _ai_task_dedupe_key(data: dict) -> str:
    explicit = data.get("dedupeKey") or data.get("dedupe_key") or ""
    if explicit:
        return str(explicit)
    return _ai_task_dedupe_from_payload(data.get("actionPayload") or data.get("action_payload") or "")

def _close_duplicate_ai_tasks(cur, project_name: str, dedupe_key: str, keep_id: int = None, actor: str = "system", task_owner: dict = None):
    if not project_name or not dedupe_key:
        return
    try:
        from backend.features.ai_tasks.service import resolve_task_owner, task_owner_filter
    except ModuleNotFoundError:
        from features.ai_tasks.service import resolve_task_owner, task_owner_filter
    owner = task_owner or resolve_task_owner(cur, {"projectName": project_name}, system_project_name=SYSTEM_PROJECT_NAME)
    owner_sql, owner_params = task_owner_filter(owner)
    params = [actor or "system", project_name, dedupe_key, *owner_params]
    sql = """
        UPDATE ai_tasks
        SET status='Закрыто',
            closed_by=COALESCE(NULLIF(closed_by,''),%s),
            closed_at=COALESCE(closed_at,NOW()),
            updated_at=NOW()
        WHERE project_name=%s
          AND dedupe_key=%s
          AND status NOT IN ('Закрыто','Отклонено')
          AND """ + owner_sql
    if keep_id:
        sql += " AND id<>%s"
        params.append(keep_id)
    cur.execute(sql, params)

def _insert_ai_task(cur, data: dict, current_user: dict, task_owner: dict = None):
    try:
        from backend.features.ai_tasks.service import resolve_task_owner
    except ModuleNotFoundError:
        from features.ai_tasks.service import resolve_task_owner
    project_name = data.get("projectName") or data.get("project_name") or ""
    require_project_access(current_user, project_name)
    owner = task_owner or resolve_task_owner(cur, data, system_project_name=SYSTEM_PROJECT_NAME)
    project_name = owner["projectName"]
    dedupe_key = _ai_task_dedupe_key(data)
    assignment = None
    if owner.get("companyId"):
        assignment = _ai_assignment_api().manual_recipient(cur, owner["companyId"], project_name, data)
    if assignment is None:
        assignment = _normalize_ai_assignment(
            cur,
            project_name,
            data.get("assignedRole") or data.get("assigned_role") or "",
            data.get("assignedTo") or data.get("assigned_to") or "",
            data.get("assignmentGroup") or data.get("assignment_group") or "",
            company_id=owner.get("companyId"),
        )
    try:
        from backend.features.ai_tasks.source import resolve_assignment_source
    except ModuleNotFoundError:
        from features.ai_tasks.source import resolve_assignment_source
    source = resolve_assignment_source(data)
    cur.execute("""
        INSERT INTO ai_tasks (
            owner_scope, company_id, project_id, finding_id, project_name, title, description, assigned_role, assigned_to,
            status, due_date, action_label, action_payload, dedupe_key, source_type, source_id, created_by,
            created_by_id, created_at, updated_at
        ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,NULLIF(%s,'')::date,%s,%s,%s,%s,%s,%s,%s,NOW(),NOW())
        RETURNING id
    """, (
        owner["scope"],
        owner.get("companyId"),
        owner.get("projectId"),
        data.get("findingId") or data.get("finding_id") or source.get("findingId"),
        project_name,
        data.get("title") or "",
        data.get("description") or "",
        assignment.get("assignedRole") or "",
        assignment.get("assignedTo") or "",
        data.get("status") or "Новое",
        data.get("dueDate") or data.get("due_date") or "",
        data.get("actionLabel") or data.get("action_label") or "Принять к исполнению",
        data.get("actionPayload") or data.get("action_payload") or "",
        dedupe_key or source.get("dedupeKey") or "",
        source.get("sourceType") or None,
        source.get("sourceId") or None,
        current_user.get("name") or current_user.get("email") or "",
        current_user.get("id"),
    ))
    row = cur.fetchone()
    return row["id"] if isinstance(row, dict) else row[0]

def _ensure_ai_task_for_finding(cur, finding_id: int, finding: dict, current_user: dict):
    try:
        from backend.features.ai_tasks.service import resolve_task_owner, task_owner_filter
    except ModuleNotFoundError:
        from features.ai_tasks.service import resolve_task_owner, task_owner_filter
    task_owner = resolve_task_owner(
        cur,
        {"findingId": finding_id, "projectName": finding.get("projectName") or ""},
        system_project_name=SYSTEM_PROJECT_NAME,
    )
    owner_sql, owner_params = task_owner_filter(task_owner)
    dedupe_key = finding.get("dedupeKey") or ""
    linked_type = finding.get("linkedEntityType") or ""
    task_type = "work_room_link_review" if linked_type == "work_journal" else (
        "room_measurement_review" if linked_type in ("room", "room_window", "room_door") else ""
    )
    action_payload = json.dumps({
        "type": task_type,
        "projectName": finding.get("projectName") or "",
        "linkedEntityType": finding.get("linkedEntityType") or "",
        "linkedEntityId": finding.get("linkedEntityId") or "",
        "dedupeKey": dedupe_key,
    }, ensure_ascii=False)
    if dedupe_key:
        assignment = _normalize_ai_assignment(
            cur,
            finding.get("projectName") or "",
            finding.get("assignedRole") or "прораб",
            finding.get("assignedTo") or "",
            company_id=task_owner.get("companyId"),
        )
        cur.execute(
            AI_TASK_SELECT + " WHERE project_name=%s AND dedupe_key=%s AND status NOT IN ('Закрыто','Отклонено') AND " + owner_sql + " ORDER BY updated_at DESC, id DESC LIMIT 1",
            (finding.get("projectName"), dedupe_key, *owner_params)
        )
        existing = cur.fetchone()
        if existing:
            task_id = existing["id"] if isinstance(existing, dict) else existing[0]
            cur.execute("""
                UPDATE ai_tasks
                SET finding_id=%s, title=%s, description=%s, assigned_role=%s,
                    assigned_to=%s, action_label=%s, action_payload=%s, dedupe_key=%s,
                    updated_at=NOW()
                WHERE id=%s AND """ + owner_sql, (
                finding_id,
                finding.get("title") or "",
                finding.get("suggestedAction") or finding.get("description") or "",
                assignment.get("assignedRole") or "",
                assignment.get("assignedTo") or "",
                "Принять к исполнению",
                action_payload,
                dedupe_key,
                task_id,
                *owner_params,
            ))
            _close_duplicate_ai_tasks(cur, finding.get("projectName") or "", dedupe_key, task_id, current_user.get("name") or "system", task_owner)
            return None
    cur.execute(
        "SELECT id FROM ai_tasks WHERE finding_id=%s "
        "AND status NOT IN ('Закрыто','Отклонено') AND " + owner_sql + " LIMIT 1",
        (finding_id, *owner_params),
    )
    if cur.fetchone():
        return None
    return _insert_ai_task(cur, {
        "findingId": finding_id,
        "projectName": finding.get("projectName"),
        "title": finding.get("title"),
        "description": finding.get("suggestedAction") or finding.get("description") or "",
        "assignedRole": finding.get("assignedRole") or "прораб",
        "assignedTo": finding.get("assignedTo") or "",
        "status": "Новое",
        "actionLabel": "Принять к исполнению",
        "actionPayload": action_payload,
        "dedupeKey": dedupe_key,
    }, current_user, task_owner)

def _upsert_ai_finding(cur, finding: dict, current_user: dict, project_owner: dict = None):
    try:
        from backend.features.ai_findings.service import resolve_project_owner, upsert_finding
    except ModuleNotFoundError:
        from features.ai_findings.service import resolve_project_owner, upsert_finding
    project_name = finding.get("projectName") or ""
    if project_owner is None:
        require_project_access(current_user, project_name)
        owner = resolve_project_owner(cur, project_name)
    else:
        owner = project_owner
    return upsert_finding(
        cur,
        finding,
        current_user,
        owner,
        normalize_assignment=_normalize_ai_assignment,
        ensure_task=_ensure_ai_task_for_finding,
    )

def _ai_system_user(project_owner: dict = None):
    owner = dict(project_owner or {})
    company_id = _positive_int_or_none(owner.get("companyId"))
    project_name = str(owner.get("name") or "").strip()
    return {
        "id": None,
        "name": "ИИ-контроль",
        "role": "директор",
        "companyId": company_id,
        "company_id": company_id,
        "assignedProjects": [project_name] if project_name else [],
        "aiControlSystem": True,
    }

def _safe_project_list(value):
    if isinstance(value, list):
        return [str(x) for x in value if str(x or "").strip()]
    if not value:
        return []
    try:
        parsed = json.loads(value)
        if isinstance(parsed, list):
            return [str(x) for x in parsed if str(x or "").strip()]
    except Exception:
        pass
    return []

def _ai_assignment_api():
    try:
        from backend.features.ai_control import assignment as ai_assignment
    except ModuleNotFoundError:
        from features.ai_control import assignment as ai_assignment
    return ai_assignment

def _find_responsible(cur, project_name: str, roles: list[str], preferred_name: str = "", preferred_role: str = "", company_id=None):
    return _ai_assignment_api().find_responsible(
        cur, company_id, project_name, roles, preferred_name, preferred_role,
    )

def _ai_assignment(cur, project_name: str, group: str, preferred_name: str = "", company_id=None):
    return _ai_assignment_api().assignment(cur, company_id, project_name, group, preferred_name)

def _active_user_for_role(cur, project_name: str, role: str, preferred_name: str = "", company_id=None):
    return _ai_assignment_api().active_user_for_role(
        cur, company_id, project_name, role, preferred_name,
    )

def _normalize_ai_assignment(cur, project_name: str, assigned_role: str = "", assigned_to: str = "", group: str = "", company_id=None):
    return _ai_assignment_api().normalize_assignment(
        cur, project_name, assigned_role, assigned_to, group, company_id,
    )

def _ai_payload(payload: dict) -> str:
    return json.dumps(payload or {}, ensure_ascii=False)

def _upsert_ai_task(cur, data: dict, current_user: dict, task_owner: dict = None):
    try:
        from backend.features.ai_tasks.service import resolve_task_owner, task_owner_filter
    except ModuleNotFoundError:
        from features.ai_tasks.service import resolve_task_owner, task_owner_filter
    project_name = data.get("projectName") or data.get("project_name") or ""
    require_project_access(current_user, project_name)
    owner = task_owner or resolve_task_owner(cur, data, system_project_name=SYSTEM_PROJECT_NAME)
    owner_sql, owner_params = task_owner_filter(owner)
    assignment = _normalize_ai_assignment(
        cur,
        project_name,
        data.get("assignedRole") or data.get("assigned_role") or "",
        data.get("assignedTo") or data.get("assigned_to") or "",
        data.get("assignmentGroup") or data.get("assignment_group") or "",
        company_id=owner.get("companyId"),
    )
    data = {**data, "assignedRole": assignment.get("assignedRole") or "", "assignedTo": assignment.get("assignedTo") or ""}
    dedupe_key = _ai_task_dedupe_key(data)
    if dedupe_key:
        cur.execute(
            AI_TASK_SELECT + " WHERE project_name=%s AND dedupe_key=%s AND status NOT IN ('Закрыто','Отклонено') AND " + owner_sql + " ORDER BY updated_at DESC, id DESC LIMIT 1",
            (project_name, dedupe_key, *owner_params)
        )
        existing = cur.fetchone()
        if existing:
            task_id = existing["id"]
            cur.execute("""
                UPDATE ai_tasks
                SET title=%s, description=%s, assigned_role=%s, assigned_to=%s,
                    action_label=%s, action_payload=%s, dedupe_key=%s,
                    created_by=COALESCE(NULLIF(created_by,''),%s),
                    created_by_id=COALESCE(created_by_id,%s),
                    updated_at=NOW()
                WHERE id=%s AND """ + owner_sql, (
                data.get("title") or "",
                data.get("description") or "",
                data.get("assignedRole") or data.get("assigned_role") or "",
                data.get("assignedTo") or data.get("assigned_to") or "",
                data.get("actionLabel") or data.get("action_label") or "Открыть место",
                data.get("actionPayload") or data.get("action_payload") or "",
                dedupe_key,
                current_user.get("name") or current_user.get("email") or "",
                current_user.get("id"),
                task_id,
                *owner_params,
            ))
            _close_duplicate_ai_tasks(cur, project_name, dedupe_key, task_id, current_user.get("name") or "system", owner)
            return task_id, False
    task_id = _insert_ai_task(cur, data, current_user, owner)
    return task_id, True


def _create_warehouse_movement_review_task_safely(
    movement: dict,
    project_name: str,
    company_id: int,
    current_user: dict,
):
    """Create one idempotent estimate-review task after a completed movement."""
    if not (movement.get("estimateControl") or {}).get("needsReview"):
        return {}
    conn = None
    cur = None
    try:
        task = build_movement_review_task(
            movement_id=movement.get("id"),
            project_name=project_name,
            actor_name=movement.get("createdBy") or current_user.get("name") or "",
            estimate_control=movement.get("estimateControl") or {},
        )
        if not task:
            return {}
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        cur.execute(
            "SELECT id,name,company_id FROM projects WHERE name=%s AND company_id=%s ORDER BY id LIMIT 1",
            (project_name, company_id),
        )
        project = cur.fetchone()
        if not project:
            raise ValueError("Объект перемещения не найден в выбранной компании")
        assigned_role, assigned_to = "директор", ""
        for candidate_role in ("сметчик", "директор", "зам_директора"):
            cur.execute(
                """SELECT u.name,m.role
                     FROM user_company_roles m
                     JOIN users u ON u.id=m.user_id
                    WHERE m.company_id=%s
                      AND m.role=%s
                      AND COALESCE(m.active,TRUE)=TRUE
                      AND COALESCE(u.active,TRUE)=TRUE
                      AND (COALESCE(m.assigned_projects,'[]'::jsonb)='[]'::jsonb
                           OR COALESCE(m.assigned_projects,'[]'::jsonb) ? %s)
                    ORDER BY COALESCE(m.is_default,FALSE) DESC,m.id
                    LIMIT 1""",
                (company_id, candidate_role, project_name),
            )
            assignee = cur.fetchone()
            if assignee:
                assigned_role = assignee.get("role") or candidate_role
                assigned_to = assignee.get("name") or ""
                break
        task["assignedRole"] = assigned_role
        task["assignedTo"] = assigned_to
        task["actionPayload"] = _ai_payload(task.get("actionPayload") or {})
        task_owner = {
            "scope": "company",
            "companyId": int(company_id),
            "projectId": int(project.get("id")),
            "projectName": project.get("name") or project_name,
        }
        task_id, created = _upsert_ai_task(cur, task, current_user, task_owner)
        cur.execute(
            "UPDATE warehouse_movements SET estimate_review_task_id=%s WHERE id=%s AND company_id=%s",
            (task_id, movement.get("id"), company_id),
        )
        conn.commit()
        return {"taskId": task_id, "created": created}
    except Exception as exc:
        if conn:
            conn.rollback()
        print("WAREHOUSE MOVEMENT REVIEW TASK ERROR:", movement.get("id"), str(exc))
        return {}
    finally:
        if cur:
            cur.close()
        if conn:
            conn.close()

def _close_stale_ai_findings(cur, project_name: str, categories: list[str], active_keys: set[str], actor: str = "ИИ-контроль", project_owner: dict = None) -> int:
    if not project_name or not categories:
        return 0
    try:
        from backend.features.ai_findings.service import close_stale_findings, resolve_project_owner
    except ModuleNotFoundError:
        from features.ai_findings.service import close_stale_findings, resolve_project_owner
    owner = project_owner or resolve_project_owner(cur, project_name)
    return close_stale_findings(cur, owner, categories, active_keys, actor)

def _close_stale_ai_tasks(
    cur,
    project_name: str,
    prefixes: list[str],
    active_keys: set[str],
    actor: str = "ИИ-контроль",
    task_owner: dict = None,
) -> int:
    if not project_name or not prefixes:
        return 0
    try:
        from backend.features.ai_tasks.service import normalize_task_owner, task_owner_filter
    except ModuleNotFoundError:
        from features.ai_tasks.service import normalize_task_owner, task_owner_filter
    owner = normalize_task_owner(
        cur, project_name, task_owner, system_project_name=SYSTEM_PROJECT_NAME,
    )
    owner_sql, owner_params = task_owner_filter(owner)
    where = " OR ".join(["dedupe_key LIKE %s" for _ in prefixes])
    params = [project_name] + [p + "%" for p in prefixes] + owner_params
    cur.execute(f"""
        SELECT id, dedupe_key
        FROM ai_tasks
        WHERE project_name=%s
          AND status NOT IN ('Закрыто','Отклонено')
          AND ({where})
          AND {owner_sql}
    """, params)
    stale_ids = []
    for row in cur.fetchall() or []:
        if (row.get("dedupe_key") or "") not in active_keys:
            stale_ids.append(row.get("id"))
    if not stale_ids:
        return 0
    cur.execute("""
        UPDATE ai_tasks
        SET status='Закрыто', closed_by=%s, closed_at=NOW(), updated_at=NOW()
        WHERE id = ANY(%s) AND """ + owner_sql,
        (actor, stale_ids, *owner_params),
    )
    return len(stale_ids)

def _estimate_sections(value):
    if isinstance(value, list):
        return value
    if not value:
        return []
    try:
        parsed = json.loads(value)
        return parsed if isinstance(parsed, list) else []
    except Exception:
        return []

def _estimate_item_sum_backend(item: dict) -> float:
    raw = str(item.get("itemType") or item.get("type") or item.get("kind") or "").lower()
    if raw in ("note", "примечание"):
        return 0.0
    qty = _float_or_zero(item.get("quantity"))
    if item.get("isImported"):
        total_work = _float_or_zero(item.get("totalWork") or item.get("workTotal") or item.get("workSum"))
        total_material = _float_or_zero(item.get("totalMaterial") or item.get("materialTotal") or item.get("materialSum"))
        line_total = _float_or_zero(item.get("lineTotal") or item.get("currentTotal") or item.get("total") or item.get("sum") or item.get("amount") or item.get("totalSum"))
        if raw in ("adjustment", "корректировка"):
            return line_total
        if total_work or total_material:
            return total_work + total_material
        if line_total:
            return line_total
        return qty * (_float_or_zero(item.get("priceWork")) + _float_or_zero(item.get("priceMaterial")))
    return qty * (_float_or_zero(item.get("priceWork")) + _float_or_zero(item.get("priceMaterial")))

def _estimate_material_sum_backend(item: dict) -> float:
    raw = str(item.get("itemType") or item.get("type") or item.get("kind") or "").lower()
    if raw in ("adjustment", "корректировка", "note", "примечание"):
        return 0.0
    qty = _float_or_zero(item.get("quantity"))
    raw_is_resource = raw in ("material", "материал", "materials", "материалы", "equipment", "оборудование", "delivery", "доставка", "transport")
    if item.get("isImported"):
        total_material = _float_or_zero(item.get("totalMaterial") or item.get("materialTotal") or item.get("materialSum"))
        line_total = _float_or_zero(item.get("lineTotal") or item.get("currentTotal") or item.get("total") or item.get("sum") or item.get("amount") or item.get("totalSum"))
        if raw_is_resource and (qty < 0 or total_material < 0 or line_total < 0):
            return 0.0
        if total_material:
            return total_material
        if raw in ("material", "материал", "materials", "материалы", "equipment", "оборудование", "delivery", "доставка", "transport") and line_total:
            return line_total
        return qty * _float_or_zero(item.get("priceMaterial"))
    if raw_is_resource and qty < 0:
        return 0.0
    return qty * _float_or_zero(item.get("priceMaterial"))

def _estimate_import_line_total_backend(item: dict) -> float:
    return _float_or_zero(
        item.get("lineTotal")
        or item.get("currentTotal")
        or item.get("total")
        or item.get("sum")
        or item.get("amount")
        or item.get("totalSum")
        or item.get("totalMaterial")
        or item.get("materialTotal")
        or item.get("materialSum")
    )

def _normalize_estimate_adjustment_rows(sections):
    """Keep negative estimate resources as corrections, not material demand."""
    if not isinstance(sections, list):
        return [], False
    changed = False
    normalized_sections = []
    resource_types = {
        "material", "материал", "materials", "материалы",
        "equipment", "оборудование", "delivery", "доставка", "transport",
    }
    for section in sections:
        if not isinstance(section, dict):
            normalized_sections.append(section)
            continue
        next_section = dict(section)
        next_items = []
        for item in section.get("items") or []:
            if not isinstance(item, dict):
                next_items.append(item)
                continue
            raw = str(item.get("itemType") or item.get("type") or item.get("kind") or "").strip().lower()
            qty = _float_or_zero(item.get("quantity"))
            line_total = _estimate_import_line_total_backend(item)
            if raw in resource_types and (qty < 0 or line_total < 0):
                next_item = dict(item)
                next_item.setdefault("originalType", item.get("itemType") or item.get("type") or item.get("kind") or "material")
                next_item["type"] = "adjustment"
                next_item["itemType"] = "adjustment"
                next_item["importKind"] = "resource_adjustment"
                if not _float_or_zero(next_item.get("lineTotal")) and line_total:
                    next_item["lineTotal"] = line_total
                next_items.append(next_item)
                changed = True
            else:
                next_items.append(item)
        next_section["items"] = next_items
        normalized_sections.append(next_section)
    return normalized_sections, changed

def _material_control_key(name: str, unit: str = "") -> str:
    return (_norm_key_text(name or ""), _norm_base_unit(unit or ""))

def _ai_work_has_norm(norms: list[dict], work_name: str, section_name: str, unit: str = "") -> bool:
    if _work_no_material_norm_reason(work_name, section_name):
        return True
    work_text = _norm_key_text((work_name or "") + " " + (section_name or ""))
    for rule in norms:
        if unit and rule.get("work_unit") and _norm_base_unit(unit) != _norm_base_unit(rule.get("work_unit")):
            continue
        words = _norm_list(rule.get("work_keywords"))
        block = _norm_list(rule.get("block_work_keywords"))
        if any(_norm_key_text(w) and _norm_key_text(w) in work_text for w in words) and not any(_norm_key_text(w) and _norm_key_text(w) in work_text for w in block):
            return True
    return False

def _ai_work_needs_room_binding(description: str, section_name: str = "", unit: str = "") -> bool:
    text = _norm_key_text((description or "") + " " + (section_name or ""))
    if not text:
        return False
    skip_words = (
        "мешк", "мусор", "уборк", "вывоз", "погруз", "разгруз",
        "доставка", "перевоз", "контейнер", "тара", "упаков"
    )
    if any(w in text for w in skip_words):
        return False
    room_words = (
        "стен", "потол", "пол", "окн", "двер", "откос", "штукатур",
        "шпаклев", "шпатлев", "окрас", "облицов", "плит", "стяж",
        "линолеум", "плинтус", "кабел", "провод", "розет", "выключ",
        "светильник", "лаг", "фанер", "каркас", "гкл", "гипсокарт"
    )
    base_unit = _norm_base_unit(unit or "")
    if base_unit in ("м2", "м3"):
        return True
    if base_unit == "м":
        return any(w in text for w in room_words)
    if base_unit == "шт":
        point_words = ("окн", "двер", "розет", "выключ", "светильник", "щит", "шкаф", "короб")
        return any(w in text for w in point_words)
    return any(w in text for w in room_words)

def _add_ai_task_candidate(tasks: list[dict], project_name: str, title: str, description: str, group: str, dedupe_key: str, payload: dict, assignment: dict, severity: str = "Проверить"):
    payload = dict(payload or {})
    payload.setdefault("projectName", project_name)
    payload.setdefault("severity", severity)
    tasks.append({
        "projectName": project_name,
        "title": title,
        "description": description,
        "assignedRole": assignment.get("assignedRole") or "",
        "assignedTo": assignment.get("assignedTo") or "",
        "status": "Новое",
        "actionLabel": "Открыть место",
        "actionPayload": _ai_payload(payload),
        "dedupeKey": dedupe_key,
        "_group": group,
    })

def _purchase_risk_text(shortages):
    prices = [row['riskSum'] for row in shortages if (row.get('riskSum') or 0) > 0]
    if not prices:
        return "Не хватает материалов. Для оценки риска в рублях укажите цены в смете."
    amount = format(sum(prices), ",.2f").replace(",", " ").replace(".", ",")
    missing = len(shortages) - len(prices)
    return f"Оценка риска по сметным ценам · {amount} ₽." + (f" Без цены · {missing} поз." if missing else "")


def _run_project_ai_control(
    cur,
    project_name: str,
    current_user: dict,
    reason: str = "manual",
    project_owner: dict = None,
):
    if not project_name:
        raise HTTPException(status_code=400, detail="projectName required")
    require_project_access(current_user, project_name)
    try:
        from backend.features.ai_findings.service import resolve_project_owner
    except ModuleNotFoundError:
        from features.ai_findings.service import resolve_project_owner
    if project_owner is None:
        finding_project_owner = resolve_project_owner(cur, project_name, for_update=True)
    else:
        finding_project_owner = dict(project_owner)
        if (
            str(finding_project_owner.get("name") or "").strip() != project_name.strip()
            or not _positive_int_or_none(finding_project_owner.get("id"))
            or not _positive_int_or_none(finding_project_owner.get("companyId"))
        ):
            raise HTTPException(status_code=409, detail="Владелец объекта ИИ-контроля не определён")
    owner_company_id = int(finding_project_owner["companyId"])
    owner_project_id = int(finding_project_owner["id"])
    created = updated = tasks_created = tasks_updated = closed = 0

    cur.execute("""SELECT id, project, name, floor_area, wall_area, ceiling_area, height, windows, doors, notes, floor, liter, room_type
                   FROM rooms WHERE company_id=%s AND project_id=%s ORDER BY id""", (owner_company_id, owner_project_id,))
    rooms_rows = [dict(r) for r in cur.fetchall()]
    room_ids = [r["id"] for r in rooms_rows]
    windows_by_room, doors_by_room = {}, {}
    if room_ids:
        cur.execute("""SELECT w.id,w.room_id,w.name,w.width,w.height,w.reveal_depth
                       FROM room_windows w WHERE w.room_id = ANY(%s) AND w.company_id=%s
                         AND w.project_id=%s ORDER BY w.id""", (room_ids, owner_company_id, owner_project_id))
        for w in cur.fetchall():
            windows_by_room.setdefault(w["room_id"], []).append(dict(w))
        cur.execute("""SELECT d.id,d.room_id,d.name,d.width,d.height,d.reveal_depth
                       FROM room_doors d WHERE d.room_id = ANY(%s) AND d.company_id=%s
                         AND d.project_id=%s ORDER BY d.id""", (room_ids, owner_company_id, owner_project_id))
        for d in cur.fetchall():
            doors_by_room.setdefault(d["room_id"], []).append(dict(d))

    findings = []
    tasks = []
    active_task_keys = set()
    room_assignment = _ai_assignment(cur, project_name, "rooms", company_id=owner_company_id)
    for room in rooms_rows:
        room_title = room.get("name") or f"Помещение {room.get('id')}"
        for field, label, action in [
            ("floor_area", "площади пола", "Заполнить площадь пола по проекту или фактическому обмеру."),
            ("wall_area", "площади стен", "Заполнить площадь стен. Окна и двери вычитаются из чистой площади автоматически."),
            ("ceiling_area", "площади потолка", "Заполнить площадь потолка по проекту или фактическому обмеру."),
            ("height", "высоты помещения", "Заполнить высоту помещения для проверки стен, откосов и материалов."),
        ]:
            if _float_or_zero(room.get(field)) <= 0:
                findings.append({
                    "projectName": project_name,
                    "findingType": "rule",
                    "category": "Помещения",
                    "severity": "Не хватает данных",
                    "title": f"Нет {label}: {room_title}",
                    "description": f"Причина: в помещении «{room_title}» не заполнена {label}. Риск: смета, факт работ и списание материалов могут считаться неверно.",
                    "source": "system_rules",
                    "linkedEntityType": "room",
                    "linkedEntityId": str(room.get("id")),
                    "suggestedAction": action,
                    "assignedRole": room_assignment["assignedRole"],
                    "assignedTo": room_assignment["assignedTo"],
                    "dedupeKey": f"ROOM_CONTROL:room:{room.get('id')}:{field}",
                })
        for w in windows_by_room.get(room["id"], []):
            win_title = w.get("name") or f"Окно {w.get('id')}"
            if _float_or_zero(w.get("width")) <= 0 or _float_or_zero(w.get("height")) <= 0:
                findings.append({
                    "projectName": project_name, "findingType": "rule", "category": "Помещения",
                    "severity": "Не хватает данных",
                    "title": f"Нет размеров окна: {room_title} / {win_title}",
                    "description": "Причина: без ширины и высоты окна нельзя вычесть проём из площади стен. Риск: завышение объёма стеновых работ и материалов.",
                    "source": "system_rules", "linkedEntityType": "room_window", "linkedEntityId": str(w.get("id")),
                    "suggestedAction": "Заполнить ширину и высоту окна.",
                    "assignedRole": room_assignment["assignedRole"], "assignedTo": room_assignment["assignedTo"],
                    "dedupeKey": f"ROOM_CONTROL:window:{w.get('id')}:size",
                })
            if _float_or_zero(w.get("reveal_depth")) <= 0:
                findings.append({
                    "projectName": project_name, "findingType": "rule", "category": "Помещения",
                    "severity": "Проверить",
                    "title": f"Нет глубины оконного откоса: {room_title} / {win_title}",
                    "description": "Причина: откосы считаются отдельным объёмом. Риск: не посчитается штукатурка/отделка откосов.",
                    "source": "system_rules", "linkedEntityType": "room_window", "linkedEntityId": str(w.get("id")),
                    "suggestedAction": "Указать глубину оконного откоса.",
                    "assignedRole": room_assignment["assignedRole"], "assignedTo": room_assignment["assignedTo"],
                    "dedupeKey": f"ROOM_CONTROL:window:{w.get('id')}:reveal",
                })
        for d in doors_by_room.get(room["id"], []):
            door_title = d.get("name") or f"Дверь {d.get('id')}"
            if _float_or_zero(d.get("width")) <= 0 or _float_or_zero(d.get("height")) <= 0:
                findings.append({
                    "projectName": project_name, "findingType": "rule", "category": "Помещения",
                    "severity": "Не хватает данных",
                    "title": f"Нет размеров двери: {room_title} / {door_title}",
                    "description": "Причина: без ширины и высоты двери нельзя вычесть проём из площади стен. Риск: завышение объёма стеновых работ и материалов.",
                    "source": "system_rules", "linkedEntityType": "room_door", "linkedEntityId": str(d.get("id")),
                    "suggestedAction": "Заполнить ширину и высоту двери.",
                    "assignedRole": room_assignment["assignedRole"], "assignedTo": room_assignment["assignedTo"],
                    "dedupeKey": f"ROOM_CONTROL:door:{d.get('id')}:size",
                })
            if _float_or_zero(d.get("reveal_depth")) <= 0:
                findings.append({
                    "projectName": project_name, "findingType": "rule", "category": "Помещения",
                    "severity": "Проверить",
                    "title": f"Нет глубины дверного откоса: {room_title} / {door_title}",
                    "description": "Причина: дверные откосы считаются отдельно от стен. Риск: не посчитается объём откосов.",
                    "source": "system_rules", "linkedEntityType": "room_door", "linkedEntityId": str(d.get("id")),
                    "suggestedAction": "Указать глубину дверного откоса.",
                    "assignedRole": room_assignment["assignedRole"], "assignedTo": room_assignment["assignedTo"],
                    "dedupeKey": f"ROOM_CONTROL:door:{d.get('id')}:reveal",
                })

    cur.execute(
        """SELECT COUNT(*) AS project_count FROM projects
            WHERE company_id=%s AND BTRIM(name)=BTRIM(%s)""",
        (owner_company_id, project_name),
    )
    project_name_is_unique = int(_row_get(cur.fetchone(), "project_count", 0, 0) or 0) == 1
    if project_name_is_unique:
        cur.execute("""SELECT id, description, section_name, unit, quantity, date, master_name
                       FROM work_journal
                       WHERE company_id=%s AND project=%s
                         AND COALESCE(status,'') NOT IN ('Отклонено','Аннулировано')
                       ORDER BY id DESC LIMIT 150""", (owner_company_id, project_name))
        journal_rows = [dict(r) for r in cur.fetchall()]
    else:
        journal_rows = []
    cur.execute("SELECT description, date FROM room_works WHERE company_id=%s AND project_id=%s", (owner_company_id, owner_project_id))
    bound_keys = set((str(r.get("description") or "").strip().lower(), str(r.get("date") or "")) for r in cur.fetchall())
    unlinked_journal_rows = []
    for wj in journal_rows:
        unit = (wj.get("unit") or "").lower()
        if unit not in ("м2", "м", "шт", "м3"):
            continue
        desc = (wj.get("description") or "").strip()
        if not desc or (desc.lower(), str(wj.get("date") or "")) in bound_keys:
            continue
        if not _ai_work_needs_room_binding(desc, wj.get("section_name") or "", unit):
            continue
        unlinked_journal_rows.append(wj)
    if unlinked_journal_rows:
        dedupe = "WORK_ROOM_LINK:summary:" + hashlib.sha1(project_name.encode("utf-8")).hexdigest()
        active_task_keys.add(dedupe)
        assignment = _ai_assignment(cur, project_name, "work_room", company_id=owner_company_id)
        lines = [
            f"Причина: {len(unlinked_journal_rows)} записей ЖПР не привязаны к помещению.",
            "Риск: факт работ нельзя корректно сверить с обмерами, сметой и списанием материалов.",
            "",
            "Записи:"
        ]
        for idx, row in enumerate(unlinked_journal_rows[:12], 1):
            lines.append(
                f"{idx}. {row.get('date') or ''} — {row.get('description') or 'Работа'}; "
                f"{row.get('quantity') or 0:g} {row.get('unit') or ''}; "
                f"{row.get('master_name') or 'исполнитель не указан'}"
            )
        if len(unlinked_journal_rows) > 12:
            lines.append(f"...и ещё {len(unlinked_journal_rows) - 12} записей.")
        lines.append("")
        lines.append("Что сделать: открыть ЖПР/помещения и привязать фактические работы к комнате и поверхности.")
        _add_ai_task_candidate(
            tasks, project_name,
            f"Привязать ЖПР к помещениям: {len(unlinked_journal_rows)} зап.",
            "\n".join(lines),
            "work_room", dedupe,
            {
                "type": "work_room_link_review",
                "projectName": project_name,
                "count": len(unlinked_journal_rows),
                "dedupeKey": dedupe,
            },
            assignment,
        )

    active_finding_keys = {f.get("dedupeKey") for f in findings if f.get("dedupeKey")}
    for finding in findings:
        _, is_created = _upsert_ai_finding(cur, finding, current_user, finding_project_owner)
        if is_created:
            created += 1
        else:
            updated += 1
    closed += _close_stale_ai_findings(cur, project_name, ["Помещения", "ЖПР"], active_finding_keys, current_user.get("name") or "ИИ-контроль", finding_project_owner)

    cur.execute("""SELECT id, sections_json, name, version, COALESCE(work_package,'') AS work_package
                   FROM estimates
                   WHERE company_id=%s
                     AND project_id=%s
                     AND status='Активная'
                     AND COALESCE(smeta_type,'Заказчик')='Заказчик'
                   ORDER BY id DESC""", (owner_company_id, owner_project_id))
    estimates = [dict(r) for r in cur.fetchall()]
    cur.execute("""SELECT id, rule_key, name, work_keywords, block_work_keywords, material_keywords,
                          work_unit, material_unit, qty_per_unit
                   FROM material_norms
                   WHERE active=TRUE""")
    norms = [dict(r) for r in cur.fetchall()]

    planned_materials = {}
    work_count = 0
    material_count = 0
    estimate_assignment = _ai_assignment(cur, project_name, "estimate", company_id=owner_company_id)
    for est in estimates:
        sections = _estimate_sections(est.get("sections_json"))
        for section in sections:
            section_name = section.get("name") or ""
            for item in section.get("items") or []:
                kind = _estimate_item_type_backend(item, section_name)
                name = (item.get("name") or "").strip()
                if not name:
                    continue
                qty = _float_or_zero(item.get("quantity"))
                unit = item.get("unit") or ""
                if kind == "material":
                    if _estimate_material_plan_issue_backend(item, section_name):
                        continue
                    qty = _estimate_imported_quantity(item)
                    work_package = _supply_work_package(item.get("workPackage") or item.get("work_package") or est.get("work_package") or "Основная")
                    key = (*_material_control_key(name, unit), work_package)
                    if not key[0] or qty <= 0:
                        continue
                    row = planned_materials.setdefault(key, {"name": name, "unit": unit, "workPackage": work_package, "qty": 0.0, "sum": 0.0})
                    row["qty"] += qty
                    row["sum"] += _estimate_material_sum_backend(item) or _estimate_item_sum_backend(item) or _estimate_import_line_total_backend(item)
                    material_count += 1
                elif kind == "work":
                    work_count += 1
                    has_material_price = _float_or_zero(item.get("priceMaterial")) > 0
                    has_norm = _ai_work_has_norm(norms, name, section_name, unit)
                    if has_material_price and not has_norm:
                        dedupe = f"ESTIMATE_RULE:norm_missing:{est.get('id')}:{hashlib.sha1((section_name+'|'+name).encode('utf-8')).hexdigest()}"
                        active_task_keys.add(dedupe)
                        _add_ai_task_candidate(
                            tasks, project_name,
                            f"Нет нормы расхода для работы: {name[:90]}",
                            f"Причина: в позиции есть материальная часть, но правило расхода не найдено. Риск по смете: примерно {_estimate_material_sum_backend(item):,.2f} ₽. Ответственный должен проверить норму или разложить позицию на материалы.",
                            "estimate", dedupe,
                            {"type": "estimate_norm_review", "estimateId": est.get("id"), "sectionName": section_name, "workName": name, "dedupeKey": dedupe},
                            estimate_assignment,
                        )
    if estimates and work_count > 0 and material_count == 0:
        dedupe = "ESTIMATE_RULE:no_material_breakdown:" + hashlib.sha1(project_name.encode("utf-8")).hexdigest()
        active_task_keys.add(dedupe)
        _add_ai_task_candidate(
            tasks, project_name,
            "В активной смете нет отдельных материалов",
            "Причина: работы есть, но материалы не разложены отдельными позициями. Риск: снабжение и списание материалов будут сверяться хуже, часть контроля останется ручной.",
            "estimate", dedupe,
            {"type": "estimate_quality_review", "projectName": project_name, "dedupeKey": dedupe},
            estimate_assignment,
        )

    stock = {}
    material_rows = []
    if project_name_is_unique:
        cur.execute("""SELECT name, unit, quantity, price, COALESCE(work_package,'') AS work_package
                       FROM materials WHERE company_id=%s AND project=%s""", (owner_company_id, project_name))
        material_rows = cur.fetchall() or []
    for row in material_rows:
        work_package = _supply_work_package(row.get("work_package") or "Основная")
        key = (*_material_control_key(row.get("name") or "", row.get("unit") or ""), work_package)
        if not key[0]:
            continue
        item = stock.setdefault(key, {"name": row.get("name") or "", "unit": row.get("unit") or "", "workPackage": work_package, "qty": 0.0, "sum": 0.0})
        qty = _float_or_zero(row.get("quantity"))
        item["qty"] += qty
        item["sum"] += qty * _float_or_zero(row.get("price"))
    spent = {}
    history_rows = []
    if project_name_is_unique:
        cur.execute("""SELECT material, quantity, unit, COALESCE(work_package,'') AS work_package
                       FROM warehouse_history
                       WHERE company_id=%s
                         AND project=%s
                         AND (LOWER(COALESCE(type,'')) LIKE %s OR LOWER(COALESCE(type,'')) LIKE %s)""",
                    (owner_company_id, project_name, "%расход%", "%спис%"))
        history_rows = cur.fetchall() or []
    for row in history_rows:
        work_package = _supply_work_package(row.get("work_package") or "Основная")
        key = (*_material_control_key(row.get("material") or "", row.get("unit") or ""), work_package)
        if key[0]:
            spent[key] = spent.get(key, 0.0) + _float_or_zero(row.get("quantity"))

    material_assignment = _ai_assignment(cur, project_name, "materials", company_id=owner_company_id)
    purchase_shortages = []
    for key, need in planned_materials.items():
        stock_row = stock.get(key) or {"qty": 0.0}
        spent_qty = spent.get(key, 0.0)
        delivered_or_available = _float_or_zero(stock_row.get("qty")) + spent_qty
        need_qty = _float_or_zero(need.get("qty"))
        tolerance = max(0.01, need_qty * 0.05)
        if need_qty > 0 and delivered_or_available + tolerance < need_qty:
            shortage = need_qty - delivered_or_available
            item_sum = _float_or_zero(need.get("sum"))
            risk_sum = (item_sum * shortage / need_qty) if need_qty > 0 else 0
            purchase_shortages.append({
                "name": need.get("name") or "",
                "unit": need.get("unit") or "",
                "workPackage": need.get("workPackage") or key[2],
                "needQty": need_qty,
                "haveQty": delivered_or_available,
                "shortage": shortage,
                "riskSum": risk_sum,
            })
        if need_qty > 0 and spent_qty > need_qty * 1.08:
            over = spent_qty - need_qty
            dedupe = f"MATERIAL_RULE:norm_over:{key[0]}:{key[1]}:{key[2]}"
            active_task_keys.add(dedupe)
            _add_ai_task_candidate(
                tasks, project_name,
                f"Списание выше сметы: {need.get('name')}",
                f"Причина: по разделу «{need.get('workPackage') or key[2]}» списано {spent_qty:g} {need.get('unit')} при сметной потребности {need_qty:g}. Риск перерасхода: {over:g} {need.get('unit')}.",
                "materials", dedupe,
                {"type": "material_norm_over_review", "materialName": need.get("name"), "unit": need.get("unit"), "workPackage": need.get("workPackage") or key[2], "overQuantity": over, "dedupeKey": dedupe},
                estimate_assignment,
                "Критично",
            )
    if purchase_shortages:
        total_risk = sum(_float_or_zero(x.get("riskSum")) for x in purchase_shortages)
        top_rows = sorted(purchase_shortages, key=lambda x: _float_or_zero(x.get("riskSum")), reverse=True)
        lines = [
            f"Причина: по активной смете не закрыта потребность по {len(purchase_shortages)} материалам.",
            _purchase_risk_text(purchase_shortages),
            "",
            "Крупные позиции:"
        ]
        for idx, row in enumerate(top_rows[:12], 1):
            lines.append(
                f"{idx}. {row.get('name')} [{row.get('workPackage') or 'Основная'}] — не хватает {row.get('shortage'):g} {row.get('unit')} "
                f"(нужно {row.get('needQty'):g}, подтверждено {row.get('haveQty'):g})"
            )
        if len(top_rows) > 12:
            lines.append(f"...и ещё {len(top_rows) - 12} позиций.")
        lines.append("")
        lines.append("Что сделать: открыть материалы объекта, проверить заявки/поставки и создать закупки по строкам «Докупить».")
        dedupe = "MATERIAL_RULE:purchase_summary:" + hashlib.sha1(project_name.encode("utf-8")).hexdigest()
        active_task_keys.add(dedupe)
        _add_ai_task_candidate(
            tasks, project_name,
            f"Нужно докупить материалы: {len(purchase_shortages)} поз.",
            "\n".join(lines),
            "materials", dedupe,
            {
                "type": "material_purchase_review",
                "projectName": project_name,
                "count": len(purchase_shortages),
                "riskSum": total_risk,
                "shortages": top_rows[:25],
                "dedupeKey": dedupe,
            },
            material_assignment,
            "Критично",
        )
    for key, have in stock.items():
        if planned_materials and key not in planned_materials and _float_or_zero(have.get("qty")) > 0:
            dedupe = f"MATERIAL_RULE:outside_estimate:{key[0]}:{key[1]}:{key[2]}"
            active_task_keys.add(dedupe)
            _add_ai_task_candidate(
                tasks, project_name,
                f"Материал не найден в смете: {have.get('name')}",
                f"Причина: на объекте в разделе «{have.get('workPackage') or key[2]}» числится {have.get('qty'):g} {have.get('unit')}, но в активной смете такого материала нет. Риск: закупка или списание вне сметы.",
                "materials", dedupe,
                {"type": "material_outside_estimate_review", "materialName": have.get("name"), "unit": have.get("unit"), "workPackage": have.get("workPackage") or key[2], "quantity": have.get("qty"), "dedupeKey": dedupe},
                material_assignment,
            )

    cur.execute("""SELECT id, material_name, quantity, unit, transfer_date, to_person, to_person_role
                   FROM material_transfers
                   WHERE company_id=%s
                     AND project_id=%s
                     AND COALESCE(signed,FALSE)=FALSE
                   ORDER BY id DESC LIMIT 50""", (owner_company_id, owner_project_id))
    for tr in cur.fetchall() or []:
        dedupe = f"MATERIAL_RULE:transfer_unsigned:{tr.get('id')}"
        active_task_keys.add(dedupe)
        assignment = _ai_assignment(cur, project_name, "materials", company_id=owner_company_id)
        _add_ai_task_candidate(
            tasks, project_name,
            f"Передача материала не подписана: {tr.get('material_name')}",
            f"Причина: материал передан {tr.get('to_person') or 'получателю'}, но подпись получения не стоит. Риск: {tr.get('quantity') or 0:g} {tr.get('unit') or ''} не подтверждены ответственным лицом.",
            "materials", dedupe,
            {"type": "material_transfer_sign_review", "transferId": tr.get("id"), "materialName": tr.get("material_name"), "dedupeKey": dedupe},
            assignment,
        )

    from ..ai_tasks.service import normalize_task_owner
    task_owner = normalize_task_owner(cur, project_name, finding_project_owner, system_project_name=SYSTEM_PROJECT_NAME)
    for task in tasks:
        task.pop("_group", None)
        _, is_created = _upsert_ai_task(cur, task, current_user, task_owner)
        if is_created:
            tasks_created += 1
        else:
            tasks_updated += 1
    active_task_keys = set(active_task_keys) | set(active_finding_keys)
    closed += _close_stale_ai_tasks(
        cur,
        project_name,
        ["MATERIAL_RULE:", "ESTIMATE_RULE:", "MATERIAL_CONTROL:", "ROOM_CONTROL:", "WORK_ROOM_LINK:"],
        active_task_keys,
        current_user.get("name") or "ИИ-контроль",
        task_owner,
    )
    return {
        "ok": True,
        "projectName": project_name,
        "reason": reason,
        "created": created,
        "updated": updated,
        "tasksCreated": tasks_created,
        "tasksUpdated": tasks_updated,
        "closed": closed,
        "totalFindings": len(findings),
        "totalTasks": len(tasks),
    }

def _run_project_ai_control_safely(project_name: str, reason: str = "event", company_id=None, project_id=None):
    try:
        from backend.features.ai_control.runtime import run_project_ai_control_safely
        from backend.features.ai_findings.service import resolve_project_owner
    except ModuleNotFoundError:
        from features.ai_control.runtime import run_project_ai_control_safely
        from features.ai_findings.service import resolve_project_owner
    return run_project_ai_control_safely(
        get_db,
        resolve_project_owner,
        _run_project_ai_control,
        _ai_system_user,
        project_name,
        reason,
        company_id=company_id,
        project_id=project_id,
    )
