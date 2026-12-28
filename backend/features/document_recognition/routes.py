import json
import re

from typing import Optional

import psycopg2.extras
from fastapi import Depends, Header, HTTPException

try:
    from backend.features.model_gateway.contract import (
        MODEL_GATEWAY_PROVIDER_FAILED,
        ModelGatewayError,
        build_model_request,
    )
    from backend.features.model_gateway.yandex_adapter import (
        build_yandex_model_adapter,
    )
except ModuleNotFoundError:
    from features.model_gateway.contract import (
        MODEL_GATEWAY_PROVIDER_FAILED,
        ModelGatewayError,
        build_model_request,
    )
    from features.model_gateway.yandex_adapter import build_yandex_model_adapter

try:
    from backend.features.personal_data.masking import mask_personal_text
except ModuleNotFoundError:
    from features.personal_data.masking import mask_personal_text

try:
    from backend.features.document_recognition.file_text import (
        extract_bytes_text,
        load_legacy_upload_bytes,
        load_tenant_file_bytes,
        local_upload_path,
        needs_ocr,
        ocr_file_bytes,
        tenant_file_id,
    )
    from backend.features.document_recognition.requisites import (
        counterparty_name_source,
        without_delivery_recipient,
        find_supplier_heading,
        find_buyer_heading,
        before_buyer_heading,
        extract_document_date,
        normalize_authority_basis,
        normalize_document_date,
        parse_requisites,
        requisites_to_form,
        short_company_name,
    )
    from backend.features.platform_admin.company_ai import company_ai_is_enabled
except ModuleNotFoundError:
    from features.document_recognition.file_text import (
        extract_bytes_text,
        load_legacy_upload_bytes,
        load_tenant_file_bytes,
        local_upload_path,
        needs_ocr,
        ocr_file_bytes,
        tenant_file_id,
    )
    from features.document_recognition.requisites import (
        counterparty_name_source,
        without_delivery_recipient,
        find_supplier_heading,
        find_buyer_heading,
        before_buyer_heading,
        extract_document_date,
        normalize_authority_basis,
        normalize_document_date,
        parse_requisites,
        requisites_to_form,
        short_company_name,
    )
    from features.platform_admin.company_ai import company_ai_is_enabled


FIELD_KEYS = (
    "docType",
    "documentTitle",
    "number",
    "docDate",
    "counterpartyName",
    "legalForm",
    "inn",
    "kpp",
    "ogrn",
    "legalAddress",
    "postalAddress",
    "phone",
    "email",
    "passportData",
    "bank",
    "bik",
    "bankAccount",
    "corrAccount",
    "signerName",
    "signerPosition",
    "signerBasis",
    "amount",
    "contractSubject",
    "workType",
    "projectName",
    "notes",
)

_DOCUMENT_RECOGNITION_INSTRUCTIONS = (
    "Ты извлекаешь данные из строительных договоров, приложений, реквизитов и счетов. "
    "Верни только JSON без markdown. Не выдумывай значения: если поля нет в тексте, оставь пустую строку. "
    "docDate верни в ISO YYYY-MM-DD, amount только числом строкой, contractSubject - краткий предмет договора. "
    "Для CRM поставщиков и исполнителей особенно важны ИНН организации, КПП, ОГРН, банк, БИК, подписант, основание подписи, телефон и email. "
    "Не восстанавливай паспорт, личный ИНН, расчётный счёт и СНИЛС: в тексте они уже скрыты."
)

MODEL_FIELD_KEYS = tuple(key for key in FIELD_KEYS if key != "passportData")


def _text(value, limit=5000):
    return str(value or "").strip()[:limit]


def _digits(value):
    return re.sub(r"\D+", "", str(value or ""))


def _first_match(pattern, text, flags=re.IGNORECASE | re.MULTILINE, group=1):
    match = re.search(pattern, text or "", flags)
    if not match:
        return ""
    return _text(match.group(group), 500)


def _normalize_date(value):
    return normalize_document_date(value)


