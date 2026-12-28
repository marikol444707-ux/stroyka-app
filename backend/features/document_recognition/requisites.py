"""Parse company/counterparty requisites from extracted card text."""

from datetime import date
import re


REQUISITE_KEYS = (
    "counterpartyName",
    "counterpartyShortName",
    "inn",
    "kpp",
    "ogrn",
    "legalAddress",
    "postalAddress",
    "phone",
    "email",
    "bank",
    "bik",
    "bankAccount",
    "corrAccount",
    "signerName",
    "signerPosition",
    "signerBasis",
)

_LABELS = (
    ("counterpartyShortName", (
        r"(?:краткое|сокращ[её]нное)\s+(?:фирменное\s+)?наименование(?:\s+организации)?",
    )),
    ("counterpartyName", (
        r"полное\s+(?:фирменное\s+)?наименование(?:\s+организации)?",
        r"наименование(?:\s+организации)?",
        r"организация",
        r"название(?:\s+организации)?",
        r"контрагент",
    )),
    ("inn", (r"инн",)),
    ("kpp", (r"кпп",)),
    ("ogrn", (r"огрнип", r"огрн")),
    ("legalAddress", (
        r"юридический\s+адрес",
        r"юр\.?\s*адрес",
        r"адрес\s+регистрации",
    )),
    ("postalAddress", (
        r"почтовый\s+адрес",
        r"фактический\s+адрес",
        r"факт\.?\s*адрес",
    )),
    ("phone", (r"телефон", r"тел\.?", r"phone")),
    ("email", (r"e-?mail", r"эл\.?\s*почта", r"электронн\w*\s+почт\w*")),
    ("bank", (r"наименование\s+банка", r"банк(?:\s+получателя)?")),
    ("bik", (r"бик",)),
    ("bankAccount", (
        r"р/?с",
        r"расч[её]тн(?:ый|ого|ом)?\s+сч[её]т",
    )),
    ("corrAccount", (
        r"к/?с",
        r"корр(?:еспондентск(?:ий|ого|ом)?)?\.?\s+сч[её]т",
        r"корр\.?\s*сч[её]т",
    )),
    ("signerPosition", (
        r"должность(?:\s+подписанта|\s+руководителя)?",
        r"в\s+лице",
    )),
    ("signerName", (
        r"фио(?:\s+подписанта|\s+руководителя)?",
        r"руководитель",
        r"директор",
        r"подписант",
    )),
    ("signerBasis", (
        r"основание(?:\s+полномочий)?",
        r"действует\s+на\s+основании",
        r"действующ\w*\s+на\s+основании",
    )),
)

_LABEL_LINE_RE = re.compile(
    r"^\s*(?P<label>"
    + "|".join(pattern for _key, patterns in _LABELS for pattern in patterns)
    + r")\s*[:\-–]?\s*(?P<value>.*)$",
    re.IGNORECASE,
)

_BASIS_GENITIVE = {
    "устав": "Устава",
    "устава": "Устава",
    "уставом": "Устава",
    "доверенность": "Доверенности",
    "доверенности": "Доверенности",
    "приказ": "Приказа",
    "приказа": "Приказа",
    "положение": "Положения",
    "положения": "Положения",
    "свидетельство": "Свидетельства",
    "свидетельства": "Свидетельства",
    "запись в егрип": "записи в ЕГРИП",
    "записи в егрип": "записи в ЕГРИП",
    "лист записи егрип": "листа записи ЕГРИП",
    "листа записи егрип": "листа записи ЕГРИП",
}


def _text(value, limit=500):
    return str(value or "").strip()[:limit]


def _digits(value):
    return re.sub(r"\D+", "", str(value or ""))


