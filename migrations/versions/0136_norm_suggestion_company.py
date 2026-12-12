"""Remember which company a material-norm hint belongs to.

Old rows stay without a company id. The list still shows those only when the
object name belongs to the selected company and to no other company.
"""
from alembic import op

revision = "0136_norm_suggestion_company"
down_revision = "0135_user_deleted_at"
branch_labels = None
depends_on = None


def upgrade():
    op.execute(
        """DO $$
        BEGIN
            IF EXISTS (
                SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = 'material_norm_suggestions'
            ) THEN
                ALTER TABLE material_norm_suggestions ADD COLUMN IF NOT EXISTS company_id INTEGER;
            END IF;
        END $$"""
    )


def downgrade():
    op.execute("ALTER TABLE material_norm_suggestions DROP COLUMN IF EXISTS company_id")
