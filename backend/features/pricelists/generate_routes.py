"""Routes moved verbatim from backend/main.py."""

from fastapi import APIRouter, Depends, HTTPException

def register_pricelist_generation_module(app, deps):
    ModelGatewayError = deps["ModelGatewayError"]
    PRICELIST_MANAGE_ROLES = deps["PRICELIST_MANAGE_ROLES"]
    YANDEX_API_KEY = deps["YANDEX_API_KEY"]
    YANDEX_FOLDER_ID = deps["YANDEX_FOLDER_ID"]
    generate_yandex_text = deps["generate_yandex_text"]
    require_roles = deps["require_roles"]
    router = APIRouter()

    @router.post("/ai-generate-pricelist")
    def ai_generate_pricelist(data: dict, _current_user: dict = Depends(require_roles(*PRICELIST_MANAGE_ROLES))):
        import json as _json
        description = (data.get("description") or "").strip()
        name_hint = (data.get("name") or "Прайс-лист (ИИ)").strip()
        for_who = (data.get("forWho") or "").strip()
        if not description:
            raise HTTPException(status_code=400, detail="Опишите для каких работ нужен прайс — поле обязательно")

        instructions = "Ты отвечаешь СТРОГО валидным JSON. Никакого markdown, ```, никакого текста до или после JSON. Только сам JSON."

        parts = []
        parts.append("Ты опытный сметчик. Составь прайс-лист с реалистичными рыночными ценами по РФ 2026.")
        parts.append("\nОПИСАНИЕ:\n" + description)
        if for_who:
            parts.append("Для специализации: " + for_who)
        parts.append("""
    ФОРМАТ ОТВЕТА — ровно такой JSON:
    {
      "name": "название прайс-листа",
      "items": [
        {"name": "название позиции", "unit": "м2|шт|кг|м|м.п.|т|...", "price": число, "category": "категория"}
      ]
    }

    ПРАВИЛА:
    1. 25-60 позиций, охватывающих описание.
    2. Группируй позиции по категориям ("Демонтаж","Стены","Полы","Потолок","Сантехника","Электрика","Отделка","Прочее" и т.д.).
    3. Цены — за единицу (за м², за шт, за кг). Без пробелов, без валюты, только цифры. Дробные значения допускаются.
    4. Если работа сложная — указывай отдельные позиции по этапам.
    5. ТОЛЬКО валидный JSON, никакого текста до/после.""")
        full_prompt = "\n".join(parts)

        try:
            raw = generate_yandex_text(
                capability="pricelist_generation",
                instructions=instructions,
                input_text=full_prompt,
                temperature=0.2,
                max_output_tokens=5000,
                api_key=YANDEX_API_KEY,
                folder_id=YANDEX_FOLDER_ID,
            ).strip()
        except ModelGatewayError as error:
            raise HTTPException(status_code=502, detail="ИИ не ответил: " + error.code)

        import re as _re
        clean = raw.strip()
        clean = _re.sub(r"^```(?:json|JSON)?\s*", "", clean)
        clean = _re.sub(r"\s*```\s*$", "", clean)
        clean = clean.strip()
        s_idx = clean.find("{")
        e_idx = clean.rfind("}")
        parsed = None
        if s_idx >= 0 and e_idx > s_idx:
            candidate = clean[s_idx:e_idx + 1]
            try:
                parsed = _json.loads(candidate)
            except Exception:
                for cut in range(e_idx, s_idx, -1):
                    if clean[cut] == "}":
                        try:
                            parsed = _json.loads(clean[s_idx:cut + 1])
                            break
                        except Exception:
                            continue
        if not isinstance(parsed, dict) or not isinstance(parsed.get("items"), list) or not parsed.get("items"):
            print("AI-PRICELIST PARSE FAILED")
            raise HTTPException(status_code=500, detail="Не удалось распознать ответ ИИ как JSON. Попробуйте ещё раз или измените описание.")

        if len(parsed["items"]) > 60:
            raise HTTPException(422, "В черновике больше 60 позиций. Разделите запрос на части.")
        # The preview has no persistent ID. Only the ordinary create route
        # can commit the prices reviewed by the operator.
        import math
        items = []
        for item in parsed["items"]:
            if not isinstance(item, dict) or not str(item.get("name") or "").strip():
                raise HTTPException(422, "Не удалось определить название позиции прайса")
            raw_price = item.get("price")
            try:
                price = float(raw_price) if not isinstance(raw_price, bool) else None
            except (TypeError, ValueError, OverflowError):
                price = None
            items.append({
                "name": str(item["name"]).strip(),
                "unit": str(item.get("unit") or "").strip(),
                "price": price if price and math.isfinite(price) and price > 0 else None,
                "category": str(item.get("category") or ""),
            })
        return {"ok": True, "companyId": _current_user["companyId"],
                "name": str(parsed.get("name") or "").strip() or name_hint or "Прайс-лист (ИИ)", "items": items}

    app.include_router(router)