def _normalize_money(value):
    raw = _text(value, 80)
    if not raw:
        return ""
    raw = raw.replace("\xa0", " ")
    match = re.search(r"(\d[\d\s]*(?:[,.]\d{1,2})?)", raw)
    if not match:
        return ""
    return match.group(1).replace(" ", "").replace(",", ".")


def _compact_note(value, limit=900):
    raw = re.sub(r"\s+", " ", _text(value, limit * 2)).strip(" :-;,.")
    return raw[:limit]


def _detect_doc_type(text):
    low = (text or "").lower()
    if "дополнитель" in low and "соглаш" in low:
        return "Доп.соглашение"
    if "приложение" in low:
        return "Приложение"
    if "договор" in low or "контракт" in low:
        return "Договор"
    if "акт кс-2" in low:
        return "Акт КС-2"
    if "акт кс-3" in low:
        return "Акт КС-3"
    if "акт" in low:
        return "Акт"
    if "счет" in low or "счёт" in low:
        return "Счёт"
    if "паспорт" in low:
        return "Паспортные данные"
    if "реквизит" in low:
        return "Реквизиты"
    return "Другое"


def _detect_legal_form(fields):
    if fields.get("kpp"):
        return "Юрлицо"
    inn = _digits(fields.get("inn"))
    if len(inn) == 12 and fields.get("ogrn"):
        return "ИП"
    if fields.get("passportData"):
        return "Физлицо"
    return ""


def _extract_contract_subject(text):
    raw = text or ""
    match = re.search(
        r"(?:предмет\s+договора|предмет\s+контракта)\s*[:\n\r-]*([\s\S]{20,900}?)(?:\n\s*\d+\.|\n\s*[А-ЯЁA-Z][^\n]{0,80}[:\n]|права\s+и\s+обязанности|стоимость|срок|расчет|ответственность)",
        raw,
        re.IGNORECASE,
    )
    if match:
        return _compact_note(match.group(1), 700)
    match = re.search(r"((?:исполнитель|подрядчик|поставщик)[^\n]{0,160}(?:обязуется|выполняет|поставляет|оказывает)[^\n]{20,500})", raw, re.IGNORECASE)
    return _compact_note(match.group(1), 700) if match else ""


def _extract_counterparty(text):
    patterns = [
        r"(?:исполнитель|подрядчик|поставщик|продавец|контрагент)[ \t]*[:–\-][ \t]*([^\n]{3,180})",
        r"(?:заказчик|покупатель)[ \t]*[:\-][ \t]*([^\n]{3,180})",
        r"((?:ООО|АО|ПАО|ЗАО)\s+[\"«][^\"»\n]{2,140}[\"»])",
        r"((?:ООО|АО|ПАО|ЗАО|ИП)\s+[А-ЯЁA-Z][^,\n;]{2,160})",
    ]
    for pattern in patterns:
        value = _first_match(pattern, text)
        value = re.sub(r"\s+(?:ИНН|КПП|ОГРН|адрес).*$", "", value, flags=re.IGNORECASE).strip(" ,;")
        if value:
            return value[:180]
    return ""


