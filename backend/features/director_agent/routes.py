"""Director assistant with scoped, read-only reports."""

import json
from fastapi import APIRouter, Depends, HTTPException, Header
from typing import Optional
import psycopg2

import re
from decimal import Decimal, InvalidOperation


_UNREADABLE = 'Не удалось разобрать ответ. Попробуйте уточнить вопрос.'
_MONEY = re.compile(r'(?<![\d.,])(-?\d+(?:[.,]\d{1,2})?)\s*(?:₽|руб(?:лей|ля|ль)?\b\.?)', re.I)


def _rubles(value):
    return format(Decimal(str(value)), ',.2f').replace(',', ' ').replace('.', ',') + ' ₽'


def readable_answer(reply):
    """Only human text may reach the director, including after the final model turn."""
    for _ in range(3):
        if not isinstance(reply, str) or not reply.strip():
            return _UNREADABLE
        reply = reply.strip()
        if reply.startswith('```'):
            reply = re.sub(r'^```(?:json)?\s*|\s*```$', '', reply, flags=re.I)
        if not reply.startswith(('{', '[', '"')):
            break
        try:
            value = json.loads(reply)
        except ValueError:
            break
        if isinstance(value, dict) and value.get('tool') in (None, 'answer'):
            reply = value.get('text') or value.get('answer')
        elif isinstance(value, str):
            reply = value
        else:
            return _UNREADABLE
    if not isinstance(reply, str) or not reply.strip() or re.search(r'[{}]|"tool"\s*:', reply):
        return _UNREADABLE
    reply = _MONEY.sub(lambda m: _rubles(m[1].replace(',', '.')), reply)
    # Do not rewrite calendar dates, version numbers or identifiers.
    reply = re.sub(r'(?<![\w.,])(-?\d+)\.(\d+)(?=\s*(?:м[²³23]?|шт|кг|т|л|%)(?!\w))',
                   lambda m: m[1] + (',' + m[2].rstrip('0') if m[2].rstrip('0') else ''), reply)
    return reply.strip()


def model_payload(tool, result):
    if tool != 'estimates' or not isinstance(result, list):
        return result
    # Send business labels only. "Active" belongs to one type and package.
    return [{
        'Объект': row.get('project'),
        'Смета': row.get('name') or 'Без названия',
        'Вид': row.get('type') or 'Заказчик',
        'Раздел': row.get('package') or 'Основная',
        'Версия': row.get('version'),
        'Состояние': row.get('status'),
        'Сумма': _rubles(row['total']) if row.get('total') is not None else 'Требуется сверка',
        'Позиций': row.get('items'),
        'Работ': row.get('workItems'),
        'Материалов': row.get('materialItems'),
    } for row in result]


def _supply_question(question):
    return bool(re.fullmatch(r'(?:где (?:есть )?|какие (?:есть )?)?риски (?:по снабжению|снабжения|в снабжении)[?!. ]*',
                             ' '.join(question.casefold().split())))


def _supply_reply(report):
    def item(row):
        return f"{row.get('project') or 'Без объекта'} — {row.get('material') or 'материал не указан'}"

    lines = []
    for row in report.get('openClaims', [])[:5]:
        shortage = row.get('shortage') or 0
        detail = f", недопоставка по претензии {shortage:g}" if shortage > 0 else ""
        lines.append(f"• {item(row)}. Открытая претензия «{row.get('type') or 'уточнить причину'}»{detail}. Проверьте ответ поставщика.")
    for row in report.get('recentDeliveries', []):
        if len(lines) >= 9:
            break
        if str(row.get('status') or '').lower().startswith(('отмен', 'отклон')):
            continue
        planned, received = row.get('planned') or 0, row.get('received') or 0
        if planned > received:
            lines.append(f"• {item(row)}. Принято {received:g} из {planned:g} {row.get('unit') or ''}. Уточните срок остатка поставки.")
    for row in report.get('recentRequests', []):
        if len(lines) >= 12:
            break
        if row.get('status') in ('Новая', 'Подтверждена прорабом', 'Утверждена', 'КП запрошены') and str(row.get('urgency')).lower() in ('срочно', 'высокая', 'срочная'):
            lines.append(f"• {item(row)}. Срочная заявка «{row['status']}». Проверьте срок закупки.")
    if not lines:
        lines.append("В последних записях нет открытых претензий, незавершённых объёмов поставки и срочных заявок на согласовании.")
    return "Снабжение по последним записям\n" + "\n".join(lines) + "\nДля оценки дефицита на объекте сверьте остаток с потребностью и списаниями."


