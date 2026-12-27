"""Routes moved verbatim from backend/main.py."""

import json
import re
import time
import uuid
import datetime as dt
import psycopg2
from fastapi import APIRouter, Body, Depends, Header, HTTPException
from pydantic import BaseModel
from typing import Optional


def _norm_work_candidate(name, material_name="", item_type=""):
    def clean(value):
        return " ".join(re.findall(r"\w+", str(value or "").casefold().replace("ё", "е")))

    work = clean(name)
    if not work or work == clean(material_name):
        return False
    if clean(item_type) in {"material", "materials", "материал", "материалы", "equipment", "оборудование"}:
        return False
    # Product rows can be imported with a work flag, or pasted into a journal description.
    return not re.match(r"^(?:цемент|портландцемент|песок|щебень|кабель|краска|клей|кирпич|грунтовка глубокого проникновения)\b", work)


def company_suggestion_project_names(company_project_names, visible_names=None, requested_name=""):
    """Keep AI norm hints inside the selected company's objects.

    A director used to load every saved hint in the database. Project names
    from other companies, such as another firm's building, must not appear.
    """
    visible = None if visible_names is None else {str(name or "").strip() for name in visible_names}
    requested = str(requested_name or "").strip()
    names = []
    seen = set()
    for raw in company_project_names or []:
        name = str(raw or "").strip()
        if not name or name in seen:
            continue
        if visible is not None and name not in visible:
            continue
        if requested and name != requested:
            continue
        seen.add(name)
        names.append(name)
    return names


def suggestion_owner(row, owners):
    """A saved hint must belong to one accessible project of the same company."""
    name = str((row or {}).get("project_name") or "").strip()
    company = (row or {}).get("company_id")
    matches = [owner for owner in owners if name and company
               and owner["name"] == name and owner["companyId"] == company]
    if not matches:
        raise HTTPException(status_code=404, detail="Предложение не найдено")
    if len(matches) != 1:
        raise HTTPException(status_code=409, detail="Не удалось однозначно определить объект подсказки")
    return matches[0]


