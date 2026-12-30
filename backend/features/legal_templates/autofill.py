"""Fill template placeholders from company, project and counterparty cards."""

from datetime import date, datetime
from decimal import Decimal, InvalidOperation
import re

from ..personal_data.crypto import is_encrypted
from ..personal_data.masking import is_masked_placeholder


_ISO_DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
_POSTAL_RE = re.compile(r"^\d{6}$")
_REGION_RE = re.compile(
    r"(?:\bкрай\b|\bобласть\b|\bреспублика\b|\bавтономн\w*\s+округ\b|\bрайон\b)$",
    re.IGNORECASE,
)
_COUNTRY_RE = re.compile(r"^(?:россия|рф|российская федерация)$", re.IGNORECASE)
_CITY_MARK_RE = re.compile(
    r"^(?:г\.?|город|с\.?|село|пгт\.?|пос\.?|п\.|д\.?|деревня|ст-ца|станица|рп\.?)\s+",
    re.IGNORECASE,
)


def format_ru_date(value):
    if value is None or value == "":
        return ""
    if isinstance(value, datetime):
        return value.strftime("%d.%m.%Y")
    if isinstance(value, date):
        return value.strftime("%d.%m.%Y")
    text = str(value).strip()
    match = _ISO_DATE_RE.fullmatch(text)
    if match:
        year, month, day = match.groups()
        try:
            return date(int(year), int(month), int(day)).strftime("%d.%m.%Y")
        except ValueError:
            return text
    return text


def _text(value):
    if value is None:
        return ""
    if isinstance(value, (datetime, date)):
        return value.strftime("%d.%m.%Y")
    text = str(value).strip()
    if _ISO_DATE_RE.fullmatch(text):
        return format_ru_date(text)
    return text


def _money(value):
    if value in (None, ""):
        return ""
    try:
        number = Decimal(str(value).replace(" ", "").replace(",", "."))
    except (InvalidOperation, ValueError):
        return _text(value)
    quantized = number.quantize(Decimal("0.01"))
    whole, frac = f"{quantized:.2f}".split(".")
    grouped = f"{int(whole):,}".replace(",", " ")
    return grouped + "," + frac


def company_values(row):
    source = row or {}
    full_name = _text(source.get("full_name") or source.get("fullName"))
    short_name = _text(source.get("short_name") or source.get("shortName")) or full_name
    legal = _text(source.get("legal_address") or source.get("legalAddress"))
    actual = _text(source.get("actual_address") or source.get("actualAddress")) or legal
    kpp = _text(source.get("kpp"))
    return {
        "company_full_name": full_name,
        "company_short_name": short_name,
        "company_inn": _text(source.get("inn")),
        "company_kpp": kpp,
        "company_ogrn": _text(source.get("ogrn")),
        "company_legal_address": legal,
        "company_postal_address": actual,
        "company_bank_name": _text(source.get("bank_name") or source.get("bankName")),
        "company_bik": _text(source.get("bik")),
        "company_rs": _text(source.get("rs")),
        "company_ks": _text(source.get("ks")),
        "company_signer_position": _text(source.get("director_position") or source.get("directorPosition")),
        "company_signer_fio": _text(source.get("director_name") or source.get("directorName")),
        "company_signer_basis": _text(source.get("basis")) or "Устава",
        "company_phone": _text(source.get("phone")),
        "company_email": _text(source.get("email")),
        "doc_city": _city_from_address(legal or actual),
        "doc_date": date.today().strftime("%d.%m.%Y"),
        "party1_role": "Подрядчик",
    }


def project_values(row):
    source = row or {}
    budget = source.get("budget")
    deadline = source.get("deadline")
    return {
        "object_name": _text(source.get("name")),
        "object_address": _text(source.get("address")),
        "total_price": _money(budget) if budget not in (None, "") else "",
        "work_end_date": format_ru_date(deadline),
        "contract_end_date": format_ru_date(deadline),
        "work_description": _text(source.get("name")),
    }


def client_values(row):
    source = row or {}
    name = _text(source.get("name"))
    return {
        "counterparty_full_name": name,
        "counterparty_short_name": name,
        "counterparty_name": name,
        "counterparty_inn": _text(source.get("inn")),
        "counterparty_kpp": _text(source.get("kpp")),
        "counterparty_ogrn": _text(source.get("ogrn")),
        "counterparty_legal_address": _text(source.get("legal_address") or source.get("legalAddress")),
        "counterparty_postal_address": _text(source.get("actual_address") or source.get("actualAddress"))
        or _text(source.get("legal_address") or source.get("legalAddress")),
        "counterparty_bank_name": _text(source.get("bank_name") or source.get("bankName")),
        "counterparty_bik": _text(source.get("bik")),
        "counterparty_rs": _text(source.get("rs")),
        "counterparty_ks": _text(source.get("ks")),
        "counterparty_signer_position": _text(source.get("director_position") or source.get("directorPosition")),
        "counterparty_signer_fio": _text(source.get("director_name") or source.get("directorName")),
        "counterparty_signer_basis": _text(source.get("basis")),
        "counterparty_phone": _text(source.get("phone")),
        "counterparty_email": _text(source.get("email")),
        "party2_role": "Заказчик",
        "person_fio": name,
        "person_phone": _text(source.get("phone")),
        "person_email": _text(source.get("email")),
        "person_inn": _text(source.get("inn")),
        "person_reg_address": _text(source.get("legal_address") or source.get("legalAddress")),
    }


