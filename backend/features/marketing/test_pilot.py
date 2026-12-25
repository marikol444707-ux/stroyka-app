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
from psycopg2.extras import RealDictCursor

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

    def test_demo_offer_is_explicitly_test_only_and_does_not_publish_or_bill(self):
        with closing(self.connection()) as db, db.cursor() as cur:
            # Check the actual insert, independently of the default on a fresh schema.
            cur.execute("""ALTER TABLE marketing_pilot_issues ALTER COLUMN is_test DROP DEFAULT;
                           CREATE TABLE projects(id int, company_id int, name text, public_show_on_site bool);
                           INSERT INTO projects VALUES(7,11,'Образец',TRUE);
                           CREATE TABLE marketing_publications(id int, title text, status text);
                           INSERT INTO marketing_publications VALUES(1,'Образец','Черновик')""")
            self.assertEqual(self.launch().status_code, 200)
            ticket = str(uuid4())
            self.assertTrue(self.issue('offer', ticket).json()['available'])
            self.assertTrue(self.issue('visible', ticket).json()['available'])
            self.assertTrue(self.issue('details', ticket).json()['available'])
            cur.execute("SELECT is_test, seen_at IS NOT NULL FROM marketing_pilot_issues")
            self.assertEqual(cur.fetchall(), [(True, True)])
            cur.execute("SELECT * FROM projects")
            self.assertEqual(cur.fetchall(), [(7, 11, 'Образец', True)])
            cur.execute("SELECT * FROM marketing_publications")
            self.assertEqual(cur.fetchall(), [(1, 'Образец', 'Черновик')])
            cur.execute("""SELECT (SELECT count(*) FROM platform_billing_documents),
                                  (SELECT count(*) FROM platform_company_features),
                                  (SELECT count(*) FROM marketing_requests)""")
            self.assertEqual(cur.fetchone(), (0, 0, 0))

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


@unittest.skipUnless(os.getenv('COMPANY_CONTEXT_RUN_POSTGRES_INTEGRATION') == '1' and drafts.DB,
                     'dedicated PostgreSQL required')
class PartnerTrials(unittest.TestCase):
    connection = drafts.DraftStoreTests.connection
    cleanup_schema = drafts.DraftStoreTests.cleanup_schema
    put = drafts.DraftStoreTests.put
    audit = drafts.DraftStoreTests.audit
    root = '/system/marketing/partners'

    def setUp(self):
        drafts.DraftStoreTests.setUp(self)
        with closing(self.connection()) as db, db.cursor() as cur:
            for _ in range(2):
                cur.execute(import_module('migrations.versions.0169_marketing_partners').SCHEMA_SQL)
        self.enterContext(patch.dict(os.environ, MARKETING_PARTNERS_ENABLED='1'))
        self.clock = self.enterContext(patch('backend.features.marketing.partners.today', return_value=DAY.date()))
        self.assertEqual(self.put(0, advertiser='ДемоБетон').status_code, 200)
        self.order = self.root+'/'+str(uuid4())
        self.form = dict(draftId=self.url.split('/')[-1], version=1, partner='concrete',
                         starts='2026-12-20', ends='2026-12-22', price='15000')
        self.revision = 0

    def send(self, action, expected=200, **fields):
        data = dict(revision=self.revision, operation=str(uuid4()), confirmed=True, action=action)
        r = self.api.put(self.order, json={**data, **fields})
        self.assertEqual(r.status_code, expected, r.text[:200])
        if expected == 200:
            self.revision = r.json()['revision']
        return r.json()

    def pay(self, amount='15000', ref='BANK-1', **changes):
        return self.send('payment', amount=amount, reference=ref, payer='concrete', **changes)

    def approve(self):
        receipt = self.send('register', accepted=True)['state']['receipt']
        self.send('approve', receipt=receipt, labelled=True, partnerAgreed=True, rightsUntil='2026-12-22')

    def test_owner_and_company_boundaries_and_audit_failure(self):
        self.send('issue', **self.form)
        for change in [dict(id=71), dict(companyId=12), dict(companyId=None)]:
            self.actor.update(change)
            self.assertFalse(self.api.get(self.root).json()['items'])
            self.send('pause',404)
            self.actor.update(drafts.OWNER)
        for role in ['директор','platform_admin','billing_admin','platform_support','зам_директора']:
            self.actor['role'] = role
            self.assertEqual(self.api.get(self.root).status_code,403)
            self.send('pause',403)
        self.actor.update(drafts.OWNER)
        self.assertEqual(self.api.get(self.root,headers={'X-Company-Id':'12'}).status_code,403)
        self.assertEqual(self.api.get(self.root,headers={'X-Support-Data-Session':'7'}).status_code,404)
        with patch.dict(os.environ, MARKETING_PARTNERS_ENABLED='0'):
            self.send('pause',404)
            self.assertEqual(self.api.get(self.root).status_code,404)
        self.fail_audit = True
        with self.assertRaises(RuntimeError):
            self.pay()
        self.fail_audit = False
        self.assertEqual(self.api.get(self.root).json()['items'][0]['paid'],0)
        self.assertEqual(self.pay()['paid'],1500000)

    def test_amounts_duplicates_and_refund(self):
        self.send('issue',422,**{**self.form,'price':'0.001'})
        self.send('issue',422,**{**self.form,'partner':'supply'})
        self.send('issue',**self.form)
        self.approve()
        self.send('payment',409,amount='15000',reference='WRONG',payer='supply')
        self.pay('14999,99')
        self.send('launch',409)
        self.pay('1','BANK-1',expected=409)
        self.pay('0.02','BANK-2')
        self.send('launch',409)
        self.send('refund',409,amount='15000.02',reference='R1')
        self.send('refund',422,amount='0.01',reference='R1',confirmed=False)
        self.assertEqual(self.send('refund',amount='0.01',reference='R1')['balance'],1500000)
        self.send('launch',409)
        self.send('resolve')
        self.approve()
        self.assertEqual(self.send('launch')['status'],'running')
        self.assertEqual(self.send('reverse',reference='BANK-2')['status'],'review')
        self.send('reverse',409,reference='BANK-2')
        self.send('launch',409)
        self.send('cancel')
        self.send('launch',409)
        self.assertEqual(self.send('refund',amount='14999.98',reference='R2')['balance'],0)
        self.send('resolve')
        self.send('close',409,provided='0',fees='0',aiCost='0')
        self.send('resolve')
        self.send('close',provided='0',fees='0',aiCost='0')

    def test_marking_rights_reprint_and_close(self):
        snapshot = self.send('issue',**self.form)['snapshot']
        self.pay()
        self.send('launch',409)
        params=dict(labelled=True,partnerAgreed=True,rightsUntil='2026-12-22')
        self.send('approve',409,receipt='',**params)
        self.assertEqual(self.send('register',accepted=False)['status'],'review')
        self.send('launch',409)
        self.send('resolve')
        receipt=self.send('register',accepted=True)['state']['receipt']
        self.send('approve',409,receipt=receipt,**{**params,'rightsUntil':'2026-12-21'})
        self.send('approve',409,receipt='foreign',**params)
        self.send('approve',receipt=receipt,**params)
        self.send('launch')
        self.send('pause')
        self.assertEqual(self.send('launch')['status'],'running')
        self.send('complaint')
        self.send('launch',409)
        self.send('resolve')
        self.approve()
        self.send('launch')
        self.send('close',409,provided='15000',fees='0',aiCost='0')
        self.clock.return_value = (DAY+timedelta(days=3)).date()
        self.assertFalse(self.api.get(self.root).json()['items'][0]['state']['active'])
        self.send('launch',409)
        self.send('close',409,provided='14999',fees='0',aiCost='0')
        closed=self.send('close',provided='15000',fees='0',aiCost='1.21')
        self.assertEqual(closed['status'],'closed')
        summary=self.api.get(self.root+'?month=2026-12').json()['summary']
        self.assertEqual((summary['provided'],summary['ai'],summary['documents']),(1500000,121,1))
        self.assertEqual(self.api.get(self.root+'?month=2026-11').json()['summary']['provided'],0)
        self.assertEqual(self.api.get(self.root+'?month=2026-13').status_code,422)
        self.actor.update(id=71)
        self.assertEqual(self.api.get(self.root).json()['summary']['documents'],0)
        self.actor.update(drafts.OWNER)
        self.assertGreater(closed['seconds'],0)
        self.assertEqual(len(closed['state']['windows']),3)
        self.send('refund',409,reference='R',amount='1')
        with patch.dict('backend.features.marketing.partners.SELLER',bank='Другой банк'):
            self.put(1,advertiser='ДемоБетон',title='Новая цена')
            row=self.api.get(self.root).json()['items'][0]
            self.assertEqual(row['snapshot'],snapshot)
            self.assertEqual(row['state']['closed']['aiCost'],121)

    def test_late_payment_move_and_version_change(self):
        self.send('issue',**self.form)
        self.approve()
        self.clock.return_value=(DAY+timedelta(days=1)).date()
        self.pay()
        self.send('launch',409)
        moved=self.send('shift',starts='2026-12-21')
        self.assertEqual(moved['ends'],'2026-12-23')
        self.assertIsNone(moved['state']['receipt'])
        self.send('launch',409)
        receipt=self.send('register',accepted=True)['state']['receipt']
        self.send('approve',receipt=receipt,rightsUntil='2026-12-24',labelled=True,partnerAgreed=True)
        self.send('launch')
        self.put(1,advertiser='ДемоБетон',title='Новое предложение')
        row=self.api.get(self.root).json()['items'][0]
        self.assertFalse(row['state']['active'])
        self.assertFalse(row['state']['approved'])
        self.send('launch',409)

    def test_competing_slots_and_payment_replay(self):
        body=dict(self.form,action='issue',revision=0,operation=str(uuid4()),confirmed=True)
        urls=[self.order,self.root+'/'+str(uuid4())]
        with ThreadPoolExecutor(2) as pool:
            results=list(pool.map(lambda url:self.api.put(url,json=body).status_code,urls))
        self.assertEqual(sorted(results),[200,409])
        self.order=urls[results.index(200)]
        op=str(uuid4())
        payload=dict(action='payment',revision=1,operation=op,confirmed=True,
                     payer='concrete',amount='15000',reference='A-14')
        with ThreadPoolExecutor(2) as pool:
            results=list(pool.map(lambda _:self.api.put(self.order,json=payload).json(),urls))
        self.assertEqual([r['paid'] for r in results],[1500000,1500000])
        self.assertEqual(self.api.put(self.order,json={**payload,'amount':'1'}).status_code,409)
        self.send('pause',409,revision=1)
        self.send('cancel',revision=2)
        self.order=self.root+'/'+str(uuid4())
        self.send('issue',revision=0,**self.form)
        self.pay('15000','a-14',expected=409)


