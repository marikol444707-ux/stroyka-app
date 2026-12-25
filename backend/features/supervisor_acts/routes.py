"""Company-owned regulatory records with exact project authorization."""
from fastapi import Depends, HTTPException, Request


CONTENT_KEYS = ("actType", "description", "findings", "recommendations", "photoUrl", "fileUrl",
                "workJournalId", "inspectionOrderId", "prescriptionId")


def _optional_id(value, label):
    if value in (None, ""):
        return None
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise HTTPException(422, "Некорректный идентификатор: " + label)
    if number <= 0:
        raise HTTPException(422, "Некорректный идентификатор: " + label)
    return number


def _owned_link(cur, sql, params, missing):
    cur.execute(sql, params)
    if not cur.fetchone():
        raise HTTPException(409, missing)


def register_supervisor_acts_module(app, deps):
    scope = deps["record_scope"]
    authenticated = deps["get_current_user"]
    read_roles = tuple(deps.get("read_roles") or ())
    write_roles = tuple(deps.get("write_roles") or ())

    @app.get("/supervisor-acts")
    def list_supervisor_acts(project_name: str = None, current_user: dict = Depends(authenticated), request: Request = None):
        with scope.transaction(current_user, request, read_roles) as (cur, actors):
            where, params = scope.visible(actors, read_roles)
            if project_name:
                where += ' AND p.name=%s'
                params.append(project_name)
            cur.execute("SELECT r.id, p.name, r.act_number, r.act_type, r.description, r.findings, r.recommendations, r.issued_by, r.issued_by_role, r.date, r.photo_url, r.file_url, r.status, r.created_at, r.company_id, r.project_id, "
                        "to_jsonb(r)->>'work_journal_id', to_jsonb(r)->>'inspection_order_id', to_jsonb(r)->>'prescription_id', "
                        "to_jsonb(r)->>'content_revision', to_jsonb(r)->>'reviewed_revision', to_jsonb(r)->>'review_decision', "
                        "to_jsonb(r)->>'review_reason', to_jsonb(r)->>'reviewed_by', to_jsonb(r)->>'reviewed_at' "
                        "FROM supervisor_acts r "
                        "JOIN projects p ON p.id=r.project_id AND p.company_id=r.company_id "
                        "WHERE " + where + " ORDER BY r.id DESC", params)
            rows = cur.fetchall()
        result = []
        for r in rows:
            revision = int(r[19] or 1)
            reviewed = int(r[20]) if r[20] not in (None, "") else None
            current = reviewed == revision
            result.append({"id":r[0],"projectName":r[1] or "","actNumber":r[2] or "","actType":r[3] or "",
                     "description":r[4] or "","findings":r[5] or "","recommendations":r[6] or "",
                     "issuedBy":r[7] or "","issuedByRole":r[8] or "",
                     "date":str(r[9]) if r[9] else "","photoUrl":r[10] or "","fileUrl":r[11] or "",
                     "status":r[12] or "Открыт","createdAt":str(r[13]),"companyId":r[14],"projectId":r[15],
                     "workJournalId": int(r[16]) if r[16] else None,
                     "inspectionOrderId": int(r[17]) if r[17] else None,
                     "prescriptionId": int(r[18]) if r[18] else None,
                     "contentRevision": revision, "reviewedRevision": reviewed,
                     "reviewDecision": (r[21] or "") if current else "",
                     "reviewReason": (r[22] or "") if current else "",
                     "reviewedBy": (r[23] or "") if current else "",
                     "reviewedAt": (str(r[24]) if r[24] else "") if current else "",
                     "reviewCurrent": current})
        return result

    @app.post("/supervisor-acts")
    def create_supervisor_act(data: dict, current_user: dict = Depends(authenticated), request: Request = None):
        with scope.transaction(current_user, request, write_roles, write=True) as (cur, actors):
            actor = actors[0]
            parent = scope.parent(cur, actor, data, write_roles)
            work_id = _optional_id(data.get("workJournalId"), "работа")
            order_id = _optional_id(data.get("inspectionOrderId"), "проверка")
            prescription_id = _optional_id(data.get("prescriptionId"), "предписание")
            if work_id:
                _owned_link(cur, """SELECT id FROM work_journal WHERE id=%s AND company_id=%s
                    AND (project_id=%s OR (project_id IS NULL AND project=%s))""",
                    (work_id, parent["companyId"], parent["id"], parent["name"]),
                    "Работа журнала не принадлежит этому объекту")
            if order_id:
                _owned_link(cur, "SELECT id FROM inspection_orders WHERE id=%s AND company_id=%s AND project_id=%s",
                            (order_id, parent["companyId"], parent["id"]),
                            "Проверка не принадлежит этому объекту")
            if prescription_id:
                _owned_link(cur, "SELECT id FROM prescriptions WHERE id=%s AND company_id=%s AND project_id=%s",
                            (prescription_id, parent["companyId"], parent["id"]),
                            "Предписание не принадлежит этому объекту")
            cur.execute("""INSERT INTO supervisor_acts
                           (project_name, act_number, act_type, description, findings, recommendations,
                            issued_by, issued_by_role, date, photo_url, file_url, status, company_id, project_id, created_by_user_id)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                        (parent["name"], data.get("actNumber","") or ("САО-"+str(int(__import__("datetime").datetime.now().timestamp()))[-6:]),
                         data.get("actType","Осмотр"), data.get("description",""), data.get("findings",""),
                         data.get("recommendations",""),
                         data.get("issuedBy",""), data.get("issuedByRole","Технадзор"),
                         data.get("date") or None, data.get("photoUrl",""), data.get("fileUrl",""),
                         data.get("status","Открыт"), parent["companyId"], parent["id"], actor["id"]))
            row = cur.fetchone()
            cur.execute("""UPDATE supervisor_acts SET work_journal_id=%s, inspection_order_id=%s, prescription_id=%s,
                           content_revision=1 WHERE id=%s AND company_id=%s""",
                        (work_id, order_id, prescription_id, row[0], parent["companyId"]))
        return {"id": row[0], "ok": True}

    @app.put("/supervisor-acts/{id}")
    def update_supervisor_act(id: int, data: dict, current_user: dict = Depends(authenticated), request: Request = None):
        with scope.transaction(current_user, request, write_roles, write=True) as (cur, actors):
            actor = actors[0]
            owner = scope.record(cur, actor, "supervisor_acts", id, write_roles)
            if data.get("reviewDecision"):
                if actor.get("role") != "технадзор":
                    raise HTTPException(403, "Решение по акту принимает технадзор")
                decision = data.get("reviewDecision")
                reason = str(data.get("reviewReason") or "").strip()
                if decision not in ("accepted", "returned"):
                    raise HTTPException(422, "Укажите решение по текущей редакции")
                if decision == "returned" and not reason:
                    raise HTTPException(400, "Укажите причину возврата")
                if data.get("contentRevision") in (None, ""):
                    raise HTTPException(422, "Укажите редакцию акта")
                try:
                    expected_revision = int(data.get("contentRevision"))
                except (TypeError, ValueError):
                    raise HTTPException(422, "Некорректная редакция акта")
                cur.execute("SELECT COALESCE((to_jsonb(r)->>'content_revision')::int,1) FROM supervisor_acts r WHERE id=%s AND company_id=%s FOR UPDATE",
                            (id, owner[1]))
                revision = cur.fetchone()[0]
                if expected_revision != revision:
                    raise HTTPException(409, "Акт изменился. Обновите карточку и повторите решение")
                cur.execute("""UPDATE supervisor_acts SET review_decision=%s, review_reason=%s, reviewed_revision=%s,
                               reviewed_by=%s, reviewed_at=NOW(), status=%s
                               WHERE id=%s AND company_id=%s AND project_id=%s""",
                            (decision, reason, revision, actor.get("name") or "",
                             "Закрыт" if decision == "accepted" else "Открыт",
                             id, owner[1], owner[0]))
                return {"ok": True}
            fields_map = [
                ('actType','act_type'),('description','description'),('findings','findings'),
                ('recommendations','recommendations'),('photoUrl','photo_url'),('fileUrl','file_url'),
                ('status','status'),
            ]
            sets, vals = [], []
            content_changed = False
            for js_key, db_col in fields_map:
                if js_key in data:
                    sets.append(db_col + "=%s")
                    vals.append(data[js_key])
                    if js_key in CONTENT_KEYS:
                        content_changed = True
            if content_changed:
                sets.append("content_revision=COALESCE(content_revision,1)+1")
                sets.append("reviewed_revision=NULL")
                sets.append("review_decision=NULL")
                sets.append("review_reason=NULL")
            if not sets:
                return {"ok": True}
            vals.extend([id, owner[1], owner[0]])
            cur.execute("UPDATE supervisor_acts SET " + ", ".join(sets) + " WHERE id=%s AND company_id=%s AND project_id=%s", vals)
        return {"ok": True}

    @app.delete("/supervisor-acts/{id}")
    def delete_supervisor_act(id: int, current_user: dict = Depends(authenticated), request: Request = None):
        with scope.transaction(current_user, request, write_roles, write=True) as (cur, actors):
            scope.record(cur, actors[0], "supervisor_acts", id, write_roles)
            cur.execute("DELETE FROM supervisor_acts WHERE id=%s", (id,))
        return {"ok": True}
