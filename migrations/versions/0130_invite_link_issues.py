"""Count releases of the same invitation link without retaining old codes."""
from alembic import op

revision = "0130_invite_link_issues"
down_revision = "0129_project_company_links"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""ALTER TABLE invite_codes ADD COLUMN link_issue_count smallint NOT NULL DEFAULT 1
        CONSTRAINT invite_link_issue_count_range CHECK (link_issue_count BETWEEN 1 AND 5)""")


def downgrade():
    op.execute("ALTER TABLE invite_codes DROP COLUMN link_issue_count")
