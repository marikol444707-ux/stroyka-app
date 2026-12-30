"""Company-scoped legal template constructor routes."""

from typing import Optional
import json

import psycopg2.extras
from fastapi import Depends, Header, HTTPException
from fastapi.responses import Response

from .autofill import (
    client_values,
    company_values,
    estimate_rows,
    merge_values,
    person_values,
    project_values,
    supplier_values,
)
from .catalog import TEMPLATE_META, catalog_payload, fields_for_template, resolve_filename, template_id

try:
    from backend.features.document_recognition.requisites import requisites_to_counterparty_values
except ModuleNotFoundError:
    from features.document_recognition.requisites import requisites_to_counterparty_values
from .export import docx_bytes, html_bytes, pdf_bytes
from .render import render_document


READ_ROLES = (
    "директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик", "прораб",
)
WRITE_ROLES = READ_ROLES
PARTY_AUTOFILL_ROLES = READ_ROLES

# A profile supplies optional details, never the right to select an executor.
_EXECUTOR_NAME = "COALESCE(NULLIF(BTRIM(mp.full_name), ''), BTRIM(u.name))"
_EXECUTORS = """
    FROM users u
    LEFT JOIN master_profiles mp ON mp.user_id=u.id
    LEFT JOIN user_company_roles m ON m.user_id=u.id AND m.company_id=%s
    WHERE COALESCE(u.active, TRUE) AND COALESCE(m.active, TRUE)
      AND COALESCE(m.role, u.role) IN ('мастер','субподрядчик','бригадир')
      AND (m.id IS NOT NULL OR (u.company_id=%s AND NOT EXISTS (
          SELECT 1 FROM user_company_roles x WHERE x.user_id=u.id)))
"""


