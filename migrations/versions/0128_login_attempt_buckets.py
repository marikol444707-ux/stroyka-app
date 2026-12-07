"""Count login attempts by address, and drop whole-account lockouts.

Old failed-login counters blocked every address after five mistakes. Those
counters are cleared. New pauses live in login_attempt_buckets and follow
the calling address.
"""
from alembic import op

from backend.features.auth_login.attempt_limits import LOGIN_ATTEMPT_BUCKETS_SQL

revision = "0128_login_attempt_buckets"
down_revision = "0127_legacy_password_hashes"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_count INT DEFAULT 0")
    op.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMP")
    op.execute(LOGIN_ATTEMPT_BUCKETS_SQL)
    op.execute(
        """UPDATE users
              SET failed_login_count=0,
                  locked_until=NULL
            WHERE locked_until IS NOT NULL
               OR COALESCE(failed_login_count, 0) <> 0"""
    )


def downgrade():
    op.execute("DROP TABLE IF EXISTS login_attempt_buckets")