def normalize_authority_basis(value):
    raw = _text(value, 160)
    if not raw:
        return ""
    cleaned = re.sub(r"\s+", " ", raw).strip(" .,;")
    key = cleaned.lower().replace("ё", "е")
    if key in _BASIS_GENITIVE:
        return _BASIS_GENITIVE[key]
    if key.startswith("устав"):
        return "Устава" if key in {"устав", "устава", "уставом"} else cleaned
    return cleaned


def _valid_calendar_date(year, month, day):
    try:
        date(int(year), int(month), int(day))
    except (TypeError, ValueError):
        return False
    year = int(year)
    return 1990 <= year <= 2100


def normalize_document_date(value):
    raw = _text(value, 40)
    if not raw:
        return ""
    match = re.search(r"(?<!\d)(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?!\d)", raw)
    if match:
        year, month, day = match.groups()
        if _valid_calendar_date(year, month, day):
            return f"{int(year):04d}-{int(month):02d}-{int(day):02d}"
        return ""
    match = re.search(r"(?<!\d)(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{2,4})(?!\d)", raw)
    if not match:
        return ""
    day, month, year = match.groups()
    if len(year) == 2:
        year = "20" + year
    if not _valid_calendar_date(year, month, day):
        return ""
    return f"{int(year):04d}-{int(month):02d}-{int(day):02d}"


def mask_identifier_numbers(text):
    """Hide INN/KPP/OGRN/BIK/account digit runs so they cannot be read as dates."""
    return re.sub(r"(?<!\d)\d{9,20}(?!\d)", " ", text or "")


def extract_document_date(text):
    masked = mask_identifier_numbers(text)
    labeled = re.search(
        r"(?:от|дата)\s+(\d{1,2}[.\-/]\d{1,2}[.\-/]\d{2,4}|\d{4}[-./]\d{1,2}[-./]\d{1,2})",
        masked,
        re.IGNORECASE,
    )
    if labeled:
        value = normalize_document_date(labeled.group(1))
        if value:
            return value
    loose = re.search(
        r"(?<!\d)(\d{1,2}[.\-/]\d{1,2}[.\-/]\d{2,4}|\d{4}[-./]\d{1,2}[-./]\d{1,2})(?!\d)",
        masked,
    )
    return normalize_document_date(loose.group(1)) if loose else ""


def _label_key(label):
    raw = re.sub(r"\s+", " ", str(label or "")).strip().lower().replace("ё", "е")
    for key, patterns in _LABELS:
        for pattern in patterns:
            if re.fullmatch(pattern, raw, re.IGNORECASE):
                return key
    return ""


def _clean_value(key, value):
    raw = _text(value, 300)
    if not raw:
        return ""
    if key in {"inn", "kpp", "ogrn", "bik", "bankAccount", "corrAccount"}:
        digits = _digits(raw)
        limits = {
            "inn": 12, "kpp": 9, "ogrn": 15, "bik": 9,
            "bankAccount": 20, "corrAccount": 20,
        }
        return digits[:limits[key]]
    if key == "email":
        match = re.search(r"[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}", raw, re.IGNORECASE)
        return match.group(0) if match else ""
    if key == "phone":
        match = re.search(r"(?:\+7|8|7)[\d\s\-()]{9,18}\d", raw)
        return re.sub(r"\s+", " ", match.group(0)).strip() if match else raw
    if key == "signerBasis":
        return normalize_authority_basis(raw)
    return raw.strip(" :;-")


def _apply_labeled_lines(text, fields):
    lines = [line.strip() for line in (text or "").splitlines()]
    pending = []
    values = []
    collecting_values = False
    for line in lines:
        if not line:
            continue
        match = _LABEL_LINE_RE.match(line)
        if match:
            key = _label_key(match.group("label"))
            value = (match.group("value") or "").strip()
            if key and value:
                if not fields.get(key):
                    fields[key] = _clean_value(key, value)
                collecting_values = False
                pending = []
                values = []
                continue
            if key and not value:
                if collecting_values and pending and values:
                    _assign_block(fields, pending, values)
                collecting_values = False
                pending.append(key)
                values = []
                continue
        if pending:
            collecting_values = True
            values.append(line)
            if len(values) >= len(pending):
                _assign_block(fields, pending, values)
                pending = []
                values = []
                collecting_values = False
    if pending and values:
        _assign_block(fields, pending, values)


