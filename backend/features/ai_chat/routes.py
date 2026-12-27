"""Routes moved verbatim from backend/main.py."""

from fastapi import APIRouter, Depends, Header, HTTPException
from typing import Optional
import psycopg2

from ..money import cents
from ..work_material_accounting.runtime import enabled as material_accounting_enabled


def _project_line(row, show_budget):
    label = (row[0] or "Без названия") + " (" + (row[1] or "Статус не указан") + ")"
    if not show_budget:
        return label
    budget = cents(row[2]) if len(row) > 2 and row[2] is not None else 0
    return label + (" — бюджет объекта " + str(budget).replace(".", ",") + " руб" if budget > 0 else " — бюджет не задан")


def _payment_line(row):
    project, amount, note = row
    value = str(cents(amount)).replace(".", ",") + " руб" if amount is not None else "сумма не указана"
    return f"{project or 'Без названия'}: {value} - {note or ''}"


def register_ai_chat_module(app, deps):
    FINANCE_ROLES = deps["FINANCE_ROLES"]
    ModelGatewayError = deps["ModelGatewayError"]
    WAREHOUSE_ROLES = deps["WAREHOUSE_ROLES"]
    YANDEX_API_KEY = deps["YANDEX_API_KEY"]
    YANDEX_FOLDER_ID = deps["YANDEX_FOLDER_ID"]
    _resolve_work_company_context = deps["_resolve_work_company_context"]
    can_see_all_company_data = deps["can_see_all_company_data"]
    company_id_scope_filter = deps["company_id_scope_filter"]
    effective_company_actors = deps["effective_company_actors"]
    generate_yandex_text = deps["generate_yandex_text"]
    get_current_user = deps["get_current_user"]
    get_db = deps["get_db"]
    project_payment_visibility_filter = deps["project_payment_visibility_filter"]
    visible_project_names = deps["visible_project_names"]
    router = APIRouter()

    @router.post("/ai-chat")
    def ai_chat(
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        messages = data.get("messages", [])
        json_only = data.get("jsonOnly", False)
        skip_context = data.get("skipContext", False) or json_only

        if json_only:
            context = "Ты отвечаешь СТРОГО валидным JSON. Никакого markdown, никаких ```, никакого текста до или после JSON. Только сам JSON."
        elif skip_context:
            context = (
                "Ты помощник строительной компании. Ответь кратко по-русски только по переданным данным. "
                "Не выдумывай остатки и цены. Учитывай единицы и дефицит каждой позиции отдельно."
            )
        else:
            conn = get_db()
            scope_cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
            try:
                company_context = _resolve_work_company_context(
                    scope_cur,
                    current_user,
                    None,
                    "read",
                    x_company_id=x_company_id,
                    x_company_mode=x_company_mode,
                )
                actors = effective_company_actors(current_user, company_context)
                if len(actors) != 1:
                    raise HTTPException(403, "Выберите одну компанию для помощника")
                # Reuse the contract list's project, work package and performer restrictions.
                brigade_sql, brigade_params, _ = deps["_brigade_contract_read_scope"](
                    conn, current_user, deps["CONTRACT_ROLES"],
                    x_company_id=x_company_id, x_company_mode=x_company_mode,
                )
                current_user = actors[0]
                company_id = current_user["companyId"]
                finance_actors = [
                    actor for actor in actors
                    if (actor.get("role") or "") in FINANCE_ROLES
                ]
                payment_visibility_sql, payment_visibility_params = project_payment_visibility_filter(
                    finance_actors,
                    FINANCE_ROLES,
                )
                warehouse_visibility_sql, warehouse_visibility_params = company_id_scope_filter(
                    company_context,
                    "company_id",
                )
            except Exception:
                scope_cur.close()
                conn.close()
                raise
            scope_cur.close()
            cur = conn.cursor()
            allowed_projects = visible_project_names(current_user)
            show_budget = current_user.get("role") in FINANCE_ROLES and current_user.get("role") in ("директор", "зам_директора", "бухгалтер")
            if allowed_projects is None:
                cur.execute("SELECT name, status, CASE WHEN %s THEN budget END FROM projects WHERE company_id=%s", (show_budget, company_id))
            elif allowed_projects:
                cur.execute("SELECT name, status, CASE WHEN %s THEN budget END FROM projects WHERE company_id=%s AND name = ANY(%s)", (show_budget, company_id, allowed_projects))
            else:
                cur.execute("SELECT name, status FROM projects WHERE FALSE")
            projects = cur.fetchall()
            if current_user.get("role") in WAREHOUSE_ROLES or current_user.get("role") in FINANCE_ROLES:
                cur.execute(
                    "SELECT name, quantity, unit FROM warehouse_main WHERE TRUE" + warehouse_visibility_sql,
                    tuple(warehouse_visibility_params),
                )
                materials = cur.fetchall()
            else:
                materials = []
            if can_see_all_company_data(current_user):
                cur.execute("SELECT name, role FROM users WHERE company_id=%s AND role NOT IN ('заказчик','поставщик')", (company_id,))
                staff = cur.fetchall()
            else:
                staff = [(current_user.get("name",""), current_user.get("role",""))]
            cur.close()
            cur2 = conn.cursor()
            role = current_user.get("role")
            worker_stock = role in ("мастер", "бригадир", "субподрядчик") and material_accounting_enabled()
            obj_materials = []
            if deps["can_see_warehouse_data"](current_user) or worker_stock:
                conditions = "company_id=%s AND quantity > 0"
                params = [company_id]
                if allowed_projects is not None:
                    conditions += " AND project = ANY(%s)"
                    params.append(allowed_projects)
                package_sql, package_params = deps["package_access_filter"](current_user)
                cur2.execute("SELECT name, quantity, unit, project FROM materials WHERE "
                             + conditions + package_sql + " ORDER BY project, id LIMIT 20",
                             params + list(package_params))
                obj_materials = cur2.fetchall()
            cur2.execute("SELECT bc.project_name, bc.brigade_name, bc.status FROM brigade_contracts bc "
                         "WHERE " + brigade_sql + " ORDER BY bc.id DESC LIMIT 10", tuple(brigade_params))
            brigades = cur2.fetchall()
            if payment_visibility_sql != "FALSE":
                cur2.execute("SELECT to_regclass('public.supplier_payment_operations') IS NOT NULL")
                payment_ledger_exclusion = (
                    "AND NOT EXISTS (SELECT 1 FROM public.supplier_payment_operations ledger "
                    "WHERE ledger.project_payment_id=pp.id)"
                ) if cur2.fetchone()[0] else ""
                cur2.execute(
                    f"""SELECT pp.project_name, pp.amount, pp.note
                        FROM project_payments pp
                        WHERE ({payment_visibility_sql}) {payment_ledger_exclusion}
                        ORDER BY pp.id DESC LIMIT 10""",
                    tuple(payment_visibility_params),
                )
                payments = cur2.fetchall()
            else:
                payments = []
            cur2.close()
            conn.close()
            context = "Ты ИИ помощник строительной компании СтройКа. Отвечай кратко на русском.\n"
            context += "Бюджет бери только из поля бюджета объекта. Не выводи его из платежей или смет. Если поля нет, поясни, что бюджет недоступен. Остатки без потребности не говорят о дефиците.\n"
            context += "ПРОЕКТЫ ("+str(len(projects))+"): "+", ".join([_project_line(p, show_budget) for p in projects])+"\n"
            context += "СОТРУДНИКИ: "+", ".join([s[0]+" - "+s[1] for s in staff[:15]])+"\n"
            context += "СКЛАД ОСНОВНОЙ: "+", ".join([(m[0] or "")+": "+str(m[1])+" "+(m[2] or "") for m in materials[:20]])+"\n"
            context += "МАТЕРИАЛЫ НА ОБЪЕКТАХ: "+", ".join([(m[0] or "")+": "+str(m[1])+" "+(m[2] or "")+" ("+str(m[3])+")" for m in obj_materials[:20]])+"\n"
            context += "НАРЯДЫ: "+", ".join([(b[0] or "")+": "+(b[1] or "")+" - "+(b[2] or "") for b in brigades[:10]])+"\n"
            context += "ОПЛАТЫ: "+", ".join([_payment_line(pay) for pay in payments[:10]])+"\n"
            context += "Платежи поставщикам и их сторно не включены; это не полная финансовая сводка.\n"
        user_text = messages[-1].get("content", "") if messages else ""
        primary_tokens = 4000 if json_only else 2000
        try:
            answer = generate_yandex_text(
                capability="ai_chat_json" if json_only else "ai_chat",
                instructions=context,
                input_text=user_text,
                temperature=0.1 if json_only else 0.2,
                max_output_tokens=primary_tokens,
                api_key=YANDEX_API_KEY,
                folder_id=YANDEX_FOLDER_ID,
            )
        except ModelGatewayError as error:
            print("AI GATEWAY ERROR code=" + error.code)
            answer = "Ошибка: ИИ вернул пустой ответ. Попробуйте ещё раз или сократите запрос."
        print("AI ANSWER LEN:", len(answer or ""))
        return {"response": answer}

    app.include_router(router)