def register_material_norm_suggestions_module(app, deps):
    ESTIMATE_WRITE_ROLES = deps["ESTIMATE_WRITE_ROLES"]
    LEADERSHIP_ROLES = deps["LEADERSHIP_ROLES"]
    ModelGatewayError = deps["ModelGatewayError"]
    PROJECT_DOCUMENT_ROLES = deps["PROJECT_DOCUMENT_ROLES"]
    SUPPLY_SELECT = deps["SUPPLY_SELECT"]
    YANDEX_API_KEY = deps["YANDEX_API_KEY"]
    YANDEX_FOLDER_ID = deps["YANDEX_FOLDER_ID"]
    _attach_supply_estimate_control = deps["_attach_supply_estimate_control"]
    _enforce_supply_estimate_control = deps["_enforce_supply_estimate_control"]
    _estimate_imported_quantity = deps["_estimate_imported_quantity"]
    _estimate_item_type_backend = deps["_estimate_item_type_backend"]
    _estimate_material_plan_issue_backend = deps["_estimate_material_plan_issue_backend"]
    _load_active_norm_rules = deps["_load_active_norm_rules"]
    _norm_base_unit = deps["_norm_base_unit"]
    _norm_key_text = deps["_norm_key_text"]
    _norm_list = deps["_norm_list"]
    _norm_rule_matches = deps["_norm_rule_matches"]
    _positive_int_or_none = deps["_positive_int_or_none"]
    _resolve_supply_request_package = deps["_resolve_supply_request_package"]
    _resolve_work_company_context = deps["_resolve_work_company_context"]
    _row_get = deps["_row_get"]
    _safe_float = deps["_safe_float"]
    _supply_work_package = deps["_supply_work_package"]
    _upsert_ai_finding = deps["_upsert_ai_finding"]
    _work_no_material_norm_reason = deps["_work_no_material_norm_reason"]
    effective_company_actors = deps["effective_company_actors"]
    generate_yandex_text = deps["generate_yandex_text"]
    get_db = deps["get_db"]
    require_project_access = deps["require_project_access"]
    require_roles = deps["require_roles"]
    visible_project_names = deps["visible_project_names"]
    router = APIRouter()

    class MaterialNormSuggestionUpdateModel(BaseModel):
        status: str = ""

    def _material_norm_confidence_value(value) -> float:
        try:
            confidence = float(value or 0)
        except Exception:
            return 0.0
        if confidence > 1:
            confidence = confidence / 100
        return max(0.0, min(1.0, confidence))

    def _norm_keywords_from_text(value: str, limit: int = 5) -> list[str]:
        stop = {"работ", "работа", "монтаж", "установка", "устройство", "демонтаж", "разбор", "прочее", "раздел", "материал", "для", "при", "под"}
        words = []
        for token in _norm_key_text(value).split():
            if len(token) < 4 or token in stop:
                continue
            if token not in words:
                words.append(token)
        return words[:limit]

    def _estimate_parent_work_for_material(material: dict, works: list[dict]) -> dict:
        if not material or not works:
            return {}
        parent_key = str(material.get("parentWorkKey") or material.get("parent_work_key") or "").strip()
        parent_code = str(material.get("parentWorkSourceCode") or material.get("parent_work_source_code") or "").strip()
        parent_name = _norm_key_text(material.get("parentWorkName") or material.get("parent_work_name") or "")
        if parent_key:
            for work in works:
                if parent_key == str(work.get("workKey") or work.get("work_key") or "").strip():
                    return work
        if parent_code:
            for work in works:
                if parent_code == str(work.get("sourceCode") or work.get("source_code") or work.get("obosn") or work.get("code") or "").strip():
                    return work
        if parent_name:
            for work in works:
                work_name = _norm_key_text(work.get("workName") or work.get("name") or "")
                if work_name == parent_name:
                    return work
            for work in works:
                work_name = _norm_key_text(work.get("workName") or work.get("name") or "")
                if work_name and (parent_name in work_name or work_name in parent_name):
                    return work
        return {}

    def _material_no_norm_reason(material_name: str = "") -> str:
        text = _norm_key_text(material_name or "")
        if any(w in text for w in ("сверло", "бур", "диск отрез", "круг отрез", "коронка алмаз", "оснастк", "инструмент")):
            return "Расходный инструмент/оснастка — не участвует в подборе нормы строительного материала."
        return ""

    def _estimate_norm_candidate_work(material_name: str, works: list[dict], section_name: str = "", material_unit: str = "") -> dict:
        material_text = _norm_key_text(material_name)
        if not material_text or not works:
            return {}
        pairs = [
            (("штукатур", "ротбанд", "гипсов"), ("штукатур",)),
            (("грунтов",), ("грунтов",)),
            (("краск", "эмал"), ("окраск", "покраск")),
            (("шпаклев", "шпатлев"), ("шпаклев", "шпатлев")),
            (("клей", "плиточ", "затир"), ("плитк", "керамогранит", "облицов")),
            (("кабель", "провод", "ввг", "nym", "utp", "ftp", "кпс", "кпкв"), ("кабел", "провод", "проклад")),
            (("гофр", "кабель канал", "короб"), ("гофр", "труб", "кабель", "короб")),
            (("коробка ответв", "распаечн"), ("коробка ответв", "распаечн")),
            (("розет", "выключател", "штепсель"), ("розет", "выключател", "штепсель")),
            (("щит", "шкаф", "бокс распредел"), ("щит", "шкаф", "распределительн")),
            (("труб", "полипропилен", "муфта", "угольник", "хомут"), ("трубопровод", "водоснаб", "отоплен")),
            (("радиатор", "кронштейн", "клапан"), ("радиатор", "отоплен")),
            (("светильник", "табло", "транспарант"), ("светильник", "табло", "транспарант")),
            (("фанер",), ("фанер", "пол")),
            (("osb", "древесн", "плиты"), ("основан", "фанер", "пол")),
            (("линолеум", "плинтус"), ("линолеум", "плинтус")),
            (("двер", "блок двер"), ("двер", "блок")),
            (("окон", "подокон"), ("окон", "подокон")),
            (("бетон",), ("бетон",)),
            (("кирпич",), ("кладк", "кирпич")),
            (("сетка", "маяч"), ("штукатур",)),
            (("дюбель", "саморез"), ("креп", "гипсокарт", "гкл", "профиль", "теплоизоляц")),
            (("сверло", "алмаз"), ("пробив", "отверст")),
            (("изоляц", "пенополиэтилен"), ("изоляц", "теплоизоляц")),
        ]
        stop = {"материал", "изделия", "разные", "прочие", "наружный", "диаметр", "номинальный", "давление", "размер"}
        material_tokens = {t for t in material_text.split() if len(t) >= 5 and t not in stop}
        material_base_unit = _norm_base_unit(material_unit)
        best = (0, {})
        for work in works:
            work_text = _norm_key_text(work.get("name") or "")
            if _work_no_material_norm_reason(work.get("name"), section_name):
                continue
            work_words = work_text.split()
            has_cable_word = any(
                w.startswith("кабел") or w.startswith("гофр") or (w.startswith("провод") and not w.startswith("трубопровод"))
                for w in work_words
            )
            if any(w in material_text for w in ("кабел", "провод", "utp", "ftp", "кпс", "кпкв")) and not has_cable_word:
                continue
            semantic_score = 0
            for material_words, work_words in pairs:
                if any(w in material_text for w in material_words) and any(w in work_text for w in work_words):
                    semantic_score += 5
            work_tokens = {t for t in work_text.split() if len(t) >= 5 and t not in stop}
            semantic_score += min(3, len(material_tokens & work_tokens))
            if semantic_score <= 0:
                continue
            score = semantic_score
            work_base_unit = _norm_base_unit(work.get("unit"))
            if material_base_unit and work_base_unit:
                if material_base_unit == work_base_unit:
                    score += 4
                elif material_base_unit in ("шт", "компл") and work_base_unit in ("шт", "соединений", "точк"):
                    score += 2
            if score > best[0]:
                best = (score, work)
        return best[1] if best[0] >= 2 else {}

    def _material_norm_suggestion_row(row):
        return {
            "id": row["id"],
            "projectName": row["project_name"] or "",
            "suggestionType": row["suggestion_type"] or "",
            "status": row["status"] or "Новая",
            "severity": row["severity"] or "Проверить",
            "workName": row["work_name"] or "",
            "sectionName": row["section_name"] or "",
            "workUnit": row["work_unit"] or "",
            "materialName": row["material_name"] or "",
            "materialUnit": row["material_unit"] or "",
            "currentNormId": row["current_norm_id"],
            "currentQtyPerUnit": _safe_float(row["current_qty_per_unit"]),
            "suggestedQtyPerUnit": _safe_float(row["suggested_qty_per_unit"]),
            "sampleCount": int(row["sample_count"] or 0),
            "actualQty": _safe_float(row["actual_qty"]),
            "normQty": _safe_float(row["norm_qty"]),
            "confidence": _safe_float(row["confidence"]),
            "reason": row["reason"] or "",
            "aiSummary": row["ai_summary"] or "",
            "work": _norm_list(row["work_keywords"]),
            "material": _norm_list(row["material_keywords"]),
            "blockWork": _norm_list(row["block_work_keywords"]),
            "label": row["label"] or "",
            "source": row["source"] or "rules",
            "dedupeKey": row["dedupe_key"] or "",
            "createdBy": row["created_by"] or "",
            "appliedNormId": row["applied_norm_id"],
            "createdAt": str(row["created_at"]) if row["created_at"] else "",
            "updatedAt": str(row["updated_at"]) if row["updated_at"] else "",
        }

    def _upsert_material_norm_suggestion(cur, suggestion: dict, current_user: dict):
        project_name = suggestion.get("projectName") or ""
        if project_name:
            require_project_access(current_user, project_name)
        dedupe_key = suggestion.get("dedupeKey") or ""
        fields = (
            project_name,
            suggestion.get("suggestionType") or "without_norm",
            suggestion.get("severity") or "Проверить",
            suggestion.get("workName") or "",
            suggestion.get("sectionName") or "",
            suggestion.get("workUnit") or "",
            suggestion.get("materialName") or "",
            suggestion.get("materialUnit") or "",
            suggestion.get("currentNormId"),
            suggestion.get("currentQtyPerUnit") or 0,
            suggestion.get("suggestedQtyPerUnit") or 0,
            int(suggestion.get("sampleCount") or 0),
            suggestion.get("actualQty") or 0,
            suggestion.get("normQty") or 0,
            suggestion.get("confidence") or 0,
            suggestion.get("reason") or "",
            suggestion.get("aiSummary") or "",
            json.dumps(_norm_list(suggestion.get("work")), ensure_ascii=False),
            json.dumps(_norm_list(suggestion.get("material")), ensure_ascii=False),
            json.dumps(_norm_list(suggestion.get("blockWork")), ensure_ascii=False),
            suggestion.get("label") or "",
            suggestion.get("source") or "rules",
            dedupe_key,
            current_user.get("name") or "",
        )
        owner_company_id = _positive_int_or_none(suggestion.get("companyId") or suggestion.get("company_id"))
        if not owner_company_id:
            raise HTTPException(409, 'У подсказки не определена компания объекта')
        if dedupe_key:
            cur.execute("""SELECT id FROM material_norm_suggestions
                           WHERE company_id=%s AND dedupe_key=%s AND BTRIM(project_name)=BTRIM(%s)
                             AND status NOT IN ('Принята','Отклонена')
                           LIMIT 1""", (owner_company_id, dedupe_key, project_name))
            row = cur.fetchone()
            if row:
                sid = row["id"] if isinstance(row, dict) else row[0]
                cur.execute("""
                    UPDATE material_norm_suggestions
                    SET project_name=%s, suggestion_type=%s, severity=%s, work_name=%s,
                        section_name=%s, work_unit=%s, material_name=%s, material_unit=%s,
                        current_norm_id=%s, current_qty_per_unit=%s, suggested_qty_per_unit=%s,
                        sample_count=%s, actual_qty=%s, norm_qty=%s, confidence=%s,
                        reason=%s, ai_summary=%s, work_keywords=%s, material_keywords=%s,
                        block_work_keywords=%s, label=%s, source=%s, dedupe_key=%s,
                        created_by=%s, company_id=%s, updated_at=NOW()
                    WHERE id=%s
                """, fields + (owner_company_id, sid))
                return sid, False
        cur.execute("""
            INSERT INTO material_norm_suggestions (
                project_name, suggestion_type, severity, work_name, section_name, work_unit,
                material_name, material_unit, current_norm_id, current_qty_per_unit,
                suggested_qty_per_unit, sample_count, actual_qty, norm_qty, confidence,
                reason, ai_summary, work_keywords, material_keywords, block_work_keywords,
                label, source, dedupe_key, created_by, company_id, created_at, updated_at
            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,NOW(),NOW())
            RETURNING id
        """, fields + (owner_company_id,))
        row = cur.fetchone()
        return (row["id"] if isinstance(row, dict) else row[0]), True

    def _enhance_norm_suggestions_with_ai(suggestions: list[dict]) -> list[dict]:
        if not suggestions or not (YANDEX_API_KEY and YANDEX_FOLDER_ID):
            return suggestions
        try:
            import re as _re
            compact = [{
                "dedupeKey": s.get("dedupeKey"),
                "type": s.get("suggestionType"),
                "work": s.get("workName"),
                "section": s.get("sectionName"),
                "material": s.get("materialName"),
                "unit": s.get("materialUnit"),
                "suggestedQtyPerUnit": s.get("suggestedQtyPerUnit"),
                "reason": s.get("reason"),
            } for s in suggestions[:12]]
            instructions = "Ты отвечаешь строго валидным JSON без markdown. Не выдумывай объёмы, только уточняй ключевые слова, краткое объяснение и уверенность."
            prompt = (
                "Нужно улучшить предложения норм расхода материалов в строительной CRM.\n"
                "Верни JSON: {\"suggestions\":[{\"dedupeKey\":\"...\",\"workKeywords\":[\"...\"],\"materialKeywords\":[\"...\"],\"blockWorkKeywords\":[\"демонтаж\",\"разбор\"],\"label\":\"краткая норма\",\"reason\":\"почему предложено\",\"confidence\":0.0-0.95}]}\n\n"
                "ДАННЫЕ:\n" + json.dumps(compact, ensure_ascii=False)
            )
            try:
                raw = generate_yandex_text(
                    capability="material_norm_suggestion",
                    instructions=instructions,
                    input_text=prompt,
                    temperature=0.1,
                    max_output_tokens=3000,
                    api_key=YANDEX_API_KEY,
                    folder_id=YANDEX_FOLDER_ID,
                ).strip()
            except ModelGatewayError as error:
                print("MATERIAL NORM SUGGEST AI ERROR:", error.code)
                return suggestions
            clean = _re.sub(r"^```(?:json)?\s*", "", raw).strip()
            clean = _re.sub(r"\s*```\s*$", "", clean).strip()
            s_idx = clean.find("{"); e_idx = clean.rfind("}")
            parsed = json.loads(clean[s_idx:e_idx+1]) if s_idx >= 0 and e_idx > s_idx else {}
            ai_by_key = {str(x.get("dedupeKey") or ""): x for x in (parsed.get("suggestions") or []) if isinstance(x, dict)}
            out = []
            for s in suggestions:
                ai = ai_by_key.get(str(s.get("dedupeKey") or ""))
                if ai:
                    s = dict(s)
                    s["work"] = _norm_list(ai.get("workKeywords")) or s.get("work") or []
                    s["material"] = _norm_list(ai.get("materialKeywords")) or s.get("material") or []
                    s["blockWork"] = _norm_list(ai.get("blockWorkKeywords")) or s.get("blockWork") or []
                    s["label"] = str(ai.get("label") or s.get("label") or "")
                    s["aiSummary"] = str(ai.get("reason") or s.get("aiSummary") or "")
                    s["confidence"] = max(_safe_float(s.get("confidence")), min(0.95, _safe_float(ai.get("confidence"))))
                    s["source"] = "rules+yandexgpt"
                out.append(s)
            return out
        except Exception as e:
            print("MATERIAL NORM SUGGEST AI PARSE ERROR:", str(e))
            return suggestions

    def _generate_material_norm_suggestions(
        cur,
        current_user: dict,
        project_name: str = "",
        use_ai: bool = True,
        diagnostics: dict = None,
        *,
        project_owners: list[dict],
    ) -> list[dict]:
        normalized_owners = []
        for owner in project_owners or []:
            owner_name = str((owner or {}).get("name") or "").strip()
            owner_company_id = _positive_int_or_none((owner or {}).get("companyId"))
            owner_project_id = _positive_int_or_none((owner or {}).get("id"))
            if not owner_name or not owner_company_id or not owner_project_id:
                raise HTTPException(
                    status_code=409,
                    detail="Владелец объекта для проверки норм не определён",
                )
            normalized_owners.append({
                "name": owner_name,
                "companyId": owner_company_id,
                "id": owner_project_id,
            })
        if project_name:
            normalized_owners = [
                owner for owner in normalized_owners
                if owner["name"] == project_name
            ]
            if len(normalized_owners) != 1:
                raise HTTPException(
                    status_code=409,
                    detail="Точный объект для проверки норм не определён",
                )
        if not normalized_owners:
            return []
        norm_rules = _load_active_norm_rules(cur, project_name, company_id=normalized_owners[0]["companyId"])
        if diagnostics is not None:
            diagnostics.update({
                "projectName": project_name or "",
                "activeNormRules": len(norm_rules),
                "workJournalRows": 0,
                "workJournalRowsWithMaterials": 0,
                "workJournalMaterialFacts": 0,
                "activeCustomerEstimates": 0,
                "estimateWorks": 0,
                "estimateMaterials": 0,
                "estimateMaterialsLinkedByParent": 0,
                "estimateMaterialsLinkedByHeuristic": 0,
                "estimateMaterialsCoveredByNorm": 0,
                "estimateMaterialsWithoutCandidateWork": 0,
            })
        suggestions = {}
        journal_rows = []
        for owner in normalized_owners:
            cur.execute("""SELECT id, project, description, section_name, unit, quantity, materials_used, date
                           FROM work_journal
                           WHERE company_id=%s
                             AND project=%s
                             AND COALESCE(status,'') NOT IN ('Отклонено','Аннулировано')
                           ORDER BY id DESC LIMIT 800""",
                        (owner["companyId"], owner["name"]))
            for raw_row in cur.fetchall():
                journal_row = dict(raw_row)
                journal_row["company_id"] = owner["companyId"]
                journal_row["project_id"] = owner["id"]
                journal_rows.append(journal_row)
        journal_rows = sorted(
            journal_rows,
            key=lambda row: int(_row_get(row, "id", 0, 0) or 0),
            reverse=True,
        )[:800]
        if diagnostics is not None:
            diagnostics["workJournalRows"] = len(journal_rows)
        for row in journal_rows:
            work = dict(row)
            try:
                used = json.loads(work.get("materials_used") or "[]")
            except Exception:
                used = []
            if not isinstance(used, list):
                used = []
            if used and diagnostics is not None:
                diagnostics["workJournalRowsWithMaterials"] += 1
            work_qty = _safe_float(work.get("quantity"))
            if work_qty <= 0:
                continue
            for mat in used:
                material_name = str((mat or {}).get("name") or "").strip()
                mat_qty = _safe_float((mat or {}).get("quantity"))
                if not material_name or mat_qty <= 0 or not _norm_work_candidate(work.get("description"), material_name):
                    continue
                if diagnostics is not None:
                    diagnostics["workJournalMaterialFacts"] += 1
                if _material_no_norm_reason(material_name):
                    continue
                mat_unit = str((mat or {}).get("unit") or "шт")
                norm_qty = _safe_float((mat or {}).get("normQuantity"))
                matching_rule = next((r for r in norm_rules if _norm_rule_matches(r, work.get("description"), work.get("section_name"), material_name, work.get("unit"), mat_unit)), None)
                if norm_qty > 0 and mat_qty <= norm_qty * 1.15:
                    continue
                suggestion_type = "over_norm" if norm_qty > 0 else "without_norm"
                dedupe = "|".join([
                    suggestion_type,
                    str(work.get("company_id") or ""),
                    str(work.get("project_id") or ""),
                    _norm_key_text(work.get("project")),
                    _norm_key_text(work.get("description"))[:70],
                    _norm_key_text(material_name)[:70],
                    _norm_key_text(mat_unit),
                ])
                item = suggestions.setdefault(dedupe, {
                    "projectName": work.get("project") or "",
                    "companyId": work.get("company_id"),
                    "projectId": work.get("project_id"),
                    "suggestionType": suggestion_type,
                    "severity": "Критично" if suggestion_type == "without_norm" else "Проверить",
                    "workName": work.get("description") or "",
                    "sectionName": work.get("section_name") or "",
                    "workUnit": work.get("unit") or "",
                    "materialName": material_name,
                    "materialUnit": mat_unit,
                    "currentNormId": matching_rule.get("id") if matching_rule and suggestion_type == "over_norm" else None,
                    "currentQtyPerUnit": _safe_float(matching_rule.get("qty_per_unit")) if matching_rule else 0,
                    "_workQty": 0.0,
                    "actualQty": 0.0,
                    "normQty": 0.0,
                    "sampleCount": 0,
                    "reason": "",
                    "work": _norm_keywords_from_text((work.get("description") or "") + " " + (work.get("section_name") or "")),
                    "material": _norm_keywords_from_text(material_name),
                    "blockWork": ["демонтаж", "разбор"],
                    "dedupeKey": dedupe,
                })
                item["_workQty"] += work_qty
                item["actualQty"] += mat_qty
                item["normQty"] += norm_qty
                item["sampleCount"] += 1
        for s in suggestions.values():
            work_qty = _safe_float(s.pop("_workQty", 0))
            s["suggestedQtyPerUnit"] = round(s["actualQty"] / work_qty, 4) if work_qty > 0 else 0
            if s["suggestionType"] == "without_norm":
                s["reason"] = "Материал списывали в ЖПР без привязанной нормы. Нужно завести норму или уточнить материал."
                s["confidence"] = min(0.9, 0.55 + s["sampleCount"] * 0.08)
            else:
                over = max(0, s["actualQty"] - s["normQty"])
                pct = round(over / s["normQty"] * 100) if s["normQty"] > 0 else 0
                s["reason"] = f"Фактическое списание выше нормы на {pct}%. Нужно проверить: ошибка списания, слой/условия работы или устаревшая норма."
                s["confidence"] = min(0.85, 0.5 + s["sampleCount"] * 0.06)
            s["label"] = f"{s['materialName']} {s['suggestedQtyPerUnit']} {s['materialUnit']} / {s['workUnit'] or 'ед.'}"

        estimate_rows = []
        for owner in normalized_owners:
            cur.execute("""SELECT e.id, e.project_name, e.sections_json,
                                  COALESCE(e.work_package,'Основная') AS work_package,
                                  e.company_id, e.project_id
                           FROM estimates e
                           WHERE e.company_id=%s
                             AND e.project_id=%s
                             AND COALESCE(e.is_template,FALSE)=FALSE
                             AND e.status='Активная'
                             AND COALESCE(e.smeta_type,'Заказчик')='Заказчик'
                           ORDER BY e.id DESC LIMIT 120""",
                        (owner["companyId"], owner["id"]))
            estimate_rows.extend(cur.fetchall())
        estimate_rows = sorted(
            estimate_rows,
            key=lambda row: int(_row_get(row, "id", 0, 0) or 0),
            reverse=True,
        )[:120]
        if diagnostics is not None:
            diagnostics["activeCustomerEstimates"] = len(estimate_rows)
        for est in estimate_rows:
            est_norm_rules = _load_active_norm_rules(cur, est["project_name"] or "", est["id"], company_id=est["company_id"])
            try:
                sections = json.loads(est["sections_json"] or "[]")
            except Exception:
                sections = []
            for section in sections:
                section_name = section.get("name") or ""
                items = section.get("items") or []
                works = [it for it in items if _estimate_item_type_backend(it, section_name) == "work"
                         and _norm_work_candidate(it.get("name"), item_type=it.get("itemType") or it.get("type") or it.get("kind"))]
                mats = [
                    it for it in items
                    if _estimate_item_type_backend(it, section_name) == "material"
                    and not _estimate_material_plan_issue_backend(it, section_name)
                ]
                if diagnostics is not None:
                    diagnostics["estimateWorks"] += len(works)
                    diagnostics["estimateMaterials"] += len(mats)
                for mat in mats:
                    material_name = str(mat.get("name") or "").strip()
                    if not material_name:
                        continue
                    if _material_no_norm_reason(material_name):
                        continue
                    mat_qty = _estimate_imported_quantity(mat)
                    if mat_qty <= 0:
                        continue
                    compatible = [w for w in works if _norm_work_candidate(w.get("name"), material_name)]
                    parent_work = _estimate_parent_work_for_material(mat, compatible)
                    candidate_works = [parent_work] if parent_work else compatible
                    if any(_norm_rule_matches(r, w.get("name"), section_name, material_name, w.get("unit"), mat.get("unit") or "") for r in est_norm_rules for w in candidate_works):
                        if diagnostics is not None:
                            diagnostics["estimateMaterialsCoveredByNorm"] += 1
                        continue
                    work = parent_work or _estimate_norm_candidate_work(material_name, compatible, section_name, mat.get("unit") or "")
                    if not work:
                        if diagnostics is not None:
                            diagnostics["estimateMaterialsWithoutCandidateWork"] += 1
                        continue
                    if diagnostics is not None:
                        if parent_work:
                            diagnostics["estimateMaterialsLinkedByParent"] += 1
                        else:
                            diagnostics["estimateMaterialsLinkedByHeuristic"] += 1
                    work_qty = _estimate_imported_quantity(work)
                    suggested = round(mat_qty / work_qty, 4) if work_qty > 0 and mat_qty > 0 else 0
                    dedupe = "|".join([
                        "estimate_material_without_norm",
                        str(est.get("company_id") or ""),
                        str(est.get("project_id") or ""),
                        _norm_key_text(est["project_name"]),
                        _norm_key_text(section_name)[:70],
                        _norm_key_text(work.get("name") or "")[:70],
                        _norm_key_text(material_name)[:70],
                    ])
                    suggestions.setdefault(dedupe, {
                        "projectName": est["project_name"] or "",
                        "companyId": est.get("company_id"),
                        "projectId": est.get("project_id"),
                        "workPackage": est.get("work_package") or "Основная",
                        "suggestionType": "estimate_material_without_norm",
                        "severity": "Проверить",
                        "workName": work.get("name") or ("Раздел: " + section_name),
                        "sectionName": section_name,
                        "workUnit": work.get("unit") or "",
                        "materialName": material_name,
                        "materialUnit": mat.get("unit") or "",
                        "currentNormId": None,
                        "currentQtyPerUnit": 0,
                        "suggestedQtyPerUnit": suggested,
                        "sampleCount": 1,
                        "actualQty": mat_qty,
                        "normQty": 0,
                        "confidence": (0.78 if parent_work else 0.52) if suggested else 0.35,
                        "reason": "В активной смете есть материал без нормы. Связка взята из родительской работы сметы." if parent_work else "В активной смете есть материал, но справочник норм не связывает его с работами этого раздела.",
                        "work": _norm_keywords_from_text((work.get("name") or "") + " " + section_name),
                        "material": _norm_keywords_from_text(material_name),
                        "blockWork": ["демонтаж", "разбор"],
                        "label": f"{material_name}" + (f" {suggested} {mat.get('unit') or ''} / {work.get('unit') or 'ед.'}" if suggested else ""),
                        "source": "estimate-parent" if parent_work else "estimate-search",
                        "dedupeKey": dedupe,
                    })
        result = list(suggestions.values())
        if diagnostics is not None:
            diagnostics["suggestions"] = len(result)
        return _enhance_norm_suggestions_with_ai(result) if use_ai else result

    @router.get("/material-norm-suggestions")
    def list_material_norm_suggestions(
        project_name: str = None,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(require_roles(*PROJECT_DOCUMENT_ROLES)),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            owners = _resolve_material_norm_project_owners(
                cur, current_user, project_name=project_name or "",
                x_company_id=x_company_id, x_company_mode=x_company_mode,
                allowed_roles=PROJECT_DOCUMENT_ROLES, action_mode="read",
            )
            if not owners:
                return []
            # Bind the project name and company as a pair, including in all-company mode.
            cur.execute(
                """SELECT * FROM material_norm_suggestions
                    WHERE company_id = ANY(%s) AND BTRIM(project_name) = ANY(%s)
                      AND (company_id, BTRIM(material_norm_suggestions.project_name)) IN
                          (SELECT * FROM unnest(%s::integer[], %s::text[]))
                    ORDER BY updated_at DESC, id DESC""",
                ([o["companyId"] for o in owners], [o["name"] for o in owners],
                 [o["companyId"] for o in owners], [o["name"] for o in owners]),
            )
            return [_material_norm_suggestion_row(dict(row)) for row in (cur.fetchall() or [])]
        finally:
            cur.close()
            conn.close()


    def _resolve_material_norm_project_owners(
        cur,
        current_user: dict,
        *,
        project_name: str = "",
        project_id=None,
        company_id=None,
        x_company_id=None,
        x_company_mode=None,
        allowed_roles=(),
        action_mode="create",
    ):
        project_name = str(project_name or "").strip()
        normalized_project_id = _positive_int_or_none(project_id)
        normalized_company_id = _positive_int_or_none(company_id)
        if project_id not in (None, "") and not normalized_project_id:
            raise HTTPException(status_code=400, detail="projectId должен быть положительным целым числом")
        if company_id not in (None, "") and not normalized_company_id:
            raise HTTPException(status_code=400, detail="companyId должен быть положительным целым числом")
        if normalized_project_id and not project_name:
            raise HTTPException(status_code=400, detail="projectId должен передаваться вместе с projectName")
        company_context = _resolve_work_company_context(
            cur,
            current_user,
            normalized_company_id,
            action_mode,
            x_company_id=x_company_id,
            x_company_mode=x_company_mode,
        )
        actors_by_company = {
            int(actor["companyId"]): actor
            for actor in effective_company_actors(current_user, company_context)
            if _positive_int_or_none(actor.get("companyId"))
            and (not allowed_roles or (actor.get("role") or "") in allowed_roles)
        }
        if not actors_by_company:
            raise HTTPException(
                status_code=403,
                detail="Роль в выбранной компании не позволяет проверять нормы материалов",
            )
        where = ["company_id = ANY(%s)"]
        params = [sorted(actors_by_company)]
        if project_name:
            where.append("BTRIM(name)=BTRIM(%s)")
            params.append(project_name)
        if normalized_project_id:
            where.append("id=%s")
            params.append(normalized_project_id)
        cur.execute(
            "SELECT id,company_id,name FROM projects WHERE "
            + " AND ".join(where)
            + " ORDER BY company_id,id",
            tuple(params),
        )
        owners = []
        for row in cur.fetchall() or []:
            owner = {
                "id": _positive_int_or_none(_row_get(row, "id", 0)),
                "companyId": _positive_int_or_none(_row_get(row, "company_id", 1)),
                "name": str(_row_get(row, "name", 2, "") or "").strip(),
            }
            actor = actors_by_company.get(owner["companyId"])
            allowed_projects = visible_project_names(actor) if actor else []
            if (
                not owner["id"]
                or not owner["companyId"]
                or not owner["name"]
                or (allowed_projects is not None and owner["name"] not in allowed_projects)
            ):
                continue
            owners.append(owner)
        if project_name:
            if not owners:
                raise HTTPException(status_code=404, detail="Объект не найден в выбранной компании")
            if len(owners) != 1:
                raise HTTPException(
                    status_code=409,
                    detail="Название объекта неоднозначно; передайте точный projectId",
                )
        return owners


    @router.post("/material-norm-suggestions/generate")
    def generate_material_norm_suggestions(
        data: dict = None,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(require_roles(*LEADERSHIP_ROLES, "прораб", "главный_инженер", "сметчик")),
    ):
        data = data or {}
        project_name = str(data.get("projectName") or data.get("project_name") or "").strip()
        dry_run = bool(data.get("dryRun") or data.get("dry_run"))
        use_ai = False if dry_run else (data.get("useAi", data.get("use_ai", True)) is not False)
        if project_name:
            require_project_access(current_user, project_name)
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        project_owners = _resolve_material_norm_project_owners(
            cur,
            current_user,
            project_name=project_name,
            project_id=(data.get("projectId") if "projectId" in data else data.get("project_id")),
            company_id=(data.get("companyId") if "companyId" in data else data.get("company_id")),
            x_company_id=x_company_id,
            x_company_mode=x_company_mode,
            allowed_roles=(*LEADERSHIP_ROLES, "прораб", "главный_инженер", "сметчик"),
        )
        if project_name:
            project_name = project_owners[0]["name"]
        diagnostics = {}
        suggestions = _generate_material_norm_suggestions(
            cur,
            current_user,
            project_name,
            use_ai=use_ai,
            diagnostics=diagnostics,
            project_owners=project_owners,
        )
        if dry_run:
            for idx, suggestion in enumerate(suggestions, start=1):
                suggestion["id"] = "preview-" + str(idx)
                suggestion["status"] = "Предпросмотр"
                suggestion["source"] = suggestion.get("source") or "rules-preview"
            cur.close(); conn.close()
            return {"ok": True, "dryRun": True, "created": 0, "updated": 0, "findings": 0, "total": len(suggestions), "aiUsed": False, "diagnostics": diagnostics, "suggestions": suggestions}
        created = updated = findings = 0
        for suggestion in suggestions:
            sid, is_created = _upsert_material_norm_suggestion(cur, suggestion, current_user)
            suggestion["id"] = sid
            if is_created:
                created += 1
            else:
                updated += 1
            if suggestion.get("projectName") and suggestion.get("suggestionType") in ("without_norm", "over_norm", "estimate_material_without_norm"):
                suggestion_owner = next((
                    owner for owner in project_owners
                    if owner["companyId"] == _positive_int_or_none(suggestion.get("companyId"))
                    and owner["id"] == _positive_int_or_none(suggestion.get("projectId"))
                ), None)
                if not suggestion_owner:
                    raise HTTPException(status_code=409, detail="Владелец предложения нормы не определён")
                _, f_created = _upsert_ai_finding(cur, {
                    "projectName": suggestion.get("projectName"),
                    "findingType": "ai",
                    "category": "Материалы",
                    "severity": suggestion.get("severity") or "Проверить",
                    "title": "Нужно уточнить норму: " + (suggestion.get("materialName") or ""),
                    "description": (suggestion.get("aiSummary") or suggestion.get("reason") or "") + "\nРабота: " + (suggestion.get("workName") or ""),
                    "source": suggestion.get("source") or "rules+yandexgpt",
                    "linkedEntityType": "material_norm_suggestion",
                    "linkedEntityId": str(sid),
                    "suggestedAction": "Проверить предложение в Сметы → Нормы материалов и принять норму или отклонить.",
                    "assignedRole": "сметчик",
                    "dedupeKey": "material_norm_suggestion:" + (suggestion.get("dedupeKey") or str(sid)),
                }, current_user, suggestion_owner)
                if f_created:
                    findings += 1
        cur.close(); conn.close()
        return {"ok": True, "created": created, "updated": updated, "findings": findings, "total": len(suggestions), "aiUsed": bool(YANDEX_API_KEY and YANDEX_FOLDER_ID), "diagnostics": diagnostics}

    def _material_pricelist_match_score(material_name: str, material_unit: str, price_item: dict) -> int:
        material_key = _norm_key_text(material_name)
        item_key = _norm_key_text(price_item.get("name") or "")
        if not material_key or not item_key:
            return 0
        score = 0
        item_type = _norm_key_text(price_item.get("item_type") or price_item.get("itemType") or "")
        if "материал" in item_type or item_type == "material":
            score += 20
        if "работ" in item_type or item_type == "work":
            score -= 35
        if material_key == item_key:
            score += 100
        elif material_key in item_key or item_key in material_key:
            score += 70
        else:
            material_tokens = {w for w in material_key.split() if len(w) >= 4}
            item_tokens = {w for w in item_key.split() if len(w) >= 4}
            common = material_tokens & item_tokens
            if common:
                score += min(60, len(common) * 18)
        material_unit_key = _norm_base_unit(material_unit)
        item_unit_key = _norm_base_unit(price_item.get("unit") or "")
        if material_unit_key and item_unit_key:
            score += 15 if material_unit_key == item_unit_key else -10
        return score

    def _find_material_pricelist_price(material_name: str, material_unit: str, price_items: list[dict]) -> dict:
        best = None
        best_score = 0
        for item in price_items:
            score = _material_pricelist_match_score(material_name, material_unit, item)
            if score > best_score:
                best = item
                best_score = score
        if not best or best_score < 65:
            return {"price": 0, "source": "", "score": best_score}
        return {"price": _safe_float(best.get("price")), "source": best.get("name") or "", "score": best_score}

    @router.post("/material-norm-suggestions/create-estimate")
    def create_estimate_from_material_norm_suggestions(
        data: dict = None,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(require_roles(*ESTIMATE_WRITE_ROLES)),
    ):
        import json as _json
        data = data or {}
        project_name = (data.get("projectName") or data.get("project_name") or "").strip()
        if not project_name:
            raise HTTPException(status_code=400, detail="Укажите объект")
        require_project_access(current_user, project_name)

        min_confidence = _safe_float(data.get("minConfidence"), 0.75)
        min_confidence = min(max(min_confidence, 0.0), 1.0)
        include_search = bool(data.get("includeSearch") or data.get("include_search"))
        # Черновик материалов по нормам не должен менять активную смету заказчика.
        # Не доверяем входящим status/smetaType: этот endpoint всегда создает
        # отдельный черновик материалов.
        status = "Черновик"
        smeta_type = "Материалы"
        work_package = data.get("workPackage") or data.get("work_package") or "Доп. материалы"

        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        project_owners = _resolve_material_norm_project_owners(
            cur,
            current_user,
            project_name=project_name,
            project_id=(data.get("projectId") if "projectId" in data else data.get("project_id")),
            company_id=(data.get("companyId") if "companyId" in data else data.get("company_id")),
            x_company_id=x_company_id,
            x_company_mode=x_company_mode,
            allowed_roles=ESTIMATE_WRITE_ROLES,
        )
        project_owner = project_owners[0]
        project_name = project_owner["name"]
        cur.execute(
            "SELECT id,company_id,name,pricelist_id FROM projects WHERE id=%s AND company_id=%s",
            (project_owner["id"], project_owner["companyId"]),
        )
        project = cur.fetchone()
        if not project:
            cur.close(); conn.close()
            raise HTTPException(status_code=404, detail="Объект не найден")

        pricelist_id = data.get("pricelistId") or data.get("pricelist_id") or project.get("pricelist_id")
        price_items = []
        if pricelist_id:
            try:
                cur.execute("""SELECT id, name, unit, price, category, item_type
                               FROM pricelist_items
                               WHERE pricelist_id=%s AND pricelist_id IN (SELECT id FROM pricelists WHERE company_id=%s)
                               ORDER BY category, name""", (int(pricelist_id),project_owner["companyId"]))
                price_items = [dict(r) for r in cur.fetchall()]
            except Exception:
                price_items = []

        diagnostics = {}
        raw_suggestions = _generate_material_norm_suggestions(
            cur,
            current_user,
            project_name,
            use_ai=False,
            diagnostics=diagnostics,
            project_owners=project_owners,
        )
        rows_by_section = {}
        skipped_low_confidence = 0
        skipped_no_quantity = 0
        priced_count = 0
        missing_price_count = 0
        total_amount = 0.0
        now_id = int(time.time() * 1000)

        for suggestion in raw_suggestions:
            if suggestion.get("suggestionType") != "estimate_material_without_norm":
                continue
            source = suggestion.get("source") or ""
            confidence = _safe_float(suggestion.get("confidence"))
            if source != "estimate-parent":
                if not include_search:
                    skipped_low_confidence += 1
                    continue
                if confidence < min_confidence:
                    skipped_low_confidence += 1
                    continue
            elif confidence < min_confidence:
                skipped_low_confidence += 1
                continue
            qty = _safe_float(suggestion.get("actualQty"))
            if qty <= 0:
                skipped_no_quantity += 1
                continue
            material_name = (suggestion.get("materialName") or "").strip()
            if not material_name:
                continue
            material_unit = suggestion.get("materialUnit") or "шт"
            price_match = _find_material_pricelist_price(material_name, material_unit, price_items)
            price = price_match["price"]
            if price > 0:
                priced_count += 1
                total_amount += qty * price
            else:
                missing_price_count += 1
            suggestion_package = _supply_work_package(suggestion.get("workPackage") or work_package)
            section_name = suggestion.get("sectionName") or "Материалы по нормам"
            section_key = suggestion_package + " / " + section_name
            rows_by_section.setdefault(section_key, {"name": section_name, "workPackage": suggestion_package, "items": []})["items"].append({
                "id": now_id + sum(len((v or {}).get("items") or []) for v in rows_by_section.values()) + 1,
                "name": material_name,
                "unit": material_unit,
                "quantity": round(qty, 6),
                "priceWork": 0,
                "priceMaterial": round(price, 2) if price else 0,
                "itemType": "material",
                "resourceRole": "material",
                "workPackage": suggestion_package,
                "source": "material_norm_suggestion",
                "normSource": source,
                "confidence": confidence,
                "workName": suggestion.get("workName") or "",
                "parentWorkName": suggestion.get("workName") or "",
                "sectionName": section_name,
                "suggestedQtyPerUnit": suggestion.get("suggestedQtyPerUnit") or 0,
                "workUnit": suggestion.get("workUnit") or "",
                "priceSource": price_match["source"],
                "priceMatchScore": price_match["score"],
                "note": "Цена подтянута из прайса" if price > 0 else "Цена не найдена в прайсе, нужно проверить вручную",
            })

        if not rows_by_section:
            cur.close(); conn.close()
            raise HTTPException(status_code=400, detail="Нет безопасных строк для черновика. Сначала проверьте предложения норм или включите предложения по поиску.")

        sections = []
        for idx, section_data in enumerate(rows_by_section.values(), start=1):
            section_name = section_data.get("name") or "Материалы по нормам"
            section_package = section_data.get("workPackage") or work_package
            sections.append({
                "id": now_id + idx,
                "name": "Материалы по нормам / " + section_name,
                "workPackage": section_package,
                "items": section_data.get("items") or [],
            })

        estimate_name = (data.get("name") or f"Черновик материалов по нормам — {project_name}").strip()
        version = data.get("version") or "norm-" + dt.datetime.now().strftime("%Y%m%d-%H%M")
        cur.execute("""INSERT INTO estimates
                       (company_id, project_id, project_name, name, version, sections_json, smeta_type, work_package, status, creator_user_id)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                       RETURNING id""",
            (project_owner["companyId"], project["id"], project_name, estimate_name, version, _json.dumps(sections, ensure_ascii=False), smeta_type, work_package, status, current_user.get("id")))
        estimate_id = cur.fetchone()["id"]
        supply_request = None
        supply_requests = []
        if data.get("createSupplyRequest") or data.get("create_supply_request"):
            grouped = {}
            for section in sections:
                section_package = _supply_work_package(section.get("workPackage") or work_package)
                for item in section.get("items") or []:
                    item_package = _supply_work_package(item.get("workPackage") or section_package)
                    key = "|".join([
                        item_package,
                        _norm_key_text(item.get("name") or ""),
                        _norm_base_unit(item.get("unit") or ""),
                    ])
                    if not key.strip("|"):
                        continue
                    if key not in grouped:
                        grouped[key] = {
                            "materialName": item.get("name") or "",
                            "quantity": 0.0,
                            "unit": item.get("unit") or "шт",
                            "workPackage": item_package,
                            "pricePerUnit": item.get("priceMaterial") or 0,
                            "estimateId": estimate_id,
                        }
                    grouped[key]["quantity"] += _safe_float(item.get("quantity"))
                    if not grouped[key].get("pricePerUnit") and item.get("priceMaterial"):
                        grouped[key]["pricePerUnit"] = item.get("priceMaterial")
            supply_items = []
            for item in grouped.values():
                qty = _safe_float(item.get("quantity"))
                if qty <= 0:
                    continue
                price = _safe_float(item.get("pricePerUnit"))
                supply_items.append({
                    "materialName": item.get("materialName") or "",
                    "quantity": round(qty, 6),
                    "unit": item.get("unit") or "шт",
                    "workPackage": _supply_work_package(item.get("workPackage") or work_package),
                    "pricePerUnit": round(price, 2) if price else 0,
                    "totalPrice": round(qty * price, 2) if price else 0,
                })
            if supply_items:
                supply_items_by_package = {}
                for item in supply_items:
                    supply_items_by_package.setdefault(_supply_work_package(item.get("workPackage") or work_package), []).append(item)
                for package_name, package_items in supply_items_by_package.items():
                    request_package = _resolve_supply_request_package(current_user, package_items, package_name)
                    package_items = _attach_supply_estimate_control(
                        cur,
                        project_name,
                        package_items,
                        company_id=project_owner["companyId"],
                        project_id=project_owner["id"],
                    )
                    if project_name != "Основной склад":
                        _enforce_supply_estimate_control(package_items, source="заявка")
                    marker = "NORM_ESTIMATE_REQUEST:" + str(estimate_id) + ":" + request_package
                    package_total = sum(_safe_float(it.get("quantity")) * _safe_float(it.get("pricePerUnit")) for it in package_items)
                    notes = "\n".join([
                        "Пакетная заявка из черновика сметы по нормам.",
                        marker,
                        "Объект: " + project_name,
                        "Раздел сметы: " + request_package,
                        "Смета: " + estimate_name,
                        "ID сметы: " + str(estimate_id),
                        "Позиций: " + str(len(package_items)),
                        "Сумма по найденным ценам: " + str(round(package_total, 2)),
                    ])
                    agg_name = package_items[0]["materialName"] + (" и ещё " + str(len(package_items)-1) + " поз." if len(package_items) > 1 else "")
                    agg_qty = float(len(package_items)) if len(package_items) > 1 else _safe_float(package_items[0].get("quantity"))
                    agg_unit = "поз." if len(package_items) > 1 else package_items[0].get("unit") or "шт"
                    cur.execute(
                        "INSERT INTO supply_requests "
                        "(material_name,quantity,unit,project,project_id,company_id,work_package,created_by,date,notes,selected_suppliers,"
                        "status,requested_by_role,requested_by_id,urgency,category,items_json) "
                        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id",
                        (
                            agg_name,
                            agg_qty,
                            agg_unit,
                            project_name,
                            project_owner["id"],
                            project_owner["companyId"],
                            request_package,
                            current_user.get("name") or "",
                            dt.date.today().isoformat(),
                            notes,
                            [],
                            "Новая",
                            current_user.get("role") or "",
                            current_user.get("id"),
                            "обычная",
                            "Нормы материалов",
                            _json.dumps(package_items, ensure_ascii=False),
                        ),
                    )
                    supply_id = cur.fetchone()["id"]
                    cur.execute(SUPPLY_SELECT + " WHERE id=%s", (supply_id,))
                    sr = cur.fetchone()
                    created_request = dict(sr) if sr else {"id": supply_id}
                    supply_requests.append(created_request)
                supply_request = supply_requests[0] if supply_requests else None
        conn.commit()
        cur.close(); conn.close()
        return {
            "ok": True,
            "id": estimate_id,
            "revision": 1,
            "name": estimate_name,
            "version": version,
            "projectName": project_name,
            "smetaType": smeta_type,
            "workPackage": work_package,
            "status": status,
            "sections": sections,
            "items": sum(len(s["items"]) for s in sections),
            "priced": priced_count,
            "missingPrice": missing_price_count,
            "total": round(total_amount, 2),
            "skippedLowConfidence": skipped_low_confidence,
            "skippedNoQuantity": skipped_no_quantity,
            "diagnostics": diagnostics,
            "supplyRequest": supply_request,
            "supplyRequests": supply_requests,
        }

    def _owned_suggestion(suggestion_id, user, company_header, mode_header):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            owners = _resolve_material_norm_project_owners(
                cur, user, x_company_id=company_header, x_company_mode=mode_header,
                allowed_roles=(*LEADERSHIP_ROLES, "прораб", "главный_инженер", "сметчик"),
                action_mode="update",
            )
            cur.execute("""SELECT * FROM material_norm_suggestions WHERE id=%s
                           AND company_id=ANY(%s::integer[])""",
                        (suggestion_id, [owner["companyId"] for owner in owners]))
            row = cur.fetchone()
            return conn, cur, row, suggestion_owner(row, owners)
        except Exception:
            cur.close()
            conn.close()
            raise

    @router.put("/material-norm-suggestions/{id}")
    def update_material_norm_suggestion(id: int, data: MaterialNormSuggestionUpdateModel, current_user: dict = Depends(require_roles(*LEADERSHIP_ROLES, "прораб", "главный_инженер", "сметчик")),
            x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
            x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode")):
        conn, cur, row, owner = _owned_suggestion(id, current_user, x_company_id, x_company_mode)
        status = data.status or "Отклонена"
        cur.execute("UPDATE material_norm_suggestions SET status=%s, updated_at=NOW() WHERE id=%s AND company_id=%s RETURNING *", (status, id, owner["companyId"]))
        row = cur.fetchone()
        cur.close(); conn.close()
        return _material_norm_suggestion_row(dict(row))

    @router.post("/material-norm-suggestions/{id}/task")
    def create_task_from_material_norm_suggestion(id: int, current_user: dict = Depends(require_roles(*LEADERSHIP_ROLES, "прораб", "главный_инженер", "сметчик")),
            x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
            x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode")):
        conn, cur, row, owner = _owned_suggestion(id, current_user, x_company_id, x_company_mode)
        suggestion = _material_norm_suggestion_row(dict(row))
        finding_id, _ = _upsert_ai_finding(cur, {
            "projectName": suggestion["projectName"],
            "findingType": "ai",
            "category": "Материалы",
            "severity": suggestion["severity"],
            "title": "Уточнить норму: " + suggestion["materialName"],
            "description": (suggestion["aiSummary"] or suggestion["reason"]) + "\nРабота: " + suggestion["workName"],
            "source": suggestion["source"],
            "linkedEntityType": "material_norm_suggestion",
            "linkedEntityId": str(id),
            "suggestedAction": "Проверить предложенную норму и принять её в справочник или отклонить.",
            "assignedRole": "сметчик",
            "dedupeKey": "material_norm_suggestion:" + (suggestion["dedupeKey"] or str(id)),
        }, current_user, owner)
        cur.close(); conn.close()
        return {"ok": True, "findingId": finding_id}

    @router.post("/material-norm-suggestions/{id}/accept")
    def accept_material_norm_suggestion(id: int, payload: dict = Body(default=None), current_user: dict = Depends(require_roles("system_owner", "platform_admin")),
            x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
            x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode")):
        conn, cur, row, owner = _owned_suggestion(id, current_user, x_company_id, x_company_mode)
        conn.autocommit = False
        suggestion = _material_norm_suggestion_row(dict(row))
        if not _norm_work_candidate(suggestion["workName"], suggestion["materialName"]):
            cur.close()
            conn.close()
            raise HTTPException(400, "Вместо работы указана позиция материала. Проверьте исходную запись и повторите расчёт.")
        raw_qty = (payload or {}).get("qtyPerUnit") if isinstance(payload, dict) else None
        qty = _safe_float(raw_qty, 0.0) if raw_qty not in (None, "") else suggestion["suggestedQtyPerUnit"]
        if qty <= 0:
            cur.close(); conn.close()
            raise HTTPException(status_code=400, detail="В предложении нет расчётной нормы. Уточните вручную.")
        if _material_norm_confidence_value(suggestion.get("confidence")) < 0.70:
            cur.close(); conn.close()
            raise HTTPException(status_code=400, detail="Низкая уверенность предложения. Примите его как поправку объекта или создайте поручение сметчику.")
        work_keywords = suggestion["work"] or _norm_keywords_from_text(suggestion["workName"] + " " + suggestion["sectionName"])
        material_keywords = suggestion["material"] or _norm_keywords_from_text(suggestion["materialName"])
        block_keywords = suggestion["blockWork"] or ["демонтаж", "разбор"]
        label = suggestion["materialName"] + " " + str(qty) + " " + suggestion["materialUnit"] + " / " + (suggestion["workUnit"] or "ед.")
        if suggestion["currentNormId"] and suggestion["suggestionType"] == "over_norm":
            cur.execute("""
                UPDATE material_norms
                SET name=%s, work_keywords=%s, block_work_keywords=%s, material_keywords=%s,
                    work_unit=%s, material_unit=%s, qty_per_unit=%s, label=%s,
                    updated_by=%s, updated_at=NOW()
                WHERE id=%s
                RETURNING id
            """, (
                suggestion["materialName"],
                json.dumps(work_keywords, ensure_ascii=False),
                json.dumps(block_keywords, ensure_ascii=False),
                json.dumps(material_keywords, ensure_ascii=False),
                suggestion["workUnit"] or "м2",
                suggestion["materialUnit"] or "шт",
                qty,
                label,
                current_user.get("name") or "",
                suggestion["currentNormId"],
            ))
            norm_row = cur.fetchone()
            norm_id = norm_row["id"] if norm_row else suggestion["currentNormId"]
        else:
            base_key = "ai_" + _norm_key_text(suggestion["materialName"] + "_" + suggestion["workName"]).replace(" ", "_")[:70]
            rule_key = base_key or ("ai_" + uuid.uuid4().hex[:8])
            norm_row = None
            for attempt in range(6):
                cur.execute("""
                    INSERT INTO material_norms (
                        rule_key, name, work_keywords, block_work_keywords, material_keywords,
                        work_unit, material_unit, qty_per_unit, label, active, updated_by, updated_at
                    )
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,TRUE,%s,NOW())
                    ON CONFLICT (rule_key) DO NOTHING
                    RETURNING id
                """, (
                    rule_key,
                    suggestion["materialName"],
                    json.dumps(work_keywords, ensure_ascii=False),
                    json.dumps(block_keywords, ensure_ascii=False),
                    json.dumps(material_keywords, ensure_ascii=False),
                    suggestion["workUnit"] or "м2",
                    suggestion["materialUnit"] or "шт",
                    qty,
                    label,
                    current_user.get("name") or "",
                ))
                norm_row = cur.fetchone()
                if norm_row:
                    break
                rule_key = base_key + "_" + uuid.uuid4().hex[:4] if attempt < 5 else "ai_" + uuid.uuid4().hex[:10]
            norm_id = norm_row["id"] if norm_row else None
        cur.execute("UPDATE material_norm_suggestions SET status='Принята', suggested_qty_per_unit=%s, label=%s, applied_norm_id=%s, updated_at=NOW() WHERE id=%s AND company_id=%s RETURNING *", (qty, label, norm_id, id, owner["companyId"]))
        row = cur.fetchone()
        cur.execute("""UPDATE ai_findings
                       SET status='Закрыто', updated_at=NOW()
                       WHERE linked_entity_type='material_norm_suggestion' AND linked_entity_id=%s""", (str(id),))
        conn.commit()
        cur.close(); conn.close()
        return _material_norm_suggestion_row(dict(row))

    @router.post("/material-norm-suggestions/{id}/accept-override")
    def accept_material_norm_suggestion_as_override(id: int, payload: dict = Body(default=None), current_user: dict = Depends(require_roles(*LEADERSHIP_ROLES, "прораб", "главный_инженер", "сметчик")),
            x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
            x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode")):
        conn, cur, row, owner = _owned_suggestion(id, current_user, x_company_id, x_company_mode)
        conn.autocommit = False
        suggestion = _material_norm_suggestion_row(dict(row))
        if not _norm_work_candidate(suggestion["workName"], suggestion["materialName"]):
            cur.close()
            conn.close()
            raise HTTPException(400, "Вместо работы указана позиция материала. Проверьте исходную запись и повторите расчёт.")
        raw_qty = (payload or {}).get("qtyPerUnit") if isinstance(payload, dict) else None
        qty = _safe_float(raw_qty, 0.0) if raw_qty not in (None, "") else suggestion["suggestedQtyPerUnit"]
        if qty <= 0:
            cur.close(); conn.close()
            raise HTTPException(status_code=400, detail="В предложении нет расчётной нормы. Уточните вручную.")
        work_keywords = suggestion["work"] or _norm_keywords_from_text(suggestion["workName"] + " " + suggestion["sectionName"])
        material_keywords = suggestion["material"] or _norm_keywords_from_text(suggestion["materialName"])
        block_keywords = suggestion["blockWork"] or ["демонтаж", "разбор"]
        label = "Поправка объекта: " + suggestion["materialName"] + " " + str(qty) + " " + suggestion["materialUnit"] + " / " + (suggestion["workUnit"] or "ед.")
        cur.execute("""
            INSERT INTO material_norm_overrides (
                company_id, base_norm_id, project_name, section_name, work_name, material_name,
                work_keywords, block_work_keywords, material_keywords, work_unit, material_unit,
                qty_per_unit, label, reason, active, updated_by, updated_at, created_at
            )
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,TRUE,%s,NOW(),NOW())
            RETURNING id
        """, (
            owner["companyId"], suggestion["currentNormId"],
            suggestion["projectName"],
            suggestion["sectionName"],
            suggestion["workName"],
            suggestion["materialName"],
            json.dumps(work_keywords, ensure_ascii=False),
            json.dumps(block_keywords, ensure_ascii=False),
            json.dumps(material_keywords, ensure_ascii=False),
            suggestion["workUnit"] or "м2",
            suggestion["materialUnit"] or "шт",
            qty,
            label,
            suggestion["reason"] or suggestion["aiSummary"] or "Принято как поправка объекта, базовая норма не изменена",
            current_user.get("name") or "",
        ))
        norm_row = cur.fetchone()
        override_id = norm_row["id"] if norm_row else None
        cur.execute("UPDATE material_norm_suggestions SET status='Принята', suggested_qty_per_unit=%s, label=%s, applied_norm_id=%s, updated_at=NOW() WHERE id=%s AND company_id=%s RETURNING *", (qty, label, override_id, id, owner["companyId"]))
        row = cur.fetchone()
        conn.commit()
        cur.close(); conn.close()
        return _material_norm_suggestion_row(dict(row))

    app.include_router(router)