def _assign_block(fields, labels, values):
    for key, value in zip(labels, values):
        if key and value and not fields.get(key):
            fields[key] = _clean_value(key, value)


_EXPANDED_LEGAL_NAME = (
    r"(?:общество\s+с\s+ограниченной\s+ответственностью|"
    r"(?:публичное\s+|открытое\s+|закрытое\s+)?акционерное\s+общество|"
    r"индивидуальный\s+предприниматель)"
)
_BANK_NAME_LINE = re.compile(
    r"^[ \t]*(?:наименование[ \t]+банка|банк(?:[ \t]+получателя)?)"
    r"(?=[ \t:–-]|$)[ \t]*[:–-]?[ \t]*(.*)$",
    re.IGNORECASE,
)
_DELIVERY_QUALIFIER = r"(?:груз(?:а|ов)|товар(?:а|ов)|поставки|доставки|материалов|продукции|работ|услуг)"
_DELIVERY_RECIPIENT_LINE = re.compile(
    r"^[ \t]*(?:грузополучатель|получатель[ \t]+"
    + _DELIVERY_QUALIFIER + r")(?=[ \t:–-]|$)",
    re.IGNORECASE | re.MULTILINE,
)
_REQUISITES_HEADING = r"(?:(?:банковские|плат[её]жные|расч[её]тные)[ \t]+)?реквизиты"
_PAYMENT_PARTY_GENITIVE = r"(?:поставщика|продавца|исполнителя|подрядчика|контрагента|получателя[ \t]+платежа)"
_PAYMENT_REQUISITES_LINE = re.compile(
    r"^[ \t]*(?:" + _REQUISITES_HEADING + r"[ \t]+" + _PAYMENT_PARTY_GENITIVE
    + r"|(?:банковские|плат[её]жные|расч[её]тные)[ \t]+реквизиты)[ \t]*(?:[:–-]|$)",
    re.IGNORECASE | re.MULTILINE,
)
_DELIVERY_REQUISITES_LINE = re.compile(
    r"^[ \t]*(?:банк|" + _REQUISITES_HEADING + r")[ \t]+"
    r"(?:грузополучателя|получателя[ \t]+" + _DELIVERY_QUALIFIER + r")(?=[ \t:–-]|$)",
    re.IGNORECASE | re.MULTILINE,
)
_RECIPIENT_LINE = re.compile(
    r"^[ \t]*получатель(?![ \t]+" + _DELIVERY_QUALIFIER + r"(?=[ \t:–-]|$))"
    r"(?:[ \t]+платежа)?(?:[ \t]*[:–-][ \t]*|[ \t]+(?=\S)|[ \t]*$)([^\n]*)",
    re.IGNORECASE | re.MULTILINE,
)
_LEGAL_PARTY_START = r"(?:ООО|АО|ПАО|ЗАО|ОАО|ИП|" + _EXPANDED_LEGAL_NAME + r")(?=[ \t]|$)"
_SUPPLIER_LINE = re.compile(
    r"^[ \t]*(?:поставщик|продавец|подрядчик|исполнитель|контрагент)"
    r"(?:[ \t]*[:–-]|[ \t]*$|[ \t]+(?=" + _LEGAL_PARTY_START + r"))",
    re.IGNORECASE | re.MULTILINE,
)
_BUYER_LINE = re.compile(
    r"^[ \t]*(?:покупатель|заказчик|плательщик)"
    r"(?:[ \t]*[:–-]|[ \t]*$|[ \t]+(?=" + _LEGAL_PARTY_START + r"))",
    re.IGNORECASE | re.MULTILINE,
)


