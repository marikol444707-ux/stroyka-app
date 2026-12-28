"""The real payment routes against an empty, guarded PostgreSQL fixture."""
import os
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from importlib import import_module
from unittest.mock import patch

import psycopg2.extras
from fastapi import HTTPException

from . import test_billing_chain_postgres as chain
from . import test_payment_commands_postgres as pay
from .module_billing import JEV_AVAILABLE, line_items, ai_module_paid
from .company_ai import AI_FEATURE_CODE, company_ai_is_enabled
from .tariffs import STARTER_PLAN, AI_MODULE_CODE
from calendar import monthrange
from ..company_limits.service import purchased_capacity, require_project_capacity, user_capacity

JEV = dict(code='jev_procurement', price='150.12', quantity=1)
PROJECTS = dict(code='extra_projects', price='10.01', quantity=2)
USERS = dict(code='extra_users', price='11.00', quantity=3)


class ModulePricing(unittest.TestCase):
    def test_exact_snapshot(self):
        lines = line_items([JEV, PROJECTS, USERS], '203.14')
        self.assertEqual([r['amount'] for r in lines], ['150.12','20.02','33.00'])

    def test_rejects_unsupported_overlapping_or_badly_priced_items(self):
        for lines in ([], [JEV,JEV], [dict(JEV, code='all')], [dict(JEV, quantity=True)],
                      [dict(JEV, quantity=2)], [dict(JEV, price='150.123')], [dict(JEV, price='NaN')],
                      [dict(JEV, price='0')], [dict(JEV, price='140.12')]):
            with self.subTest(lines=lines), self.assertRaises(HTTPException):
                line_items(lines, '150.12')


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL')
class ModuleSales(unittest.TestCase):
    api = pay.PlatformPaymentTests.api
    sql = pay.PlatformPaymentTests.sql
    body = pay.PlatformPaymentTests.body
    block_audit = chain.BillingChainTests.block_audit

    @classmethod
    def setUpClass(cls):
        pay.PlatformPaymentTests.setUpClass.__func__(cls)
        self = cls()
        for revision in ('0103_platform_company_features', '0163_module_billing'):
            migration = import_module('migrations.versions.' + revision)
            with patch.object(migration.op, 'execute', self.sql):
                migration.upgrade()
        self.sql("UPDATE companies SET max_users=10,max_projects=1 WHERE id=2")

    def invoice(self, lines, amount, offset=0, status=200, **extra):
        start = date.today() + timedelta(days=offset)
        data = dict(companyId=2, amount=amount, periodStart=str(start), status='issued',
                    periodEnd=str(start + timedelta(days=6)), moduleLines=lines)
        return self.api(self.operator, 'POST', '/system/billing-documents', dict(data, **extra), expected=status)

    def base(self):
        return self.sql("""SELECT plan_expires_at, payment_access_status, payment_status, active
                           FROM companies WHERE id IN (2,3) ORDER BY id""")

    def test_ai_addon_payment_is_exact_company_and_period(self):
        old = self.sql("SELECT plan FROM companies WHERE id=2")[0][0]
        self.sql("UPDATE companies SET plan=%s WHERE id=2",(STARTER_PLAN,))
        self.addCleanup(self.sql,"UPDATE companies SET plan=%s WHERE id=2",(old,))
        today = date.today()
        start = today.replace(day=1)
        end = today.replace(day=monthrange(today.year,today.month)[1])
        def entitlement():
            conn = self.main.get_db()
            try:
                with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                    return ai_module_paid(cur,2), ai_module_paid(cur,3), company_ai_is_enabled(cur,2)
            finally:
                conn.close()
        # The fixture has no director acknowledgement for this company.
        self.sql("DELETE FROM platform_company_features WHERE company_id=2 AND feature_code=%s",(AI_FEATURE_CODE,))
        self.assertEqual(entitlement(), (False,False,False))
        line = dict(code=AI_MODULE_CODE,quantity=1,price='3000.00')
        doc = self.invoice([line],'3000.00',periodStart=str(start),periodEnd=str(end))['document']
        self.assertEqual(entitlement(), (False,False,False))
        self.api(self.operator,'POST','/system/payments',self.body(invoiceNumber=doc['number'],amount='3000.00',paymentDate=str(today)))
        self.assertEqual(entitlement(), (True,False,False))
        self.sql("UPDATE platform_billing_documents SET period_start=CURRENT_DATE-2,period_end=CURRENT_DATE-1 WHERE id=%s",(doc['id'],))
        self.assertEqual(entitlement(), (False,False,False))

    def test_manual_bundle_and_isolation(self):
        before = self.base()
        self.api(self.fixture['users']['director'],'GET','/system/companies/2/module-catalog',expected=403)
        self.invoice([JEV], '150.12', status=409, companyId=1)
        def jev_access():
            return self.api(self.fixture['users']['director'],'GET','/crm/job-candidates/access')['enabled']
        doc = self.invoice([PROJECTS, JEV], '170.14')['document']
        self.invoice([JEV], '150.12', status=409)
        self.assertFalse(jev_access())
        self.api(self.operator,'PUT','/system/companies/2/features/jev',{'enabled':True},expected=409)
        chain.BillingChainTests.prepare_parties(self)
        pdf = self.api(self.operator,'POST',f"/system/billing-documents/{doc['id']}/generate-pdf",{})
        self.assertTrue(pdf['fileUrl'].startswith('/tenant-files/'))
        token = self.main.create_auth_token(self.operator,two_factor_passed=True)
        response = self.client.get(pdf['fileUrl'],headers={'Authorization':'Bearer '+token})
        self.assertEqual(response.status_code, 200)
        from io import BytesIO
        from pypdf import PdfReader
        content = PdfReader(BytesIO(response.content)).pages[0].extract_text()
        self.assertIn('Дополнительные объекты', content)
        self.assertIn('Поиск заказов JEV', content)
        self.api(self.operator,'PUT','/system/billing-documents/'+str(doc['id']),{'status':'closed'},expected=409)
        payment = self.body(invoiceNumber=doc['number'], amount='170.14')
        for mismatch in ({'companyId':3},{'amount':'100.00'},{'periodEnd':'2038-01-01'}):
            self.api(self.operator,'POST','/system/payments',dict(payment,**mismatch),expected=409)
        self.assertEqual(self.sql('SELECT count(*) FROM company_payments WHERE invoice_number=%s',(doc['number'],)),[(0,)])
        for invalid in ('',str(date.today()+timedelta(days=1))):
            self.api(self.operator,'POST','/system/payments',dict(payment,paymentDate=invalid),expected=422)
        first = self.api(self.operator, 'POST','/system/payments',payment)
        self.assertEqual(self.api(self.operator,'POST','/system/payments',payment)['id'],first['id'])
        self.api(self.operator,'POST','/system/payments',dict(payment,requestId=str(uuid.uuid4())),expected=409)
        self.assertEqual(before, self.base())
        self.assertEqual(self.api(self.operator,'GET','/system/companies/3/module-catalog')['invoices'],[])
        self.assertIn('paid',[r['state'] for r in self.api(self.operator,'GET','/system/companies/2/module-catalog')['invoices']])
        conn = self.main.get_db()
        try:
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                self.assertEqual(purchased_capacity(cur, 2),{'extra_projects':2})
                self.assertEqual(purchased_capacity(cur, 3),{})
                require_project_capacity(cur, 2)
        finally:
            conn.close()
        grants = 'SELECT f.company_id FROM platform_company_features f WHERE f.company_id IN (2,3) AND ' + JEV_AVAILABLE
        self.assertEqual(self.sql(grants),[(2,)])
        self.assertTrue(jev_access())
        for switch in (False, True):
            self.api(self.operator,'PUT','/system/companies/2/features/jev',dict(enabled=switch))
            self.assertEqual(jev_access(), switch)
        self.api(self.fixture['users']['director'],'GET','/crm/job-candidates/access',company=3,expected=403)
        self.sql("""UPDATE platform_billing_documents SET period_start=CURRENT_DATE-6,period_end=CURRENT_DATE-1
                    WHERE company_id=2 AND id=%s""",(doc['id'],))
        self.assertEqual(self.sql(grants),[])
        self.assertFalse(jev_access())
        conn = self.main.get_db()
        try:
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                self.assertEqual(purchased_capacity(cur, 2),{})
        finally:
            conn.close()
        self.assertEqual(self.sql('SELECT COUNT(*) FROM company_payments WHERE id=%s',(first['id'],)),[(1,)])

    def test_provider_does_not_clear_base_lock_or_extend_time(self):
        doc = self.invoice([USERS], '33.00', offset=14,paymentProvider='yukassa')['document']
        self.sql("UPDATE companies SET payment_access_status='read_only' WHERE id=2")
        self.addCleanup(self.sql,"UPDATE companies SET payment_access_status='active' WHERE id=2")
        before = self.base()
        event = self.sql("""INSERT INTO platform_payment_events(company_id,platform_account_id,billing_document_id,
            provider,event_id,provider_status,amount,currency,trusted)
            VALUES(2,%s,%s,'yukassa',%s,'succeeded',33,'RUB',TRUE) RETURNING id""",
            (doc['platform_account_id'],doc['id'],str(uuid.uuid4())))[0][0]
        url = f'/system/payment-events/{event}/confirm'
        self.api(self.operator,'POST',url,{'periodEnd':'2040-01-01'},expected=409)
        self.api(self.operator,'POST',url,{'paymentDate':str(date.today()+timedelta(days=1))},expected=422)
        self.api(self.operator,'POST',url,{})
        self.api(self.operator,'POST',url,{},expected=409)
        self.assertEqual(self.base(),before)
        self.assertIn('scheduled',[r['state'] for r in self.api(self.operator,'GET','/system/companies/2/module-catalog')['invoices']])

    def test_audit_rollback(self):
        doc = self.invoice([USERS], '33.00', offset=30)['document']
        self.block_audit()
        with self.assertRaises(psycopg2.Error):
            self.api(self.operator,'POST','/system/payments',self.body(invoiceNumber=doc['number'],amount='33.00'))
        self.assertEqual(self.sql('SELECT status,module_payment_id FROM platform_billing_documents WHERE id=%s',
                                  (doc['id'],)),[('issued',None)])

    def test_client_view_and_invoice_cancellation(self):
        doc=self.invoice([USERS],'33.00',offset=52)['document']
        aid=doc['platform_account_id']
        uid=self.sql("""INSERT INTO users(name,email,password,platform_account_id,role)
            VALUES ('Test group','testgroup@local.test','unused',%s,'account_owner') RETURNING id""",(aid,))[0][0]
        actor=dict(id=uid,name='Test group',email='testgroup@local.test',role='account_owner',platform_account_id=aid)
        view=self.api(actor,'GET','/account/dashboard')
        item=next(i for i in view['billingDocuments'] if i['id']==doc['id'])
        self.assertNotIn('module_payment_id',item)
        self.assertEqual(item['moduleLines'][0]['quantity'],3)
        self.api(actor,'GET','/system/companies/2/module-catalog',expected=403)
        self.api(actor,'POST','/system/payments',self.body(invoiceNumber=doc['number'],amount='33.00'),expected=403)
        self.api(self.operator,'PUT','/system/billing-documents/'+str(doc['id']),{'status':'cancelled'})
        self.api(self.operator,'POST','/system/payments',self.body(invoiceNumber=doc['number'],amount='33.00'),expected=409)
        self.invoice([USERS],'33.00',offset=52)

    def test_simultaneous_invoices_and_receipts(self):
        token=self.main.create_auth_token(self.operator,two_factor_passed=True)
        def post(path,data):
            return self.client.post('/system/'+path,json=data,headers={'Authorization':'Bearer '+token})
        data=dict(companyId=2,status='issued',amount='33.00',periodStart=str(date.today()),periodEnd=str(date.today()+timedelta(days=1)),moduleLines=[USERS])
        with ThreadPoolExecutor(max_workers=3) as pool:
            responses=list(pool.map(lambda _:post('billing-documents',data),range(3)))
            self.assertEqual(sorted(r.status_code for r in responses),[200,409,409])
            doc=next(r.json()['document'] for r in responses if r.status_code==200)
            responses=list(pool.map(lambda _:post('payments',self.body(invoiceNumber=doc['number'],amount='33.00')),range(3)))
            self.assertEqual(sorted(r.status_code for r in responses),[200,409,409])
        conn=self.main.get_db()
        try:
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                self.assertEqual(user_capacity(cur,2)['limit'],13)
        finally: conn.close()
