"""Give still-open legacy invitations a single seven-day grace period."""
from alembic import op

revision = "0146_invite_expiry"
down_revision = "0145_assignment_archive"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    # Registration and the MAX flow already consume codes under a row lock.
    # Keep the same 'used' flag so an application rollback cannot revive them.
    op.execute("""
        ALTER TABLE invite_codes
            ADD COLUMN IF NOT EXISTS used boolean,
            ADD COLUMN IF NOT EXISTS expires_at timestamp,
            ADD COLUMN IF NOT EXISTS used_at timestamptz,
            ADD COLUMN IF NOT EXISTS single_use boolean NOT NULL DEFAULT TRUE;
        UPDATE invite_codes SET expires_at = LOCALTIMESTAMP + interval '7 days'
            WHERE used IS NOT TRUE AND expires_at IS NULL;
        ALTER TABLE invite_codes ALTER COLUMN expires_at SET DEFAULT (LOCALTIMESTAMP + interval '7 days');
    """)
    op.execute("""
        CREATE OR REPLACE FUNCTION stamp_invitation_use_0146() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF NEW.used IS TRUE AND OLD.used IS NOT TRUE AND OLD.used_at IS NULL THEN
                NEW.used_at := CURRENT_TIMESTAMP;
            END IF;
            RETURN NEW;
        END $$;
        DO $$ BEGIN
            IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='invite_codes'::regclass
                           AND tgname='stamp_invitation_use_0146') THEN
                CREATE TRIGGER stamp_invitation_use_0146 BEFORE UPDATE OF used ON invite_codes
                    FOR EACH ROW EXECUTE FUNCTION stamp_invitation_use_0146();
            END IF;
        END $$;
    """)


def downgrade():
    # Never restore an unlimited lifetime or erase the consumption timestamp.
    pass
