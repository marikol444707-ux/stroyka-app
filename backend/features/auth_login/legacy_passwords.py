"""Replace leftover plaintext passwords with the current PBKDF2-SHA256 hash.

The typed password stays the same. Rows that are already hashed are left
alone. Callers must not log the password or the new hash.
"""
from backend.auth import PASSWORD_HASH_PREFIX, hash_password, is_legacy_password


def apply_legacy_password_hashes(cursor) -> int:
    prefix = PASSWORD_HASH_PREFIX + "$"
    cursor.execute(
        """SELECT id, password
             FROM users
            WHERE COALESCE(password, '') <> ''
              AND left(password, %s) <> %s""",
        (len(prefix), prefix),
    )
    updated = 0
    for row in cursor.fetchall() or []:
        if isinstance(row, dict):
            user_id, stored = row.get("id"), row.get("password")
        else:
            user_id, stored = row[0], row[1]
        if not is_legacy_password(stored or ""):
            continue
        digest = hash_password(stored)
        try:
            cursor.execute(
                """UPDATE users
                      SET password=%s
                    WHERE id=%s
                      AND left(password, %s) <> %s""",
                (digest, user_id, len(prefix), prefix),
            )
        except Exception:
            raise RuntimeError(
                "Не удалось заменить старый пароль у пользователя " + str(user_id)
            ) from None
        updated += 1
    return updated
