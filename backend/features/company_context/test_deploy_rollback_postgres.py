"""Exercise the actual rollback script in a disposable checkout and database."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from contextlib import closing

import psycopg2
from ..supplier_access.test_postgres_chain_support import connection_settings, _assert_empty_database


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'Requires disposable PostgreSQL')
class DeployRollbackTests(unittest.TestCase):
    def test_restore_older_code_preserves_known_schema_and_rejects_unknown_revision(self):
        settings = connection_settings(os.environ)
        script = Path(__file__).resolve().parents[3] / 'scripts/auto-deploy-remote.sh'
        with tempfile.TemporaryDirectory() as folder, closing(psycopg2.connect(**settings)) as db:
            db.autocommit = True
            _assert_empty_database(db, settings)
            repo = Path(folder)/'checkout'
            repo.mkdir()
            env = dict(PATH=os.environ['PATH'], HOME=folder, PYTHONPATH=str(repo),
                       GIT_CONFIG_NOSYSTEM='1', STROYKA_APP_ROOT=str(repo),
                       DEPLOY_LOCK_FILE=str(repo.parent/'roll.lock'), PYTHONDONTWRITEBYTECODE='1')

            def run(*cmd, check=True):
                result = subprocess.run(cmd, env=env, cwd=repo, text=True, capture_output=True, timeout=45)
                if check:
                    self.assertEqual(result.returncode, 0, result.stdout+result.stderr)
                return result

            (repo/'backend').mkdir()
            (repo/'backend/__init__.py').touch()
            (repo/'backend/db.py').write_text('DB_CONFIG = '+repr(settings))
            (repo/'migrations/versions').mkdir(parents=True)
            (repo/'migrations/versions/base.py').write_text("revision='0142_retention_status'\ndown_revision=None\n")
            (repo/'migrations/env.py').write_text("raise RuntimeError('normal upgrade invoked')")
            (repo/'alembic.ini').write_text('[alembic]\nscript_location=migrations\n')
            (repo/'deploy.sh').write_text('set -eu\npython3 -m alembic upgrade head\necho ready > "$HOME/result"\n')
            run('git','init','-q','-b','main')
            run('git','remote','add','origin',str(repo))
            run('git','add','.')
            run('git','-c','user.name=Fixture','-c','user.email=test@local.invalid','commit','-qm','fixture')
            old = run('git','rev-parse','HEAD').stdout.strip()
            # The newer graph exists only in the commit being rolled back.
            def release(rev, parent):
                (repo/f'migrations/versions/{rev}.py').write_text(
                    f"revision={rev!r}\ndown_revision={parent!r}\n")
                run('git','add','.')
                run('git','-c','user.name=Fixture','-c','user.email=test@local.invalid','commit','-qm',rev)

            release('0147_project_agreements', '0142_retention_status')
            release('future_schema', '0147_project_agreements')
            newer = run('git','rev-parse','HEAD').stdout.strip()
            with db.cursor() as cur:
                cur.execute("CREATE TABLE alembic_version(version_num varchar(32) PRIMARY KEY)")
                cur.execute("INSERT INTO alembic_version VALUES ('0147_project_agreements')")
                run('bash',str(script),'--apply-only',old)
                self.assertEqual((Path(folder)/'result').read_text().strip(), 'ready')
                cur.execute("SELECT version_num FROM alembic_version")
                self.assertEqual(cur.fetchall(), [('0147_project_agreements',)])
                run('git','reset','--hard',newer)
                cur.execute("UPDATE alembic_version SET version_num='future_schema'")
                run('bash',str(script),'--apply-only',old)
                cur.execute('SELECT version_num FROM alembic_version')
                self.assertEqual(cur.fetchall(), [('future_schema',)])
                run('git','reset','--hard',newer)
                cur.execute("UPDATE alembic_version SET version_num='unknown_revision'")
                failure = run('bash',str(script),'--apply-only',old,check=False)
                self.assertNotEqual(failure.returncode, 0)
                self.assertIn('normal upgrade invoked',failure.stderr)