def _act_question(question):
    text = question.casefold()
    return bool(re.search(r'\bакт(?:ов|ы|а|ам|у|ами)?\b', text)
                and re.search(r'сколько|количество|сумм|итого', text)
                and not re.search(r'\b(?:за|по|для|с|от|до|неподписан\w*|отклон\w*|чернов\w*|сегодня|вчера|месяц\w*|год\w*|оплат\w*|неоплач\w*|скрыт\w*|сверк\w*)\b|\d', text))


def _act_reply(rows):
    try:
        if any(r.get('missing') or r.get('total') is None for r in rows):
            return 'Проверьте суммы в подписанных актах. Общий итог пока недоступен.'
        count = sum(int(r['count']) for r in rows)
        total = sum((Decimal(str(r['total'])) for r in rows), Decimal(0))
        if not total.is_finite():
            raise InvalidOperation
    except (KeyError, TypeError, ValueError, InvalidOperation):
        return 'Проверьте суммы в подписанных актах. Общий итог пока недоступен.'
    noun = 'актов' if 11 <= count % 100 <= 14 else {1:'акт',2:'акта',3:'акта',4:'акта'}.get(count % 10,'актов')
    numbers = sorted((int(n) for r in rows for n in r.get('numbers') or []), reverse=True)[:10]
    note = (' Номера' + (' последних десяти' if count>10 else '') + ' — ' +
            ', '.join(map(str, numbers)) + '.') if numbers else ''
    verb = 'подписан' if noun == 'акт' else 'подписано'
    return f'За всё время по выбранной компании {verb} {count} {noun} на сумму {_rubles(total)}.' + note


