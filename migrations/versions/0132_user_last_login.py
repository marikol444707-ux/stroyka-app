"""Remember the last successful sign-in. Existing rows stay untouched until backfill.

Login events in the audit journal are platform-scoped and have no company,
so a company usage report cannot count them from audit_log.company_id.
The column is nullable: a user who has never signed in keeps NULL.
"""
from alembic import op

revision = "0132_user_last_login"
down_revision = "0131_company_payment_access"
branch_labels = None
depends_on = None


def upgrade():
    op.execute(
        """DO $$
        BEGIN
            IF EXISTS (
                SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = 'users'
            ) THEN
                ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP;
            END IF;
            IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'company_id'
            ) AND EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'last_login_at'
            ) THEN
                CREATE INDEX IF NOT EXISTS idx_users_company_last_login
                    ON users (company_id, last_login_at);
            END IF;
            IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'audit_log' AND column_name = 'company_id'
            ) THEN
                CREATE INDEX IF NOT EXISTS idx_audit_log_company_created
                    ON audit_log (company_id, created_at)
                    WHERE company_id IS NOT NULL;
            END IF;
            IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'user_sessions' AND column_name = 'last_seen_at'
            ) THEN
                CREATE INDEX IF NOT EXISTS idx_user_sessions_recent_seen
                    ON user_sessions (user_id, last_seen_at DESC);
            END IF;
            IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'projects' AND column_name = 'company_id'
            ) THEN
                CREATE INDEX IF NOT EXISTS idx_projects_company_id ON projects (company_id);
            END IF;
            IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'estimates' AND column_name = 'company_id'
            ) THEN
                CREATE INDEX IF NOT EXISTS idx_estimates_company_id ON estimates (company_id);
            END IF;
            IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'supply_requests' AND column_name = 'company_id'
            ) THEN
                CREATE INDEX IF NOT EXISTS idx_supply_requests_company_id ON supply_requests (company_id);
            END IF;
        END $$"""
    )
    op.execute(
        """DO $$
        BEGIN
            IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'last_login_at'
            ) AND EXISTS (
                SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = 'user_sessions'
            ) AND EXISTS (
                SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = 'audit_log'
            ) THEN
                UPDATE users AS u
                   SET last_login_at = src.logged_at
                  FROM (
                        SELECT user_id, MAX(logged_at) AS logged_at
                          FROM (
                                SELECT user_id, created_at AS logged_at
                                  FROM user_sessions
                                 WHERE user_id IS NOT NULL AND created_at IS NOT NULL
                                UNION ALL
                                SELECT entity_id AS user_id, created_at AS logged_at
                                  FROM audit_log
                                 WHERE action IN ('login', '2fa_setup')
                                   AND entity_type = 'user'
                                   AND entity_id IS NOT NULL
                                   AND created_at IS NOT NULL
                          ) events
                         WHERE user_id IS NOT NULL
                         GROUP BY user_id
                  ) src
                 WHERE u.id = src.user_id
                   AND u.last_login_at IS NULL
                   AND src.logged_at IS NOT NULL;
            END IF;
        END $$"""
    )


def downgrade():
    op.execute("DROP INDEX IF EXISTS idx_supply_requests_company_id")
    op.execute("DROP INDEX IF EXISTS idx_estimates_company_id")
    op.execute("DROP INDEX IF EXISTS idx_projects_company_id")
    op.execute("DROP INDEX IF EXISTS idx_user_sessions_recent_seen")
    op.execute("DROP INDEX IF EXISTS idx_audit_log_company_created")
    op.execute("DROP INDEX IF EXISTS idx_users_company_last_login")
    op.execute("ALTER TABLE users DROP COLUMN IF EXISTS last_login_at")
