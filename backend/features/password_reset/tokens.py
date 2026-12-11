"""Shared password-reset token helpers.

Public recovery and the platform owner's one-time link both store an HMAC of
the secret in users.reset_token. The link secret is an unguessable hex token,
the same generator family as a reissued client invite. The public form still
uses a 6-digit code. Either value is consumed by the existing reset route.
"""

import hashlib
import hmac
import secrets
from datetime import timedelta
from urllib.parse import quote

RESET_TTL = timedelta(minutes=30)


def password_reset_token_hash(auth_secret: str, email: str, code: str) -> str:
    normalized_email = (email or "").strip().lower()
    normalized_code = (code or "").strip()
    return hmac.new(
        str(auth_secret or "").encode("utf-8"),
        f"password-reset:{normalized_email}:{normalized_code}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def verify_password_reset_token(auth_secret: str, email: str, code: str, stored: str) -> bool:
    token = (stored or "").strip()
    clean_code = (code or "").strip()
    if not token or not clean_code:
        return False
    # Backward compatibility for reset codes created before hashed storage.
    if token.isdigit() and len(token) == 6:
        return hmac.compare_digest(token, clean_code)
    return hmac.compare_digest(token, password_reset_token_hash(auth_secret, email, clean_code))


def new_password_reset_code() -> str:
    return f"{secrets.randbelow(900000) + 100000:06d}"


def new_password_reset_link_token() -> str:
    return secrets.token_hex(16)


def password_reset_link(public_url: str, email: str, token: str) -> str:
    base = (public_url or "").strip().rstrip("/")
    safe_email = quote((email or "").strip().lower(), safe="")
    safe_token = quote((token or "").strip(), safe="")
    return f"{base}/?passwordReset={safe_token}&email={safe_email}"
