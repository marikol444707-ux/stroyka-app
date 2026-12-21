from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timedelta
from importlib import import_module
import os
import unittest
from unittest.mock import patch
from uuid import uuid4

from fastapi import FastAPI, Depends, HTTPException
from fastapi.testclient import TestClient

from . import test_drafts as drafts
from .pilot import ADMIN, VIEW, MOSCOW, register_pilot
from .pilot_config import targets

RUN = str(uuid4())
FLAGS = dict(MARKETING_EDITOR_ENABLED='1', MARKETING_PILOT_ENABLED='1',
             MARKETING_PILOT_RUN=RUN, MARKETING_PILOT_COMPANIES='11,12,13,1')
DAY = datetime(2026,12,20,15,tzinfo=MOSCOW)
FORM = dict(version=1,companyId=11,starts='2026-12-20',ends='2026-12-24',
            interval=3,audience='director',confirmed=True,run=RUN)


class PilotGuard(unittest.TestCase):
    def test_default_off_and_no_unscoped_mode(self):
        with patch.dict(os.environ, FLAGS):
            self.assertEqual(targets(), [11,12,13])
            for key in FLAGS:
                with patch.dict(os.environ,{key:''}):
                    self.assertEqual(targets(), [])


@unittest.skipUnless(os.getenv('COMPANY_CONTEXT_RUN_POSTGRES_INTEGRATION') == '1' and drafts.DB,
                     'dedicated PostgreSQL required')
