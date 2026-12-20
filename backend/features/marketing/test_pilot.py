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
                cur.execute(import_module('migrations.versions.0168_marketing_results').SCHEMA_SQL)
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

    def confirm(self, ticket, **changes):
        return self.client.put(VIEW+'/'+ticket, headers={
            'X-Company-Mode':'company','X-Company-Id':str(self.viewer['companyId'])},
            json={'action':'confirm','accepted':True,'notice':'demo-company-topic-v1',**changes})

    def test_consent_replay_and_owner_inbox(self):
        self.launch()
        ticket=str(uuid4())
        self.issue(ticket=ticket)
        inbox=ADMIN+'/requests'
        report=ADMIN+'/report?month=2026-12'
        with patch.dict(os.environ, MARKETING_RESULTS_ENABLED='0'):
            self.assertEqual(self.client.get(inbox).status_code,404)
            self.assertEqual(self.client.get(report).status_code,404)
            self.assertNotIn('notice',self.issue('details',ticket).json())
            self.assertEqual(self.confirm(ticket).status_code,422)
        self.enterContext(patch.dict(os.environ, MARKETING_RESULTS_ENABLED='1'))
        self.assertEqual(self.confirm(ticket).status_code,409)
        self.assertFalse(self.issue('details',ticket).json()['submitted'])
        for fields in [{'accepted':False},{'accepted':1},{'notice':'old'},{'email':'x'}]:
            self.assertEqual(self.confirm(ticket,**fields).status_code,422)
        self.viewer['companyId']=12
        self.assertFalse(self.confirm(ticket).json()['available'])
        self.viewer['companyId']=11
        self.assertEqual(self.client.get(inbox).json()['items'],[])
        with ThreadPoolExecutor(2) as pool:
            self.assertTrue(all(pool.map(lambda _:self.confirm(ticket).json()['submitted'],range(2))))
        self.viewer['id']+=1
        other=str(uuid4())
        self.issue(ticket=other)
        self.assertTrue(self.issue('details',other).json()['submitted'])
        self.assertTrue(self.confirm(other).json()['submitted'])
        items=self.client.get(inbox).json()['items']
        self.assertEqual(len(items),1)
        self.assertEqual(set(items[0]),{'id','company','title'})
        handle=inbox+'/'+items[0]['id']+'/handled'
        for change in [{'id':9},{'companyId':12}]:
            self.actor.update(change)
            self.assertEqual(self.client.get(inbox).json()['items'],[])
            self.assertEqual(self.client.put(handle).status_code,404)
            self.actor.update(drafts.OWNER)
        for role in ['директор','зам_директора','platform_admin','platform_support','бухгалтер']:
            self.actor['role']=role
            for resp in [self.client.get(inbox),self.client.get(report),self.client.put(handle)]:
                self.assertEqual(resp.status_code,403)
        self.actor.update(drafts.OWNER)
        self.assertEqual(self.client.put(handle).status_code,200)
        self.assertEqual(self.client.put(handle).status_code,404)
        self.assertEqual(self.client.get(inbox).json()['items'],[])
        self.assertFalse(self.confirm(ticket).json()['available'])

    @patch.dict(os.environ, MARKETING_RESULTS_ENABLED='1')
    def test_refusal_complaint_stop_and_hidden(self):
        self.launch()
        for action in ['complaint','hide','stop']:
            self.viewer['id']+=1
            ticket=str(uuid4())
            self.issue(ticket=ticket)
            self.issue('details',ticket)
            if action=='stop':
                self.client.post(ADMIN+'/stop',json={'stopAll':True})
            else:
                self.assertFalse(self.issue(action,ticket).json()['available'])
            self.assertFalse(self.confirm(ticket).json()['available'])
        self.assertEqual(self.client.get(ADMIN+'/requests').json()['items'],[])

    @patch.dict(os.environ,MARKETING_RESULTS_ENABLED='1',MARKETING_PILOT_COMPANIES='11,12,15,16,17,18')
    def test_monthly_threshold_export_and_invoice_scope(self):
        report=ADMIN+'/report?month=2026-12'
        def stats():
            return self.client.get(report).json()
        self.assertEqual(self.client.get(report+'-01').status_code,422)
        with closing(self.connection()) as db, db.cursor() as cur:
            cur.execute("""INSERT INTO companies SELECT id,'PRIVATE',true,true,null,33
                           FROM generate_series(15,18) id""")
            for n,cid in enumerate([11,12,15,16,17,18]):
                self.viewer.update(id=88101+n,companyId=cid)
                self.assertEqual(self.launch(companyId=cid).status_code,200)
                ticket=str(uuid4())
                self.issue(ticket=ticket)
                if n!=5:
                    self.issue('visible',ticket)
                if n!=4:
                    self.issue('details',ticket)
                    self.issue('details',ticket)
                if n in (0,1,5):
                    self.assertTrue(self.confirm(ticket).json()['submitted'])
                if n==2:
                    self.issue('complaint',ticket)
                if n==3:
                    self.assertIsNone(stats()['pilot'])
                    self.assertEqual(len(self.client.get(report+'&download=true').text.splitlines()),1)
            self.assertIsNone(stats()['live'])
            self.assertEqual(stats()['pilot'],dict(issued=6,views=5,viewers=5,clicks=4,unverified=1,
                hidden=1,complaints=1,leads=2,ctr='80.00',conversion='50.00',costPerLead=None,payments=None,revenue=None))
            self.assertIsNone(self.client.get(report.replace('12','11')).json()['pilot'])
            csv=self.client.get(report+'&download=true')
            self.assertIn('no-store',csv.headers['Cache-Control'])
            self.assertIn('80,00;50,00;—;—',csv.text)
            for text in ['PRIVATE','88101',ticket,self.draft_id,'Клиент']:
                self.assertNotIn(text,csv.text)
            self.actor['id']=9
            self.assertIsNone(stats()['pilot'])
            self.actor.update(drafts.OWNER)
            # Synthetic future production cohort only in the isolated schema.
            cur.execute("""ALTER TABLE platform_billing_documents ADD COLUMN id int,
                           ADD COLUMN number text, ADD COLUMN currency text, ADD COLUMN amount numeric,
                           ADD COLUMN document_type text, ADD COLUMN platform_account_id int;
                           CREATE TABLE company_payments(id int,company_id int,invoice_number text,
                               amount numeric,status text,payment_date date);
                           INSERT INTO company_payments VALUES (7,11,'INV',200,'paid',CURRENT_DATE);
                           INSERT INTO platform_billing_documents VALUES
                             (11,'closed','[{"code":"supply","amount":125.05},{"code":"other","amount":74.95}]',
                              7,null,1,'INV','RUB',200,'invoice',33);
                           UPDATE marketing_requests SET confirmed_at=CURRENT_DATE-1,billing_document_id=1
                             WHERE company_id=11;""")
            self.assertIsNone(stats()['pilot']['revenue'])
            cur.execute("UPDATE marketing_pilot_issues SET is_test=false")
            self.assertIsNone(stats()['live'])
            cur.execute("UPDATE companies SET is_demo=false")
            self.assertEqual(stats()['live']['revenue'],'125.05')
            self.assertEqual(stats()['live']['payments'],1)
            for invalid in ["status='cancelled'","amount=199.99","company_id=12","payment_date=CURRENT_DATE-3"]:
                cur.execute("UPDATE company_payments SET "+invalid)
                self.assertEqual(stats()['live']['payments'],0)
                cur.execute("UPDATE company_payments SET status='paid',amount=200,company_id=11,payment_date=CURRENT_DATE")
            cur.execute("INSERT INTO platform_billing_documents(id,module_payment_id) VALUES (2,7)")
            self.assertEqual(stats()['live']['payments'],0)
