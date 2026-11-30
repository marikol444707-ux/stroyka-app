"""Minimum length for a newly chosen password. Existing logins are not checked."""

from fastapi import HTTPException

MIN_PASSWORD_LENGTH = 8
SHORT_PASSWORD_DETAIL = "Пароль должен быть не короче 8 символов"
REGISTRATION_CONSENT_VERSION = "soglasie-v1-2026-11-30"


def require_registration_consent(data) -> str:
    if not isinstance(data, dict) or data.get("consentAccepted") is not True:
        raise HTTPException(status_code=400, detail="Нужно согласие на обработку персональных данных")
    version = str(data.get("consentVersion") or "").strip()
    if version != REGISTRATION_CONSENT_VERSION:
        raise HTTPException(
            status_code=400,
            detail="Подтвердите актуальное согласие на обработку персональных данных",
        )
    return version


def ensure_new_password(password: str, *, allow_empty: bool = False) -> str:
    value = str(password or "").strip()
    if not value and allow_empty:
        return ""
    if len(value) < MIN_PASSWORD_LENGTH:
        raise HTTPException(status_code=400, detail=SHORT_PASSWORD_DETAIL)
    return value