_PARTY_IDENTIFIER = re.compile(
    r"\b(ИНН|КПП|ОГРН(?:ИП)?)(?:[ \t]+(получателя(?:[ \t]+платежа)?|поставщика|продавца|исполнителя|подрядчика|контрагента|банка|покупателя|заказчика|плательщика))?"
    r"[ \t]*[:–-]?[ \t]*(\d{9,15})(?!\d)",
    re.IGNORECASE,
)


def find_supplier_heading(text):
    """Match an explicit seller/supplier heading, including standalone labels."""
    return _SUPPLIER_LINE.search(text or "")


def find_buyer_heading(text):
    """Match the same standalone or inline buyer/payer boundary everywhere."""
    return _BUYER_LINE.search(text or "")


def before_buyer_heading(text):
    return _BUYER_LINE.split(text or "", maxsplit=1)[0]


def without_delivery_recipient(text):
    """Exclude the explicitly separate delivery party from requisites parsing.

    A delivery recipient is not the supplier or the payment recipient. Ignore
    its labeled block until a distinct party/bank heading begins. Leave the
    original document text intact for non-requisite extraction.
    """
    lines = []
    skipping_delivery = False
    for line in (text or "").splitlines():
        if _DELIVERY_RECIPIENT_LINE.match(line) or _DELIVERY_REQUISITES_LINE.match(line):
            skipping_delivery = True
            continue
        if skipping_delivery:
            if not any(pattern.match(line) for pattern in (
                _SUPPLIER_LINE, _BUYER_LINE, _BANK_NAME_LINE, _RECIPIENT_LINE, _PAYMENT_REQUISITES_LINE,
            )):
                continue
            skipping_delivery = False
        lines.append(line)
    return "\n".join(lines)


def _identifiers_before_recipient(prefix):
    """Keep earlier requisites when there is no competing party, or the label is explicit."""
    result = []
    competing_party = False
    for line in prefix.splitlines():
        if _BANK_NAME_LINE.match(line) or _BUYER_LINE.match(line):
            competing_party = True
        for match in _PARTY_IDENTIFIER.finditer(line):
            key, owner, value = match.groups()
            if owner and not owner.lower().startswith("получателя"):
                continue
            if not owner and competing_party:
                continue
            result.append(f"{key}: {value}")
    return result


def _identifiers_before_supplier(prefix):
    """Use a pre-heading generic field only in an unambiguous header."""
    seller_owners = {"поставщика", "продавца", "исполнителя", "подрядчика", "контрагента"}
    matches = list(_PARTY_IDENTIFIER.finditer(prefix))
    competing = any(pattern.match(line) for line in prefix.splitlines() for pattern in (
        _BANK_NAME_LINE, _BUYER_LINE, _RECIPIENT_LINE, _DELIVERY_RECIPIENT_LINE,
    )) or any(owner and owner.casefold() not in seller_owners
              for _, owner, _ in (match.groups() for match in matches))
    explicit, generic = {}, {}
    for match in matches:
        key, owner, value = match.groups()
        key = key.upper()
        if owner and owner.casefold() in seller_owners:
            explicit.setdefault(key, set()).add(value)
        elif not owner and not competing:
            generic.setdefault(key, set()).add(value)
    result = []
    for key in ("ИНН", "КПП", "ОГРН", "ОГРНИП"):
        values = explicit.get(key, generic.get(key, set()))
        if len(values) == 1:
            result.append(f"{key}: {next(iter(values))}")
    return result


