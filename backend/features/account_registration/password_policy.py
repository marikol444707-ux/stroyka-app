"""Minimum length for a newly chosen password. Existing logins are not checked."""

from fastapi import HTTPException

MIN_PASSWORD_LENGTH = 8
SHORT_PASSWORD_DETAIL = "Пароль должен быть не короче 8 символов"


def ensure_new_password(password: str, *, allow_empty: bool = False) -> str:
    value = str(password or "").strip()
    if not value and allow_empty:
        return ""
    if len(value) < MIN_PASSWORD_LENGTH:
        raise HTTPException(status_code=400, detail=SHORT_PASSWORD_DETAIL)
    return value
