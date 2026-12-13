#!/usr/bin/env bash
# Run with PGDATABASE and the operator's libpq connection settings, never a password argument.
set -euo pipefail
: "${PGDATABASE:?Укажите имя проверяемой базы в PGDATABASE}"
exec python3 - <<'PY'
import json
import os
import sys
from contextlib import closing
import psycopg2

tables = ('interim_acts','work_journal','staff','pricelist_items','materials',
          'piecework','room_works','brigade_contract_items')

def report(cur):
    def rows(sql, args=()):
        cur.execute(sql,args)
        return cur.fetchall()
    def ids(sql):
        return [row[0] for row in rows(sql)]
    def column(table, name, fallback='NULL::int'):
        present = rows("""SELECT EXISTS(SELECT FROM information_schema.columns
                            WHERE table_schema='public' AND table_name=%s AND column_name=%s)""",
                       (table,name))[0][0]
        return name if present else fallback

    cur.execute("SET LOCAL search_path = pg_catalog, public")
    cur.execute("SET LOCAL lock_timeout = '5s'")
    cur.execute("SET LOCAL statement_timeout = '60s'")
    if rows("SHOW transaction_read_only")[0][0] != 'on':
        raise RuntimeError('Требуется транзакция только для чтения')
    sizes = dict(rows("""SELECT t,pg_total_relation_size(to_regclass('public.'||t))
                         FROM unnest(%s::text[]) AS t""",(list(tables),)))
    result = dict(read_only=True, table_bytes=sizes)
    result['unbounded_invites_by_role'] = rows("""
        SELECT role, count(*) FROM invite_codes
        WHERE used IS NOT TRUE AND expires_at IS NULL
        GROUP BY role ORDER BY role""") if rows("SELECT to_regclass('public.invite_codes')")[0][0] else []
    result['duplicate_projects'] = rows("""
        SELECT company_id,array_agg(id ORDER BY id) FROM projects
        WHERE company_id IS NOT NULL AND name IS NOT NULL
        GROUP BY company_id,name HAVING count(*)>1 ORDER BY company_id,min(id)""")
    result['unowned_pricelists'] = ids(f"""
        WITH links AS (
          SELECT {column('projects','pricelist_id')} AS id,company_id FROM projects
          UNION ALL SELECT {column('brigade_contracts','pricelist_id')},company_id FROM brigade_contracts
        ), owners AS (
          SELECT id FROM links WHERE id IS NOT NULL GROUP BY id
          HAVING count(DISTINCT company_id)=1 AND count(*)=count(company_id)
        ), price AS (
          SELECT id,{column('pricelists','company_id')} AS company_id,
                 {column('pricelists','ownership_review','false')} AS review FROM pricelists
        )
        SELECT id FROM price p WHERE p.company_id IS NULL
          AND (review IS NOT FALSE OR NOT EXISTS (SELECT FROM owners o WHERE o.id=p.id))
        ORDER BY id""")
    result['unowned_overrides'] = ids(f"""
        WITH overrides AS (
          SELECT id,project_name,estimate_id,{column('material_norm_overrides','company_id')} AS company_id,
                 {column('material_norm_overrides','ownership_review','false')} AS review
          FROM material_norm_overrides
        )
        SELECT id FROM overrides m WHERE m.company_id IS NULL AND
          (review IS NOT FALSE OR CASE WHEN estimate_id IS NOT NULL THEN NOT EXISTS (
            SELECT FROM estimates e WHERE e.id=m.estimate_id AND e.project_name=m.project_name
                                            AND e.company_id IS NOT NULL)
          ELSE NOT EXISTS (SELECT FROM projects p WHERE p.name=m.project_name GROUP BY name
                           HAVING count(*)=1 AND min(company_id) IS NOT NULL) END)
        ORDER BY id""")
    result['changed_agreements'] = rows(f"""
        WITH src AS (
          SELECT id,company_id,project_id,status,{column('unexpected_works','agreement_number')} AS n
          FROM unexpected_works
        ), printed AS (
          SELECT *,row_number() OVER (PARTITION BY company_id,project_id ORDER BY id) AS old
          FROM src WHERE status IN ('Утверждено','Утверждено отдельной допработой')
        ), predicted AS (
          SELECT id,old,CASE WHEN company_id IS NULL OR project_id IS NULL OR EXISTS
            (SELECT FROM src s WHERE s.company_id=p.company_id AND s.project_id=p.project_id AND s.n IS NOT NULL)
            THEN n ELSE old END AS future FROM printed p
        ) SELECT id,old,future FROM predicted WHERE old IS DISTINCT FROM future ORDER BY id""")
    result['acts_becoming_paid'] = ids("""
        SELECT id FROM interim_acts a WHERE status='Частично оплачен'
         AND retention_amount>retention_released AND paid_amount IS NOT NULL
         AND paid_amount+retention_amount-retention_released
           + COALESCE((SELECT sum(amount) FROM performer_advance_allocations WHERE act_id=a.id),0)
           + COALESCE((SELECT sum(amount-refunded) FROM tool_deduction_allocations WHERE act_id=a.id),0)
           = total_amount ORDER BY id""")
    return result

try:
    with closing(psycopg2.connect(dbname=os.environ['PGDATABASE'],connect_timeout=5,
                                  options='-c default_transaction_read_only=on')) as db:
        db.set_session(readonly=True,isolation_level='REPEATABLE READ')
        with db.cursor() as cur:
            print(json.dumps(report(cur),ensure_ascii=False,sort_keys=True,indent=2))
except psycopg2.Error as error:
    sys.exit('Проверка прервана. Проверьте подключение, права чтения и наличие схемы 0139. SQLSTATE '+
             (error.pgcode or 'недоступен'))
PY
