"""Stable source keys so one remark or document keeps one open assignment."""
import json

from fastapi import HTTPException

OPEN_ASSIGNMENT_SQL = (
    "archived_at IS NULL AND status NOT IN ('Закрыто','Отклонено','Отменено','Исправлено')"
)


def _text(value, limit=200):
    return str(value or "").strip()[:limit]


def _positive_int(value):
    try:
        result = int(value)
    except (TypeError, ValueError):
        return None
    return result if result > 0 else None


def _payload_meta(data):
    raw = (data or {}).get("actionPayload") or (data or {}).get("action_payload") or ""
    if isinstance(raw, dict):
        return raw
    try:
        parsed = json.loads(raw) if raw else {}
    except (TypeError, ValueError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def resolve_assignment_source(payload):
    data = dict(payload or {})
    meta = _payload_meta(data)
    source_type = _text(data.get("sourceType") or data.get("source_type") or meta.get("sourceType"), 100).lower()
    source_id = _text(data.get("sourceId") or data.get("source_id") or meta.get("sourceId"), 80)
    finding_id = _positive_int(data.get("findingId") or data.get("finding_id") or meta.get("findingId"))
    prescription_id = _positive_int(
        data.get("prescriptionId") or data.get("prescription_id") or meta.get("prescriptionId")
    )
    if not prescription_id and source_type == "prescription":
        prescription_id = _positive_int(source_id)
    document_id = _positive_int(data.get("documentId") or data.get("document_id") or meta.get("documentId"))
    if not source_type or not source_id:
        if finding_id:
            source_type, source_id = "finding", str(finding_id)
        elif prescription_id:
            source_type, source_id = "prescription", str(prescription_id)
        elif document_id:
            source_type, source_id = "document", str(document_id)
    dedupe = f"SOURCE:{source_type}:{source_id}" if source_type and source_id else ""
    return {
        "sourceType": source_type if source_id else "",
        "sourceId": source_id if source_type else "",
        "findingId": finding_id,
        "prescriptionId": prescription_id,
        "dedupeKey": dedupe,
    }


def is_manual_assignment(payload):
    return _payload_meta(payload).get("type") == "manual_assignment"


def require_manual_assignment_fields(payload):
    if not is_manual_assignment(payload):
        return
    if not _text((payload or {}).get("assignedTo") or (payload or {}).get("assigned_to")):
        raise HTTPException(status_code=422, detail="Укажите одного ответственного")
    if not _text((payload or {}).get("dueDate") or (payload or {}).get("due_date"), 32):
        raise HTTPException(status_code=422, detail="Укажите срок поручения")


def find_open_assignment(cur, task_select, owner_sql, owner_params, source, extra_key=""):
    clauses = []
    params = []
    if source.get("sourceType") and source.get("sourceId"):
        clauses.append("(source_type=%s AND source_id=%s)")
        params.extend([source["sourceType"], source["sourceId"]])
    if source.get("findingId"):
        clauses.append("finding_id=%s")
        params.append(source["findingId"])
    if source.get("prescriptionId"):
        clauses.append("(dedupe_key=%s OR starts_with(dedupe_key,%s))")
        params.extend([
            "PRESCRIPTION:" + str(source["prescriptionId"]),
            "PRESCRIPTION_REVIEW:" + str(source["prescriptionId"]) + ":",
        ])
    key = extra_key or source.get("dedupeKey") or ""
    if key:
        clauses.append("dedupe_key=%s")
        params.append(key)
    if not clauses:
        return None
    cur.execute(
        task_select + " WHERE " + owner_sql + " AND " + OPEN_ASSIGNMENT_SQL
        + " AND (" + " OR ".join(clauses) + ") ORDER BY updated_at DESC, id DESC LIMIT 1",
        (*owner_params, *params),
    )
    return cur.fetchone()
