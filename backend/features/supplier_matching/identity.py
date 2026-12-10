"""Supplier name, requisite and identity helpers moved verbatim from backend/main.py.

main.py re-exports these names so existing callers keep working.
"""

import re

try:
    from backend.features.material_matching.names import _norm_key_text
except ModuleNotFoundError:
    from features.material_matching.names import _norm_key_text


def _normalize_supplier_name_key(value: str) -> str:
    text = str(value or "").lower().replace("ё", "е")
    text = re.sub(r"(?:,|\s)\s*(инн|кпп|огрн|огрнип|тел\.?|телефон|р/с|расч[её]тн|адрес)\b.*$", " ", text)
    text = re.sub(r"\b(инн|кпп|огрн|огрнип)\s*[:№#-]?\s*\d+\b", " ", text)
    text = re.sub(r"\b(ооо|оао|ао|пао|зао|ип|индивидуальный предприниматель)\b", " ", text)
    return _norm_key_text(text)

def _supplier_digits(value) -> str:
    return re.sub(r"\D", "", str(value or ""))

def _supplier_payload_text(payload: dict, *keys: str) -> str:
    payload = payload or {}
    for key in keys:
        value = payload.get(key)
        if value is not None and str(value).strip():
            return str(value).strip()
    return ""

def _supplier_extract_requisites(payload: dict) -> dict:
    payload = payload or {}
    name = _supplier_payload_text(
        payload,
        "supplierName", "supplier_name", "supplier", "name", "companyName", "company_name",
        "seller", "shipper", "consignor", "sender",
    )
    raw_text = " ".join(str(v or "") for v in payload.values() if isinstance(v, (str, int, float)))
    inn = _supplier_digits(_supplier_payload_text(payload, "supplierInn", "supplier_inn", "inn"))
    kpp = _supplier_digits(_supplier_payload_text(payload, "supplierKpp", "supplier_kpp", "kpp"))
    ogrn = _supplier_digits(_supplier_payload_text(payload, "supplierOgrn", "supplier_ogrn", "ogrn", "ogrnip"))
    if not inn:
        match = re.search(r"\bинн\s*[:№#-]?\s*([0-9\s-]{10,20})", raw_text, re.IGNORECASE)
        if match:
            inn = _supplier_digits(match.group(1))
    if not kpp:
        match = re.search(r"\bкпп\s*[:№#-]?\s*([0-9\s-]{9,16})", raw_text, re.IGNORECASE)
        if match:
            kpp = _supplier_digits(match.group(1))
    if not ogrn:
        match = re.search(r"\bогрн(?:ип)?\s*[:№#-]?\s*([0-9\s-]{13,20})", raw_text, re.IGNORECASE)
        if match:
            ogrn = _supplier_digits(match.group(1))
    phone = _supplier_digits(_supplier_payload_text(payload, "supplierPhone", "supplier_phone", "phone", "tel", "telephone"))
    email = _supplier_payload_text(payload, "supplierEmail", "supplier_email", "email").lower()
    return {
        "name": name,
        "nameKey": _normalize_supplier_name_key(name),
        "inn": inn if len(inn) in (10, 12) else inn,
        "kpp": kpp if len(kpp) == 9 else kpp,
        "ogrn": ogrn if len(ogrn) in (13, 15) else ogrn,
        "phone": phone,
        "email": email if "@" in email else "",
    }

def _supplier_identity_keys(payload: dict) -> set:
    req = _supplier_extract_requisites(payload or {})
    keys = set()
    if req["inn"] and len(req["inn"]) >= 10:
        keys.add("inn:" + req["inn"])
    if req["ogrn"] and len(req["ogrn"]) >= 13:
        keys.add("ogrn:" + req["ogrn"])
    if req["email"]:
        keys.add("email:" + req["email"].lower())
    if req["phone"] and len(req["phone"]) >= 7:
        keys.add("phone:" + req["phone"])
    return keys