def _heuristic_extract(text):
    raw = text or ""
    compact = re.sub(r"\s+", " ", raw)
    fields = {key: "" for key in FIELD_KEYS}
    fields["docType"] = _detect_doc_type(raw)
    fields["documentTitle"] = _first_match(r"^\s*([^\n]{0,40}(?:договор|контракт|счет|счёт|акт|приложение|соглашение)[^\n]{0,120})", raw)
    fields["number"] = _first_match(r"(?:№\s*|N\s*|Nº\s*)([A-Za-zА-Яа-я0-9_./-]{1,50})", raw)
    fields["docDate"] = extract_document_date(raw)
    party_source = without_delivery_recipient(raw)
    party = party_source
    supplier = find_supplier_heading(party_source)
    if supplier:
        # Keep the supplier's name and requisites from the same party block.
        party = before_buyer_heading(party_source[supplier.start():])
        header = party_source[:supplier.start()]
        if not find_buyer_heading(header):
            payment = re.search(r"(?im)^[ \t]*(?:банк получателя|получатель|бик|р/с)\b", header)
            if payment:
                party += "\n" + header[payment.start():]
    requisites = parse_requisites(party)
    identity_source = counterparty_name_source(party_source)
    if supplier:
        # The full source retains unambiguous seller IDs before the heading.
        identity_requisites = parse_requisites(party_source)
        for key in ("counterpartyName", "counterpartyShortName", "inn", "kpp", "ogrn"):
            requisites[key] = identity_requisites[key]
    fields["counterpartyName"] = requisites.get("counterpartyName") or _extract_counterparty(identity_source)
    # An explicit abbreviation belongs to the same parsed party; never borrow
    # a short name from the other party when the header chose a different name.
    if fields["counterpartyName"] == requisites.get("counterpartyName") and requisites.get("counterpartyShortName"):
        fields["counterpartyShortName"] = requisites["counterpartyShortName"]
    fields["inn"] = requisites.get("inn") or _digits(_first_match(r"\bИНН\b[^\d]{0,20}(\d{10,12})", identity_source))[:12]
    fields["kpp"] = requisites.get("kpp") or _digits(_first_match(r"\bКПП\b[^\d]{0,20}(\d{9})", identity_source))[:9]
    fields["ogrn"] = requisites.get("ogrn") or _digits(_first_match(r"\bОГРН(?:ИП)?\b[^\d]{0,20}(\d{13,15})", identity_source))[:15]
    fields["bik"] = requisites.get("bik") or _digits(_first_match(r"\bБИК\b[^\d]{0,20}(\d{9})", party))[:9]
    fields["bankAccount"] = requisites.get("bankAccount") or _digits(_first_match(r"(?:р/с|расчетн(?:ый|ого|ом)?\s+счет|расч[её]тный\s+сч[её]т)[^\d]{0,30}(\d{20})", party))[:20]
    fields["corrAccount"] = requisites.get("corrAccount") or _digits(_first_match(r"(?:к/с|корр(?:еспондентский)?\.?\s+счет|корр\.?\s*сч[её]т)[^\d]{0,30}(\d{20})", party))[:20]
    fields["bank"] = requisites.get("bank") or _first_match(r"(?:банк|наименование банка)\s*[:\-]?\s*([^\n]{3,180})", party)
    fields["legalAddress"] = requisites.get("legalAddress") or _first_match(r"(?:юридический адрес|юр\.?\s*адрес|адрес регистрации|адрес)\s*[:\-]?\s*([^\n]{8,220})", party)
    fields["postalAddress"] = requisites.get("postalAddress") or ""
    fields["phone"] = requisites.get("phone") or ""
    fields["email"] = requisites.get("email") or ""
    fields["signerPosition"] = requisites.get("signerPosition") or ""
    passport = _first_match(r"(паспорт[^\n]{10,220})", party)
    if not passport:
        passport = _first_match(r"(\b\d{4}\s+\d{6}\b[^\n]{0,160})", party)
    fields["passportData"] = passport
    fields["signerName"] = requisites.get("signerName") or _first_match(r"(?:в лице|директор[а]?|генеральн(?:ый|ого)\s+директор[а]?)\s+([А-ЯЁ][А-ЯЁа-яё-]+(?:\s+[А-ЯЁ][А-ЯЁа-яё.-]+){1,3})", party)
    fields["signerBasis"] = normalize_authority_basis(
        requisites.get("signerBasis")
        or _first_match(r"действующ\w*\s+на\s+основании\s+([^,\n;.]{3,120})", party)
    )
    fields["amount"] = _normalize_money(_first_match(r"(?:сумма|стоимость|цена|итого|всего\s+к\s+оплате)[^\d]{0,60}(\d[\d\s]*(?:[,.]\d{1,2})?)\s*(?:руб|₽)?", compact))
    fields["contractSubject"] = _extract_contract_subject(raw)
    if fields["contractSubject"]:
        fields["workType"] = fields["contractSubject"][:180]
    fields["legalForm"] = _detect_legal_form(fields)
    fields["notes"] = ""
    return fields