def _restore_identity_columns(text):
    """Align a complete OCR label/value column before removing its bank cells.

    This deliberately requires a unique label run containing a company name
    and a bank label, followed by a full, compatible value run. An incomplete
    or ambiguous bank section is still handled by the ordinary party cutoff.
    """
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    identity_labels = {
        "counterpartyName": "Полное наименование",
        "counterpartyShortName": "Краткое наименование",
        "inn": "ИНН", "kpp": "КПП", "ogrn": "ОГРН",
    }
    numeric_lengths = {"inn": (10, 12), "kpp": (9,), "ogrn": (13, 15),
                       "bik": (9,), "bankAccount": (20,), "corrAccount": (20,)}
    i = 0
    while i < len(lines):
        start = i
        keys = []
        while i < len(lines):
            match = _LABEL_LINE_RE.match(lines[i])
            if not match or match.group("value").strip():
                break
            key = _label_key(match.group("label"))
            if not key:
                break
            keys.append(key)
            i += 1
        values = lines[i:i + len(keys)]
        if ("counterpartyName" in keys and "bank" in keys and len(keys) == len(set(keys))
                and len(values) == len(keys)):
            valid = True
            for key, value in zip(keys, values):
                if _LABEL_LINE_RE.match(value):
                    valid = False
                    break
                if key in numeric_lengths and (not value.isdigit() or len(value) not in numeric_lengths[key]):
                    valid = False
                    break
                if key in ("counterpartyName", "counterpartyShortName", "bank") and not re.search(r"[А-ЯЁA-Z]", value, re.I):
                    valid = False
                    break
            if valid:
                aligned = [f"{identity_labels[key]}: {value}" for key, value in zip(keys, values)
                           if key in identity_labels]
                lines[start:i + len(keys)] = aligned
                i = start + len(aligned)
                continue
        if i == start:
            i += 1
    return "\n".join(lines)


def _before_other_party(text, *, recipient=False):
    """Bound the selected party; after its bank only explicitly owned IDs count."""
    patterns = (_BUYER_LINE, _SUPPLIER_LINE if recipient else _RECIPIENT_LINE)
    positions = [m.start() for pattern in patterns if (m := pattern.search(text))]
    bounded = _restore_identity_columns(text[:min(positions)] if positions else text)
    bank = re.compile(_BANK_NAME_LINE.pattern, re.IGNORECASE | re.MULTILINE).search(bounded)

    def owned(match):
        owner = (match.group(2) or "").lower()
        return (owner.startswith("получателя") if recipient else owner in
                ("поставщика", "продавца", "исполнителя", "подрядчика", "контрагента"))

    def normalize(match):
        if not match.group(2):
            return match.group(0)
        return f"{match.group(1)}: {match.group(3)}" if owned(match) else ""

    # Retain explicitly owned identifiers after a bank heading but never its
    # generic or bank-qualified identifiers. A buyer boundary ends this search.
    if bank:
        tail = [f"{m.group(1)}: {m.group(3)}" for m in _PARTY_IDENTIFIER.finditer(bounded[bank.start():])
                if owned(m)]
        bounded = bounded[:bank.start()] + "\n" + "\n".join(tail)
    return _PARTY_IDENTIFIER.sub(normalize, bounded)


def _identity_name_key(text):
    # A fallback from another header is valid only when both name the same
    # legal party. Do not equate different parties by an absent/partial name.
    name = _first(
        r"((?:" + _EXPANDED_LEGAL_NAME + r"|ООО|АО|ПАО|ЗАО|ОАО|ИП)[ \t]+[^\n]+)",
        text,
    )
    name = re.split(r"[ \t]+(?:ИНН|КПП|ОГРН|адрес)\b", name, maxsplit=1, flags=re.IGNORECASE)[0]
    return re.sub(r'[\s«»"“”]+', "", short_company_name(name).casefold())


