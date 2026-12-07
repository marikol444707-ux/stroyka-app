"""Hash leftover plaintext passwords with the current PBKDF2-SHA256 scheme.

People keep signing in with the same password. Already hashed rows stay as
they are. The plaintext is not written to the migration output.
"""
import json

from alembic import op

from backend.features.auth_login.legacy_passwords import apply_legacy_password_hashes
from backend.features.explicit_company.company_backfill import dbapi_cursor

revision = "0127_legacy_password_hashes"
down_revision = "0126_linked_assignment_commands"
branch_labels = None
depends_on = None


def upgrade():
    cursor = dbapi_cursor(op.get_bind())
    try:
        count = apply_legacy_password_hashes(cursor)
    finally:
        cursor.close()
    print("LEGACY_PASSWORD_HASH_BACKFILL " + json.dumps({"hashed": count}, ensure_ascii=False))


def downgrade():
    raise RuntimeError("Хеши паролей нельзя вернуть в открытый текст")
