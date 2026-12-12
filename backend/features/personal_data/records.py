"""Encrypt, decrypt and mask the personal-data columns that the API stores."""

from .crypto import as_text, decrypt_field, encrypt_field, is_encrypted
from .masking import (
    is_masked_placeholder,
    mask_bank_account,
    mask_inn,
    mask_passport,
    mask_passport_parts,
    mask_secret_text,
    present_secret,
)

# Material and cable "passport_number" columns are quality documents of a product,
# not a person's identity document, so they are not in this list.
STAFF_SECRET_FIELDS = (
    "passportSeries",
    "passportNumber",
    "passportIssuedBy",
    "passportIssuedDate",
)
PROFILE_SECRET_FIELDS = ("passport", "inn", "bankAccount")

ENCRYPTED_TABLES = (
    {
        "table": "public.staff",
        "id_column": "id",
        "columns": (
            "passport_series",
            "passport_number",
            "passport_issued_by",
            "passport_issued_date",
        ),
    },
    {
        "table": "public.master_profiles",
        "id_column": "id",
        "columns": ("passport", "inn", "bank_account"),
    },
)

WIDEN_PERSONAL_COLUMNS_SQL = """
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'staff' AND column_name = 'passport_series' AND data_type <> 'text'
    ) THEN
        ALTER TABLE staff ALTER COLUMN passport_series TYPE TEXT;
    END IF;
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'staff' AND column_name = 'passport_number' AND data_type <> 'text'
    ) THEN
        ALTER TABLE staff ALTER COLUMN passport_number TYPE TEXT;
    END IF;
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'staff' AND column_name = 'passport_issued_by' AND data_type <> 'text'
    ) THEN
        ALTER TABLE staff ALTER COLUMN passport_issued_by TYPE TEXT;
    END IF;
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'staff' AND column_name = 'passport_issued_date' AND data_type <> 'text'
    ) THEN
        ALTER TABLE staff ALTER COLUMN passport_issued_date TYPE TEXT USING passport_issued_date::text;
    END IF;
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'master_profiles' AND column_name = 'passport' AND data_type <> 'text'
    ) THEN
        ALTER TABLE master_profiles ALTER COLUMN passport TYPE TEXT;
    END IF;
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'master_profiles' AND column_name = 'inn' AND data_type <> 'text'
    ) THEN
        ALTER TABLE master_profiles ALTER COLUMN inn TYPE TEXT;
    END IF;
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'master_profiles' AND column_name = 'bank_account' AND data_type <> 'text'
    ) THEN
        ALTER TABLE master_profiles ALTER COLUMN bank_account TYPE TEXT;
    END IF;
END $$;
"""


def merge_secret(submitted, stored):
    """Keep the stored secret when the form sends back a mask or a ciphertext blob."""
    incoming = str(submitted or "").strip()
    current = decrypt_field(stored)
    if is_encrypted(current):
        current = str(stored or "")
    if is_masked_placeholder(incoming) or is_encrypted(incoming):
        return current
    return incoming


def encrypt_merged(submitted, stored):
    return encrypt_field(merge_secret(submitted, stored))


def plain_merged(submitted, stored):
    """Keep a stored plaintext secret when the form sends its mask back."""
    return merge_secret(submitted, stored)


def column_needs_encryption(value):
    if is_encrypted(value):
        return False
    return bool(as_text(value).strip())


def encryption_plan(rows, columns):
    planned = []
    for row in rows:
        changes = {}
        for column in columns:
            if column_needs_encryption(row.get(column)):
                changes[column] = encrypt_field(row.get(column))
        if changes:
            planned.append((row.get("id"), changes))
    return planned


def mask_staff_row(row):
    data = dict(row or {})
    series, number = mask_passport_parts(
        present_secret(data.get("passportSeries"), lambda value: value),
        present_secret(data.get("passportNumber"), lambda value: value),
    )
    if "passportSeries" in data:
        data["passportSeries"] = series
    if "passportNumber" in data:
        data["passportNumber"] = number
    if "passportIssuedBy" in data:
        data["passportIssuedBy"] = mask_secret_text(decrypt_field(data.get("passportIssuedBy")))
    if "passportIssuedDate" in data:
        data["passportIssuedDate"] = mask_secret_text(decrypt_field(data.get("passportIssuedDate")))
    if "inn" in data:
        data["inn"] = present_secret(data.get("inn"), mask_inn)
    if "bankAccount" in data:
        data["bankAccount"] = present_secret(data.get("bankAccount"), mask_bank_account)
    return data


def reveal_staff_row(row):
    data = dict(row or {})
    for key in (*STAFF_SECRET_FIELDS, "inn", "bankAccount"):
        if key in data:
            plain = decrypt_field(data.get(key))
            data[key] = "" if is_encrypted(plain) else plain
    return data


def decrypt_staff_secrets(row):
    return reveal_staff_row(row)


def mask_profile_row(row):
    data = dict(row or {})
    if "passport" in data:
        data["passport"] = present_secret(data.get("passport"), mask_passport)
    if "inn" in data:
        data["inn"] = present_secret(data.get("inn"), mask_inn)
    if "bankAccount" in data:
        data["bankAccount"] = present_secret(data.get("bankAccount"), mask_bank_account)
    return data


def reveal_profile_row(row):
    data = dict(row or {})
    for key in PROFILE_SECRET_FIELDS:
        if key in data:
            plain = decrypt_field(data.get(key))
            data[key] = "" if is_encrypted(plain) else plain
    return data


def profile_write_values(payload, existing):
    existing = existing or {}
    return (
        encrypt_merged(getattr(payload, "passport", ""), existing.get("passport")),
        encrypt_merged(getattr(payload, "inn", ""), existing.get("inn")),
        encrypt_merged(getattr(payload, "bankAccount", ""), existing.get("bank_account") or existing.get("bankAccount")),
    )


def staff_write_values(payload, existing):
    existing = existing or {}
    return (
        encrypt_merged(getattr(payload, "passportSeries", ""), existing.get("passportSeries") or existing.get("passport_series")),
        encrypt_merged(getattr(payload, "passportNumber", ""), existing.get("passportNumber") or existing.get("passport_number")),
        encrypt_merged(getattr(payload, "passportIssuedBy", ""), existing.get("passportIssuedBy") or existing.get("passport_issued_by")),
        encrypt_merged(getattr(payload, "passportIssuedDate", ""), existing.get("passportIssuedDate") or existing.get("passport_issued_date")),
    )