def counterparty_name_source(text):
    """Select seller and matching payment recipient, never bank or buyer IDs."""
    raw = without_delivery_recipient(text)
    supplier = _SUPPLIER_LINE.search(raw)
    recipient = _RECIPIENT_LINE.search(raw)
    recipient_source = ""
    if recipient:
        earlier_ids = _identifiers_before_recipient(raw[:recipient.start()])
        recipient_source = _before_other_party(
            recipient.group(1) + "\n" + raw[recipient.end():], recipient=True,
        )
        recipient_source += "\n" + "\n".join(earlier_ids)
    if supplier:
        supplier_tail = raw[supplier.end():]
        separator = "\n" if supplier_tail.startswith("\n") else " "
        supplier_source = raw[supplier.start():supplier.end()] + separator + _before_other_party(supplier_tail)
        earlier_ids = _identifiers_before_supplier(raw[:supplier.start()])
        supplier_source += "\n" + "\n".join(earlier_ids)
        # Only supplement missing seller identity from a positively matched
        # payment recipient. The explicit seller block has priority.
        seller_key = _identity_name_key(supplier_source)
        if seller_key and seller_key == _identity_name_key(recipient_source):
            supplier_source += "\n" + recipient_source
        raw = supplier_source
    elif recipient:
        raw = recipient_source
    lines = []
    waiting_bank = False
    for line in raw.splitlines():
        if not line.strip():
            continue
        header = _BANK_NAME_LINE.match(line)
        if header:
            waiting_bank = not header.group(1).strip()
            continue
        if waiting_bank:
            waiting_bank = False
            if re.match(
                r"^[ \t]*(?:" + _EXPANDED_LEGAL_NAME + r"|ООО|АО|ПАО|ЗАО|ОАО|ИП)[ \t]+",
                line, re.IGNORECASE,
            ):
                continue
        lines.append(line)
    return "\n".join(lines)


def _explicit_supplier_name(text):
    """Read the entire explicit supplier name, not a generic company fragment.

    The caller passes the already bounded supplier identity source. Explicit
    full-name fields (including restored OCR columns) are parsed first.
    """
    supplier = _SUPPLIER_LINE.search(text or "")
    if not supplier:
        return ""
    tail = text[supplier.end():]
    name = tail.split("\n", 1)[0].strip()
    if not name:
        # Standalone supplier headings may be followed by the legal name,
        # but not by an arbitrary heading, address or an incomplete card.
        name = next((line.strip() for line in tail.splitlines() if line.strip()), "")
        if not re.match(_LEGAL_PARTY_START, name, re.I):
            return ""
    if _LABEL_LINE_RE.match(name) or not re.search(r"[А-ЯЁA-Z]", name, re.I):
        return ""
    # Stop on separately marked requisites rather than punctuation inside a
    # legal name ("ООО Рога, Копыта", "ООО «Я»").
    name = re.split(
        r"[ \t]+(?:ИНН|КПП|ОГРН(?:ИП)?)[ \t]*[:–-]?[ \t]*\d{9,15}\b|"
        r"[ \t]+(?:юридический[ \t]+адрес|адрес)[ \t]*[:–-]",
        name, maxsplit=1, flags=re.IGNORECASE,
    )[0]
    return _text(name.strip(" ,;"), 300)