def _extract_json_object(text):
    raw = _text(text, 20000)
    if not raw:
        return {}
    raw = re.sub(r"^```(?:json)?|```$", "", raw.strip(), flags=re.IGNORECASE | re.MULTILINE).strip()
    start = raw.find("{")
    end = raw.rfind("}")
    candidates = [raw]
    if start >= 0 and end > start:
        candidates.insert(0, raw[start:end + 1])
    for candidate in candidates:
        try:
            data = json.loads(candidate)
            return data if isinstance(data, dict) else {}
        except Exception:
            continue
    return {}


def _merge_fields(ai_fields, fallback_fields):
    merged = dict(fallback_fields)
    if isinstance(ai_fields, dict):
        for key in FIELD_KEYS:
            value = ai_fields.get(key)
            if value not in (None, ""):
                merged[key] = _text(value, 5000)
        if isinstance(ai_fields.get("warnings"), list):
            merged["_aiWarnings"] = [_text(x, 300) for x in ai_fields.get("warnings") if _text(x, 300)]
    # If the model supplied the corresponding abbreviation, retain the
    # full name from the card. Do not mix different parties across sources.
    def name_key(value):
        return " ".join(_text(value).casefold().split())

    fallback_name = fallback_fields.get("counterpartyName") or ""
    explicit_short = fallback_fields.get("counterpartyShortName")
    fallback_short = explicit_short or short_company_name(fallback_name)
    if fallback_name and fallback_short and name_key(merged.get("counterpartyName")) == name_key(fallback_short):
        merged["counterpartyName"] = fallback_name
    if merged.get("counterpartyShortName") and name_key(merged.get("counterpartyName")) != name_key(fallback_name):
        merged.pop("counterpartyShortName", None)
    merged["docDate"] = _normalize_date(merged.get("docDate"))
    merged["signerBasis"] = normalize_authority_basis(merged.get("signerBasis"))
    merged["amount"] = _normalize_money(merged.get("amount")) or _text(merged.get("amount"), 80)
    for key in ("inn", "kpp", "ogrn", "bik", "bankAccount", "corrAccount"):
        value = _digits(merged.get(key))
        if value:
            merged[key] = value
    if not merged.get("legalForm"):
        merged["legalForm"] = _detect_legal_form(merged)
    return merged


def _local_upload_path(file_url, upload_dir):
    return local_upload_path(file_url, upload_dir)


def _extract_file_text(file_url, upload_dir):
    content, filename, content_type, warning = load_legacy_upload_bytes(file_url, upload_dir)
    if warning:
        return "", warning
    if not content:
        return "", ""
    return extract_bytes_text(content, filename, content_type)


def _append_note(existing, line):
    current = _text(existing, 4000)
    addition = _text(line, 1200)
    if not addition:
        return current
    if addition in current:
        return current
    return (current + "\n" + addition).strip() if current else addition


def _build_lead_patch(fields, current_fields):
    current_fields = current_fields if isinstance(current_fields, dict) else {}
    patch = {}
    key_map = {
        "legalForm": "legalForm",
        "passportData": "passportData",
        "inn": "inn",
        "kpp": "kpp",
        "ogrn": "ogrn",
        "legalAddress": "legalAddress",
        "phone": "phone",
        "email": "email",
        "bank": "bank",
        "bik": "bik",
        "bankAccount": "bankAccount",
        "corrAccount": "corrAccount",
        "signerName": "signerName",
        "signerPosition": "signerPosition",
        "signerBasis": "signerBasis",
        "workType": "workType",
        "contractSubject": "contractSubject",
    }
    for src, dst in key_map.items():
        if fields.get(src):
            patch[dst] = fields.get(src)
    if fields.get("counterpartyName") and not _text(current_fields.get("name")):
        patch["name"] = fields["counterpartyName"]
    if fields.get("amount") and not _text(current_fields.get("budget")):
        patch["budget"] = fields["amount"]
    note_bits = []
    if fields.get("docType"):
        note_bits.append("тип: " + fields["docType"])
    if fields.get("number"):
        note_bits.append("номер: " + fields["number"])
    if fields.get("docDate"):
        note_bits.append("дата: " + fields["docDate"])
    if fields.get("contractSubject"):
        note_bits.append("предмет договора: " + fields["contractSubject"])
    if note_bits:
        patch["notes"] = _append_note(current_fields.get("notes"), "Распознано из документа: " + "; ".join(note_bits))
    patch["documentStatus"] = "На проверке"
    patch["reviewStatus"] = "Нужна проверка"
    return {k: v for k, v in patch.items() if v not in (None, "")}


