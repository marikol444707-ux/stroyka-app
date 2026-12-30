"""Project card routes.

Extracted verbatim from backend/main.py (Task 13.1, slice 36):
the /projects quartet keeps its URLs, company-scoped visibility,
budget/warranty hiding for workers, the archive/close prohibition
outside the director procedure and the disabled delete. The model
moved here — sole user; the project-access helper factory and the
public-fields SELECT fragment are injected.
"""

from typing import List, Optional

from .access_cache import invalidate_names
from .training import register_training_routes
from ..customer_contract_parties.closure import customer_statement_warnings
from ..money import amount_column

import psycopg2.extras
from psycopg2.errors import UniqueViolation
from fastapi import Depends, Header, HTTPException
from pydantic import BaseModel
from ..company_limits.service import lock_company, require_project_capacity
from ..work_journal.service import sync_work_journal_project_rename


def _execute_project_write(cur, sql, params):
    """Report only the existing company/name conflict; caller owns rollback."""
    try:
        cur.execute(sql, params)
    except UniqueViolation as exc:
        # Migration 0140 creates this index on (company_id, name).
        # Other unique constraints and database errors must keep their meaning.
        if exc.diag.constraint_name == "projects_company_name_unique":
            raise HTTPException(409, "Объект с таким названием уже существует. Введите другое название.") from None
        raise


class ProjectModel(BaseModel):
    name: str
    clientId: Optional[int] = None
    client: str = ""
    status: str = "Планирование"
    budget: float = 0
    deadline: str = ""
    progress: int = 0
    tasks: List[str] = []
    pricelistId: Optional[int] = None
    floors: int = 1
    liters: str = ""
    address: str = ""


