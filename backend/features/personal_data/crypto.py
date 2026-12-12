"""AES-GCM for personal-data columns. The key stays in the environment, not in the database."""

import base64
import logging
import os
import re
from datetime import date, datetime

logger = logging.getLogger("personal_data")

CIPHER_PREFIX = "pd1:"
_KEY_BYTES = 32
_NONCE_BYTES = 12
_KEY_ID_RE = re.compile(r"[A-Za-z0-9._-]{1,32}")
_warned_missing = False
_warned_invalid = False


def reset_crypto_warnings():
    """Test hook so a missing-key warning can be observed again."""
    global _warned_missing, _warned_invalid
    _warned_missing = False
    _warned_invalid = False


def _warn_missing():
    global _warned_missing
    if _warned_missing:
        return
    _warned_missing = True
    logger.warning(
        "PD_ENCRYPTION_KEY is not set; personal data fields stay plaintext until the key is configured"
    )


def _note_invalid():
    global _warned_invalid
    if _warned_invalid:
        return
    _warned_invalid = True
    logger.error(
        "PD_ENCRYPTION_KEY or PD_ENCRYPTION_KEYS has an invalid entry and that entry is ignored. "
        "Use url-safe base64 of 32 bytes and a key id of letters, digits, dot, underscore or hyphen."
    )


def _decode_key(material):
    raw = (material or "").strip()
    if not raw:
        return None
    try:
        padded = raw + "=" * (-len(raw) % 4)
        key = base64.urlsafe_b64decode(padded.encode("ascii"))
    except Exception:
        try:
            key = base64.b64decode(raw.encode("ascii"))
        except Exception:
            return None
    if len(key) != _KEY_BYTES:
        return None
    return key


def load_keyring():
    """Return ({key_id: key_bytes}, active_id). An empty ring means plaintext mode."""
    keys = {}
    invalid = False
    for part in os.environ.get("PD_ENCRYPTION_KEYS", "").split(","):
        item = part.strip()
        if not item:
            continue
        key_id, sep, material = item.partition(":")
        key_id = key_id.strip()
        if not sep or _KEY_ID_RE.fullmatch(key_id) is None:
            invalid = True
            continue
        key = _decode_key(material)
        if key is None:
            invalid = True
            continue
        keys[key_id] = key
    single = os.environ.get("PD_ENCRYPTION_KEY", "").strip()
    single_id = os.environ.get("PD_ENCRYPTION_KEY_ID", "").strip() or "v1"
    if single:
        if _KEY_ID_RE.fullmatch(single_id) is None:
            invalid = True
        else:
            key = _decode_key(single)
            if key is None:
                invalid = True
            else:
                keys[single_id] = key
    if invalid:
        _note_invalid()
    active = os.environ.get("PD_ENCRYPTION_KEY_ID", "").strip()
    if active and active in keys:
        active_id = active
    elif single and single_id in keys:
        active_id = single_id
    elif len(keys) == 1:
        active_id = next(iter(keys))
    else:
        active_id = None
        if len(keys) > 1:
            _note_invalid()
    if not keys:
        _warn_missing()
    return keys, active_id


def as_text(value):
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    return str(value)


def is_encrypted(value):
    return as_text(value).startswith(CIPHER_PREFIX)


def encrypt_field(value):
    text = as_text(value)
    if text == "" or is_encrypted(text):
        return text
    keys, active_id = load_keyring()
    if not active_id or active_id not in keys:
        return text
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    nonce = os.urandom(_NONCE_BYTES)
    token = AESGCM(keys[active_id]).encrypt(nonce, text.encode("utf-8"), None)
    body = base64.urlsafe_b64encode(nonce + token).decode("ascii")
    return f"{CIPHER_PREFIX}{active_id}:{body}"


def decrypt_field(value):
    text = as_text(value)
    if text == "" or not text.startswith(CIPHER_PREFIX):
        return text
    prefix, key_id, body = text.split(":", 2) if text.count(":") >= 2 else ("", "", "")
    if prefix != "pd1" or not key_id or not body:
        return text
    keys, _active = load_keyring()
    key = keys.get(key_id)
    if key is None:
        logger.error("Cannot decrypt a personal-data field: key id %s is not configured", key_id)
        return text
    try:
        raw = base64.urlsafe_b64decode(body.encode("ascii"))
        nonce, token = raw[:_NONCE_BYTES], raw[_NONCE_BYTES:]
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM

        return AESGCM(key).decrypt(nonce, token, None).decode("utf-8")
    except Exception:
        logger.error("Cannot decrypt a personal-data field with key id %s", key_id)
        return text
