"""Routes moved verbatim from backend/main.py."""

from fastapi import APIRouter, Depends, Header, HTTPException
from typing import Optional

try:
    from backend.features.estimates.activation import can_activate_estimate
    from backend.features.estimates.active_version import (
        normalize_smeta_type,
        normalize_work_package,
        supersede_other_active_estimates,
    )
except ModuleNotFoundError:
    from features.estimates.activation import can_activate_estimate
    from features.estimates.active_version import (
        normalize_smeta_type,
        normalize_work_package,
        supersede_other_active_estimates,
    )

def register_estimate_generation_module(app, deps):
    LEADERSHIP_ROLES = deps["LEADERSHIP_ROLES"]
    ModelGatewayError = deps["ModelGatewayError"]
    PACKAGE_LIMIT_ROLES = deps["PACKAGE_LIMIT_ROLES"]
    YANDEX_API_KEY = deps["YANDEX_API_KEY"]
    YANDEX_FOLDER_ID = deps["YANDEX_FOLDER_ID"]
    _resolve_work_company_context = deps["_resolve_work_company_context"]
    _run_project_ai_control_safely = deps["_run_project_ai_control_safely"]
    effective_company_actors = deps["effective_company_actors"]
    generate_yandex_text = deps["generate_yandex_text"]
    get_db = deps["get_db"]
    has_package_access = deps["has_package_access"]
    require_project_access = deps["require_project_access"]
    require_roles = deps["require_roles"]
    router = APIRouter()

    @router.post("/ai-generate-estimate")
    def ai_generate_estimate(
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(require_roles(*LEADERSHIP_ROLES, "сметчик")),
    ):
        import json as _json
        try:
            from backend.features.explicit_company.estimate_owner import explicit_estimate_company_id
            from backend.features.project_access.service import require_project_write_actor, resolve_project_parent
        except ModuleNotFoundError:
            from features.explicit_company.estimate_owner import explicit_estimate_company_id
            from features.project_access.service import require_project_write_actor, resolve_project_parent
        description = (data.get("description") or "").strip()
        project_id = data.get("projectId")
        pricelist_id = data.get("pricelistId")
        name_hint = (data.get("name") or "Сгенерированная смета").strip()
        area = data.get("area")
        smeta_type = normalize_smeta_type(data.get("smetaType") or data.get("smeta_type"))
        status = data.get("status") or "Активная"
        work_package = normalize_work_package(data.get("workPackage") or data.get("work_package"))
        version = data.get("version") or "1.0"
        if not description:
            raise HTTPException(status_code=400, detail="Опишите объект — поле обязательно")

        conn = get_db()
        cur = conn.cursor()
        try:
            company_context = _resolve_work_company_context(
                cur,
                _current_user,
                data.get("companyId") if "companyId" in data else data.get("company_id"),
                "write",
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
            )
            actor = require_project_write_actor(
                effective_company_actors(_current_user, company_context),
                (*LEADERSHIP_ROLES, "сметчик"),
            )
        except HTTPException:
            cur.close(); conn.close()
            raise

        pricelist_items = []
        project_name = ""
        project_company_id = None
        if project_id:
            try:
                project = resolve_project_parent(
                    cur,
                    actor,
                    project_id=project_id,
                    project_name=data.get("projectName") or data.get("project_name") or "",
                )
            except HTTPException:
                cur.close(); conn.close()
                raise
            project_id = project["id"]
            project_name = project["name"]
            project_company_id = project["companyId"]
            cur.execute(
                "SELECT pricelist_id FROM projects WHERE id=%s AND company_id=%s",
                (project_id, project_company_id),
            )
            r = cur.fetchone()
            if r and not pricelist_id and r[0]:
                pricelist_id = r[0]
            require_project_access(actor, project_name)
        company_id = explicit_estimate_company_id(actor["companyId"], project_company_id)
        if actor.get("role") in PACKAGE_LIMIT_ROLES and not has_package_access(actor, work_package):
            cur.close(); conn.close()
            raise HTTPException(status_code=403, detail="Нет доступа к пакету сметы")
        if status == "Активная" and not can_activate_estimate(actor.get("role")):
            cur.close(); conn.close()
            raise HTTPException(status_code=403, detail="Активировать смету может сметчик, директор или замдиректора. Сохраните смету черновиком.")
        if pricelist_id:
            cur.execute("SELECT id FROM pricelists WHERE id=%s AND company_id=%s", (pricelist_id, company_id))
            if not cur.fetchone():
                conn.close()
                raise HTTPException(404, "Прайс не найден")
            cur.execute("SELECT id, name, unit, price, category FROM pricelist_items WHERE pricelist_id=%s ORDER BY category, name LIMIT 400", (int(pricelist_id),))
            pricelist_items = [{"id": r[0], "name": r[1], "unit": r[2], "price": float(r[3] or 0), "category": r[4] or ""} for r in cur.fetchall()]

        parts = []
        parts.append("Ты опытный сметчик. Составь смету для объекта на основе описания. ВЕРНИ СТРОГО ВАЛИДНЫЙ JSON без markdown.")
        parts.append("\nОПИСАНИЕ ОБЪЕКТА:\n" + description)
        if area:
            parts.append("Площадь: " + str(area) + " м²")
        if project_name:
            parts.append("Проект: " + project_name)
        if pricelist_items:
            parts.append("\nИспользуй ТОЛЬКО позиции из этого прайс-листа (поле name копируй точно):")
            for it in pricelist_items:
                parts.append("- ["+str(it["category"])+"] "+it["name"]+" — "+it["unit"]+" — "+str(int(it["price"]))+"₽")
        else:
            parts.append("\nПрайс-листа нет — используй типовые работы и материалы для подобных объектов с рыночными ценами по РФ 2026.")

        parts.append("""
    ФОРМАТ ОТВЕТА — ровно такой JSON:
    {
      "name": "название сметы одной строкой",
      "sections": [
        {"name": "Раздел 1. ...", "items": [
          {"name": "...", "unit": "м2|шт|кг|...", "quantity": число, "priceWork": число, "priceMaterial": число, "itemType": "work" или "material"}
        ]}
      ]
    }

    ПРАВИЛА:
    1. Раздели смету на 4-8 разделов по этапам работ (демонтаж, основание, отделка, сантехника и т.д.).
    2. В каждом разделе сначала идут работы (itemType="work" с priceWork>0, priceMaterial=0), затем материалы (itemType="material" с priceMaterial>0, priceWork=0).
    3. Объёмы (quantity) прикинь реалистично по площади и описанию.
    4. Если в прайсе нет нужной позиции — добавь её всё равно (только в крайнем случае) с рыночной ценой.
    5. Числа БЕЗ пробелов и валюты — только цифры. quantity может быть дробным.
    6. ТОЛЬКО валидный JSON. Никакого текста до или после.""")
        full_prompt = "\n".join(parts)

        instructions = "Ты отвечаешь СТРОГО валидным JSON. Никакого markdown, ```, никакого текста до или после JSON. Только сам JSON."

        try:
            raw = generate_yandex_text(
                capability="estimate_generation",
                instructions=instructions,
                input_text=full_prompt,
                temperature=0.2,
                max_output_tokens=6000,
                api_key=YANDEX_API_KEY,
                folder_id=YANDEX_FOLDER_ID,
            ).strip()
        except ModelGatewayError as error:
            cur.close(); conn.close()
            raise HTTPException(status_code=500, detail="Ошибка ИИ: " + error.code)
        print("AI-GENERATE RAW LEN:", len(raw))
        print("AI-GENERATE RAW HEAD:", raw[:300])
        print("AI-GENERATE RAW TAIL:", raw[-300:] if len(raw) > 300 else "")

        import re as _re
        clean = raw.strip()
        clean = _re.sub(r"^```(?:json|JSON)?\s*", "", clean)
        clean = _re.sub(r"\s*```\s*$", "", clean)
        clean = clean.strip()

        s_idx = clean.find("{")
        e_idx = clean.rfind("}")
        parsed = None
        parse_error = None
        if s_idx >= 0 and e_idx > s_idx:
            candidate = clean[s_idx:e_idx + 1]
            try:
                parsed = _json.loads(candidate)
            except Exception as pe:
                parse_error = str(pe)
                # Trailing-junk fallback: cut from the last } backwards
                for cut in range(e_idx, s_idx, -1):
                    if clean[cut] == "}":
                        try:
                            parsed = _json.loads(clean[s_idx:cut + 1])
                            parse_error = None
                            break
                        except Exception:
                            continue

        if not parsed or not isinstance(parsed.get("sections"), list):
            cur.close(); conn.close()
            print("AI-GENERATE PARSE FAILED. parse_error:", parse_error)
            raise HTTPException(status_code=500, detail="Не удалось распознать ответ ИИ как JSON. Попробуйте ещё раз или измените описание. Подробности в логах backend.")

        sections = []
        import time as _time
        for i, s in enumerate(parsed.get("sections") or []):
            items = []
            for j, it in enumerate(s.get("items") or []):
                items.append({
                    "id": int(_time.time()*1000) + i*100 + j,
                    "name": str(it.get("name") or ""),
                    "unit": str(it.get("unit") or "шт"),
                    "quantity": float(it.get("quantity") or 0),
                    "priceWork": float(it.get("priceWork") or 0),
                    "priceMaterial": float(it.get("priceMaterial") or 0),
                    "itemType": str(it.get("itemType") or ("material" if float(it.get("priceMaterial") or 0) > 0 and float(it.get("priceWork") or 0) == 0 else "work")),
                })
            sections.append({"id": int(_time.time()*1000) + i, "name": str(s.get("name") or ("Раздел " + str(i+1))), "items": items})

        final_name = (parsed.get("name") or name_hint or "Сгенерированная смета")
        conn.autocommit = False
        affected_estimates = []
        try:
            if status == "Активная" and project_id:
                affected_estimates = supersede_other_active_estimates(
                    cur,
                    company_id=company_id,
                    project_id=int(project_id),
                    smeta_type=smeta_type,
                    work_package=work_package,
                )
            cur.execute("""INSERT INTO estimates
                           (company_id, project_id, project_name, name, version, sections_json, smeta_type, work_package, status, creator_user_id)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                (company_id, int(project_id) if project_id else None, project_name, final_name, version, _json.dumps(sections, ensure_ascii=False), smeta_type, work_package, status, actor.get("id")))
            new_id = cur.fetchone()[0]
            conn.commit()
        except BaseException as error:
            conn.rollback()
            try:
                from backend.features.estimates.active_version import is_active_estimate_conflict
            except ModuleNotFoundError:
                from features.estimates.active_version import is_active_estimate_conflict
            if is_active_estimate_conflict(error):
                raise HTTPException(
                    status_code=409,
                    detail="У объекта уже есть текущая согласованная версия этой сметы",
                ) from error
            raise
        finally:
            cur.close(); conn.close()
        _run_project_ai_control_safely(project_name, "estimate:ai-generate", company_id, project_id)

        return {"ok": True, "id": new_id, "revision": 1, "name": final_name, "projectId": project_id, "projectName": project_name, "version": version, "sections": sections, "smetaType": smeta_type, "workPackage": work_package, "status": status, "affectedEstimates": affected_estimates}

    app.include_router(router)
