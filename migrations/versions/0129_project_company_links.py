"""Fill a blank project company from records that cite that project id.

The update is idempotent: a project that already has a company is not changed.
Disagreeing links, a name match alone, and a missing company leave the project blank.
A row the database itself refuses to change stays blank; the upgrade continues.
"""
import json

from alembic import op

from backend.features.explicit_company.company_backfill import dbapi_cursor
from backend.features.explicit_company.project_company_links import apply_project_company_links

revision = "0129_project_company_links"
down_revision = "0128_login_attempt_buckets"
branch_labels = None
depends_on = None


def upgrade():
    cursor = dbapi_cursor(op.get_bind())
    try:
        plan = apply_project_company_links(cursor)
    finally:
        cursor.close()
    print("PROJECT_COMPANY_LINKS " + json.dumps({
        "applied": plan["applied"],
        "skipped": plan.get("skipped", 0),
    }, ensure_ascii=False))


def downgrade():
    raise RuntimeError("Project company links must not be discarded")
