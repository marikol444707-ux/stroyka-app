"""Rehearse the release chain after 0142 in a new socket-only cluster from a trusted sanitized archive."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

import psycopg2

ROOT = Path(__file__).resolve().parents[1]


def rehearse(archive):
    with archive.open('rb') as stream:
        if stream.read(5) != b'PGDMP':
            raise ValueError('Expected a sanitized custom-format PostgreSQL dump')
    with tempfile.TemporaryDirectory(dir='/tmp') as temp:
        home = Path(temp)
        repo = home/'sandbox'
        repo.mkdir()
        data = home/'data'
        config = dict(host=temp, port=6547, user='rehearsal', dbname='rehearsal')
        env = dict(PATH=os.environ['PATH'], PYTHONPATH=str(repo), HOME=temp, PYTHONDONTWRITEBYTECODE='1',
                   STROYKA_APP_ROOT=str(repo), DEPLOY_LOCK_FILE=str(home/'lock'), GIT_CONFIG_NOSYSTEM='1',
                   PGHOST=temp, PGPORT='6547', PGUSER='rehearsal', PGDATABASE='rehearsal')

        def run(*cmd):
            proc = subprocess.run(cmd, cwd=repo, env=env, capture_output=True, text=True, timeout=900)
            if proc.returncode:
                raise RuntimeError(f'{cmd[0]} failed at {step} (exit {proc.returncode})')
            return proc.stdout.strip()

        def commit(title):
            run('git','add','.')
            run('git','-c','user.name=Test','-c','user.email=test@local.invalid','commit','-qm',title)
            return run('git','rev-parse','HEAD')

        step = 'init'
        run('initdb','--no-locale','-E','UTF8','-A','trust','-U','rehearsal','-D',data)
        run('pg_ctl','-D',data,'-o',f"-F -h '' -k {temp} -p 6547",'-l',home/'log','-w','start')
        try:
            step = 'restore'
            run('createdb','rehearsal')
            run('pg_restore','--exit-on-error','--no-owner','--no-privileges','-d','rehearsal',archive)
            db = psycopg2.connect(**config)
            db.autocommit = True
            try:
                def query(sql):
                    with db.cursor() as cur:
                        cur.execute(sql)
                        return cur.fetchall()

                def version():
                    return query('SELECT version_num FROM alembic_version')

                if version() != [('0142_retention_status',)]:
                    raise ValueError('Expected one revision 0142_retention_status')
                duplicates = query("""SELECT count(*) FROM (SELECT company_id,name FROM projects
                    WHERE company_id IS NOT NULL AND name IS NOT NULL GROUP BY 1,2 HAVING count(*)>1) d""")[0][0]
                if duplicates:
                    raise ValueError(f'Duplicate project groups: {duplicates}')
                numbers = 'SELECT id,agreement_number FROM unexpected_works WHERE agreement_number IS NOT NULL'
                before = dict(query(numbers))
                step = 'prepare temporary git history'
                shutil.copy(ROOT/'alembic.ini',repo)
                shutil.copytree(ROOT/'migrations',repo/'migrations',ignore=shutil.ignore_patterns(
                    '__pycache__','*.pyc','[0-9][0-9][0-9][0-9]_*.py'))
                (repo/'backend').mkdir()
                (repo/'backend/__init__.py').write_text('__path__.append('+repr(str(ROOT/'backend'))+')')
                (repo/'backend/db.py').write_text('DB_CONFIG = '+repr(config))
                # Never copy the real deploy script. Require the rollback wrapper to bypass Alembic.
                (repo/'deploy.sh').write_text('set -eu\npython3 -m alembic upgrade head\ntouch "$HOME/ok"\n')
                source = ROOT/'migrations/versions'
                versions = repo/'migrations/versions'
                for path in source.glob('*.py'):
                    if path.name[:4].isdigit() and int(path.name[:4]) <= 142:
                        shutil.copy(path,versions)
                run('git','init','-q','-b','main')
                run('git','remote','add','origin',str(repo))
                old = commit('0142')
                receipts = "SELECT count(*),coalesce(sum(amount),0) FROM project_payments"
                before_receipts = query(receipts)
                elapsed = {}
                release = '0188_supply_delivery_destination'
                for n in range(143, int(release[:4]) + 1):
                    path, = source.glob(f'{n:04d}_*.py')
                    shutil.copy(path,versions)
                    step = path.stem
                    start = time.monotonic()
                    run(sys.executable,'-m','alembic','upgrade',step)
                    elapsed[step] = round(time.monotonic()-start,3)
                    if version() != [(step,)]:
                        raise RuntimeError(f'Unexpected version after {step}')
                step = 'repeat upgrade'
                run(sys.executable,'-m','alembic','upgrade','head')
                if (query(receipts) != before_receipts
                        or query("SELECT 1 FROM customer_act_payments LIMIT 1")
                        or query("SELECT 1 FROM customer_advance_entries LIMIT 1")
                        or query("SELECT 1 FROM supplier_goods_returns LIMIT 1")
                        or query("SELECT 1 FROM supplier_goods_return_credits LIMIT 1")
                        or query("SELECT 1 FROM supplier_main_goods_returns LIMIT 1")
                        or query("SELECT 1 FROM supplier_main_return_credits LIMIT 1")
                        or query("SELECT 1 FROM customer_ks3_items LIMIT 1")
                        or query("SELECT 1 FROM warehouse_invoices WHERE receipt_order_header IS NOT NULL LIMIT 1")):
                    raise RuntimeError('Upgrade changed prior receipts or linked old documents')
                after = dict(query(numbers))
                missing = query("""SELECT count(*) FROM unexpected_works WHERE agreement_number IS NULL
                    AND company_id IS NOT NULL AND project_id IS NOT NULL
                    AND status IN ('Утверждено','Утверждено отдельной допработой')""")[0][0]
                if missing or any(after.get(k)!=v for k,v in before.items()):
                    raise RuntimeError(f'Check agreement numbering, missing: {missing}')
                columns = [r[0] for r in query("""SELECT column_name FROM information_schema.columns
                    WHERE table_schema='public' AND table_name='api_errors'
                    AND column_name IN ('owner_scope','company_id','project_id') ORDER BY 1""")]
                if len(columns) != 3:
                    raise RuntimeError('Incomplete api_errors schema')
                step = 'application rollback'
                commit(release[:4])
                run('bash',ROOT/'scripts/auto-deploy-remote.sh','--apply-only',old)
                if (not (home/'ok').exists() or run('git','rev-parse','HEAD')!=old
                        or version()!=[(release,)] or dict(query(numbers))!=after
                        or query(receipts) != before_receipts
                        or query("SELECT 1 FROM warehouse_invoices WHERE receipt_order_header IS NOT NULL LIMIT 1")):
                    raise RuntimeError('Rollback verification failed')
                return dict(seconds=elapsed,duplicate_groups=duplicates,api_columns=columns,
                            numbered=len(after),missing_numbers=missing,rollback_verified=True)
            finally:
                db.close()
        finally:
            step = 'shutdown'
            run('pg_ctl','-D',data,'-m','immediate','-w','stop')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    print(json.dumps(rehearse(parser.parse_args().archive.resolve(strict=True))))
