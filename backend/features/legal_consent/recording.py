"""Validate consent flags and persist accepted documents."""

from datetime import datetime, timezone

from fastapi import HTTPException

from .versions import (
    ACCEPTED_ERP_CONSENT_VERSIONS,
    ACCEPTED_SITE_CONSENT_VERSIONS,
    PRIVACY_VERSION,
    SOGLASIE_ERP_VERSION,
    SOGLASIE_SITE_VERSION,
    TERMS_VERSION,
)

CONSENT_REQUIRED_DETAIL = "Нужно согласие на обработку персональных данных"
PRIVACY_REQUIRED_DETAIL = "Нужно подтвердить ознакомление с политикой обработки персональных данных"
TERMS_REQUIRED_DETAIL = "Нужно подтвердить ознакомление с условиями использования"
STALE_CONSENT_DETAIL = "Подтвердите актуальное согласие на обработку персональных данных"


def _flag(data, key):
    if not isinstance(data, dict) or key not in data:
        return None
    return data.get(key)


def reject_explicit_consent_refusal(data):
    """Refuse the request when a consent flag is sent as false."""
    if _flag(data, "consentAccepted") is False:
        raise HTTPException(status_code=400, detail=CONSENT_REQUIRED_DETAIL)
    if _flag(data, "privacyAccepted") is False:
        raise HTTPException(status_code=400, detail=PRIVACY_REQUIRED_DETAIL)
    if _flag(data, "termsAccepted") is False:
        raise HTTPException(status_code=400, detail=TERMS_REQUIRED_DETAIL)


def require_privacy_and_terms_if_sent(data):
    """When the client sends the new flags, they must be true."""
    privacy = _flag(data, "privacyAccepted")
    terms = _flag(data, "termsAccepted")
    if privacy is not None and privacy is not True:
        raise HTTPException(status_code=400, detail=PRIVACY_REQUIRED_DETAIL)
    if terms is not None and terms is not True:
        raise HTTPException(status_code=400, detail=TERMS_REQUIRED_DETAIL)


def accepted_erp_consent_version(data) -> str:
    version = str((data or {}).get("consentVersion") or "").strip()
    if version not in ACCEPTED_ERP_CONSENT_VERSIONS:
        raise HTTPException(status_code=400, detail=STALE_CONSENT_DETAIL)
    return version


def site_consent_version(data) -> str:
    version = str((data or {}).get("consentVersion") or "").strip()
    if version in ACCEPTED_SITE_CONSENT_VERSIONS:
        return version
    return SOGLASIE_SITE_VERSION


def request_ip(request) -> str:
    if request is None:
        return ""
    headers = getattr(request, "headers", None) or {}
    forwarded = ""
    try:
        forwarded = headers.get("x-forwarded-for", "") or ""
    except Exception:
        forwarded = ""
    if forwarded:
        return str(forwarded).split(",")[0].strip()[:80]
    client = getattr(request, "client", None)
    host = getattr(client, "host", None) if client is not None else None
    return str(host or "")[:80]


def request_user_agent(request, data=None) -> str:
    payload_agent = ""
    if isinstance(data, dict):
        payload_agent = str(data.get("userAgent") or "").strip()
    if payload_agent:
        return payload_agent[:500]
    headers = getattr(request, "headers", None) or {}
    try:
        return str(headers.get("user-agent") or "")[:500]
    except Exception:
        return ""


def _row_value(row, key, index=0):
    if row is None:
        return None
    if isinstance(row, dict):
        return row.get(key)
    try:
        return row[index]
    except Exception:
        return None


def user_consents_table_ready(cur) -> bool:
    cur.execute("SELECT to_regclass('public.user_consents') AS name")
    return bool(_row_value(cur.fetchone(), "name", 0))


def record_user_consents(
    cur,
    *,
    user_id,
    company_id,
    documents,
    ip_address,
    user_agent,
    accepted_at=None,
):
    """Insert one row per accepted document. Skip quietly if the table is absent."""
    if not documents or not user_consents_table_ready(cur):
        return 0
    stamp = accepted_at or datetime.now(timezone.utc)
    written = 0
    for doc_type, doc_version in documents:
        cur.execute(
            """INSERT INTO user_consents
                   (user_id, company_id, doc_type, doc_version, accepted_at, ip_address, user_agent)
               VALUES (%s, %s, %s, %s, %s, %s, %s)""",
            (
                user_id,
                company_id,
                doc_type,
                doc_version,
                stamp,
                (ip_address or None),
                (user_agent or None),
            ),
        )
        written += 1
    return written


def registration_documents(data, consent_version, *, site=False):
    documents = []
    consent_type = "soglasie_site" if site else "soglasie_erp"
    default_consent = SOGLASIE_SITE_VERSION if site else SOGLASIE_ERP_VERSION
    if isinstance(data, dict) and data.get("consentAccepted") is True:
        documents.append((consent_type, consent_version or default_consent))
    if isinstance(data, dict) and data.get("privacyAccepted") is True:
        documents.append(("privacy", str(data.get("privacyVersion") or PRIVACY_VERSION)))
    if isinstance(data, dict) and data.get("termsAccepted") is True:
        documents.append(("terms", str(data.get("termsVersion") or TERMS_VERSION)))
    return documents