def parse_requisites(text):
    raw = without_delivery_recipient(text)
    fields = {key: "" for key in REQUISITE_KEYS}
    _apply_labeled_lines(raw, fields)
    # Re-read identity fields from a narrower source while keeping the bank
    # requisites from the original payment header.
    identity_source = counterparty_name_source(raw)
    if _RECIPIENT_LINE.search(raw) or _SUPPLIER_LINE.search(raw):
        identity_fields = {key: "" for key in REQUISITE_KEYS}
        _apply_labeled_lines(identity_source, identity_fields)
        for key in ("counterpartyName", "counterpartyShortName", "inn", "kpp", "ogrn"):
            fields[key] = identity_fields[key]

    if not fields["inn"]:
        fields["inn"] = _digits(_first(r"\bИНН\b[^\d]{0,20}(\d{10,12})", identity_source))[:12]
    if not fields["kpp"]:
        fields["kpp"] = _digits(_first(r"\bКПП\b[^\d]{0,20}(\d{9})", identity_source))[:9]
    if not fields["ogrn"]:
        fields["ogrn"] = _digits(_first(r"\bОГРН(?:ИП)?\b[^\d]{0,20}(\d{13,15})", identity_source))[:15]
    if not fields["bik"]:
        fields["bik"] = _digits(_first(r"\bБИК\b[^\d]{0,20}(\d{9})", raw))[:9]
    if not fields["bankAccount"]:
        fields["bankAccount"] = _digits(_first(
            r"(?:р/?с|расч[её]тн(?:ый|ого|ом)?\s+сч[её]т)[^\d]{0,30}(\d{20})", raw,
        ))[:20]
    if not fields["corrAccount"]:
        fields["corrAccount"] = _digits(_first(
            r"(?:к/?с|корр(?:еспондентск(?:ий|ого|ом)?)?\.?\s+сч[её]т)[^\d]{0,30}(\d{20})", raw,
        ))[:20]
    if not fields["legalAddress"]:
        fields["legalAddress"] = _first(
            r"(?:юридический адрес|юр\.?\s*адрес|адрес регистрации)\s*[:\-]?\s*([^\n]{8,220})",
            raw,
        )
    if not fields["postalAddress"]:
        fields["postalAddress"] = _first(
            r"(?:почтовый адрес|фактический адрес|факт\.?\s*адрес)\s*[:\-]?\s*([^\n]{8,220})",
            raw,
        )
    if not fields["bank"]:
        fields["bank"] = _first(r"(?:банк|наименование банка)\s*[:\-]?\s*([^\n]{3,180})", raw)
    if not fields["phone"]:
        fields["phone"] = _clean_value("phone", _first(
            r"(?:телефон|тел\.?)\s*[:\-]?\s*([+\d][\d\s\-()]{8,22})", raw,
        ) or _first(r"((?:\+7|8)[\d\s\-()]{9,18}\d)", raw))
    if not fields["email"]:
        fields["email"] = _clean_value("email", raw)
    if not fields["counterpartyName"]:
        fields["counterpartyName"] = _explicit_supplier_name(identity_source)
    if not fields["counterpartyName"]:
        fields["counterpartyName"] = _first(
            r"^[ \t]*(" + _EXPANDED_LEGAL_NAME + r"[ \t]+[^\n]{2,220})[ \t]*$",
            identity_source,
        )
    if not fields["counterpartyName"]:
        # Quoted and unquoted names compete in the same search, preserving
        # document order rather than preferring a later quoted buyer name.
        fields["counterpartyName"] = _first(
            r'\b((?:ООО|АО|ПАО|ЗАО|ОАО|ИП)[ \t]+(?:"[^"\n]{1,160}"|«[^»\n]{1,160}»|'
            r'["«]?[^\n"»,;]{2,160}))',
            identity_source,
        )
    fields["counterpartyName"] = re.sub(
        r"[ \t]+(?:ИНН|КПП|ОГРН(?:ИП)?)[ \t]*[:–-]?[ \t]*\d{9,15}\b.*$", "", fields["counterpartyName"], flags=re.IGNORECASE,
    ).strip(" ,;")
    if not fields["signerName"]:
        fields["signerName"] = _first(
            r"(?:в лице|директор[а]?|генеральн(?:ый|ого)\s+директор[а]?)\s+"
            r"([А-ЯЁ][А-ЯЁа-яё-]+(?:\s+[А-ЯЁ][А-ЯЁа-яё.-]+){1,3})",
            raw,
        )
    if not fields["signerPosition"]:
        fields["signerPosition"] = _first(
            r"(?:должность|в лице)\s*[:\-]?\s*((?:генеральн(?:ый|ого)\s+)?директор[а]?|[А-ЯЁ][^\n,]{3,80})",
            raw,
        )
    if not fields["signerBasis"]:
        fields["signerBasis"] = normalize_authority_basis(_first(
            r"(?:действующ\w*\s+на\s+основании|основание)\s*[:\-]?\s*([^,\n;.]{3,120})",
            raw,
        ))
    else:
        fields["signerBasis"] = normalize_authority_basis(fields["signerBasis"])
    return fields


