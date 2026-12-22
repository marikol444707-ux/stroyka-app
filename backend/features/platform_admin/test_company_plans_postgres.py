"""Tariff calculator, real role boundaries and individual settlement reports."""
import os
import unittest
from datetime import date, timedelta
from decimal import Decimal

from fastapi import HTTPException

from . import test_billing_chain_postgres as chain
from . import test_payment_commands_postgres as pay
from .company_plans import _calculate, _month, _totals
from .routes import SYSTEM_TARIFFS

TERMS = dict(plan='starter', maxProjects=20, maxUsers=50, price='19900.01', discount='12.5', trialDays=0)
TODAY = date.today()


class Pricing(unittest.TestCase):
    def quote(self, **patch):
        row = dict(id=2, platform_account_id=5, name='Строй', inn='', plan='pro', monthly_fee=49900,
                   max_projects=10, max_users=40, trial_until=None, plan_expires_at=None,
                   active=True, payment_status='active', payment_access_status='active', suspended_at=None)
        return _calculate(row, dict(maxProjects=4, maxUsers=9), {**TERMS, **patch}, SYSTEM_TARIFFS, TODAY)

    def test_rounds_once_to_kopecks(self):
        self.assertEqual(self.quote()['after']['monthlyFee'], '17412.51')
        self.assertEqual(self.quote(price='1.01', discount='50')['after']['monthlyFee'], '0.51')
        self.assertEqual(self.quote(maxProjects=None)['after']['maxProjects'], None)

    def test_unknown_plan_unsafe_limits_and_invalid_money(self):
        for invalid in [dict(plan='fake'), dict(plan='demo'), dict(discount='100'), dict(discount='0.001'),
                        dict(price='NaN'), dict(price='1.233'), dict(maxUsers=False), dict(maxProjects=3),
                        dict(trialDays=3), dict(maxUsers=1), dict(companyId=3)]:
            with self.subTest(invalid=invalid), self.assertRaises(HTTPException):
                self.quote(**invalid)
        for month in ['2026-13','0000-02','26-12', '2026-01-01']:
            with self.assertRaises(HTTPException):
                _month(month)

    def test_split_only_reconciled_invoices_once(self):
        payments = [dict(id=n, amount=Decimal('20.02'), invoice_number='MOD-'+str(n)) for n in range(1,5)]
        def doc(n):
            return dict(number='MOD-'+str(n), amount=Decimal('20.02'),
                        module_lines=[dict(name='Объекты', amount='10.01'),dict(name='JEV', amount='10.01')])
        invalid = doc(3)
        invalid['module_lines'][0]['amount'] = '20'
        result = _totals(payments, {1:[doc(1)], 2:[doc(2),doc(2)], 3:[invalid]}, True)
        self.assertEqual(result['total'], '80.08')
        self.assertEqual({r['name']:r['amount'] for r in result['rows']},
                         {'Объекты':'10.01', 'JEV':'10.01', 'Требуется сверка':'60.06'})


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1','isolated PostgreSQL required')
class CompanyPricing(unittest.TestCase):
    api = pay.PlatformPaymentTests.api
    sql = pay.PlatformPaymentTests.sql
    block_audit = chain.BillingChainTests.block_audit

    @classmethod
    def setUpClass(cls):
        pay.PlatformPaymentTests.setUpClass.__func__(cls)

    def setUp(self):
        self.account = self.sql("""UPDATE companies SET plan='pro',monthly_fee=49900,max_projects=10,
            max_users=40,payment_status='active', payment_access_status='active', trial_until=NULL,
            plan_expires_at=NULL WHERE id=2 RETURNING platform_account_id""")[0][0]
        self.body = dict(accountId=self.account, terms=TERMS)
        self.path = '/system/tariffs/2'

    def preview(self):
        return self.api(self.operator,'POST',self.path+'/preview',self.body)

    def apply(self, quote, expected=200):
        return self.api(self.operator,'PUT',self.path,dict(self.body,confirmation=quote),expected=expected)

    def report(self):
        return self.api(self.operator,'GET',self.path+'/receipts?month='+str(TODAY)[:7])

    def test_preview_change_replay_and_isolation(self):
        scope = "SELECT id,plan,monthly_fee,max_users,max_projects FROM companies WHERE id IN (2,3) ORDER BY id"
        before = self.sql(scope)
        quote = self.preview()
        self.assertEqual(self.sql(scope),before)
        self.api(self.operator,'PUT','/system/tariffs/3',dict(self.body,confirmation=quote),expected=409)
        self.apply(quote)
        self.apply(quote,409)
        self.assertEqual(self.sql(scope)[1],before[1])
        self.assertEqual(self.sql(scope)[0],(2,'starter',Decimal('17412.51'),50,20))
        self.assertEqual(self.report()['pricing'],dict(price='19900.01',discount='12.50'))
        self.assertEqual(self.sql("SELECT plan_expires_at FROM companies WHERE id=2"),[(None,)])

    def test_stale_terms_and_rollback(self):
        quote = self.preview()
        self.sql('UPDATE companies SET max_users=41 WHERE id=2')
        self.apply(quote,409)
        fresh = self.preview()
        self.block_audit()
        with self.assertRaisesRegex(Exception,'test billing audit unavailable'):
            self.apply(fresh)
        self.assertEqual(self.sql("SELECT max_users,plan FROM companies WHERE id=2"),[(41,'pro')])

    def test_demo_requires_real_base_payment(self):
        self.sql("UPDATE companies SET plan='demo',monthly_fee=0,trial_until=CURRENT_DATE+3 WHERE id=2")
        quote = self.preview()
        self.assertTrue(quote['blocked'])
        self.apply(quote,409)
        self.body['terms'] = dict(TERMS,plan='demo',price='0',discount='0',trialDays=7)
        self.apply(self.preview())
        self.assertEqual(self.sql('SELECT trial_until FROM companies WHERE id=2'),[(TODAY+timedelta(days=10),)])
        self.body['terms'] = TERMS
        self.sql("UPDATE companies SET plan_expires_at=CURRENT_DATE+30 WHERE id=2")
        self.apply(self.preview(),409)
        self.sql("""INSERT INTO company_payments(company_id,amount,payment_date,status,period_end)
                    VALUES (2,17412.51,CURRENT_DATE,'paid',CURRENT_DATE+30)""")
        self.apply(self.preview())
        self.assertEqual(self.sql('SELECT plan,trial_until,plan_expires_at FROM companies WHERE id=2'),
                         [('starter',None,TODAY+timedelta(days=30))])

    def test_permissions_and_blocks(self):
        for actor in (self.fixture['users']['director'],self.customer):
            self.api(actor,'POST',self.path+'/preview',self.body,expected=403)
            self.api(actor,'PUT',self.path,self.body,expected=403)
            self.api(actor,'GET',self.path+'/receipts?month=2026-01',expected=403)
        self.api(self.operator,'POST','/system/tariffs/1/preview',self.body,expected=409)
        self.sql("UPDATE companies SET payment_access_status='read_only' WHERE id=2")
        self.apply(self.preview(),409)
        self.sql("UPDATE companies SET is_demo=TRUE WHERE id=2")
        self.addCleanup(self.sql,"UPDATE companies SET is_demo=FALSE WHERE id=2")
        self.api(self.operator,'POST',self.path+'/preview',self.body,expected=409)

    def test_report_filters_company_and_paid_date(self):
        before = self.report()
        self.sql("""INSERT INTO company_payments(company_id,amount,payment_date,status) VALUES
                    (2,4.10,CURRENT_DATE,'paid'),(2,6.35,CURRENT_DATE,'paid'),(3,30,CURRENT_DATE,'paid'),
                    (2,50,CURRENT_DATE,'pending'),(2,80,CURRENT_DATE-60,'paid')""")
        after = self.report()
        self.assertEqual(Decimal(after['total'])-Decimal(before['total']), Decimal('10.45'))
        self.assertEqual(after['count']-before['count'],2)
