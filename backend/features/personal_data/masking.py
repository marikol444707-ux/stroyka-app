"""Masks for API responses and for text that must not be sent to a model."""

import re

from .crypto import as_text, decrypt_field, is_encrypted

_ACCOUNT = re.compile(r"\b\d{20}\b")
_INN12 = re.compile(r"\b\d{12}\b")
_PASSPORT = re.compile(r"\b\d{2}\s?\d{2}\s?\d{6}\b")
_SNILS = re.compile(r"\b\d{3}[-\s]\d{3}[-\s]\d{3}[-\s]\d{2}\b")
_PHONE = re.compile(
    r"(?<!\d)(?:\+7|8)(?:[\s\-]*\(?\d{3}\)?)[\s\-]*\d{3}[\s\-]*\d{2}[\s\-]*\d{2}(?!\d)"
)
HIDDEN_TEXT = "[скрыто]"

PURPOSE_ACTIONS = {
    "reveal": "pd_reveal",
    "contract": "pd_contract",
    "consent": "pd_consent",
    "export": "pd_export",
}


def _mask_passport_match(text, match):
    token = match.group(0)
    # A bare 10-digit token is a company INN. A person's passport in a document
    # is written with spaces, or sits next to the word "паспорт".
    if token.isdigit() and len(token) == 10:
        prefix = text[max(0, match.start() - 24):match.start()].lower()
        if "паспорт" not in prefix and "passport" not in prefix:
            return token
    return HIDDEN_TEXT


def mask_personal_text(text):
    """Hide passport, personal INN, bank account, SNILS and phone before a model call."""
    raw = text or ""
    if not isinstance(raw, str) or not raw:
        return raw if isinstance(raw, str) else ""
    raw = _ACCOUNT.sub(HIDDEN_TEXT, raw)
    raw = _SNILS.sub(HIDDEN_TEXT, raw)
    raw = _INN12.sub(HIDDEN_TEXT, raw)
    raw = _PASSPORT.sub(lambda match: _mask_passport_match(raw, match), raw)
    raw = _PHONE.sub(HIDDEN_TEXT, raw)
    return raw


def mask_passport(value):
    digits = re.sub(r"\D", "", as_text(value))
    if not as_text(value).strip():
        return ""
    if len(digits) < 6:
        return "••••"
    return digits[:2] + " ** ****" + digits[-2:]


def mask_passport_parts(series, number):
    masked = mask_passport(f"{series or ''}{number or ''}")
    if not masked:
        return "", ""
    if masked == "••••":
        return "••••", ""
    match = re.fullmatch(r"(\d{2} \*\*) (\*{4}\d{2})", masked)
    if match:
        return match.group(1), match.group(2)
    return masked, ""


def mask_bank_account(value):
    digits = re.sub(r"\D", "", as_text(value))
    if not as_text(value).strip():
        return ""
    if len(digits) < 9:
        return "••"
    return digits[:5] + "…" + digits[-4:]


def mask_inn(value):
    digits = re.sub(r"\D", "", as_text(value))
    if not as_text(value).strip():
        return ""
    if len(digits) < 6:
        return "••"
    hidden = max(len(digits) - 6, 1)
    return digits[:4] + ("*" * hidden) + digits[-2:]


def mask_secret_text(value):
    return "••••" if as_text(value).strip() else ""


def is_masked_placeholder(value):
    text = as_text(value)
    if not text.strip():
        return False
    return ("*" in text) or ("…" in text) or ("•" in text) or (HIDDEN_TEXT in text)


def present_secret(value, masker):
    plain = decrypt_field(value)
    if is_encrypted(plain):
        return "••••"
    return masker(plain)


def clean_reason(reason):
    text = " ".join(str(reason or "").split())
    if len(text) < 3 or len(text) > 500:
        return ""
    return text


def access_description(subject, reason):
    who = " ".join(str(subject or "карточка").split())[:120]
    why = " ".join(str(reason or "").split())[:350]
    return f"{who}. Причина: {why}"[:500]