def register_legal_templates_module(app, deps):
    get_db = deps["get_db"]
    get_current_user = deps["get_current_user"]
    resolve_work_company_context = deps["resolve_work_company_context"]
    effective_company_actors = deps["effective_company_actors"]
    read_roles = tuple(deps.get("read_roles") or READ_ROLES)
    write_roles = tuple(deps.get("write_roles") or WRITE_ROLES)
    require_project_access = deps.get("require_project_access")

    def actor_scope(cur, user, action, header_id, header_mode, claimed=None):
        context = resolve_work_company_context(
            cur, user, claimed, action,
            x_company_id=header_id, x_company_mode=header_mode,
        )
        if context.get("mode") != "company":
            raise HTTPException(409, "Выберите компанию для конструктора документов")
        actors = effective_company_actors(user, context)
        allowed = write_roles if action == "write" else read_roles
        actor = next((item for item in actors if item.get("role") in allowed), None)
        if not actor:
            raise HTTPException(403, "Нет доступа к конструктору документов")
        company_id = actor.get("companyId") or actor.get("company_id") or context.get("companyId")
        if not company_id or int(company_id) != int(context.get("companyId") or 0):
            raise HTTPException(403, "Компания документа не определена")
        if claimed is not None and str(claimed) != str(company_id):
            raise HTTPException(409, "Компания документа не совпадает с выбранной")
        return actor, int(company_id)

    def load_company(cur, company_id):
        cur.execute(
            """SELECT full_name,short_name,inn,kpp,ogrn,legal_address,actual_address,phone,email,
                      director_name,director_position,basis,bank_name,bik,rs,ks
                 FROM company_requisites WHERE company_id=%s ORDER BY id LIMIT 1""",
            (company_id,),
        )
        return cur.fetchone() or {}

    def load_project(cur, company_id, project_id):
        if not project_id:
            return None
        cur.execute(
            """SELECT id,company_id,name,address,budget,deadline,client_id,client
                 FROM projects WHERE id=%s AND company_id=%s""",
            (int(project_id), company_id),
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(404, "Объект недоступен в выбранной компании")
        return row

    def ensure_project_access(actor, project):
        if not project:
            return None
        if not callable(require_project_access):
            raise HTTPException(403, "Нет доступа к объекту")
        require_project_access(actor, project.get("name") or "")
        return project

    def load_client(cur, company_id, client_id):
        if not client_id:
            return None
        cur.execute(
            """SELECT id,company_id,name,phone,email,inn,kpp,ogrn,legal_address,actual_address,
                      director_name,director_position,basis,bank_name,bik,rs,ks
                 FROM clients WHERE id=%s AND company_id=%s""",
            (int(client_id), company_id),
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(404, "Заказчик недоступен в выбранной компании")
        return row

    def load_supplier(cur, company_id, supplier_id):
        if not supplier_id:
            return None
        cur.execute(
            """SELECT s.id,s.name,s.phone,s.email,s.inn,s.kpp,s.ogrn,s.legal_address,s.actual_address,
                      s.bank,s.bik,s.account,s.kor_account,s.director_name,s.director_position
                 FROM suppliers s
                 JOIN company_supplier_links l ON l.supplier_id=s.id AND l.company_id=%s
                WHERE s.id=%s""",
            (company_id, int(supplier_id)),
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(404, "Поставщик недоступен в выбранной компании")
        return row

    def load_person(cur, company_id, user_id):
        if not user_id:
            return None
        cur.execute(
            f"""SELECT {_EXECUTOR_NAME} AS full_name, mp.inn, mp.phone, mp.bank_account,
                       mp.bank_name, mp.bank_bik, mp.bank_corr, mp.kpp, mp.ogrn, mp.ogrnip,
                       mp.legal_address, mp.signatory_name, mp.signatory_position, mp.signatory_basis
                  {_EXECUTORS} AND u.id=%s""",
            (company_id, company_id, int(user_id)),
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(404, "Исполнитель недоступен в выбранной компании")
        return row

    def load_estimate(cur, company_id, project_id):
        if not project_id:
            return [], [], ""
        cur.execute(
            """SELECT sections_json FROM estimates
                WHERE company_id=%s AND project_id=%s AND status='Активная'
                  AND NOT COALESCE(is_template,false)
                ORDER BY id DESC LIMIT 1""",
            (company_id, int(project_id)),
        )
        row = cur.fetchone()
        if not row:
            return [], [], ""
        raw = row.get("sections_json") if isinstance(row, dict) else row[0]
        try:
            sections = json.loads(raw) if isinstance(raw, str) else (raw or [])
        except (TypeError, ValueError):
            sections = []
        return estimate_rows(sections)

    def collect_autofill(cur, actor, company_id, payload):
        values = company_values(load_company(cur, company_id))
        project = ensure_project_access(actor, load_project(cur, company_id, payload.get("projectId")))
        can_fill_parties = actor.get("role") in PARTY_AUTOFILL_ROLES
        filename = resolve_filename(payload.get("templateKey") or payload.get("templateId") or "")
        meta = TEMPLATE_META.get(filename or "", {})
        silent_client = bool(meta.get("silentProjectClient", True))
        manual_party = str(payload.get("counterpartyKind") or "").strip() in {"manual", "card"}
        if project:
            values = merge_values(project_values(project), values)
            if (
                can_fill_parties
                and silent_client
                and not manual_party
                and project.get("client_id")
                and not payload.get("clientId")
            ):
                payload = {**payload, "clientId": project.get("client_id")}
            if (
                can_fill_parties
                and silent_client
                and not manual_party
                and project.get("client")
                and not values.get("counterparty_name")
            ):
                values["counterparty_name"] = project.get("client")
        if can_fill_parties and not manual_party:
            client = load_client(cur, company_id, payload.get("clientId"))
            if not client and silent_client and project and project.get("client"):
                cur.execute(
                    """SELECT id,company_id,name,phone,email,inn,kpp,ogrn,legal_address,actual_address,
                              director_name,director_position,basis,bank_name,bik,rs,ks
                         FROM clients WHERE company_id=%s AND name=%s
                         ORDER BY id LIMIT 1""",
                    (company_id, project.get("client")),
                )
                client = cur.fetchone()
            if client:
                values = merge_values(client_values(client), values)
            elif silent_client and project and project.get("client"):
                client_name = str(project.get("client") or "").strip()
                values = merge_values({
                    "counterparty_full_name": client_name,
                    "counterparty_short_name": client_name,
                    "counterparty_name": client_name,
                    "party2_role": "Заказчик",
                }, values)
            supplier = load_supplier(cur, company_id, payload.get("supplierId"))
            if supplier:
                values = merge_values(supplier_values(supplier), values)
            person = load_person(cur, company_id, payload.get("personUserId") or payload.get("masterUserId"))
            if person:
                subcontract = filename == "03_subpodryad.md"
                if subcontract and actor.get("role") not in ("директор", "зам_директора", "бухгалтер"):
                    person = {key: person.get(key) for key in ("full_name", "phone")}
                values = merge_values(person_values(person, subcontract=subcontract), values)
        card_values = payload.get("cardValues") if isinstance(payload.get("cardValues"), dict) else None
        if can_fill_parties and card_values:
            values = merge_values(requisites_to_counterparty_values(card_values), values)
        works, schedule, total = ([], [], "")
        if project:
            works, schedule, total = load_estimate(cur, company_id, project.get("id"))
        if total and not values.get("total_price"):
            values["total_price"] = total
        return values, works, schedule

    def render_from_payload(template_key, payload, cur=None, company_id=None, actor=None):
        filename = resolve_filename(template_key)
        if not filename:
            raise HTTPException(404, "Шаблон не найден")
        values = dict(payload.get("values") or {})
        works = payload.get("worksRows")
        schedule = payload.get("scheduleRows")
        if cur is not None and payload.get("projectId"):
            ensure_project_access(actor, load_project(cur, company_id, payload.get("projectId")))
        if cur is not None and payload.get("autofill", True):
            filled, estimate_works, estimate_schedule = collect_autofill(
                cur, actor or {}, company_id, {**payload, "templateKey": template_key},
            )
            values = merge_values(values, filled)
            if works is None:
                works = estimate_works
            if schedule is None:
                schedule = estimate_schedule
        rendered = render_document(
            filename,
            values=values,
            modules=payload.get("modules"),
            works_rows=works,
            schedule_rows=schedule,
        )
        if rendered["hasComments"] or rendered["leftoverPlaceholders"]:
            raise HTTPException(409, "В документе остались служебные метки или незаполненные поля")
        rendered["values"] = values
        rendered["worksRows"] = works or []
        rendered["scheduleRows"] = schedule or []
        rendered["id"] = template_id(filename)
        return rendered

    @app.get("/legal-templates")
    def list_legal_templates(
        current_user: dict = Depends(get_current_user),
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor_scope(cur, current_user, "read", x_company_id, x_company_mode)
            return catalog_payload()
        finally:
            cur.close()
            conn.close()

    @app.get("/legal-templates/counterparties")
    def list_legal_template_counterparties(
        current_user: dict = Depends(get_current_user),
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            _actor, company_id = actor_scope(cur, current_user, "read", x_company_id, x_company_mode)
            cur.execute(
                """SELECT id,name,inn FROM clients WHERE company_id=%s ORDER BY name, id""",
                (company_id,),
            )
            clients = [
                {"id": row["id"], "name": row.get("name") or "", "inn": row.get("inn") or "", "kind": "client"}
                for row in (cur.fetchall() or [])
            ]
            cur.execute(
                """SELECT s.id,s.name,s.inn
                     FROM suppliers s
                     JOIN company_supplier_links l ON l.supplier_id=s.id AND l.company_id=%s
                    ORDER BY s.name, s.id""",
                (company_id,),
            )
            suppliers = [
                {"id": row["id"], "name": row.get("name") or "", "inn": row.get("inn") or "", "kind": "supplier"}
                for row in (cur.fetchall() or [])
            ]
            cur.execute(
                f"""SELECT u.id, {_EXECUTOR_NAME} AS name, COALESCE(m.role, u.role) AS role
                     {_EXECUTORS} ORDER BY 2, u.id""",
                (company_id, company_id),
            )
            executors = [
                {
                    "id": row["id"],
                    "name": row.get("name") or "",
                    "role": row.get("role") or "",
                    "kind": "executor",
                }
                for row in (cur.fetchall() or [])
            ]
            return {"clients": clients, "suppliers": suppliers, "executors": executors}
        finally:
            cur.close()
            conn.close()

    @app.get("/legal-templates/{template_key}")
    def get_legal_template(
        template_key: str,
        current_user: dict = Depends(get_current_user),
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor_scope(cur, current_user, "read", x_company_id, x_company_mode)
            filename = resolve_filename(template_key)
            if not filename:
                raise HTTPException(404, "Шаблон не найден")
            catalog = catalog_payload()
            item = next(
                template
                for group in catalog["groups"]
                for template in group["templates"]
                if template["file"] == filename
            )
            return {**item, "fields": fields_for_template(filename)}
        finally:
            cur.close()
            conn.close()

    @app.post("/legal-templates/{template_key}/autofill")
    def autofill_legal_template(
        template_key: str,
        data: dict,
        current_user: dict = Depends(get_current_user),
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor, company_id = actor_scope(
                cur, current_user, "read", x_company_id, x_company_mode, data.get("companyId"),
            )
            filename = resolve_filename(template_key)
            if not filename:
                raise HTTPException(404, "Шаблон не найден")
            values, works, schedule = collect_autofill(
                cur, actor, company_id, {**(data or {}), "templateKey": template_key},
            )
            return {
                "id": template_id(filename),
                "values": values,
                "worksRows": works,
                "scheduleRows": schedule,
                "fields": fields_for_template(filename),
            }
        finally:
            cur.close()
            conn.close()

    @app.post("/legal-templates/{template_key}/preview")
    def preview_legal_template(
        template_key: str,
        data: dict,
        current_user: dict = Depends(get_current_user),
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor, company_id = actor_scope(
                cur, current_user, "read", x_company_id, x_company_mode, data.get("companyId"),
            )
            rendered = render_from_payload(template_key, data or {}, cur, company_id, actor)
            return {
                "id": rendered["id"],
                "html": rendered["html"],
                "legalHint": rendered["legalHint"],
                "values": rendered["values"],
                "worksRows": rendered["worksRows"],
                "scheduleRows": rendered["scheduleRows"],
            }
        finally:
            cur.close()
            conn.close()

    @app.post("/legal-templates/{template_key}/export")
    def export_legal_template(
        template_key: str,
        data: dict,
        current_user: dict = Depends(get_current_user),
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor, company_id = actor_scope(
                cur, current_user, "read", x_company_id, x_company_mode, data.get("companyId"),
            )
            rendered = render_from_payload(template_key, data or {}, cur, company_id, actor)
            fmt = str((data or {}).get("format") or "html").lower()
            filename = rendered["id"]
            title = TEMPLATE_META.get(resolve_filename(template_key) or "", {}).get("title") or "Документ"
            if fmt == "pdf":
                return Response(pdf_bytes(rendered["html"], title), media_type="application/pdf", headers={
                    "Content-Disposition": f'attachment; filename="{filename}.pdf"',
                })
            if fmt == "docx":
                return Response(
                    docx_bytes(rendered["html"], title),
                    media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    headers={"Content-Disposition": f'attachment; filename="{filename}.docx"'},
                )
            return Response(html_bytes(rendered["html"]), media_type="text/html; charset=utf-8", headers={
                "Content-Disposition": f'attachment; filename="{filename}.html"',
            })
        finally:
            cur.close()
            conn.close()

    @app.post("/legal-templates/{template_key}/save")
    def save_legal_template(
        template_key: str,
        data: dict,
        current_user: dict = Depends(get_current_user),
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor, company_id = actor_scope(
                cur, current_user, "write", x_company_id, x_company_mode, data.get("companyId"),
            )
            project = ensure_project_access(actor, load_project(cur, company_id, data.get("projectId")))
            if not project:
                raise HTTPException(422, "Выберите объект, чтобы сохранить документ в реестр")
            rendered = render_from_payload(template_key, data or {}, cur, company_id, actor)
            filename = resolve_filename(template_key)
            meta = TEMPLATE_META[filename]
            values = rendered["values"]
            scan_url = str(data.get("scanUrl") or "").strip()
            if scan_url and not scan_url.startswith("/tenant-files/"):
                raise HTTPException(409, "Файл документа должен храниться в защищённом архиве компании")
            amount = values.get("total_price") or values.get("act_amount") or 0
            try:
                amount = float(str(amount).replace(" ", "").replace(",", "."))
            except (TypeError, ValueError):
                amount = 0
            cur.execute(
                """INSERT INTO project_documents (
                        project_name,side,doc_type,number,doc_date,counterparty,sign_status,scan_url,
                        amount,notes,uploaded_by,company_id,project_id,created_by_user_id
                    ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                (
                    project.get("name"),
                    data.get("side") or meta["side"],
                    meta["docType"],
                    values.get("doc_number") or "",
                    None,
                    values.get("counterparty_name") or values.get("counterparty_short_name")
                    or values.get("counterparty_full_name") or values.get("person_fio") or "",
                    "Не подписан",
                    scan_url,
                    amount,
                    "Сформирован из шаблона «" + meta["title"] + "»",
                    actor.get("name") or "",
                    company_id,
                    project.get("id"),
                    actor.get("id"),
                ),
            )
            record_id = cur.fetchone()["id"]
            conn.commit()
            return {"ok": True, "id": record_id, "html": rendered["html"]}
        except HTTPException:
            conn.rollback()
            raise
        except Exception:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()