class PilotTests(unittest.TestCase):
    connection = drafts.DraftStoreTests.connection
    cleanup_schema = drafts.DraftStoreTests.cleanup_schema
    put = drafts.DraftStoreTests.put
    audit = drafts.DraftStoreTests.audit

    def setUp(self):
        drafts.DraftStoreTests.setUp(self)
        self.enterContext(patch.dict(os.environ, FLAGS))
        self.clock = self.enterContext(patch('backend.features.marketing.pilot._now',return_value=DAY))
        with closing(self.connection()) as db, db.cursor() as cur:
            for _ in range(2):
                cur.execute(import_module('migrations.versions.0167_marketing_pilot').SCHEMA_SQL)
            cur.execute("""CREATE TABLE companies(id int,name text,is_demo bool,active bool,
                            suspended_at date,platform_account_id int);
                            INSERT INTO companies VALUES (11,'А',true,true,null,33),(12,'Б',true,true,null,33),
                            (13,'Клиент',false,true,null,33),(14,'Вне списка',true,true,null,33);
                            CREATE TABLE platform_company_features(company_id int, feature_code text, enabled bool);
                            CREATE TABLE platform_billing_documents(company_id int,status text,module_lines jsonb,
                                module_payment_id int,period_end date)""")
        self.viewer = dict(id=301,companyId=11,role='директор')
        app=FastAPI()

        def scoped():
            return self.viewer

        def roles(*allowed,dependency=lambda: self.actor):
            def auth(user=Depends(dependency)):
                if user['role'] not in allowed:
                    raise HTTPException(403)
                return user
            return auth

        def log(cur,*args,**kwargs):
            if getattr(self,'fail_launch',False):
                raise RuntimeError('audit')
            cur.execute('INSERT INTO history VALUES (0)')

        register_pilot(app,self.connection,roles,scoped,log)
        self.client = self.enterContext(TestClient(app))
        self.draft_id=self.url.rsplit('/',1)[1]
        self.assertEqual(self.put(0,topic='supply',advertiser='').status_code,200)

    def launch(self, **changes):
        return self.client.post(ADMIN+'/launch/'+self.draft_id,json={**FORM,**changes})

    def issue(self, action='offer', ticket=None, **headers):
        h={'X-Company-Id':str(self.viewer['companyId']),'X-Company-Mode':'company',**headers}
        return self.client.put(VIEW+'/'+(ticket or str(uuid4())),headers=h,json={'action':action})

    def test_role_matrix_and_demo_eligibility(self):
        self.assertEqual([c['id'] for c in self.client.get(ADMIN).json()['companies']], [11,12])
        for changes in (dict(companyId=13),dict(companyId=14),dict(confirmed=False),dict(version=2),
                        dict(interval=True),dict(run=str(uuid4())),dict(ends='2027-03-01')):
            self.assertGreaterEqual(self.launch(**changes).status_code,400)
        self.actor['id']=9
        self.assertEqual(self.launch().status_code,404)
        self.actor.update(drafts.OWNER)
        self.assertEqual(self.launch().status_code,200)
        for role in ['мастер','кладовщик','прораб','снабженец','бухгалтер','юрист','сметчик',
                     'заказчик','поставщик','инженер_ПТО','технадзор','главный_инженер',
                     'platform_support','platform_admin','billing_admin','system_owner','работник','unknown']:
            self.viewer['role']=role
            self.assertEqual(self.issue().status_code,403,role)
            if role!='system_owner':
                self.actor['role']=role
                self.assertEqual(self.launch().status_code,403,role)
        self.viewer.update(role='зам_директора')
        self.assertFalse(self.issue().json()['available'])
        self.viewer.update(role='директор',supportDataSession={'id':1})
        self.assertEqual(self.issue().status_code,403)
        self.viewer.pop('supportDataSession')
        for h in ({'X-Company-Mode':'all_companies'},{'X-Company-Id':'12'},{'X-Support-Data-Session':'2'}):
            self.assertEqual(self.issue(**h).status_code,403)
        self.assertTrue(self.issue().json()['available'])

    def test_two_companies_devices_and_visibility(self):
        self.assertEqual(self.launch(audience='leadership').status_code,200)
        self.viewer['role']='зам_директора'
        ids = [str(uuid4()),str(uuid4())]
        with ThreadPoolExecutor(2) as pool:
            rows=list(pool.map(lambda key:self.issue(ticket=key).json(),ids))
        self.assertEqual(sum(r['available'] for r in rows),1)
        active=ids[next(i for i,row in enumerate(rows) if row['available'])]
        self.assertNotIn('name',next(row['card'] for row in rows if row['available']))
        self.viewer['companyId']=12
        self.assertFalse(self.issue('details',active).json()['available'])
        self.assertFalse(self.issue().json()['available'])
        self.issue('hide',active)
        self.assertEqual(self.launch(companyId=12,audience='leadership').status_code,200)
        self.assertTrue(self.issue().json()['available'])
        self.viewer['companyId']=11
        self.assertTrue(self.issue('details',active).json()['available'])
        with closing(self.connection()) as db, db.cursor() as cur:
            cur.execute('SELECT count(seen_at) FROM marketing_pilot_issues')
            self.assertEqual(cur.fetchone()[0],0)
            self.issue('visible',active)
            self.issue('visible',active)
            cur.execute('SELECT count(seen_at) FROM marketing_pilot_issues')
            self.assertEqual(cur.fetchone()[0],1)
        self.issue('hide',active)
        self.assertFalse(self.issue('check',active).json()['available'])
        self.assertEqual(self.put(1,topic='supply',advertiser='',title='Новый').status_code,200)
        self.assertEqual(self.launch(version=2,audience='leadership').status_code,200)
        self.clock.return_value=DAY+timedelta(days=3)
        self.assertFalse(self.issue().json()['available'])

    def test_edit_stop_and_rollback(self):
        self.fail_launch=True
        with self.assertRaises(RuntimeError):
            self.launch()
        self.assertFalse(self.issue().json()['available'])
        self.fail_launch=False
        self.assertEqual(self.launch().status_code,200)
        self.assertEqual(self.launch().status_code,409)
        key=str(uuid4())
        self.assertTrue(self.issue(ticket=key).json()['available'])
        self.put(1,topic='supply',advertiser='',title='Новая версия')
        self.assertFalse(self.issue('details',key).json()['available'])
        self.assertTrue(self.client.get(ADMIN).json()['items'][0]['outdated'])
        new=self.launch(version=2).json()
        self.viewer['id']=222
        self.assertEqual(self.issue().json()['card']['title'],'Новая версия')
        self.assertEqual(self.client.post(ADMIN+'/stop',json=new).json()['stopped'],1)
        self.assertEqual(self.launch(version=2).status_code,200)
        self.assertEqual(self.client.post(ADMIN+'/stop',json={'stopAll':True}).json()['stopped'],1)
        self.viewer['id']=333
        self.assertFalse(self.issue().json()['available'])

    def test_dates_frequency_and_run_change(self):
        self.assertEqual(self.launch(starts='2026-12-21').status_code,200)
        self.assertFalse(self.issue().json()['available'])
        for days,expected in [(1,True),(2,False),(3,False),(4,True),(5,False)]:
            self.clock.return_value=DAY+timedelta(days=days)
            self.assertEqual(self.issue().json()['available'],expected)
        self.clock.return_value=DAY+timedelta(days=1)
        self.viewer['id']=123
        with patch.dict(os.environ, MARKETING_PILOT_RUN=str(uuid4())):
            self.assertFalse(self.issue().json()['available'])
        with patch.dict(os.environ, MARKETING_PILOT_ENABLED='0'):
            self.assertEqual(self.issue().status_code,404)

    def test_excluded_offers_and_jev(self):
        for version,topic in enumerate(['partner','extra_projects','extra_users','jev_procurement'],1):
            self.assertEqual(self.put(version,topic=topic,advertiser='').status_code,200)
            if version < 4:
                self.assertEqual(self.launch(version=version+1).status_code,422)
        self.assertEqual(self.launch(version=5,audience='leadership').status_code,409)
        self.assertEqual(self.launch(version=5).status_code,200)
        with closing(self.connection()) as db, db.cursor() as cur:
            cur.execute("INSERT INTO platform_company_features VALUES (11,'jev_procurement',true)")
            self.assertFalse(self.issue().json()['available'])
            cur.execute("UPDATE platform_company_features SET enabled=false")
            cur.execute("""INSERT INTO platform_billing_documents
                VALUES(11,'pending','[{"code":"jev_procurement"}]',null,null)""")
            self.assertFalse(self.issue().json()['available'])
            cur.execute("UPDATE platform_billing_documents SET status='closed',module_payment_id=1,period_end='2027-02-01'")
            self.assertFalse(self.issue().json()['available'])
            cur.execute("UPDATE platform_billing_documents SET status='cancelled'")
            self.assertTrue(self.issue().json()['available'])
