"""Install separately guarded modules on a new local database, before onboarding."""
import argparse
from contextlib import closing
import sys
from pathlib import Path

import psycopg2

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.db import DB_CONFIG
from backend.features.accounting_exception_checks.schema_contract import run_accounting_ownership_schema
from backend.features.brigade_lineage.migration import run_migration as brigade
from backend.features.crm_ownership.migration import run_migration as crm


def prepare(connect, expected_database):
    with closing(connect()) as conn, conn.cursor() as cur:
        cur.execute("SELECT current_database(), inet_server_addr()::text")
        name, address = cur.fetchone()
        if name != expected_database or address not in (None, '127.0.0.1/32', '::1/128'):
            raise RuntimeError("Only the named local database may be initialized")
        cur.execute("SELECT version_num FROM alembic_version")
        if not cur.fetchone():
            raise RuntimeError("Run alembic upgrade head first")
        for table in ('projects', 'staff', 'crm_leads', 'brigade_contract_items',
                      'expenses', 'accountable_payments', 'accountable_expenses'):
            cur.execute(f"SELECT EXISTS(SELECT 1 FROM {table})")
            if cur.fetchone()[0]:
                raise RuntimeError(f"Existing data in {table} requires a separate migration review")
    for run in (crm, brigade):
        with closing(connect()) as conn:
            plan = run(conn)
        if plan['readyCount'] or plan['reviewCount']:
            raise RuntimeError("Existing records require manual review")
        with closing(connect()) as conn:
            run(conn, apply=True, expected_ready_count=0, expected_plan_sha256=plan['planSha256'])
    with closing(connect()) as conn:
        plan = run_accounting_ownership_schema(conn)
    with closing(connect()) as conn:
        result = run_accounting_ownership_schema(conn, apply=True,
            expected_change_count=plan['changeCount'], expected_plan_sha256=plan['planSha256'])
        if not result['schemaReady']:
            raise RuntimeError("Accounting setup failed")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--empty-database', required=True)
    args = parser.parse_args()
    prepare(lambda: psycopg2.connect(**DB_CONFIG), args.empty_database)
    print("Local company schemas ready")