def register_projects_module(app, deps):
    get_db = deps["get_db"]
    get_current_user = deps["get_current_user"]
    require_roles = deps["require_roles"]
    leadership_roles = tuple(deps.get("leadership_roles") or ())
    project_card_write_roles = tuple(deps.get("project_card_write_roles") or ())
    worker_execution_roles = tuple(deps.get("worker_execution_roles") or ())
    project_public_select = deps["project_public_select"]
    project_access_helpers = deps["project_access_helpers"]
    resolve_work_company_context = deps["resolve_work_company_context"]
    effective_company_actors = deps["effective_company_actors"]
    require_project_access = deps["require_project_access"]
    log_audit = deps["log_audit"]

    register_training_routes(app, deps)

    @app.get("/projects")
    def get_projects(
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        project_visibility_filter, _, _ = project_access_helpers()
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        company_context = resolve_work_company_context(
            cur,
            current_user,
            None,
            "read",
            x_company_id=x_company_id,
            x_company_mode=x_company_mode,
        )
        company_actors = effective_company_actors(current_user, company_context)
        visibility_sql, visibility_params = project_visibility_filter(
            company_actors,
            ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик"),
        )
        cur.execute(
            f"""SELECT p.id,p.company_id as "companyId",p.name,p.client_id as "clientId",p.client,p.status,{amount_column('p','budget',cur)} AS budget,p.deadline,p.progress,p.tasks,
                       p.pricelist_id as "pricelistId",p.floors,p.liters,COALESCE(p.address,'') as address,
                       p.warranty_start_date as "warrantyStartDate",p.warranty_end_date as "warrantyEndDate",
                       p.warranty_contact as "warrantyContact",COALESCE(p.archived,false) as archived,
                       p.archived_at as "archivedAt",{project_public_select}
                  FROM projects p
                 WHERE {visibility_sql}
                 ORDER BY p.id""",
            visibility_params,
        )
        rows = cur.fetchall()
        actors_by_company = {
            int(actor.get("companyId") or actor.get("company_id")): actor
            for actor in company_actors
            if actor.get("companyId") or actor.get("company_id")
        }
        out = []
        for r in rows:
            d = dict(r)
            row_actor = actors_by_company.get(int(d.get("companyId") or 0), current_user)
            if row_actor.get('role') == 'заказчик':
                from ..customer_cabinet.projections import customer_project_card
                d = customer_project_card(d)
            elif row_actor.get("role") == "главный_инженер":
                d.pop("budget", None)
            elif row_actor.get("role") in ("прораб","стройконтроль","технадзор","менеджер_crm","снабженец"):
                d.pop("budget", None)
                d.pop("pricelistId", None)
            elif row_actor.get("role") in (*worker_execution_roles, "кладовщик"):
                d["budget"] = 0
                d["pricelistId"] = None
                d["warrantyStartDate"] = ""
                d["warrantyEndDate"] = ""
                d["warrantyContact"] = ""
            out.append(d)
        try:
            from .summary import attach_summaries, attach_signed_totals
            attach_summaries(cur, out, actors_by_company)
            attach_signed_totals(cur, out, actors_by_company, company_context)
        finally:
            cur.close()
            conn.close()
        return out

    @app.post("/projects")
    def create_project(
        p: ProjectModel,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        _, _, require_project_write_actor = project_access_helpers()
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            company_context = resolve_work_company_context(
                cur,
                current_user,
                None,
                "create",
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
            )
            actor = require_project_write_actor(
                effective_company_actors(current_user, company_context),
                project_card_write_roles,
            )
            company_id = int(actor.get("companyId") or actor.get("company_id"))
            if actor.get("role") == "главный_инженер" and p.budget:
                raise HTTPException(403, "Недостаточно прав для задания бюджета")
            require_project_capacity(cur, company_id)
            client_id = p.clientId
            client_name = p.client
            if client_id is not None:
                cur.execute("SELECT id,name FROM clients WHERE id=%s AND company_id=%s AND COALESCE(status,'')<>'Архив' FOR SHARE", (client_id, company_id))
                customer = cur.fetchone()
                if not customer:
                    raise HTTPException(status_code=404, detail="Заказчик не найден в выбранной компании")
                client_id = customer["id"]
                client_name = customer["name"]
            if p.pricelistId:
                cur.execute("SELECT id FROM pricelists WHERE id=%s AND company_id=%s", (p.pricelistId, company_id))
                if not cur.fetchone():
                    raise HTTPException(404, "Прайс не найден")
            _execute_project_write(cur, f"""INSERT INTO projects (company_id,client_id,name,client,status,budget,deadline,progress,tasks,pricelist_id,floors,liters,address)
                             VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                             RETURNING id,company_id as "companyId",client_id as "clientId",name,client,status,budget,deadline,progress,tasks,
                                       pricelist_id as "pricelistId",floors,liters,COALESCE(address,'') as address,COALESCE(archived,false) as archived,
                                       archived_at as "archivedAt",{project_public_select}""",
                        (company_id,client_id,p.name,client_name,p.status,p.budget,p.deadline,p.progress,p.tasks,p.pricelistId,p.floors,p.liters,p.address))
            row = cur.fetchone()
            conn.commit()
            invalidate_names(company_id)
            log_audit(user_name=actor.get("name",""), user_role=actor.get("role",""),
                      action="create", entity_type="project", entity_id=row["id"], description="Создан объект", project_name=row["name"])
            result = dict(row)
            if actor.get("role") == "главный_инженер":
                result.pop("budget", None)
            return result
        except Exception:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    @app.put("/projects/{id}")
    def update_project(
        id: int,
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        _, require_project_row_company, require_project_write_actor = project_access_helpers()
        archived_value = data.pop("archived", None) if "archived" in data else None
        archived_at_value = data.pop("archivedAt", None) if "archivedAt" in data else None
        archived_at_snake = data.pop("archived_at", None) if "archived_at" in data else None
        if archived_value not in (None, False, 0, "", "false", "False") or archived_at_value not in (None, False, "") or archived_at_snake not in (None, False, ""):
            raise HTTPException(status_code=403, detail="Архивация объекта отключена. Объект может закрыть только директор отдельной процедурой закрытия.")
        if str(data.get("status") or "").strip().lower() in ("завершён", "завершен", "архив", "закрыт", "закрытый"):
            raise HTTPException(status_code=403, detail="Закрытие или архив объекта отключены в обычном редактировании. Объект закрывается только отдельной процедурой директора.")
        client_id_present = "clientId" in data
        fields_map = [
            ('name','name'),('status','status'),('budget','budget'),
            ('deadline','deadline'),('progress','progress'),('tasks','tasks'),
            ('pricelistId','pricelist_id'),('floors','floors'),('liters','liters'),
            ('address','address'),
            ('warrantyStartDate','warranty_start_date'),
            ('warrantyEndDate','warranty_end_date'),
            ('warrantyContact','warranty_contact'),
        ]
        sets, vals = [], []
        for js_key, db_col in fields_map:
            if js_key in data:
                sets.append(db_col + "=%s")
                v = data[js_key]
                if db_col in ('warranty_start_date','warranty_end_date','deadline','archived_at') and not v:
                    v = None
                vals.append(v)
        if not sets and not client_id_present:
            return {"ok": True}
        conn = get_db()
        conn.autocommit = False
        try:
            cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
            cur.execute("SELECT company_id,name,archived,status FROM projects WHERE id=%s FOR UPDATE", (id,))
            project_row = cur.fetchone()
            if not project_row:
                raise HTTPException(status_code=404, detail="Объект не найден")
            project_company_id = project_row.get("company_id")
            company_context = resolve_work_company_context(
                cur,
                current_user,
                project_company_id,
                "update",
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
            )
            actor = require_project_write_actor(
                effective_company_actors(current_user, company_context),
                project_card_write_roles,
            )
            require_project_row_company(actor, project_company_id)
            require_project_access(actor, project_row.get("name") or "")
            # A card may have been opened before another session archived the project.
            status = str(project_row.get("status") or "").strip().lower().replace("ё", "е")
            if project_row.get("archived") or status in ("завершен", "архив", "закрыт", "закрытый"):
                raise HTTPException(409, "Карточка архивного объекта доступна только для просмотра")
            if actor.get("role") == "главный_инженер" and "budget" in data:
                raise HTTPException(403, "Недостаточно прав для изменения бюджета")
            if data.get("pricelistId"):
                cur.execute("SELECT id FROM pricelists WHERE id=%s AND company_id=%s", (data["pricelistId"], project_company_id))
                if not cur.fetchone():
                    raise HTTPException(404, "Прайс не найден")
            if client_id_present:
                raw_client_id = data.get("clientId")
                if raw_client_id in (None, ""):
                    sets.extend(("client_id=%s", "client=%s"))
                    vals.extend((None, ""))
                else:
                    try:
                        client_id = int(raw_client_id)
                    except (TypeError, ValueError):
                        raise HTTPException(status_code=422, detail="Некорректный идентификатор заказчика")
                    cur.execute("SELECT id,name FROM clients WHERE id=%s AND company_id=%s AND COALESCE(status,'')<>'Архив' FOR SHARE", (client_id, project_company_id))
                    customer = cur.fetchone()
                    if not customer:
                        raise HTTPException(status_code=404, detail="Заказчик не найден в выбранной компании")
                    sets.extend(("client_id=%s", "client=%s"))
                    vals.extend((customer["id"], customer["name"]))
            vals.extend([id, project_company_id])
            if "name" in data:
                sync_work_journal_project_rename(
                    cur,
                    company_id=project_company_id,
                    project_id=id,
                    old_name=project_row.get("name"),
                    new_name=data.get("name"),
                )
            _execute_project_write(cur, "UPDATE projects SET " + ", ".join(sets) + " WHERE id=%s AND company_id=%s", vals)
            cur.execute("SELECT id,company_id as \"companyId\",name,COALESCE(archived,false) as archived FROM projects WHERE id=%s AND company_id=%s", (id, project_company_id))
            row = cur.fetchone()
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()
        invalidate_names(project_company_id)
        if row:
            action = "archive" if "archived" in data and data.get("archived") else ("restore" if "archived" in data else "update")
            log_audit(user_name=actor.get("name",""), user_role=actor.get("role",""),
                      action=action, entity_type="project", entity_id=id, description="Обновлён объект", project_name=row["name"])
        return {"ok": True}

    def _director_project_actor(cur, current_user, project_id, x_company_id, x_company_mode):
        cur.execute("SELECT id,company_id,name FROM projects WHERE id=%s", (project_id,))
        project = cur.fetchone()
        if not project:
            raise HTTPException(status_code=404, detail="Объект не найден")
        context = resolve_work_company_context(
            cur, current_user, project.get("company_id"), "write",
            x_company_id=x_company_id, x_company_mode=x_company_mode,
        )
        actor = next((item for item in effective_company_actors(current_user, context)
                      if item.get("role") == "директор" and int(item.get("companyId") or 0) == int(project.get("company_id") or 0)), None)
        if not actor:
            raise HTTPException(status_code=403, detail="Менять состояние архива может только директор выбранной компании")
        return project, actor

    def _project_closure_warnings(cur, project):
        name, company_id = project.get("name") or "", project.get("company_id")
        checks = (
            ("stock", "На объекте остались материалы", "SELECT COUNT(*) AS count FROM materials WHERE company_id=%s AND project=%s AND COALESCE(quantity,0)>0"),
            ("supply", "Есть незакрытые заявки снабжения", "SELECT COUNT(*) AS count FROM supply_requests WHERE company_id=%s AND project=%s AND COALESCE(status,'') NOT IN ('Поставлено','Отменена','Отклонена','Отменена с откатом')"),
            ("journal", "Есть незакрытые записи ЖПР", "SELECT COUNT(*) AS count FROM work_journal WHERE company_id=%s AND project=%s AND COALESCE(status,'') NOT IN ('Подтверждено','Оплачено','Аннулировано')"),
            ("tasks", "Есть открытые задачи", "SELECT COUNT(*) AS count FROM ai_tasks WHERE company_id=%s AND project_name=%s AND COALESCE(status,'') NOT IN ('Закрыто','Отменено')"),
        )
        warnings = []
        for code, label, query in checks:
            cur.execute(query, (company_id, name))
            count = int((cur.fetchone() or {}).get("count") or 0)
            if count:
                warnings.append({"code": code, "label": label, "count": count})
        warnings.extend(customer_statement_warnings(cur, company_id, project["id"]))
        return warnings

    @app.get("/projects/{id}/closure-check")
    def project_closure_check(
        id: int,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        conn = get_db(); cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            project, _actor = _director_project_actor(cur, current_user, id, x_company_id, x_company_mode)
            return {"projectId": project["id"], "projectName": project["name"], "warnings": _project_closure_warnings(cur, project)}
        finally:
            cur.close(); conn.close()

    @app.post("/projects/{id}/restore")
    def restore_project(
        id: int,
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        if data.get("confirmed") is not True or "archivedAt" not in data:
            raise HTTPException(422, "Подтвердите возврат объекта из архива")
        conn = get_db()
        conn.autocommit = False
        try:
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                project, actor = _director_project_actor(cur, current_user, id, x_company_id, x_company_mode)
                company_id = project["company_id"]
                if data.get("companyId") != company_id:
                    raise HTTPException(409, "Сменился контекст компании. Откройте архив заново")
                # Use the same ordering as project creation and serialize capacity checks.
                lock_company(cur, company_id)
                cur.execute("SELECT name,archived,archived_at,status FROM projects "
                            "WHERE id=%s AND company_id=%s FOR UPDATE", (id, company_id))
                row = cur.fetchone()
                if not row:
                    raise HTTPException(404, "Объект не найден")
                status = str(row["status"] or "").strip().lower().replace("ё", "е")
                if not row["archived"] and status not in ("завершен", "архив", "закрыт", "закрытый"):
                    raise HTTPException(409, "Объект уже в работе")
                stamp = row["archived_at"]
                if data.get("name") != row["name"] or data["archivedAt"] != (stamp.isoformat() if stamp else None):
                    raise HTTPException(409, "Архивная запись изменилась. Обновите список объектов")
                if row["archived"]:
                    require_project_capacity(cur, company_id)
                cur.execute("UPDATE projects SET archived=FALSE,archived_at=NULL,status='В работе' "
                            "WHERE id=%s AND company_id=%s", (id, company_id))
                cur.execute(
                    "INSERT INTO audit_log(user_id,user_name,user_role,action,entity_type,entity_id,"
                    "description,project_name,owner_scope,company_id,project_id) "
                    "VALUES(%s,%s,'директор','restore','project',%s,%s,%s,'company',%s,%s)",
                    (current_user["id"], actor.get("name") or current_user.get("name") or "", id,
                     "Объект возвращён из архива в работу", row["name"], company_id, id),
                )
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()
        invalidate_names(company_id)
        return {"ok": True, "archived": False, "status": "В работе"}

    @app.post("/projects/{id}/archive")
    def archive_project(
        id: int,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        conn = get_db(); conn.autocommit = False; cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            project, actor = _director_project_actor(cur, current_user, id, x_company_id, x_company_mode)
            warnings = _project_closure_warnings(cur, project)
            cur.execute("UPDATE projects SET archived=TRUE,archived_at=NOW(),status='Завершён' WHERE id=%s AND company_id=%s", (id, project["company_id"]))
            conn.commit()
        except Exception:
            conn.rollback(); raise
        finally:
            cur.close(); conn.close()
        log_audit(user_name=actor.get("name", ""), user_role="директор", action="archive", entity_type="project", entity_id=id,
                  description="Объект завершён и отправлен в архив", project_name=project.get("name", ""))
        return {"ok": True, "archived": True, "warnings": warnings}

    @app.delete("/projects/{id}")
    def delete_project(id: int, current_user: dict = Depends(require_roles(*leadership_roles))):
        raise HTTPException(status_code=405, detail="Удаление и архивирование объекта отключены. Объект может закрыть только директор отдельной процедурой закрытия.")
