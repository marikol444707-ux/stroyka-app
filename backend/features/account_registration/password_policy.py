"""Minimum length for a newly chosen password. Existing logins are not checked."""

from fastapi import HTTPException

try:
    from backend.features.legal_consent.recording import (
        accepted_erp_consent_version,
        reject_explicit_consent_refusal,
        require_privacy_and_terms_if_sent,
    )
    from backend.features.legal_consent.versions import (
        LEGACY_REGISTRATION_CONSENT_VERSION,
        SOGLASIE_ERP_VERSION,
    )
except ModuleNotFoundError:
    from features.legal_consent.recording import (
        accepted_erp_consent_version,
        reject_explicit_consent_refusal,
        require_privacy_and_terms_if_sent,
    )
    from features.legal_consent.versions import (
        LEGACY_REGISTRATION_CONSENT_VERSION,
        SOGLASIE_ERP_VERSION,
    )

MIN_PASSWORD_LENGTH = 8
SHORT_PASSWORD_DETAIL = "Пароль должен быть не короче 8 символов"
REGISTRATION_CONSENT_VERSION = SOGLASIE_ERP_VERSION
COMPANY_OPERATOR_NOTICE_VERSION = "company-operator-notice-v1"


def registration_consent_for_invite(data, *, company_employee: bool) -> str:
    """Employees invited by a company are told who the operator is.

    Supplier self-registration and every other invite still require that consent.
    Explicit refusal is rejected for every invite. Legacy tests may omit the new
    privacy and terms flags; sending them as false is refused.
    """
    reject_explicit_consent_refusal(data)
    require_privacy_and_terms_if_sent(data)
    if company_employee:
        if isinstance(data, dict) and data.get("consentAccepted") is True:
            return accepted_erp_consent_version(data)
        return COMPANY_OPERATOR_NOTICE_VERSION
    return require_registration_consent(data)


def require_registration_consent(data) -> str:
    if not isinstance(data, dict) or data.get("consentAccepted") is not True:
        raise HTTPException(status_code=400, detail="Нужно согласие на обработку персональных данных")
    version = str(data.get("consentVersion") or "").strip()
    if version not in {REGISTRATION_CONSENT_VERSION, LEGACY_REGISTRATION_CONSENT_VERSION}:
        raise HTTPException(
            status_code=400,
            detail="Подтвердите актуальное согласие на обработку персональных данных",
        )
    reject_explicit_consent_refusal(data)
    require_privacy_and_terms_if_sent(data)
    return version


def ensure_new_password(password: str, *, allow_empty: bool = False) -> str:
    value = str(password or "").strip()
    if not value and allow_empty:
        return ""
    if len(value) < MIN_PASSWORD_LENGTH:
        raise HTTPException(status_code=400, detail=SHORT_PASSWORD_DETAIL)
    return value
