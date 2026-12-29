"""Isolated rehearsal with the legacy catalog and real PostgreSQL DDL."""
from contextlib import closing
from importlib import import_module
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

import psycopg2
from ..supplier_access.test_postgres_chain_support import connection_settings, _assert_empty_database

ROOT = Path(__file__).resolve().parents[3]
MONEY = import_module('migrations.versions.0143_exact_money')


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'Needs disposable PostgreSQL')
class ReleaseChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.settings = connection_settings(os.environ)
        cls.db = psycopg2.connect(**cls.settings)
        cls.addClassCleanup(cls.db.close)
        cls.db.autocommit = True
        _assert_empty_database(cls.db, cls.settings)
        cls.env = dict(PATH=os.environ['PATH'], PYTHONPATH=str(ROOT),
                       PGDATABASE=cls.settings['dbname'], PGHOST=cls.settings['host'],
                       PGPORT=cls.settings['port'], PGUSER=cls.settings['user'],
                       PYTHONDONTWRITEBYTECODE='1', LC_ALL='C.UTF-8')
        with cls.db.cursor() as cur:
            cur.execute("""
                CREATE TABLE api_errors(id serial primary key,method text,path text,status_code int,error_type text,
                    error_message text,user_id int,user_name text,user_role text,created_at timestamp default now());
                INSERT INTO api_errors(path) VALUES ('/before');
                CREATE TABLE projects(id int PRIMARY KEY, name text, company_id int, pricelist_id int);
                CREATE TABLE companies(id int PRIMARY KEY);
                CREATE TABLE demo_requests(id serial PRIMARY KEY);
                CREATE TABLE company_payments(id serial PRIMARY KEY,company_id int,amount numeric,status text);
                CREATE TABLE users(id int PRIMARY KEY);
                CREATE TABLE supply_requests(id int PRIMARY KEY,company_id int,project text);
                CREATE TABLE supply_deliveries(id int PRIMARY KEY,company_id int,project text);
                INSERT INTO supply_requests VALUES (91,2,'Участок'),(92,2,'Основной склад');
                INSERT INTO supply_deliveries VALUES (93,2,'Участок'),(94,2,'Основной склад');
                CREATE TABLE warehouse_invoices(id int PRIMARY KEY, company_id int);
                INSERT INTO warehouse_invoices VALUES (81,2),(82,NULL);
                CREATE TABLE warehouse_receipt_lots(id int PRIMARY KEY);
                CREATE TABLE suppliers(id int PRIMARY KEY);
                CREATE TABLE supplier_invoices(id int PRIMARY KEY);
                CREATE TABLE supplier_payment_operations(id bigint PRIMARY KEY);
                CREATE TABLE project_documents(id serial PRIMARY KEY,company_id int,project_id int);
                CREATE TABLE file_ownership(id serial PRIMARY KEY,company_id int,project_id int);
                CREATE TABLE project_payments(id serial PRIMARY KEY,company_id int,project_name text,
                                              amount numeric(14,2),note text);
                INSERT INTO project_payments(company_id,project_name,amount,note)
                    VALUES(2,'Участок',71.15,'До обновления');
                CREATE TABLE brigade_contracts(id int,company_id int,pricelist_id int);
                CREATE TABLE pricelists(id int, name text);
                CREATE TABLE material_norms(id int);
                CREATE TABLE material_norm_overrides(id int, work_name text, project_name text,estimate_id int);
                CREATE TABLE estimates(id int,project_name text,company_id int);
                CREATE TABLE unexpected_works(id int,company_id int,project_id int,status text,approved_at timestamp);
                CREATE TABLE performer_advance_allocations(act_id int,amount numeric);
                CREATE TABLE tool_deduction_allocations(act_id int,amount numeric,refunded numeric);
                CREATE TABLE invite_codes(role text, code text, used boolean, expires_at timestamp);
                INSERT INTO invite_codes VALUES ('директор','private1',false,NULL),
                      ('директор','private2',true,NULL), ('мастер','private3',false,now()+interval '7 days');
                CREATE TABLE ai_tasks(id int, status text);
                CREATE TABLE alembic_version(version_num varchar(32) primary key);
                INSERT INTO alembic_version VALUES ('0139_repair_company_ai');
                INSERT INTO projects VALUES(1,'Контур',2,10),(2,'Контур',3,10),(3,'Участок',2,20);
                INSERT INTO pricelists VALUES(10,'Спорный'),(20,'Рабочий'),(30,'Без связей');
                INSERT INTO material_norm_overrides VALUES (40,'Строка','Контур',NULL),(41,'Строка','Участок',NULL);
                INSERT INTO unexpected_works VALUES
                  (51,2,1,'Утверждено','2026-01-02'),(52,2,1,'Аннулировано',NULL),
                  (53,2,1,'Утверждено отдельной допработой','2026-01-01');
            """)
            for table, columns in MONEY.COLUMNS.items():
                fields = ','.join(c+' double precision' for c in columns)
                cur.execute(f'CREATE TABLE {table}(id int,{fields})')
            cur.execute("""ALTER TABLE interim_acts ADD COLUMN company_id int, ADD COLUMN status text,
                ADD COLUMN retention_amount numeric, ADD COLUMN retention_released numeric;
                INSERT INTO interim_acts VALUES(61,33.33,0,2,'Частично оплачен',33.33,0);
                INSERT INTO work_journal(id,total) VALUES (72,33.33);""")

    def precheck(self):
        res = subprocess.run(['bash', str(ROOT/'scripts/precheck_release_508.sh')],
                             capture_output=True,text=True,env=self.env,timeout=15)
        self.assertEqual(res.returncode, 0, res.stderr)
        report = json.loads(res.stdout)
        self.assertTrue(report['read_only'])
        self.assertEqual(set(report['table_bytes']),set(MONEY.COLUMNS))
        return report

    def test_a_read_only_precheck(self):
        with self.db.cursor() as cur:
            cur.execute("INSERT INTO projects VALUES(4,'Участок',2,NULL)")
            try:
                report = self.precheck()
                self.assertEqual(report['unbounded_invites_by_role'], [['директор', 1]])
                self.assertNotIn('private',str(report))
                self.assertEqual(report['duplicate_projects'], [[2,[3,4]]])
                self.assertEqual(report['unowned_pricelists'], [10,30])
                self.assertEqual(report['unowned_overrides'], [40,41])
                self.assertEqual(report['changed_agreements'], [])
                self.assertEqual(report['acts_becoming_paid'], [61])
                cur.execute("SELECT status FROM interim_acts WHERE id=61")
                self.assertEqual(cur.fetchone()[0],'Частично оплачен')
            finally:
                cur.execute("DELETE FROM projects WHERE id=4")

    def test_b_money_timeout_rolls_back_all_tables(self):
        with closing(psycopg2.connect(**self.settings)) as reader, reader.cursor() as hold:
            hold.execute('SELECT id FROM work_journal LIMIT 1')
            with closing(psycopg2.connect(**self.settings)) as writer, writer.cursor() as cur:
                cur.execute("SET LOCAL lock_timeout='200ms'")
                cur.execute("SET LOCAL statement_timeout='8s'")
                start = time.monotonic()
                with patch.object(MONEY.op,'execute',cur.execute):
                    with self.assertRaises(psycopg2.errors.LockNotAvailable):
                        MONEY.upgrade()
                self.assertGreaterEqual(time.monotonic()-start,4.8)
                self.assertLess(time.monotonic()-start,10)
                writer.rollback()
                cur.execute("SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND right(column_name,6)='_money'")
                self.assertEqual(cur.fetchone()[0],0)
                cur.execute('SELECT total FROM work_journal WHERE id=72')
                self.assertEqual(cur.fetchone()[0],33.33)

    def test_bounded_legacy_invitations_are_not_extended_on_retry(self):
        # Exercise the SQL twice in separate statements and deliberately move
        # the first expiry closer to today. A second run must not refresh it.
        with closing(psycopg2.connect(**self.settings)) as conn, conn.cursor() as cur:
            cur.execute("SELECT expires_at FROM invite_codes WHERE code='private3'")
            original = cur.fetchone()[0]
            upgrade = import_module('migrations.versions.0146_invite_expiry')
            with patch.object(upgrade.op, 'execute', cur.execute):
                upgrade.upgrade()
                cur.execute("""SELECT code, expires_at, expires_at = LOCALTIMESTAMP + interval '7 days'
                             FROM invite_codes ORDER BY code""")
                rows = cur.fetchall()
                self.assertIs(rows[0][2], True)
                self.assertIsNone(rows[1][1])
                self.assertEqual(rows[2][1], original)
                cur.execute("""UPDATE invite_codes SET expires_at = LOCALTIMESTAMP - interval '1 day'
                               WHERE code='private1' RETURNING expires_at""")
                expired = cur.fetchone()[0]
                upgrade.upgrade()
                cur.execute("SELECT expires_at FROM invite_codes WHERE code='private1'")
                self.assertEqual(cur.fetchone()[0], expired)
                cur.execute("UPDATE invite_codes SET used=true WHERE code='private3' RETURNING used_at, single_use")
                recorded, single = cur.fetchone()
                self.assertIsNotNone(recorded)
                self.assertTrue(single)
            conn.rollback()

    def test_c_upgrade_from_applied_chain_preserves_existing_numbers(self):
        with tempfile.TemporaryDirectory() as folder:
            repo = Path(folder)/'old'
            repo.mkdir()
            shutil.copy(ROOT/'alembic.ini',repo)
            shutil.copytree(ROOT/'migrations',repo/'migrations',ignore=shutil.ignore_patterns('__pycache__','*.pyc'))
            (repo/'backend').mkdir()
            (repo/'backend/__init__.py').write_text('__path__.append(' + repr(str(ROOT/'backend')) + ')')
            (repo/'backend/db.py').write_text('DB_CONFIG = '+repr(self.settings))
            env = dict(self.env, PYTHONPATH=str(repo), HOME=folder,
                       GIT_CONFIG_NOSYSTEM='1',STROYKA_APP_ROOT=str(repo),
                       DEPLOY_LOCK_FILE=str(repo.parent/'roll.lock'))
            def run(*cmd, check=True):
                result = subprocess.run(cmd,env=env,cwd=repo,text=True,capture_output=True,timeout=45)
                if check:
                    self.assertEqual(result.returncode,0,result.stderr[-8000:])
                return result
            def upgrade(head='head',check=True):
                return run(sys.executable,'-m','alembic','upgrade',head,check=check)
            upgrade('0142_retention_status')
            archive = str(repo/'synthetic.dump')
            run('pg_dump','--format=custom','--file',archive)
            result = run(sys.executable, str(ROOT/'scripts/rehearse_list5.py'), archive)
            checked = json.loads(result.stdout)
            self.assertTrue(checked['rollback_verified'])
            self.assertEqual(checked['duplicate_groups'], 0)
            self.assertEqual(checked['missing_numbers'], 0)
            self.assertEqual(sorted(int(step[:4]) for step in checked['seconds']), list(range(143, 189)))
            self.assertIn('0151_site_rate_money', checked['seconds'])
            self.assertIn('0152_hidden_act_review', checked['seconds'])
            self.assertIn('0153_customer_act_payments', checked['seconds'])
            self.assertIn('0154_customer_advances', checked['seconds'])
            self.assertIn('0155_supplier_goods_returns', checked['seconds'])
            self.assertIn('0156_main_goods_returns', checked['seconds'])
            self.assertIn('0157_extra_work_requests', checked['seconds'])
            self.assertIn('0158_control_originals', checked['seconds'])
            self.assertIn('0159_company_cash', checked['seconds'])
            self.assertIn("0160_saby_exchange", checked["seconds"])
            self.assertIn('0161_saby_inbox', checked['seconds'])
            self.assertIn('0162_expense_rejection', checked['seconds'])
            self.assertIn('0163_module_billing', checked['seconds'])
            self.assertIn('0164_supplier_return_batches', checked['seconds'])
            self.assertIn('0165_marketing_drafts', checked['seconds'])
            self.assertIn('0166_marketing_ai', checked['seconds'])
            self.assertIn('0167_marketing_pilot', checked['seconds'])
            self.assertIn('0168_marketing_results', checked['seconds'])
            self.assertIn('0169_marketing_partners', checked['seconds'])
            self.assertIn('0170_marketing_portal', checked['seconds'])
            self.assertIn('0171_marketing_delivery', checked['seconds'])
            self.assertIn('0172_marketing_audience', checked['seconds'])
            self.assertIn('0173_marketing_moderation', checked['seconds'])
            self.assertIn('0174_company_records', checked['seconds'])
            self.assertIn('0175_fresh_runtime_schema', checked['seconds'])
            self.assertIn('0176_staff_assignment_history', checked['seconds'])
            self.assertIn('0177_one_active_estimate', checked['seconds'])
            self.assertIn('0178_customer_ks2_volumes', checked['seconds'])
            self.assertIn('0179_project_document_lifecycle', checked['seconds'])
            self.assertIn('0180_crm_site_handoff', checked['seconds'])
            self.assertIn('0181_quality_remarks_warranty', checked['seconds'])
            self.assertIn('0182_crm_owner_schema', checked['seconds'])
            self.assertIn('0183_user_consents', checked['seconds'])
            self.assertIn('0184_ks_requisites', checked['seconds'])
            self.assertIn('0185_referral_partners', checked['seconds'])
            self.assertIn('0186_receipt_quality_docs', checked['seconds'])
            self.assertIn('0187_receipt_order_header', checked['seconds'])
            self.assertIn('0188_supply_delivery_destination', checked['seconds'])
            self.assertEqual(checked['api_columns'], ['company_id','owner_scope','project_id'])
            with self.db.cursor() as cur:
                cur.execute("SELECT id,agreement_number FROM unexpected_works ORDER BY id")
                self.assertEqual(cur.fetchall(), [(51,2),(52,None),(53,1)])
            upgrade('0146_invite_expiry')
            with self.db.cursor() as cur:
                cur.execute("""INSERT INTO unexpected_works(id,company_id,project_id,status,approved_at)
                    VALUES (54,2,3,'Утверждено','2026-05-01'),(55,2,3,'Утверждено','2026-04-01')""")
            upgrade()
            upgrade()
            with self.db.cursor() as cur:
                cur.execute('SELECT version_num FROM alembic_version')
                self.assertEqual(cur.fetchone()[0],'0188_supply_delivery_destination')
                # Legacy records keep accounting project and no explicit physical decision.
                for table, object_id, main_id in (('supply_requests',91,92), ('supply_deliveries',93,94)):
                    cur.execute(f'SELECT id,company_id,project,delivery_warehouse_target FROM {table} ORDER BY id')
                    self.assertEqual(cur.fetchall(), [(object_id,2,'Участок',None),(main_id,2,'Основной склад',None)])
                    cur.execute(f'UPDATE {table} SET delivery_warehouse_target=%s WHERE id=%s', ('main',object_id))
                    with self.assertRaises(psycopg2.errors.CheckViolation):
                        cur.execute(f'UPDATE {table} SET delivery_warehouse_target=%s WHERE id=%s', ('object',main_id))
                    with self.assertRaises(psycopg2.errors.CheckViolation):
                        cur.execute(f'UPDATE {table} SET delivery_warehouse_target=%s WHERE id=%s', ('unknown',object_id))
                    cur.execute(f'SELECT project,delivery_warehouse_target FROM {table} WHERE id=%s', (object_id,))
                    self.assertEqual(cur.fetchone(), ('Участок','main'))
                    cur.execute(f'UPDATE {table} SET delivery_warehouse_target=NULL WHERE id=%s', (object_id,))
                # Both an owned legacy receipt and an unassigned one survive without
                # inventing a company or implicitly freezing current requisites.
                cur.execute('SELECT id,company_id,receipt_order_header FROM warehouse_invoices ORDER BY id')
                self.assertEqual(cur.fetchall(), [(81,2,None),(82,None,None)])
                cur.execute("SELECT count(*) FROM company_records WHERE company_id IS NULL")
                self.assertEqual(cur.fetchone()[0], 0)
                cur.execute("""SELECT p.company_id,p.amount::text,k.document_id FROM project_payments p
                                LEFT JOIN customer_act_payments k ON k.payment_id=p.id""")
                self.assertEqual(cur.fetchall(), [(2, '71.15', None)])
                cur.execute('SELECT count(*) FROM customer_ks3_items')
                self.assertEqual(cur.fetchone()[0],0)
                from backend.features.api_error_ownership.runtime import insert_api_error
                insert_api_error(cur, method='GET', path='/after', status_code=500, error_type='Test',
                                 error_message='synthetic', owner=dict(ownerScope='company',companyId=2,projectId=1))
                cur.execute('SELECT owner_scope,company_id,project_id FROM api_errors ORDER BY id')
                self.assertEqual(cur.fetchall(),[(None,None,None),('company',2,1)])
                cur.execute('SELECT id,name FROM pricelists ORDER BY id')
                self.assertEqual(len(cur.fetchall()),3)
                cur.execute('SELECT status FROM interim_acts WHERE id=61')
                self.assertEqual(cur.fetchone()[0],'Оплачен')
                cur.execute('INSERT INTO work_journal(id,total) VALUES(73,33.33) RETURNING total,total_money')
                legacy,exact=cur.fetchone()
                self.assertEqual(legacy,float(exact))
                cur.execute('SELECT id,agreement_number FROM unexpected_works ORDER BY id')
                self.assertEqual(cur.fetchall(),[(51,2),(52,None),(53,1),(54,1),(55,2)])
            report=self.precheck()
            self.assertEqual(report['unowned_overrides'],[40])
            self.assertEqual(report['acts_becoming_paid'],[])
            self.assertEqual(report['unbounded_invites_by_role'],[])