def _build_project_document(fields, file_url, current_fields):
    current_fields = current_fields if isinstance(current_fields, dict) else {}
    notes = current_fields.get("notes") or ""
    if fields.get("contractSubject"):
        notes = _append_note(notes, "Предмет договора: " + fields["contractSubject"])
    if fields.get("notes"):
        notes = _append_note(notes, fields["notes"])
    counterparty = current_fields.get("counterparty")
    customer_contract = current_fields.get("side") == "customer" and fields.get("docType") in (
        "Договор", "Доп.соглашение", "Приложение", "Акт КС-2", "Акт КС-3", "Акт",
    )
    if current_fields.get("counterpartyDefault") is True and not customer_contract:
        counterparty = fields.get("counterpartyName") or counterparty
    patch = {
        "docType": current_fields.get("docType") or fields.get("docType") or "Другое",
        "number": current_fields.get("number") or fields.get("number") or "",
        "docDate": current_fields.get("docDate") or fields.get("docDate") or "",
        "counterparty": counterparty or fields.get("counterpartyName") or "",
        "amount": current_fields.get("amount") or fields.get("amount") or "",
        "notes": notes,
    }
    if file_url and not current_fields.get("scanUrl"):
        patch["scanUrl"] = file_url
        patch["signStatus"] = current_fields.get("signStatus") or "На подписи"
    return {k: v for k, v in patch.items() if v not in (None, "")}


def _build_crm_document(fields, file_url):
    title = fields.get("documentTitle") or "Распознанный документ"
    if fields.get("counterpartyName"):
        title = (fields.get("docType") or "Документ") + " - " + fields["counterpartyName"]
    notes = fields.get("notes") or ""
    if fields.get("contractSubject"):
        notes = _append_note(notes, "Предмет договора: " + fields["contractSubject"])
    return {
        "docType": fields.get("docType") or "Прочее",
        "title": title[:255],
        "fileUrl": file_url or "",
        "status": "На проверке",
        "number": fields.get("number") or "",
        "docDate": fields.get("docDate") or "",
        "notes": notes,
    }


def _document_recognition_prompt(
    text,
    context,
    entity_type,
    project_name,
    current_fields,
):
    return {
        "context": context,
        "entityType": entity_type,
        "projectName": project_name,
        "currentFields": current_fields if isinstance(current_fields, dict) else {},
        "documentText": mask_personal_text(text)[:24000],
        "requiredJsonKeys": list(MODEL_FIELD_KEYS) + ["confidence", "warnings"],
    }


def _ai_extract(
    text,
    context,
    entity_type,
    project_name,
    current_fields,
    api_key,
    folder_id,
):
    if not (api_key and folder_id and text):
        return {}, ""
    try:
        prompt = _document_recognition_prompt(
            text,
            context,
            entity_type,
            project_name,
            current_fields,
        )
        request = build_model_request(
            capability="document_recognition",
            instructions=_DOCUMENT_RECOGNITION_INSTRUCTIONS,
            input_text=json.dumps(prompt, ensure_ascii=False),
            temperature=0.1,
            max_output_tokens=2500,
            deadline_seconds=120,
        )
        gateway = build_yandex_model_adapter(
            api_key=api_key,
            folder_id=folder_id,
        )
        response = gateway.generate(request)
        return _extract_json_object(response.output_text), ""
    except ModelGatewayError as error:
        return {}, "AI-распознавание недоступно: " + error.code
    except Exception:
        return {}, "AI-распознавание недоступно: " + MODEL_GATEWAY_PROVIDER_FAILED


