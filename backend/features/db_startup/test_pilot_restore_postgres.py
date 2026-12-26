"""09.2: rehearse startup and logical restore only on a disposable local cluster.

Set STROYKA_PILOT_PGPORT explicitly. Requires CREATEDB and matching pg_dump
and pg_restore on PATH. Never use an application database or file directory.
"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from decimal import Decimal
from hashlib import sha256
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from time import monotonic
import unittest
from unittest.mock import patch
from uuid import uuid4

from fastapi import HTTPException
import psycopg2
from psycopg2.extras import RealDictCursor

from backend.auth import _pending_two_factor_action
from backend.features.agent_jobs.schema import ensure_agent_jobs_schema
from backend.features.db_startup import schema
from backend.features.explicit_company import bootstrap_users, company_backfill
from backend.features.platform_admin import support_data_access as support


@unittest.skipUnless(os.getenv('STROYKA_PILOT_PGPORT'), 'requires disposable local PostgreSQL')
class PilotRestoreTests(unittest.TestCase):
    def setUp(self):
        self.port = int(os.environ['STROYKA_PILOT_PGPORT'])
        self.admin = self.connect('postgres')
        self.admin.autocommit = True
        self.addCleanup(self.admin.close)
        self.source = self.new_database()
        self.target = self.new_database()
        work = TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)

    def connect(self, name):
        return psycopg2.connect(host='127.0.0.1', hostaddr='127.0.0.1', port=self.port,
                                dbname=name, connect_timeout=5, options='-c statement_timeout=30000')

    def new_database(self):
        name = 'restore_' + uuid4().hex
        with self.admin.cursor() as cur:
            cur.execute('CREATE DATABASE ' + name + ' TEMPLATE template0')
        self.addCleanup(self.drop_database, name)
        return name

    def drop_database(self, name):
        with self.admin.cursor() as cur:
            cur.execute('DROP DATABASE ' + name)

    @contextmanager
    def cursor(self, name, factory=None):
        with closing(self.connect(name)) as conn, conn, conn.cursor(cursor_factory=factory) as cur:
            yield cur

    def initialize(self, name):
        def local_db():
            return self.connect(name)

        users = [('Тест', 'pilot@example.invalid', uuid4().hex, 'директор')]
        with patch.object(schema, 'get_db', local_db), patch.object(bootstrap_users, 'BOOTSTRAP_USERS', users):
            schema.init_db()
            ensure_agent_jobs_schema(local_db)

    def populate(self):
        (self.root / 'original').mkdir()
        (self.root / 'original' / 'bill.txt').write_bytes(b'pilot-11 invoice 1000.05')
        with self.cursor(self.source) as cur:
            cur.execute("""
                INSERT INTO companies(id,name,platform_account_id) VALUES(11,'А',1),(12,'Б',1);
                INSERT INTO projects(company_id,name) VALUES(11,'Цех'),(12,'Цех'),(11,'Секция');
                INSERT INTO materials(name,unit,project,quantity,company_id) VALUES
                    ('Труба','м','Секция',12.5,NULL),('Труба','м','Цех',7,NULL),('Труба','м','Цех',4,12);
                INSERT INTO supplier_invoices(company_id,project_name,amount,paid_amount,file_url)
                    VALUES(11,'Цех',1000.05,400,'bill.txt'),(12,'Цех',200,199.95,NULL);
                INSERT INTO project_payments(company_id,project_name,amount)
                    VALUES(11,'Цех',100.05),(11,'Цех',199.95),(12,'Цех',400);
            """)
            preview = company_backfill.apply_backfill(cur, write=False)
            self.assertEqual(preview['counts']['materials']['ambiguous'], 1)
            self.assertEqual(preview['counts']['materials']['assign'], 1)
            cur.execute("SELECT count(*) FROM materials WHERE company_id IS NULL")
            self.assertEqual(cur.fetchone()[0], 2)
            company_backfill.apply_backfill(cur, write=True)
            self.assertEqual(company_backfill.apply_backfill(cur, write=True)['applied'], 0)
        with self.cursor(self.source, RealDictCursor) as cur:
            actor = dict(id=91, name='Тест', role='platform_admin')
            session = support.open_support_session(cur, actor, dict(
                companyId=11, reason='Проверка истории', expiresInMinutes=5))['session']
            self.assertEqual(session['accessMode'], 'read')
            key = session['id']
            self.assertEqual(support._load_owned_session(cur, actor, key)['company_id'], 11)
            cur.execute("UPDATE support_data_access_sessions SET expires_at=now()-interval '1 second' WHERE id=%s",
                        (key,))
            with self.assertRaises(HTTPException) as expired:
                support._load_owned_session(cur, actor, key)
            self.assertEqual(expired.exception.status_code, 403)

    def snapshot(self, name):
        queries = {
            'catalog': """SELECT table_name,column_name,data_type,is_nullable FROM information_schema.columns
                          WHERE table_schema='public' ORDER BY table_name,column_name""",
            'seeds': """SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM user_company_roles),
                        (SELECT count(*) FROM material_norms), (SELECT count(*) FROM site_price_rules)""",
            'roles': 'SELECT id,company_id,role FROM users ORDER BY id',
            'projects': 'SELECT id,company_id,name FROM projects ORDER BY id',
            'stock': 'SELECT id,company_id,project,quantity FROM materials ORDER BY id',
            'money': 'SELECT company_id,count(*),sum(amount) FROM project_payments GROUP BY 1 ORDER BY 1',
            'debt': 'SELECT company_id,amount-paid_amount,file_url FROM supplier_invoices ORDER BY id',
            'sessions': 'SELECT company_id,status FROM support_data_access_sessions ORDER BY id',
            'audit': 'SELECT company_id,actor_user_id,action,entity_id FROM platform_audit_log ORDER BY id',
        }
        with self.cursor(name) as cur:
            result = {}
            for key, query in queries.items():
                cur.execute(query)
                result[key] = cur.fetchall()
            return result

    def restore(self):
        archive = self.root / 'pilot.dump'
        # Never inherit a service definition, DSN or alternate target host.
        env = {k: os.environ[k] for k in ('PATH', 'PGUSER', 'PGPASSWORD', 'LD_LIBRARY_PATH') if k in os.environ}
        common = ['--host=127.0.0.1', '--port=' + str(self.port), '--no-password']
        subprocess.run(['pg_dump', *common, '-Fc', '-f', archive, self.source],
                       env=env, check=True, timeout=60)
        shutil.copytree(self.root / 'original', self.root / 'backup')
        # Simulate a bad change after backup. A comparison against the live
        # source or copying its file instead of the saved copy must fail.
        with self.cursor(self.source) as cur:
            cur.execute("UPDATE supplier_invoices SET paid_amount=amount WHERE company_id=11")
            cur.execute("UPDATE materials SET quantity=0 WHERE company_id=11")
        (self.root / 'original' / 'bill.txt').write_bytes(b'changed')
        subprocess.run(['pg_restore', *common, '--exit-on-error', '--no-owner', '--no-privileges',
                        '-d', self.target, archive], env=env, check=True, timeout=60)
        shutil.copytree(self.root / 'backup', self.root / 'restored')

    def test_clean_populated_and_restored(self):
        self.initialize(self.source)
        blank = self.snapshot(self.source)
        self.assertEqual(blank['seeds'][0][:2], (1, 1))
        self.initialize(self.source)
        self.assertEqual(self.snapshot(self.source), blank)
        self.populate()
        before = self.snapshot(self.source)
        self.assertEqual([r[1:] for r in before['stock']],
                         [(11, 'Секция', 12.5), (None, 'Цех', 7), (12, 'Цех', 4)])
        self.assertEqual(before['money'], [(11, 2, 300), (12, 1, 400)])
        self.assertEqual(before['debt'], [(11, Decimal('600.05'), 'bill.txt'), (12, Decimal('0.05'), None)])
        self.assertEqual(before['sessions'], [(11, 'expired')])
        self.assertEqual(before['audit'], [(11, 91, 'support_data_access_opened', 1)])
        self.initialize(self.source)
        self.assertEqual(before, self.snapshot(self.source))
        start = monotonic()
        self.restore()
        print(f'Local dump, restore and file copy: {monotonic()-start:.3f}s')
        modified = self.snapshot(self.source)
        self.assertNotEqual(before['debt'], modified['debt'])
        self.assertNotEqual(before['stock'], modified['stock'])
        self.assertEqual(before, self.snapshot(self.target))
        self.initialize(self.target)
        after = self.snapshot(self.target)
        self.assertEqual(before, after)
        for folder in ('backup', 'restored'):
            path = self.root / folder / after['debt'][0][2]
            self.assertEqual(sha256(path.read_bytes()).digest(), sha256(b'pilot-11 invoice 1000.05').digest())
        for role in (after['roles'][0][2], 'бухгалтер', 'platform_admin'):
            self.assertEqual(_pending_two_factor_action({'role': role}), 'setup')
            self.assertEqual(_pending_two_factor_action(dict(role=role, two_factor_enabled=True,
                                                            two_factor_secret='synthetic')), 'challenge')
        start = monotonic()
        with ThreadPoolExecutor(max_workers=5) as pool:
            for sample in pool.map(self.snapshot, [self.target]*5):
                self.assertEqual(sample, before)
        print(f'Five concurrent snapshots: {monotonic()-start:.3f}s')
        with self.cursor(self.target) as cur:
            cur.execute("INSERT INTO materials(name,company_id) VALUES('Тест',11) RETURNING id")
            self.assertGreater(cur.fetchone()[0], max(row[0] for row in before['stock']))