def register_director_agent_module(app, deps):
    ModelGatewayError = deps['ModelGatewayError']
    SHARED_DIRECTOR_AGENT_TOOLS = deps['SHARED_DIRECTOR_AGENT_TOOLS']
    YANDEX_API_KEY = deps['YANDEX_API_KEY']
    YANDEX_FOLDER_ID = deps['YANDEX_FOLDER_ID']
    _resolve_work_company_context = deps['_resolve_work_company_context']
    generate_yandex_text = deps['generate_yandex_text']
    get_db = deps['get_db']
    log_audit = deps['log_audit']
    require_roles = deps['require_roles']
    # Keep the HTTP assistant and the background runner on one immutable read path.
    router = APIRouter()

    DIRECTOR_AGENT_ROLES = ("директор", "system_owner")

    DIRECTOR_AGENT_MAX_STEPS = 4

    DIRECTOR_AGENT_TOOLS = SHARED_DIRECTOR_AGENT_TOOLS

    def _director_agent_extract_json(text: str):
        t = (text or "").strip()
        if "```" in t:
            parts = t.split("```")
            if len(parts) >= 3:
                t = parts[1].replace("json", "", 1).strip()
        start = t.find("{")
        end = t.rfind("}")
        if start >= 0 and end > start:
            t = t[start:end + 1]
        return json.loads(t)

    def _director_agent_call_yandex(messages: list[dict], temperature: float = 0.2, max_tokens: int = 1600):
        if not YANDEX_API_KEY or not YANDEX_FOLDER_ID:
            raise HTTPException(status_code=503, detail="YANDEX_API_KEY / YANDEX_FOLDER_ID не настроены")
        system_parts = []
        conversation = []
        role_labels = {
            "user": "ПОЛЬЗОВАТЕЛЬ",
            "assistant": "АССИСТЕНТ",
        }
        for message in messages or []:
            role = str((message or {}).get("role") or "user")
            text = str((message or {}).get("text") or "")
            if role == "system":
                system_parts.append(text)
            else:
                conversation.append(role_labels.get(role, "ПОЛЬЗОВАТЕЛЬ") + ":\n" + text)
        try:
            return generate_yandex_text(
                capability="director_agent",
                instructions="\n\n".join(system_parts) or "Отвечай по-русски.",
                input_text="\n\n".join(conversation) or "Продолжи диалог.",
                temperature=temperature,
                max_output_tokens=max_tokens,
                api_key=YANDEX_API_KEY,
                folder_id=YANDEX_FOLDER_ID,
            )
        except ModelGatewayError as error:
            raise HTTPException(
                status_code=502,
                detail="YandexGPT не ответил: " + error.code,
            )

    @router.get("/director-agent/tools")
    def director_agent_tools(_current_user: dict = Depends(require_roles(*DIRECTOR_AGENT_ROLES))):
        return [{"name": k, "desc": v["desc"]} for k, v in DIRECTOR_AGENT_TOOLS.items()]

    @router.post("/director-agent/ask")
    def director_agent_ask(
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(require_roles(*DIRECTOR_AGENT_ROLES)),
    ):
        question = str((data or {}).get("question") or "").strip()
        if not question:
            raise HTTPException(status_code=400, detail="Пустой вопрос")
        if len(question) > 1000:
            raise HTTPException(status_code=400, detail="Вопрос слишком длинный")
        context_conn = get_db()
        context_cur = context_conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            company_context = _resolve_work_company_context(
                context_cur,
                current_user,
                None,
                "read",
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
            )
            request_company_ids = company_context.get("companyIds") or []
        finally:
            context_cur.close()
            context_conn.close()
        if company_context.get("mode") != "company" or len(request_company_ids) != 1:
            raise HTTPException(409, "Для вопроса помощнику выберите одну компанию")
        if company_context.get("effectiveRole") != "директор":
            raise HTTPException(403, "Нужны права директора в выбранной компании")

        def finish(text, steps, model="yandexgpt-lite"):
            log_audit(user_id=current_user.get("id"), user_name=current_user.get("name", ""),
                      user_role=current_user.get("role", ""), action="director_agent_ask",
                      entity_type="director_agent", description="Вопрос директорскому агенту: " + question[:180])
            return {"answer": readable_answer(text), "steps": steps, "model": model}

        if _supply_question(question):
            reader = DIRECTOR_AGENT_TOOLS["supply"]["fn"]
            try:
                report = reader({}, request_company_ids)
            except Exception:
                return finish("Не удалось прочитать данные снабжения. Повторите запрос позже.", [])
            return finish(_supply_reply(report), [{"tool":"supply", "args":{}}], "report")

        if _act_question(question):
            args = {"view":"signed_acts"}
            reader = DIRECTOR_AGENT_TOOLS["finances"]["fn"]
            rows = reader(args, request_company_ids)
            return finish(_act_reply(rows), [{"tool":"finances", "args":args}], "report")

        tools_desc = "\n".join([f"- {name}: {meta['desc']}" for name, meta in DIRECTOR_AGENT_TOOLS.items()])
        system = (
            "Ты — директорский помощник ERP СтройКа. Отвечай по-русски, кратко и управленчески.\n"
            "Ты ничего не меняешь в системе. Ты можешь только попросить данные через инструменты чтения.\n"
            "Данные могут быть неполными: если информации не хватает, прямо скажи что нужно уточнить.\n"
            "Инструменты:\n" + tools_desc + "\n\n"
            "Чтобы получить данные, ответь строго JSON без лишнего текста:\n"
            '{"tool":"имя_инструмента","args":{}}\n'
            "Когда данных достаточно, ответь строго JSON:\n"
            '{"tool":"answer","text":"ответ директору"}\n'
            "Для актов читай finances с view signed_acts, для ЖПР — finances с view journal. "
            "Бюджет объекта бери только из budget отчёта projects. При нуле укажи, что бюджет не задан. "
            "estimateBudget — сумма активных смет заказчика, при null она неизвестна. paymentsNet — сумма платежей. "
            "Остаток objectMaterials.qty сам по себе не доказывает нехватку. Для вывода нужна сопоставимая потребность. "
            "Уточни период и объект, если выборка не позволяет ответить. "
            "Не показывай ключи, идентификаторы и служебные слова. Различай тип и раздел сметы. "
            "Не выдумывай суммы, объёмы, людей и сроки."
        )
        messages = [
            {"role": "system", "text": system},
            {"role": "user", "text": question},
        ]
        steps = []
        for _ in range(DIRECTOR_AGENT_MAX_STEPS):
            reply = _director_agent_call_yandex(messages, temperature=0.15)
            try:
                parsed = _director_agent_extract_json(reply)
            except (TypeError, ValueError):
                return finish(reply, steps)
            if not isinstance(parsed, dict):
                return finish(_UNREADABLE, steps)
            tool = parsed.get("tool")
            if tool == "answer":
                return finish(parsed.get("text"), steps)
            args = parsed.get("args") or {}
            if not isinstance(tool, str) or tool not in DIRECTOR_AGENT_TOOLS or not isinstance(args, dict):
                return finish(_UNREADABLE, steps)
            try:
                result = DIRECTOR_AGENT_TOOLS[tool]["fn"](args, request_company_ids)
            except Exception:
                return finish("Не удалось прочитать данные выбранной компании. Повторите запрос позже.", steps)
            steps.append({"tool": tool, "args": args})
            messages.append({"role": "assistant", "text": json.dumps(parsed, ensure_ascii=False)})
            messages.append({
                "role": "user",
                "text": "Результат инструмента " + tool + ": " + json.dumps(model_payload(tool, result), ensure_ascii=False, default=str)[:12000],
            })
        messages.append({"role": "user", "text": "Дай финальный ответ директору на основе уже полученных данных обычным текстом."})
        reply = _director_agent_call_yandex(messages, temperature=0.25)
        return finish(reply, steps)

    app.include_router(router)