def _company_ai_allowed(cursor, company_id):
    if not cursor or not company_id:
        return True
    try:
        return bool(company_ai_is_enabled(cursor, company_id))
    except Exception as error:
        text = str(error or "").lower()
        if "platform_company_features" in text and "does not exist" in text:
            return True
        return False


def register_document_recognition_module(app, deps):
    require_roles = deps["require_roles"]
    access_roles = tuple(dict.fromkeys(deps.get("access_roles") or ()))
    yandex_api_key = deps.get("yandex_api_key") or ""
    yandex_folder_id = deps.get("yandex_folder_id") or ""
    upload_dir = deps.get("upload_dir") or "uploads"
    log_audit = deps.get("log_audit")
    get_db = deps.get("get_db")
    resolve_work_company_context = deps.get("resolve_work_company_context")
    open_local_file = deps.get("open_local_file")
    open_s3_object = deps.get("open_s3_object")
    s3_enabled = deps.get("s3_enabled")
    document_access = require_roles(*access_roles)
    parse_roles = (
        "директор", "зам_директора", "бухгалтер", "главный_инженер",
        "сметчик", "прораб", "менеджер_crm",
    )
    parse_access = require_roles(*parse_roles) if parse_roles else document_access

    def company_scope(current_user, header_id, header_mode):
        if not callable(get_db) or not callable(resolve_work_company_context):
            company_id = current_user.get("companyId") or current_user.get("company_id")
            return None, None, int(company_id) if company_id else None
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            context = resolve_work_company_context(
                cur, current_user, None, "read",
                x_company_id=header_id, x_company_mode=header_mode,
            )
            company_id = context.get("companyId") if isinstance(context, dict) else None
            return conn, cur, int(company_id) if company_id else None
        except Exception:
            cur.close()
            conn.close()
            raise

    def extract_uploaded_text(file_url, company_id, cursor, ai_allowed):
        warnings = []
        content = None
        filename = ""
        content_type = ""
        if tenant_file_id(file_url):
            content, filename, content_type, warning = load_tenant_file_bytes(
                file_url,
                company_id=company_id,
                cursor=cursor,
                open_local_file=open_local_file,
                open_s3_object=open_s3_object,
                s3_enabled=s3_enabled,
            )
            if warning:
                warnings.append(warning)
        elif file_url:
            content, filename, content_type, warning = load_legacy_upload_bytes(file_url, upload_dir)
            if warning:
                warnings.append(warning)
        if not content:
            return "", warnings
        file_text, file_warning = extract_bytes_text(content, filename, content_type)
        if file_warning:
            warnings.append(file_warning)
        if needs_ocr(filename, content_type, file_text):
            if not ai_allowed:
                warnings.append("ИИ выключен для компании: OCR скана недоступен, вставьте текст карточки вручную.")
            elif yandex_api_key and yandex_folder_id:
                ocr_text, ocr_warning = ocr_file_bytes(
                    content, filename or "card", content_type, yandex_api_key, yandex_folder_id,
                )
                if ocr_warning:
                    warnings.append(ocr_warning)
                if ocr_text:
                    file_text = ocr_text
            else:
                warnings.append("OCR недоступен: не заданы ключи распознавания.")
        return file_text, warnings

    def recognize_payload(data, current_user, header_id, header_mode, *, require_company=False):
        data = data or {}
        context = _text(data.get("context"), 80) or "general"
        entity_type = _text(data.get("entityType"), 80)
        project_name = _text(data.get("projectName"), 255)
        file_url = _text(data.get("fileUrl"), 1000)
        current_fields = data.get("currentFields") if isinstance(data.get("currentFields"), dict) else {}
        warnings = []
        conn = cur = None
        company_id = None
        try:
            if file_url.startswith("/tenant-files/") or require_company or callable(resolve_work_company_context):
                conn, cur, company_id = company_scope(current_user, header_id, header_mode)
                if require_company and not company_id:
                    raise HTTPException(409, "Выберите компанию для распознавания карточки")
            ai_allowed = _company_ai_allowed(cur, company_id) if cur is not None else True
            pasted_text = _text(data.get("text"), 32000)
            file_text, file_warnings = extract_uploaded_text(file_url, company_id, cur, ai_allowed)
            warnings.extend(file_warnings)
            source_text = "\n\n".join(part for part in (pasted_text, file_text) if part).strip()

            if not source_text and file_url and not warnings:
                warnings.append("Файл прикреплен, но текст не извлечен. Для точного заполнения добавьте OCR/текст документа.")
            if not source_text:
                fields = {key: "" for key in FIELD_KEYS}
                fields["docType"] = "Другое"
                source = "empty"
            else:
                heuristic = _heuristic_extract(source_text)
                ai_data, ai_warning = ({}, "")
                if ai_allowed:
                    ai_data, ai_warning = _ai_extract(
                        source_text,
                        context,
                        entity_type,
                        project_name,
                        current_fields,
                        yandex_api_key,
                        yandex_folder_id,
                    )
                elif yandex_api_key:
                    warnings.append("ИИ выключен для компании: реквизиты заполнены по тексту документа.")
                if ai_warning:
                    warnings.append(ai_warning)
                fields = _merge_fields(ai_data, heuristic)
                fields["passportData"] = heuristic.get("passportData") or ""
                fields["inn"] = heuristic.get("inn") or fields.get("inn") or ""
                fields["bankAccount"] = heuristic.get("bankAccount") or fields.get("bankAccount") or ""
                source = "ai" if ai_data else "heuristic"
            return {
                "context": context,
                "entity_type": entity_type,
                "project_name": project_name,
                "file_url": file_url,
                "current_fields": current_fields,
                "fields": fields,
                "source": source,
                "warnings": warnings,
            }
        finally:
            if cur is not None:
                cur.close()
            if conn is not None:
                conn.close()

    @app.post("/document-recognition/analyze")
    def analyze_document(
        data: dict,
        current_user: dict = Depends(document_access),
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
    ):
        recognized = recognize_payload(data, current_user, x_company_id, x_company_mode)
        fields = recognized["fields"]
        warnings = recognized["warnings"]
        file_url = recognized["file_url"]
        current_fields = recognized["current_fields"]
        context = recognized["context"]
        entity_type = recognized["entity_type"]
        project_name = recognized["project_name"]
        source = recognized["source"]

        warnings.extend(fields.pop("_aiWarnings", []) or [])
        lead_patch = _build_lead_patch(fields, current_fields)
        project_document = _build_project_document(fields, file_url, current_fields)
        crm_document = _build_crm_document(fields, file_url)

        if log_audit:
            try:
                log_audit(
                    current_user.get("name", ""),
                    current_user.get("role", ""),
                    "analyze",
                    "document_recognition",
                    None,
                    "Распознан документ: " + (fields.get("docType") or "Другое"),
                    project_name or entity_type or context,
                )
            except Exception:
                pass

        return {
            "ok": True,
            "source": source,
            "context": context,
            "entityType": entity_type,
            "fileUrl": file_url,
            "extracted": fields,
            "suggestedLeadPatch": lead_patch,
            "suggestedProjectDocument": project_document,
            "suggestedCrmDocument": crm_document,
            "warnings": list(dict.fromkeys([w for w in warnings if w])),
        }

    @app.post("/company-requisites/parse")
    def parse_company_card(
        data: dict,
        current_user: dict = Depends(parse_access),
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
    ):
        recognized = recognize_payload(
            data, current_user, x_company_id, x_company_mode, require_company=True,
        )
        fields = recognized["fields"]
        warnings = recognized["warnings"]
        warnings.extend(fields.pop("_aiWarnings", []) or [])
        form = requisites_to_form(fields)
        if log_audit:
            try:
                log_audit(
                    current_user.get("name", ""),
                    current_user.get("role", ""),
                    "parse",
                    "company_card",
                    None,
                    "Распознана карточка предприятия",
                    form.get("name") or "",
                )
            except Exception:
                pass
        return {
            "ok": True,
            "source": recognized["source"],
            "extracted": fields,
            "form": form,
            "warnings": list(dict.fromkeys([w for w in warnings if w])),
        }
