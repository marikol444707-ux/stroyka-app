"""Internal review of confirmed journal acts. Never writes a signature or payment."""
from hashlib import sha256

from fastapi import HTTPException


ORDER = ("технадзор", "главный_инженер", "директор")
ROLES = (*ORDER, "прораб")


def next_role(role, decision, reason):
    if role == "прораб" and decision == "resubmit":
        return ORDER[0]
    if role in ORDER and decision == "return" and reason:
        return "прораб"
    if role in ORDER and decision == "approve":
        idx = ORDER.index(role) + 1
        return ORDER[idx] if idx < len(ORDER) else ""
    raise HTTPException(400, "Проверьте решение и укажите причину возврата")


def state(company_id, row):
    act_id, project_id, journal_id, content, event_id, previous_hash, stage, reason, reviewed_at = row
    fingerprint = sha256(content.encode()).hexdigest()
    changed = bool(event_id and previous_hash != fingerprint and stage != "прораб")
    role = stage if event_id and not changed else ORDER[0]
    return {
        "companyId": company_id, "projectId": project_id,
        "nextRole": role, "complete": not role, "changed": changed,
        "version": f"{act_id}.{event_id or 0}.{fingerprint}",
        "reason": (reason or "") if role == "прораб" else "",
        "reviewedAt": reviewed_at.isoformat() if reviewed_at and not changed else None,
    }


def states(cur, company_id, act_ids):
    if not act_ids or not company_id:
        return {}
    cur.execute("SELECT to_regclass('public.hidden_act_reviews')")
    if not cur.fetchone()[0]:
        return {}
    # One lookup for all visible acts. A changed fact invalidates the chain
    # without deleting its previous decisions. Exclude signature/payment fields.
    cur.execute("""
        SELECT h.id, j.project_id, j.id,
               jsonb_build_array(h.company_id, j.project_id, j.id, j.room_id, j.room_name,
                  j.surface, j.photo_url, j.description, j.quantity, j.unit,
                  h.act_number, h.project_name, h.estimate_id, h.work_name, h.section_name,
                  h.work_package, h.brigade, h.quantity, h.unit, h.work_date,
                  h.materials_used, h.project_docs, h.conclusion, h.comments, h.photos,
                  h.certificates, h.city)::text,
               last_event.id, last_event.content_hash, last_event.next_role,
               last_event.reason, last_event.reviewed_at, j.room_name
        FROM hidden_works_acts h
        JOIN work_journal j ON j.company_id=h.company_id AND j.id=h.work_journal_id
        JOIN projects p ON p.company_id=h.company_id AND p.id=j.project_id
                        AND p.name=h.project_name AND p.name=j.project
        LEFT JOIN LATERAL (
            SELECT id,content_hash,next_role,reason,reviewed_at FROM hidden_act_reviews r
            WHERE r.company_id=h.company_id AND r.act_id=h.id
              AND r.journal_id=j.id AND r.project_id=p.id ORDER BY r.id DESC LIMIT 1
        ) last_event ON TRUE
        WHERE h.company_id=%s AND h.id=ANY(%s)
          AND j.status='Подтверждено' AND COALESCE(h.status,'') NOT IN ('Аннулирован','Аннулировано')
          AND (COALESCE(h.status,'') <> 'Подписан' OR last_event.id IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM projects other WHERE other.company_id=p.company_id
                          AND other.name=p.name AND other.id<>p.id)
    """, (company_id, act_ids))
    # The room is already covered by the fingerprint. Keep the display value
    # on that same scoped snapshot, including after a review decision.
    return {r[0]: ({**state(company_id, r[:-1]), "roomName": r[-1] or ""}, r[2])
            for r in cur.fetchall()}


def customer_releases(cur, company_id, act_ids):
    """Match the current facts to a specific tech approval, never to a typed signature."""
    current = states(cur, company_id, act_ids)
    candidates = [i for i, (s, _) in current.items()
                  if s["nextRole"] in (*ORDER[1:], "") and not s["changed"]]
    if not candidates:
        return {}
    # Use the supervisor event rather than the most recent review ID. An engineer
    # or director proceeding normally must not invalidate an open customer form.
    cur.execute("""
        SELECT DISTINCT ON (act_id) act_id, project_id, journal_id, id, content_hash
          FROM hidden_act_reviews
         WHERE company_id=%s AND act_id=ANY(%s) AND actor_role='технадзор'
           AND decision='approve' AND next_role='главный_инженер'
         ORDER BY act_id, id DESC
    """, (company_id, candidates))
    released = {}
    for act_id, project_id, journal_id, event_id, digest in cur.fetchall():
        stage, source = current[act_id]
        if (source == journal_id and project_id == stage["projectId"]
                and digest == stage["version"].rsplit(".", 1)[1]):
            released[act_id] = (project_id, journal_id, event_id, digest, stage["roomName"])
    return released


def record(cur, actor, act_id, data):
    if set(data) - {"decision", "version", "reason", "dueAt", "assigneeRole"}:
        raise HTTPException(400, "Допустимы только решение, версия и причина")
    reason = data.get("reason", "")
    if not isinstance(reason, str) or len(reason) > 1000:
        raise HTTPException(400, "Причина должна содержать не более 1000 символов")
    reason = reason.strip()
    role = actor.get("role")
    company_id = actor.get("companyId") or actor.get("company_id")
    # internal_actor already locks this act and project in the same transaction.
    review = states(cur, company_id, [act_id]).get(act_id)
    if not review:
        raise HTTPException(409, "Для согласования нужен открытый акт подтверждённой работы")
    current, journal_id = review
    if data.get("version") != current["version"] or current["complete"]:
        raise HTTPException(409, "Состояние акта изменилось. Обновите список")
    if current["nextRole"] != role:
        raise HTTPException(403, "Сейчас акт ожидает решения другого участника")
    decision = data.get("decision")
    target = next_role(role, decision, reason)
    cur.execute("""INSERT INTO hidden_act_reviews
        (company_id,project_id,act_id,journal_id,content_hash,actor_id,actor_role,decision,next_role,reason)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                (company_id, current["projectId"], act_id, journal_id, current["version"].rsplit(".", 1)[1],
                 actor["id"], role, decision, target, reason if decision == "return" else ""))
    updated = states(cur, company_id, [act_id]).get(act_id)
    if not updated or updated[0]["changed"] or updated[0]["nextRole"] != target:
        raise HTTPException(409, "Во время согласования изменилась запись журнала")
    return updated[0]