def supplier_values(row):
    source = row or {}
    name = _text(source.get("name"))
    values = client_values({
        "name": name,
        "inn": source.get("inn"),
        "kpp": source.get("kpp"),
        "ogrn": source.get("ogrn"),
        "legal_address": source.get("legal_address"),
        "actual_address": source.get("actual_address"),
        "bank_name": source.get("bank"),
        "bik": source.get("bik"),
        "rs": source.get("account"),
        "ks": source.get("kor_account"),
        "director_name": source.get("director_name"),
        "director_position": source.get("director_position"),
        "phone": source.get("phone"),
        "email": source.get("email"),
    })
    values["party2_role"] = "Поставщик"
    return values


def person_values(row, *, subcontract=False):
    source = row or {}
    name = _text(source.get("full_name") or source.get("fullName") or source.get("name"))
    # Never render protected storage values as contract text.
    def printable(value):
        return "" if is_encrypted(value) or is_masked_placeholder(value) else _text(value)

    values = {
        "person_fio": name,
        "person_inn": printable(source.get("inn")),
        "person_phone": _text(source.get("phone")),
        "person_bank_name": _text(source.get("bank_name") or source.get("bankName")),
        "person_bik": _text(source.get("bank_bik") or source.get("bankBik")),
        "person_rs": printable(source.get("bank_account") or source.get("bankAccount")),
        "person_ks": _text(source.get("bank_corr") or source.get("bankCorr")),
        "counterparty_name": name,
        "counterparty_signer_fio": name,
        "counterparty_inn": printable(source.get("inn")),
        "counterparty_phone": _text(source.get("phone")),
        "party2_role": "Исполнитель",
    }
    if subcontract:
        values.update({
            "counterparty_full_name": name,
            "counterparty_short_name": name,
            "counterparty_kpp": _text(source.get("kpp")),
            "counterparty_ogrn": _text(source.get("ogrn") or source.get("ogrnip")),
            "counterparty_legal_address": _text(source.get("legal_address")),
            "counterparty_signer_fio": _text(source.get("signatory_name")),
            "counterparty_signer_position": _text(source.get("signatory_position")),
            "counterparty_signer_basis": _text(source.get("signatory_basis")),
            "counterparty_bank_name": values["person_bank_name"],
            "counterparty_bik": values["person_bik"],
            "counterparty_rs": values["person_rs"],
            "counterparty_ks": values["person_ks"],
            "party2_role": "Субподрядчик",
        })
    return values


def estimate_rows(sections):
    works = []
    schedule = []
    total = Decimal("0")
    number = 1
    for section in sections or []:
        if not isinstance(section, dict):
            continue
        section_name = _text(section.get("name") or section.get("title"))
        section_total = Decimal("0")
        start = None
        for item in section.get("items") or []:
            if not isinstance(item, dict):
                continue
            name = _text(item.get("name") or item.get("description"))
            if not name:
                continue
            quantity = _decimal(item.get("quantity") or item.get("volume") or 0)
            price = _decimal(
                item.get("price")
                or item.get("priceWork")
                or item.get("customerPrice")
                or item.get("priceCustomer")
                or 0
            )
            amount = (quantity * price).quantize(Decimal("0.01"))
            works.append({
                "row_number": str(number),
                "row_name": name,
                "row_unit": _text(item.get("unit") or item.get("unitName")),
                "row_quantity": _text(quantity),
                "row_price": _money(price),
                "row_amount": _money(amount),
                "row_materials_by": _text(item.get("materialsBy") or item.get("materials_by")),
                "row_reason": "",
            })
            number += 1
            section_total += amount
            total += amount
        if section_name:
            schedule.append({
                "stage_number": str(len(schedule) + 1),
                "stage_name": section_name,
                "stage_start_date": _text(start),
                "stage_end_date": "",
                "stage_amount": _money(section_total),
                "stage_result": "Акт сдачи-приёмки",
            })
    return works, schedule, _money(total) if works else ""


def merge_values(*parts):
    merged = {}
    for part in parts:
        for key, value in (part or {}).items():
            if _text(value) and not _text(merged.get(key)):
                merged[key] = value
            elif key not in merged:
                merged[key] = value
    return merged


def _decimal(value):
    try:
        return Decimal(str(value).replace(" ", "").replace(",", ".") or "0")
    except (InvalidOperation, ValueError):
        return Decimal("0")


def _city_from_address(address):
    text = str(address or "").strip()
    if not text:
        return ""
    marked = re.search(
        r"(?:^|,\s*)((?:г\.?|город|с\.|село|пгт\.?|пос\.|п\.|д\.|деревня|ст-ца|станица)\s*[^,]+)",
        text,
        re.IGNORECASE,
    )
    if marked:
        locality = marked.group(1).strip()
        if re.match(r"^(?:г\.?|город)\s+", locality, re.IGNORECASE):
            return re.sub(r"^(?:г\.?|город)\s+", "", locality, flags=re.IGNORECASE).strip()
        return locality
    for part in (item.strip() for item in text.split(",")):
        if not part or _POSTAL_RE.fullmatch(part) or _COUNTRY_RE.fullmatch(part):
            continue
        if _REGION_RE.search(part) and not _CITY_MARK_RE.match(part):
            continue
        cleaned = re.sub(r"^(?:г\.?|город)\s+", "", part, flags=re.IGNORECASE).strip()
        if cleaned and not _POSTAL_RE.fullmatch(cleaned):
            return cleaned
    return ""