def _first(pattern, text):
    match = re.search(pattern, text or "", re.IGNORECASE | re.MULTILINE)
    return _text(match.group(1), 300) if match else ""


_SHORT_FORMS = (
    (r"общество\s+с\s+ограниченной\s+ответственностью", "ООО"),
    (r"публичное\s+акционерное\s+общество", "ПАО"),
    (r"открытое\s+акционерное\s+общество", "ОАО"),
    (r"закрытое\s+акционерное\s+общество", "ЗАО"),
    (r"акционерное\s+общество", "АО"),
    (r"индивидуальный\s+предприниматель", "ИП"),
)


def short_company_name(full_name):
    """Abbreviate only a recognized leading legal form; preserve the name."""
    name = _text(full_name)
    for pattern, short in _SHORT_FORMS:
        match = re.fullmatch(pattern + r"\s+(.+)", name, re.IGNORECASE | re.DOTALL)
        if match:
            suffix = match.group(1).strip()
            if suffix:
                return short + " " + suffix
    return name


def requisites_to_form(fields):
    source = fields or {}
    name = _text(source.get("counterpartyName") or source.get("fullName") or source.get("companyName") or source.get("name"))
    short_name = _text(source.get("counterpartyShortName") or source.get("shortName")) or short_company_name(name)
    return {
        "name": name,
        "fullName": name,
        "shortName": short_name,
        "inn": _text(source.get("inn")),
        "kpp": _text(source.get("kpp")),
        "ogrn": _text(source.get("ogrn")),
        "legalAddress": _text(source.get("legalAddress")),
        "actualAddress": _text(source.get("postalAddress") or source.get("actualAddress") or source.get("legalAddress")),
        "phone": _text(source.get("phone")),
        "email": _text(source.get("email")),
        "directorName": _text(source.get("signerName") or source.get("directorName")),
        "directorPosition": _text(source.get("signerPosition") or source.get("directorPosition")),
        "basis": normalize_authority_basis(source.get("signerBasis") or source.get("basis")),
        "bankName": _text(source.get("bank") or source.get("bankName")),
        "bank": _text(source.get("bank") or source.get("bankName")),
        "bik": _text(source.get("bik")),
        "rs": _text(source.get("bankAccount") or source.get("rs")),
        "account": _text(source.get("bankAccount") or source.get("account") or source.get("rs")),
        "ks": _text(source.get("corrAccount") or source.get("ks")),
        "korAccount": _text(source.get("corrAccount") or source.get("korAccount") or source.get("ks")),
    }


def requisites_to_counterparty_values(fields):
    form = requisites_to_form(fields)
    name = form["name"]
    return {
        "counterparty_full_name": name,
        "counterparty_short_name": form["shortName"] or name,
        "counterparty_name": name,
        "counterparty_inn": form["inn"],
        "counterparty_kpp": form["kpp"],
        "counterparty_ogrn": form["ogrn"],
        "counterparty_legal_address": form["legalAddress"],
        "counterparty_postal_address": form["actualAddress"],
        "counterparty_bank_name": form["bankName"],
        "counterparty_bik": form["bik"],
        "counterparty_rs": form["rs"],
        "counterparty_ks": form["ks"],
        "counterparty_signer_position": form["directorPosition"],
        "counterparty_signer_fio": form["directorName"],
        "counterparty_signer_basis": form["basis"],
        "counterparty_phone": form["phone"],
        "counterparty_email": form["email"],
        "person_fio": name,
        "person_phone": form["phone"],
        "person_email": form["email"],
        "person_inn": form["inn"],
        "person_reg_address": form["legalAddress"],
    }