@unittest.skipUnless(os.getenv('COMPANY_CONTEXT_RUN_POSTGRES_INTEGRATION') == '1' and drafts.DB,
                     'dedicated PostgreSQL required')
class PortalTests(unittest.TestCase):
    connection = PilotTests.connection
    cleanup_schema = PilotTests.cleanup_schema
    put = PilotTests.put
    audit = PilotTests.audit
    send = PartnerTrials.send
    root = '/users/marketing-advertiser'
    inbox = '/system/marketing/proposals'
    sample = '/users/marketing-sample'

    def setUp(self):
        PilotTests.setUp(self)
        self.enterContext(patch.dict(os.environ, MARKETING_PARTNERS_ENABLED='1',
            MARKETING_PORTAL_ENABLED='1', MARKETING_PORTAL_PANEL='[20,21,22,23,24,25,26,27,28,29,30]',
            MARKETING_PORTAL_BINDINGS='[{"company":11,"owner":8,"workspace":11,"partner":"concrete"},'
            '{"company":12,"owner":8,"workspace":11,"partner":"supply"}]'))
        self.date = self.enterContext(patch('backend.features.marketing.partners.today',return_value=DAY.date()))
        with closing(self.connection()) as db, db.cursor() as cur:
            for name in ['0169_marketing_partners','0170_marketing_portal','0171_marketing_delivery','0172_marketing_audience','0173_marketing_moderation']:
                for _ in range(2):
                    cur.execute(import_module('migrations.versions.'+name).SCHEMA_SQL)
            cur.execute("""INSERT INTO companies SELECT i,'Private',true,true,null,33
                           FROM generate_series(20,30) i""")
        self.key='/'+str(uuid4())
        self.form=dict(title='Цемент',alternative='Сухая смесь',description='Доставка',conditions='Со склада',
                       photo='',minimum=5,starts='2026-12-20',ends='2026-12-21',confirmed=True)

    def request(self, path, body=None, cid=11, **extra):
        self.viewer.update(companyId=cid,id=100+cid)
        headers={'X-Company-Mode':'company','X-Company-Id':str(cid),**extra}
        if body is None:
            return self.client.get(path,headers=headers)
        return self.client.put(path,json=body,headers=headers)

    def submit(self):
        res=self.request(self.root+self.key,self.form)
        self.assertEqual(res.status_code,200,res.text[:100])

    def create(self):
        self.submit()
        result=self.client.put(self.inbox+self.key,json=dict(price='15000',confirmed=True))
        self.assertEqual(result.status_code,200,result.text[:120])
        row=self.api.get('/system/marketing/partners').json()['items'][0]
        self.order='/system/marketing/partners/'+row['id']
        self.revision=row['revision']
        self.send('payment',409,reference='UNCONFIRMED',amount='15000',payer='concrete')
        self.assertEqual(self.request(self.root+self.key+'/decision',
            dict(confirmed=True,revision=self.revision,accept=True,priceOnly=True)).status_code,200)
        self.revision+=1
        self.send('payment',reference='ABC',amount='15000',payer='concrete')
        self.register()

    def register(self):
        self.receipt=self.send('register',accepted=True)['state']['receipt']

    def confirm(self,accept=True,expected=200,cid=11):
        result=self.request(self.root+self.key+'/decision',
                            dict(confirmed=True,revision=self.revision,accept=accept),cid)
        self.assertEqual(result.status_code,expected,result.text[:120])
        if expected==200:
            self.revision+=1

    def launch(self,expected=200):
        self.send('approve',expected,rightsUntil='2026-12-31',partnerAgreed=True,labelled=True,receipt=self.receipt)
        self.send('launch',expected)

    def test_permissions_bad_fields_files_and_replay(self):
        for change in [dict(link='https://example.org'),dict(title='https://example.org'),
                       dict(photo='data:image/png;base64,PHN2Zz4='),dict(photo='other/file.jpg'),
                       dict(action='launch'),dict(alternative='Цемент'),dict(minimum=4),
                       dict(companyId=12),dict(confirmed=False),dict(ends='2027-02-01')]:
            self.assertEqual(self.request(self.root+self.key,{**self.form,**change}).status_code,422)
        self.form['photo']=drafts.png()
        self.submit()
        self.submit()
        items=self.client.get(self.inbox).json()['items']
        self.assertEqual(len(items),1)
        self.assertTrue(items[0]['creative']['photo'].startswith('data:image/jpeg;base64,'))
        self.assertEqual(self.request(self.root,cid=12).json()['items'],[])
        self.assertEqual(self.request(self.root+self.key,self.form,12).status_code,404)
        self.assertEqual(self.request(self.root,**{'X-Company-Id':'12'}).status_code,403)
        self.assertEqual(self.request(self.root,**{'X-Support-Data-Session':'1'}).status_code,403)
        self.assertEqual(self.request(self.sample,{'action':'open'}).status_code,403)
        for role in ['зам_директора','platform_admin','system_owner','мастер','поставщик']:
            self.viewer['role']=role
            for path,body,cid in [(self.root,None,11),(self.root+self.key,self.form,11),
                                  (self.root+self.key+'/decision',{},11),(self.sample,{'action':'open'},20)]:
                self.assertEqual(self.request(path,body,cid).status_code,403)
        self.viewer['role']='директор'
        self.actor['role']='platform_admin'
        self.assertEqual(self.client.get(self.inbox).status_code,403)
        self.assertEqual(self.client.put(self.inbox+self.key,json={}).status_code,403)
        self.actor.update(drafts.OWNER)
        self.actor['companyId']=12
        self.assertEqual(self.client.get(self.inbox).status_code,404)
        self.actor.update(drafts.OWNER)
        with patch.dict(os.environ, MARKETING_PORTAL_BINDINGS=
                        '[{"company":12,"owner":8,"workspace":11,"partner":"supply"}]'):
            self.assertEqual(self.client.get(self.inbox).json()['items'],[])
            self.assertEqual(self.client.put(self.inbox+self.key,json=dict(price='1',confirmed=True)).status_code,404)
        with patch.dict(os.environ,MARKETING_PORTAL_BINDINGS='invalid'):
            self.assertEqual(self.request(self.root).status_code,404)
        with closing(self.connection()) as db, db.cursor() as cur:
            cur.execute('UPDATE companies SET is_demo=false WHERE id=11')
            self.assertEqual(self.request(self.root).status_code,403)

    def test_rejection_and_parallel_reservation(self):
        self.submit()
        reject=dict(reason='Уточните срок',confirmed=True)
        self.assertEqual(self.client.put(self.inbox+self.key,json=reject).status_code,200)
        self.assertEqual(self.client.put(self.inbox+self.key,json=reject).status_code,409)
        self.assertEqual(self.request(self.root).json()['items'][0]['rejection'],reject['reason'])
        ids=['/'+str(uuid4()),'/'+str(uuid4())]
        for key in ids:
            self.request(self.root+key,self.form)
        with ThreadPoolExecutor(2) as pool:
            result=list(pool.map(lambda k:self.client.put(self.inbox+k,json={'confirmed':True,'price':'1'}),ids))
        self.assertEqual(sorted(r.status_code for r in result),[200,409])
        self.assertEqual(len(self.client.get(self.inbox).json()['items']),1)
        self.assertEqual(len(self.api.get('/system/marketing/partners').json()['items']),1)

    def test_no_self_publish_approval_bound_to_receipt_and_period(self):
        self.create()
        self.confirm(cid=12,expected=404)
        other=self.request(self.root,cid=12).json()
        self.assertEqual(other['items'],[])
        self.assertEqual(other['busy'],['2026-12-20','2026-12-21'])
        self.assertEqual(self.request(self.root+self.key+'/decision',{'action':'launch'}).status_code,422)
        self.launch(409)
        self.confirm()
        self.register()
        self.launch(409)
        self.confirm()
        self.send('shift',starts='2026-12-22')
        self.confirm(expected=409)
        self.register()
        self.launch(409)
        self.confirm()
        self.launch()
        self.assertFalse(self.request(self.sample,{'action':'open'},20).json()['available'])
        self.date.return_value=(DAY+timedelta(days=2)).date()
        self.assertTrue(self.request(self.sample,{'action':'open'},20).json()['available'])
        self.confirm(False)
        self.assertFalse(self.request(self.sample,{'action':'open'},20).json()['available'])
        self.send('launch',409)

    def test_fixed_variant_aggregate_and_privacy(self):
        self.create()
        self.confirm()
        self.launch()
        with patch('backend.features.marketing.portal.secrets.choice',return_value='A'):
            for cid in range(20,30):
                result=self.request(self.sample,{'action':'open'},cid).json()
                self.assertEqual(result['card']['title'],self.form['alternative' if cid%2 else 'title'])
                if cid==20:
                    first=result
                if cid in (20,22,25):
                    interest={'action':'interest','ticket':result['ticket']}
                    for _ in range(2):
                        self.assertTrue(self.request(self.sample,interest,cid).json()['interested'])
            self.assertEqual(self.request(self.sample,{'action':'open'},20).json()['card'],first['card'])
        self.assertEqual(self.request(self.sample,{'action':'interest','ticket':first['ticket']},21).status_code,404)
        self.assertIsNone(self.request(self.root).json()['items'][0]['order']['groups'])
        self.date.return_value=(DAY+timedelta(days=2)).date()
        result=self.request(self.root)
        self.assertIn('no-store',result.headers['Cache-Control'])
        for hidden in ('opened_by','Private','ticket','workspace','ABC','payments','aiCost','fees','submitted_by'):
            self.assertNotIn(hidden,result.text)
        self.assertEqual(result.json()['items'][0]['order']['groups'],[
            dict(arm='A',opened=5,clicks=2),dict(arm='B',opened=5,clicks=1)])
        with closing(self.connection()) as db, db.cursor() as cur:
            cur.execute("UPDATE marketing_comparison SET opened_by=100 WHERE arm='B'")
        self.assertIsNone(self.request(self.root).json()['items'][0]['order']['groups'])

    def test_refusal_before_first_day_cannot_be_billed(self):
        self.create()
        self.send('shift',starts='2026-12-22')
        self.register()
        self.confirm()
        self.launch()
        self.confirm(False)
        self.date.return_value=(DAY+timedelta(days=5)).date()
        self.send('resolve')
        self.send('close',409,provided='15000',fees='0',aiCost='0')
        self.send('refund',amount='15000',reference='RB')
        self.send('resolve')
        self.send('close',provided='0',fees='0',aiCost='0')

    def test_withdraw_reject_and_expire_before_receipt(self):
        self.submit()
        path=self.root+self.key+'/decision'
        self.assertEqual(self.request(path,dict(confirmed=True,withdraw=True)).status_code,200)
        self.assertTrue(self.request(self.root).json()['items'][0]['withdrawn'])
        payload=dict(price='15000',confirmed=True)
        self.assertEqual(self.client.put(self.inbox+self.key,json=payload).status_code,409)
        for expire in [False,True]:
            self.key='/'+str(uuid4())
            self.submit()
            self.assertEqual(self.client.put(self.inbox+self.key,json=payload).status_code,200)
            self.revision=1
            self.assertTrue(self.request(self.root,cid=12).json()['busy'])
            if expire:
                with closing(self.connection()) as db,db.cursor() as cur:
                    cur.execute('''UPDATE marketing_partner_trials SET state=jsonb_set(state,'{holdUntil}',
                                to_jsonb(clock_timestamp()-interval '1 hour'))''')
                self.assertEqual(self.request(self.root+self.key+'/decision',dict(
                    revision=1,confirmed=True,accept=True,priceOnly=True)).status_code,409)
            else:
                self.confirm(False)
            self.assertEqual(self.request(self.root,cid=12).json()['busy'],[])

    def test_stop_includes_partner_and_stale_ticket(self):
        self.create()
        self.confirm()
        self.launch()
        ticket=self.request(self.sample,dict(action='open'),20).json()['ticket']
        self.assertEqual(self.client.post(ADMIN+'/stop',json={'stopAll':True}).json()['stopped'],1)
        for cmd in [dict(action='open'),dict(action='interest',ticket=ticket)]:
            self.assertFalse(self.request(self.sample,cmd,20).json()['available'])

    def test_reviews_not_overwritten(self):
        self.create()
        self.send('complaint')
        row=self.send('refund',amount='1',reference='R1')
        self.assertEqual(row['state']['reviews'],['Проверить жалобу','Проверить возврат'])
        self.send('resolve',409,issue=2,decision='Сверка завершена')
        s=self.send('resolve',issue=1,decision='Возврат поступил')['state']
        self.assertEqual(s['review'],'Проверить жалобу')
        self.assertEqual(s['resolutions'][0]['decision'],'Возврат поступил')
        self.assertIsNone(self.send('resolve')['state']['review'])

    def answer_amount(self, accept=True, reason='', expected=200, cid=11, **changes):
        body=dict(confirmed=True,revision=self.revision,accept=accept,settlement=True,reason=reason)
        response=self.request(self.root+self.key+'/decision',{**body,**changes},cid)
        self.assertEqual(response.status_code,expected,response.text[:140])
        if expected == 200:
            self.revision+=1

    def partial_period(self):
        self.create()
        self.confirm()
        with patch('backend.features.marketing.partners.moment',return_value=DAY.replace(hour=12,minute=0,second=0,microsecond=0)):
            self.launch()
        self.date.return_value=(DAY+timedelta(days=2)).date()

    def test_amount_dispute_revision_refund_and_reprint(self):
        self.partial_period()
        terms=dict(provided='11250',settlement='По фактическому времени')
        self.send('close',409,provided='15000',settlement='Владелец решил сам',fees='0',aiCost='0')
        self.send('offer',409,provided='15001',settlement=terms['settlement'])
        self.send('offer',422,provided='11250',settlement='мало')
        row=self.send('offer',**terms)
        calc=row['reconciliation']
        self.assertEqual((calc['planned'],calc['actual'],calc['suggested']),(172800,129600,1125000))
        self.assertEqual(calc['offer']['refund'],375000)
        self.assertEqual(row['balance'],1500000)
        self.assertIn('сумму',self.request(self.root).json()['alerts'][0]['message'])
        self.answer_amount(cid=12,expected=404)
        self.answer_amount(False,expected=422)
        self.answer_amount(expected=422,provided='1')
        self.answer_amount(False,'Не учтена пауза')
        self.answer_amount(expected=409)
        self.assertIn('Не учтена пауза',str(self.api.get('/system/marketing/partners').json()['items'][0]))
        stale=self.revision
        terms.update(provided='10000.03',settlement='Учтена дополнительная пауза')
        self.send('offer',**terms)
        self.answer_amount(revision=stale,expected=409)
        self.answer_amount()
        self.answer_amount(expected=409)
        self.send('close',409,fees='0',aiCost='0',**terms)
        self.send('refund',reference='RF1',amount='4999.97')
        self.send('close',409,fees='0',aiCost='0',**terms)
        self.send('resolve')
        self.send('close',409,provided='10000.03',fees='0',aiCost='0',settlement='Другое основание')
        self.send('close',fees='40',aiCost='81',**terms)
        order=self.request(self.root).json()['items'][0]['order']
        self.assertEqual(order['state']['closed']['provided'],1000003)
        self.assertEqual(order['state']['closed']['settlement'],terms['settlement'])
        self.assertTrue(order['state']['closed']['acceptedAt'])
        self.assertNotIn('aiCost',str(order))
        self.assertNotIn('RF1',str(order))
        self.assertNotIn('Не учтена пауза',str(order))
        self.answer_amount(expected=409)

    def test_no_charge_before_launch_or_after_full_refund(self):
        self.create()
        terms=dict(provided='1000',settlement='С учётом простоя')
        self.send('offer',409,**terms)
        self.send('cancel')
        self.send('offer',409,**terms)
        self.send('refund',reference='RF',amount='15000')
        self.send('resolve')
        self.send('close',provided='0',fees='0',aiCost='0')

    def test_new_payment_invalidates_accepted_amount(self):
        self.partial_period()
        terms=dict(provided='15000',settlement='По условиям договора')
        self.send('offer',**terms)
        self.answer_amount()
        self.send('payment',reference='PAY2',amount='1',payer='concrete')
        row=self.send('reverse',reference='PAY2')
        self.assertIsNone(row['reconciliation']['offer'])
        while row['state'].get('review'):
            row=self.send('resolve')
        self.send('close',409,fees='0',aiCost='0',**terms)

    def test_settlement_actor_concurrency_and_audit_rollback(self):
        self.partial_period()
        self.send('offer',provided='15000',settlement='Сумма по договору')
        self.viewer['role']='зам_директора'
        with patch.dict(os.environ,MARKETING_PORTAL_EDITORS='[{"company":11,"user":111}]'):
            self.answer_amount(expected=403)
            self.assertNotIn('order',self.request(self.root).json()['items'][0])
        self.viewer['role']='директор'
        self.fail_launch=True
        with self.assertRaisesRegex(RuntimeError,'audit'):
            self.answer_amount()
        self.fail_launch=False
        data=dict(confirmed=True,revision=self.revision,accept=True,settlement=True,reason='')
        with ThreadPoolExecutor(max_workers=2) as pool:
            results=list(pool.map(lambda _:self.request(self.root+self.key+'/decision',data).status_code,range(2)))
        self.assertEqual(sorted(results),[200,409])
        order=self.request(self.root).json()['items'][0]['order']
        self.assertEqual(order['revision'],self.revision+1)
        self.assertEqual(sum(e['action']=='settlementDecision' for e in order['events']),1)

    def test_blocked_early_cancellation_split_refunds_do_not_restart(self):
        self.create()
        self.confirm()
        with patch('backend.features.marketing.partners.moment',return_value=DAY):
            self.launch()
        # Keep cancellation, settlement and closing on the same timeline as the stop.
        self.enterContext(patch('backend.features.marketing.partners.moment',return_value=DAY+timedelta(hours=1)))
        self.assertEqual(self.moderation().status_code,200)
        self.revision+=1
        self.send('cancel')
        self.send('resolve')
        terms=dict(provided='312.50',settlement='Включено в течение часа')
        calc=self.send('offer',**terms)['reconciliation']
        self.assertEqual((calc['actual'],calc['suggested']),(3600,31250))
        self.answer_amount()
        for ref,amount in [('R1','10000'),('R2','4687.50')]:
            row=self.send('refund',amount=amount,reference=ref)
            self.assertEqual(row['reconciliation']['offer']['status'],'accepted')
            self.send('resolve')
        closed=self.send('close',fees='0',aiCost='0',**terms)
        self.assertEqual(closed['state']['closed']['seconds'],3600)
        self.assertFalse(self.request(self.sample,dict(action='open'),20).json()['available'])

    def test_closed_comparison_survives_new_draft(self):
        self.create()
        self.confirm()
        self.launch()
        with patch('backend.features.marketing.portal.secrets.choice',side_effect=['A','B']*5):
            for cid in range(20,30):
                self.request(self.sample,dict(action='open'),cid)
        self.date.return_value=(DAY+timedelta(days=2)).date()
        self.send('close',409,provided='15000',fees='0',aiCost='0')
        self.send('offer',provided='15000',settlement='Согласование сторон №2')
        self.answer_amount()
        row=self.send('close',provided='15000',fees='0',aiCost='0',settlement='Согласование сторон №2')
        url=drafts.ROOT+'/'+row['draftId']
        content=self.api.get(url).json()['content']
        self.assertEqual(self.api.put(url,json=dict(version=1,content={**content,'title':'Другой'})).status_code,200)
        order=self.request(self.root).json()['items'][0]['order']
        self.assertEqual(order['stats']['opened'],10)
        self.assertEqual(order['stats']['requests'],0)
        groups=order['groups']
        self.assertEqual([g['opened'] for g in groups],[5,5])

    def test_unreachable_ab_rejected(self):
        self.form['minimum']=6
        self.assertEqual(self.request(self.root+self.key,self.form).status_code,422)
        self.form['alternative']=''
        self.submit()

    def test_search_history_scope_and_archive(self):
        self.create()
        self.assertEqual(len(self.request(self.root+'?q=Цем&tab=open').json()['items']),1)
        self.assertEqual(self.request(self.root+'?tab=archive').json()['items'],[])
        self.assertEqual(self.request(self.root+'?q=Цем',cid=12).json()['items'],[])
        self.assertEqual(self.request(self.root+'?tab=bogus').status_code,422)
        self.assertEqual(self.api.get('/system/marketing/partners?q=Песок').json()['items'],[])
        self.confirm()
        self.launch()
        self.assertEqual(self.api.get('/system/marketing/partners?attention=true').json()['items'],[])
        self.confirm(False)
        r=self.request(self.root+'?tab=archive')
        self.assertNotIn('ABC',r.text)
        events=r.json()['items'][0]['order']['events']
        self.assertEqual(events[0]['action'],'decision')
        self.assertEqual(set(events[0]),{'revision','action','at'})

    def test_invited_editor_can_only_prepare_own_materials(self):
        self.create()
        self.viewer['role']='зам_директора'
        with patch.dict(os.environ,MARKETING_PORTAL_EDITORS='[{"company":11,"user":111}]'):
            self.assertEqual(self.request(self.root,cid=12).status_code,403)
            self.assertEqual(self.request(self.root+'?tab=archive').status_code,403)
            self.confirm(expected=403)
            self.assertEqual(self.request(self.root+'?alerts=true').status_code,403)
            self.assertNotIn('alerts',self.request(self.root).json())
            self.assertNotIn('order',self.request(self.root).json()['items'][0])
            self.key='/'+str(uuid4())
            self.submit()
            self.assertEqual(self.request(self.root+self.key+'/decision',dict(confirmed=True,withdraw=True)).status_code,403)
        self.assertEqual(self.request(self.root).status_code,403)

    def test_statement_match_and_per_variant_marking(self):
        self.create()
        row=self.api.get('/system/marketing/partners').json()['items'][0]
        entry=dict(reference='STM1',payer='concrete',amount='1',
                   invoice=row['snapshot']['number'],booked='2026-12-20')
        for changes in [dict(payer='supply'),dict(invoice='DEMO-other'),dict(booked='2026-12-21')]:
            self.send('statement',409,**{**entry,**changes})
        self.confirm()
        self.launch()
        with patch('backend.features.marketing.portal.secrets.choice',side_effect=['A','B']):
            a,b=[self.request(self.sample,dict(action='open'),i).json() for i in [20,21]]
        self.assertNotEqual(a['receipt'],b['receipt'])
        self.assertEqual(b['receipt'],row['state']['receiptB'])
        res=self.send('statement',**entry)
        self.assertEqual(res['state']['payments']['STM1']['source'],'statement')
        self.send('statement',409,**entry)
        self.assertEqual(res['status'],'review')

    def test_panel_preferences_scoped_audience_and_complaint(self):
        self.create()
        self.confirm()
        self.launch()
        def show(cid):
            return self.request(self.sample,dict(action='open'),cid).json()
        with patch.dict(os.environ,MARKETING_PORTAL_AUDIENCE='{"11":[20]}'):
            self.assertFalse(show(21)['available'])
            self.assertTrue(show(20)['available'])
        for i,action in enumerate(['mute','disable','hide','complaint'],20):
            r=show(i)
            self.assertTrue(r['available'])
            body=dict(action=action)
            if action!='disable':
                body['ticket']=r['ticket']
            self.assertFalse(self.request(self.sample,body,i).json()['available'])
            self.assertFalse(show(i)['available'])
            if action in ('mute','disable'):
                self.request(self.sample,dict(action='restore'),i)
                self.assertEqual(show(i)['available'], action=='disable')
        self.assertFalse(show(24)['available'])
        self.assertEqual(self.api.get('/system/marketing/partners').json()['items'][0]['status'],'review')

    @patch.dict(os.environ, MARKETING_PORTAL_SUPPLIERS='{"11":{"20":7}}')
    def test_supply_opt_in_requires_current_viewer_company_and_new_offer(self):
        from .delivery import attribute
        self.create()
        self.confirm()
        self.launch()
        with closing(self.connection()) as db,db.cursor() as cur:
            cur.execute('''CREATE TABLE company_supplier_links(company_id int,supplier_id int,platform_account_id int,status text);
                CREATE TABLE suppliers(id int,name text,status text);
                CREATE TABLE supplier_offers(id int,company_id int,supplier_id int,request_id int,responded_at timestamp,status text);
                INSERT INTO company_supplier_links VALUES (20,7,33,'Активный');
                INSERT INTO suppliers VALUES(7,'Завод','Активный');
                INSERT INTO supplier_offers VALUES (55,20,7,80,null,'Ожидает ответа'),(56,21,7,80,null,'Ожидает ответа');''')
        r=self.request(self.sample,dict(action='open'),20).json()
        self.assertEqual(r['supplier'],dict(id=7,name='Завод'))
        link=dict(ticket=r['ticket'],supplierId=7,accepted=True)
        with closing(self.connection()) as db,db.cursor(cursor_factory=RealDictCursor) as cur:
            for bad in [dict(accepted=False),dict(ticket=str(uuid4())),dict(supplierId=8)]:
                with self.assertRaises(HTTPException):
                    attribute(cur,20,self.viewer,80,[55],{**link,**bad})
            with self.assertRaises(HTTPException):
                attribute(cur,20,self.viewer,80,[56],link)
            with self.assertRaises(HTTPException):
                attribute(cur,20,{**self.viewer,'id':333},80,[55],link)
            attribute(cur,20,self.viewer,80,[55],link)
            with self.assertRaises(HTTPException):
                attribute(cur,20,self.viewer,80,[55],link)
            cur.execute('SELECT count(*) AS n FROM marketing_rfq')
            self.assertEqual(cur.fetchone()['n'],1)
            cur.execute("UPDATE company_supplier_links SET status='Архив'")
        self.assertIsNone(self.request(self.sample,dict(action='open'),20).json()['supplier'])

    def test_visibility_uses_dwell_and_suppresses_small_groups(self):
        self.form['alternative']=''
        self.create()
        self.confirm()
        self.launch()
        first=self.request(self.sample,dict(action='open'),20).json()
        visible=dict(action='visible',ticket=first['ticket'])
        self.assertEqual(self.request(self.sample,visible,20).status_code,409)
        with closing(self.connection()) as db,db.cursor() as cur:
            cur.execute("UPDATE marketing_delivery SET opened_at=clock_timestamp()-interval '3 seconds'")
        for _ in range(2):
            self.assertEqual(self.request(self.sample,visible,20).status_code,200)
        self.date.return_value=(DAY+timedelta(days=2)).date()
        self.assertIsNone(self.request(self.root).json()['items'][0]['order']['stats'])
        self.date.return_value=DAY.date()
        for cid in range(21,25):
            self.request(self.sample,dict(action='open'),cid)
        self.date.return_value=(DAY+timedelta(days=2)).date()
        stats=self.request(self.root).json()['items'][0]['order']['stats']
        self.assertEqual((stats['views'],stats['opened']),(1,5))

    def audience_setup(self):
        self.pref=dict(action='preferences',place='sk.kislovodsk',roles=['снабженец'],
                       interests=['concrete'],confirmed=True,revision=0)
        self.form.update(target=dict(place='sk',category='concrete',role='снабженец'),alternative='')
        for cid in range(20,25):
            saved=self.request(self.sample,self.pref,cid)
            self.assertEqual(saved.status_code,200,saved.text[:80])
            self.assertEqual(saved.json()['preferences']['revision'],1)

    def test_only_aggregate_reach_and_versioned_preferences(self):
        self.audience_setup()
        from urllib.parse import urlencode
        def check(**changes):
            return self.request(self.root+'/reach?'+urlencode({**self.form['target'],**changes}))
        self.assertEqual(check().json(),{'enough':True})
        self.assertEqual(check(place='sk.kislovodsk').json(),{'enough':True})
        for case in [dict(category='walls'),dict(place='sk.stavropol'),dict(role='зам_директора'),
                     dict(alternative='true'),dict(minimum=6)]:
            self.assertEqual(check(**case).json(),{'enough':False})
        for case in [dict(place='*'),dict(role='admin'),dict(minimum=4)]:
            self.assertEqual(check(**case).status_code,422)
        self.assertEqual(self.request(self.sample,self.pref,20).status_code,409)
        self.assertEqual(self.request(self.sample,cid=20).json()['preferences']['roles'],['снабженец'])
        self.assertEqual(self.request(self.sample,cid=11).status_code,403)
        for extra in [dict(roles=['директор']),dict(interests=['a']),dict(companyId=21),dict(confirmed=False)]:
            self.assertEqual(self.request(self.sample,{**self.pref,**extra},20).status_code,422)
        self.submit()
        self.form['target']['place']='sk.kislovodsk'
        self.assertEqual(self.request(self.root+self.key,self.form).status_code,409)
        self.request(self.sample,dict(action='disable'),20)
        self.assertEqual(check().json(),{'enough':False})
        self.assertEqual(self.client.put(self.inbox+self.key,json=dict(price='15000',confirmed=True)).status_code,422)

    def test_access_and_preference_revocation_on_existing_ticket(self):
        self.audience_setup()
        self.create()
        self.confirm()
        self.launch()
        order=self.request(self.root).json()['items'][0]['order']
        self.assertEqual(order['snapshot']['target'],self.form['target'])
        self.assertIn('Ставропольский край',order['snapshot']['audienceLabel'])
        self.assertFalse(self.request(self.sample,dict(action='open'),20).json()['available'])
        self.viewer['role']='снабженец'
        self.assertEqual(self.request(self.sample,dict(action='open'),25).status_code,403)
        for body in [None,self.pref,dict(action='disable'),dict(action='mute',ticket='x')]:
            self.assertEqual(self.request(self.sample,body,20).status_code,403)
        token=self.request(self.sample,dict(action='open'),20).json()['ticket']
        self.viewer['role']='директор'
        self.assertEqual(self.request(self.sample,dict(self.pref,roles=[],revision=1),20).status_code,200)
        self.viewer['role']='снабженец'
        self.assertEqual(self.request(self.sample,dict(action='interest',ticket=token),20).status_code,403)

    def test_audience_checked_again_at_launch(self):
        self.audience_setup()
        self.create()
        self.confirm()
        self.send('approve',rightsUntil='2026-12-31',partnerAgreed=True,labelled=True,receipt=self.receipt)
        self.request(self.sample,dict(action='disable'),20)
        self.send('launch',422)

    def test_reminders_are_scoped_and_follow_live_decisions(self):
        alerts=self.root+'?alerts=true'
        owner=self.inbox+'?alerts=true'
        self.submit()
        self.assertEqual(self.client.get(owner).json()['alerts'][0]['id'],self.key[1:])
        focus='?focus='+self.key[1:]
        self.assertEqual(self.request(self.root+focus,cid=12).json()['items'],[])
        self.assertNotIn('submitted_by',self.client.get(self.inbox+focus).text)
        ok=self.client.put(self.inbox+self.key,json=dict(price='15000',confirmed=True))
        self.assertEqual(ok.status_code,200)
        data=self.request(alerts).json()
        self.assertEqual(set(data),{'alerts','moreAlerts'})
        self.assertTrue(data['alerts'][0]['until'])
        self.assertIn('стоимость',data['alerts'][0]['message'])
        self.assertEqual(self.request(alerts,cid=12).json()['alerts'],[])
        self.assertEqual(self.client.get(owner).json()['alerts'],[])
        self.assertEqual(self.request(self.root+'?q=none&offset=6').json()['alerts'],data['alerts'])
        self.assertNotIn('15000',self.request(alerts).text)
        self.assertEqual(self.request(self.root+self.key+'/decision',
            dict(confirmed=True,revision=1,accept=True,priceOnly=True)).status_code,200)
        self.assertIn('оплата',self.request(alerts).json()['alerts'][0]['message'])
        item=self.client.get(owner).json()['alerts'][0]
        self.assertTrue(item['order'])
        rows=self.api.get('/system/marketing/partners?focus='+item['id']).json()['items']
        self.assertEqual([r['id'] for r in rows],[item['id']])
        self.assertEqual(self.api.get('/system/marketing/partners?focus='+str(uuid4())).json()['items'],[])

    def test_reminders_for_consent_and_end_of_period(self):
        self.create()
        alerts=self.root+'?alerts=true'
        self.assertIn('макет',self.request(alerts).json()['alerts'][0]['message'])
        self.confirm()
        self.launch()
        self.assertEqual(self.request(alerts).json()['alerts'],[])
        self.date.return_value=(DAY+timedelta(days=1)).date()
        self.assertIn('Последний',self.request(alerts).json()['alerts'][0]['message'])
        self.date.return_value=(DAY+timedelta(days=2)).date()
        self.assertEqual(self.request(alerts).json()['alerts'],[])
        self.assertIn('акт',self.client.get(self.inbox+'?alerts=true').json()['alerts'][0]['message'])

    def test_context_shows_only_granted_company_to_staff(self):
        from ..company_context.routes import register_company_context_module
        app=FastAPI()
        user=dict(id=120,role='снабженец')
        register_company_context_module(app,{'get_db':self.connection,'get_current_user':lambda:user})

        def memberships(*args,**kwargs):
            return dict(companies=[dict(companyId=cid,isDemo=True,role=user['role']) for cid in (20,25)])

        with patch('backend.features.company_context.routes.build_company_context_response',memberships), TestClient(app) as client:
            def visible():
                return [c['companyId'] for c in client.get('/users/company-context').json()['companies']
                        if c.get('marketingSample')]
            self.assertEqual(visible(),[])
            self.audience_setup()
            self.assertEqual(visible(),[20])
            user['role']='зам_директора'
            self.assertEqual(visible(),[])
            user.update(role='снабженец',supportDataSession={'id':1})
            self.assertEqual(visible(),[])

    def test_no_opt_in_for_uncategorised_material_and_matching_after_change(self):
        self.create()
        self.confirm()
        self.launch()
        pref=dict(action='preferences',place='',roles=[],interests=['concrete'],confirmed=True,revision=0)
        self.assertTrue(self.request(self.sample,dict(action='open'),20).json()['available'])
        self.assertEqual(self.request(self.sample,pref,20).status_code,200)
        self.assertFalse(self.request(self.sample,dict(action='open'),20).json()['available'])
        self.assertEqual(self.request(self.sample,dict(pref,revision=1,interests=[]),20).status_code,200)
        self.assertTrue(self.request(self.sample,dict(action='open'),20).json()['available'])

    def test_stale_view_does_not_confirm_moderation(self):
        self.create()
        self.confirm()
        self.launch()
        tickets=[self.request(self.sample,dict(action='open'),cid).json()['ticket'] for cid in (20,21)]
        first=self.request(self.sample,dict(action='complaint',ticket=tickets[0]),20)
        for action in ('complaint','hide','mute'):
            with self.subTest(action=action):
                stale=self.request(self.sample,dict(action=action,ticket=tickets[1]),21)
                self.assertEqual(stale.status_code,409)
        self.assertEqual(first.json().get('applied'),'complaint')
        row=self.api.get('/system/marketing/partners').json()['items'][0]
        self.assertEqual(len(row['state']['reviews']),1)

    def test_minimum_ab_group_despite_one_sided_draws(self):
        self.create()
        self.confirm()
        self.launch()
        with patch('backend.features.marketing.portal.secrets.choice',return_value='A'):
            for cid in range(20,30):
                first=self.request(self.sample,dict(action='open'),cid).json()
                again=self.request(self.sample,dict(action='open'),cid).json()
                self.assertEqual(first['card'],again['card'])
        self.date.return_value=(DAY+timedelta(days=2)).date()
        order=self.request(self.root).json()['items'][0]['order']
        self.assertEqual([g['opened'] for g in order['groups'] or []],[5,5])

    def test_before_launch_reversal_restores_original_hold(self):
        self.form.update(starts='2026-12-24',ends='2026-12-25')
        self.create()
        self.confirm()
        self.launch()
        result=self.send('reverse',reference='ABC')
        self.assertIsNotNone(result['state'].get('holdUntil'))
        original=result['state']['holdUntil']
        self.send('resolve')
        self.send('payment',amount='15000',payer='concrete',reference='AGAIN')
        result=self.send('refund',amount='100',reference='PART')
        self.assertEqual(result['state']['holdUntil'],original)
        self.assertFalse(result['state']['active'])

    def test_price_and_dates_reconfirmed_before_collecting_on_shift(self):
        self.submit()
        self.assertEqual(self.client.put(self.inbox+self.key,json=dict(price='15000',confirmed=True)).status_code,200)
        row=self.api.get('/system/marketing/partners').json()['items'][0]
        self.order='/system/marketing/partners/'+row['id']
        def accept():
            self.assertEqual(self.request(self.root+self.key+'/decision',
                dict(confirmed=True,revision=self.revision,accept=True,priceOnly=True)).status_code,200)
            self.revision+=1
        self.revision=row['revision']
        accept()
        self.send('shift',starts='2026-12-23')
        self.send('payment',409,reference='OUTDATED',payer='concrete',amount='15000')
        self.assertFalse(self.request(self.root).json()['items'][0]['order']['priceAccepted'])
        accept()
        self.send('payment',reference='NEW',payer='concrete',amount='15000')

    def test_editor_sees_accepted_status_without_order_details(self):
        self.create()
        self.viewer['role']='зам_директора'
        with patch.dict(os.environ,MARKETING_PORTAL_EDITORS='[{"company":11,"user":111}]'):
            item=self.request(self.root).json()['items'][0]
            self.assertNotIn('order',item)
            self.assertTrue(item.get('accepted'))

    def test_old_paid_order_reversal_after_day_frees_dates(self):
        self.form.update(starts='2026-12-24',ends='2026-12-25')
        self.create()
        with closing(self.connection()) as db, db.cursor() as cur:
            cur.execute("""UPDATE marketing_partner_trials SET state=state-'originalHoldUntil',
                           created_at=clock_timestamp()-interval '25 hours' WHERE id=%s""",
                        (self.order.split('/')[-1],))
        self.assertTrue(self.request(self.root,cid=12).json()['busy'])
        self.assertEqual(self.send('reverse',reference='ABC')['status'],'expired')
        self.assertFalse(self.request(self.root,cid=12).json()['busy'])
        self.send('payment',409,reference='TOO-LATE',amount='15000',payer='concrete')
        self.send('resolve')
        self.send('cancel')
        self.send('close',provided='0',aiCost='0',fees='0')

    def test_started_order_does_not_lose_its_slot_on_refund(self):
        self.create()
        self.confirm()
        self.launch()
        result=self.send('refund',reference='PART',amount='50')
        self.assertNotIn('holdUntil',result['state'])
        self.assertFalse(result['state']['active'])
        self.assertTrue(self.request(self.root,cid=12).json()['busy'])

    def moderation(self, revision=0, block=True, cid=11, **extra):
        payload=dict(partner='concrete',blocked=block,reason='Служебная проверка',
                     revision=revision,confirmed=True)
        return self.client.put('/system/marketing/moderation/'+str(cid),json={**payload,**extra})

    def test_pause_current_and_scheduled_then_manual_restart(self):
        self.create()
        self.confirm()
        self.launch()
        order,key,rev,receipt=self.order,self.key,self.revision,self.receipt
        ticket=self.request(self.sample,dict(action='open'),20).json()['ticket']
        self.key='/'+str(uuid4())
        self.form.update(starts='2026-12-24',ends='2026-12-25')
        self.submit()
        self.assertEqual(self.client.put(self.inbox+self.key,json=dict(price='7500',confirmed=True)).status_code,200)
        row=self.api.get('/system/marketing/partners').json()['items'][0]
        self.order='/system/marketing/partners/'+row['id']
        self.revision=1
        self.assertEqual(self.request(self.root+self.key+'/decision',
            dict(confirmed=True,revision=1,accept=True,priceOnly=True)).status_code,200)
        self.revision+=1
        self.send('payment',amount='7500',payer='concrete',reference='PAY-TWO')
        self.register()
        self.confirm()
        self.launch()
        result=self.moderation()
        self.assertEqual(result.json(),dict(blocked=True,revision=1,stopped=2))
        owner=self.api.get('/system/marketing/partners').json()
        self.assertEqual([r['status'] for r in owner['items']],['review','review'])
        self.assertEqual(owner['moderation'][0]['history'][0]['reason'],'Служебная проверка')
        self.assertEqual(owner['moderation'][0]['enabled'],0)
        self.assertFalse(self.request(self.sample,dict(action='interest',ticket=ticket),20).json()['available'])
        data=self.request(self.root)
        self.assertTrue(data.json()['blocked'])
        self.assertNotIn('Служебная проверка',data.text)
        self.assertTrue(all(not p['order']['agreed'] for p in data.json()['items']))
        self.assertFalse(self.request(self.root,cid=12).json()['blocked'])
        self.assertEqual(self.moderation(0,False).status_code,409)
        self.order,self.key,self.revision,self.receipt=order,key,rev+1,receipt
        self.confirm(expected=409)
        self.send('launch',409)
        self.send('register',409,accepted=True)
        self.assertEqual(self.moderation(1,False,reason='Сверка завершена').status_code,200)
        self.assertFalse(self.request(self.sample,dict(action='open'),21).json()['available'])
        self.send('resolve')
        self.send('launch',409)
        self.confirm()
        self.launch()
        self.assertTrue(self.request(self.sample,dict(action='open'),21).json()['available'])
        self.assertEqual(self.api.get('/system/marketing/partners').json()['moderation'][0]['revision'],2)

    def test_moderation_scope_replay_and_pending_submissions(self):
        self.submit()
        for fields in [dict(confirmed=False),dict(reason=''),dict(blocked=1),dict(revision=False),
                       dict(company=12),dict(partner='supply')]:
            self.assertEqual(self.moderation(**fields).status_code,422)
        self.assertEqual(self.moderation(cid=20).status_code,404)
        self.actor['role']='директор'
        self.assertEqual(self.moderation().status_code,403)
        self.actor.update(drafts.OWNER)
        self.actor['companyId']=12
        self.assertEqual(self.moderation().status_code,404)
        self.actor.update(drafts.OWNER)
        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses=list(pool.map(lambda _:self.moderation().status_code,range(2)))
        self.assertEqual(sorted(statuses),[200,409])
        self.assertEqual(self.request(self.root+'/reach').status_code,409)
        self.assertEqual(self.request(self.root+'/'+str(uuid4()),self.form).status_code,409)
        self.assertEqual(self.request(self.root+'/'+str(uuid4()),self.form,12).status_code,200)
        self.assertEqual(self.client.put(self.inbox+self.key,json=dict(price='700',confirmed=True)).status_code,409)
        self.assertEqual(self.client.put(self.inbox+self.key,json=dict(reason='Правка',confirmed=True)).status_code,200)
        self.assertEqual(self.moderation(1,False).status_code,200)
        self.assertEqual(self.request(self.root+'/'+str(uuid4()),self.form).status_code,200)

    def test_moderation_still_allows_cancellation_and_refund(self):
        self.create()
        self.assertEqual(self.moderation().status_code,200)
        self.send('payment',409,reference='TOPUP',amount='2',payer='concrete')
        self.send('shift',409,starts='2026-12-23')
        self.confirm(False)
        self.send('refund',amount='15000',reference='REPAY')
        self.send('resolve')
        self.send('resolve')
        self.send('close',provided='0',fees='0',aiCost='0')
        self.assertEqual(self.request(self.root).json()['items'][0]['order']['status'],'closed')

    def test_moderation_rolls_back_if_audit_fails(self):
        self.create()
        self.confirm()
        self.launch()
        self.fail_launch=True
        with self.assertRaisesRegex(RuntimeError,'audit'):
            self.moderation()
        self.fail_launch=False
        self.assertFalse(self.request(self.root).json()['blocked'])
        self.assertTrue(self.request(self.sample,dict(action='open'),20).json()['available'])

    def test_category_and_selective_restore_keep_company_boundaries(self):
        self.create()
        self.confirm()
        self.launch()
        def show(cid):
            return self.request(self.sample,dict(action='open'),cid).json()
        a=show(20)
        self.request(self.sample,dict(action='mute',ticket=a['ticket']),20)
        self.request(self.sample,dict(action='disable'),20)
        items=self.request(self.sample,cid=20).json()['restrictions']
        self.assertEqual(len(items),2)
        items.sort(key=lambda item:item['advertiser'])
        self.assertEqual(self.request(self.sample,cid=21).json()['restrictions'],[])
        def restore(item,company=20):
            return self.request(self.sample,dict(action='unmute',advertiser=item['advertiser'],
                                                at=item['at'],confirmed=True),company)
        self.assertEqual(restore(items[1],21).status_code,409)
        self.viewer['role']='снабженец'
        self.assertEqual(restore(items[1]).status_code,403)
        self.viewer['role']='директор'
        self.assertEqual(restore(items[1]).json()['restrictions'],items[:1])
        self.assertEqual(restore(items[1]).status_code,409)
        self.assertEqual(restore(items[0]).json()['restrictions'],[])
        ticket=show(21)['ticket']
        command=dict(action='complaint',ticket=ticket,category='custom')
        self.assertEqual(self.request(self.sample,command,21).status_code,422)
        command['category']='conditions'
        self.assertEqual(self.request(self.sample,command,21).json()['applied'],'complaint')
        row=self.api.get('/system/marketing/partners').json()['items'][0]
        self.assertIn('Цена или условия',row['state']['review'])
        self.assertNotIn('Цена или условия',self.request(self.root).text)
