"""Customer decisions against real authenticated HTTP and an isolated database."""
import os
import unittest
from . import test_authenticated_records_postgres as support


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL required')
class CustomerExtraWorksTests(unittest.TestCase):
    api = support.AuthenticatedCustomerRecordTest.api

    @classmethod
    def setUpClass(cls):
        support.AuthenticatedCustomerRecordTest.setUpClass.__func__(cls)
        from importlib import import_module
        from unittest.mock import patch
        numbering = import_module("migrations.versions.0141_agreement_numbers")
        with patch.object(numbering.op, "execute", cls().sql):
            numbering.upgrade()

    def sql(self, query, params=()):
        conn = self.main.get_db()
        try:
            with conn, conn.cursor() as cur:
                cur.execute(query, params)
                return cur.fetchall() if cur.description else []
        finally:
            conn.close()

    def seed(self):
        return self.sql("""INSERT INTO unexpected_works(company_id,project_id,project_name,
            description,quantity,unit,price,total,status,notes)
            VALUES(2,%s,%s,'Дополнительная работа',2,'м2',150,300,'Ожидает согласования',
            'private note') RETURNING id""", (self.fixture['projectId'],self.fixture['project']))[0][0]

    def offer(self, row_id):
        return next(row for row in self.api(self.customer,'GET','/unexpected-works/customer-visible') if row['id']==row_id)

    def test_zero_price_cannot_be_accepted_even_from_customer_cabinet(self):
        row_id = self.seed()
        self.sql("UPDATE unexpected_works SET price=0,total=0 WHERE id=%s", (row_id,))
        body = {"decision": "approve", "revision": self.offer(row_id)["revision"]}
        path = f"/unexpected-works/{row_id}/customer-decision"
        self.api(self.customer, "POST", path, body, expected=400)
        self.assertEqual(self.sql("SELECT status,agreement_number FROM unexpected_works WHERE id=%s",
                                  (row_id,)), [("Ожидает согласования", None)])
        self.api(self.customer, "POST", path, dict(body, decision="reject"))

    def test_accept_keeps_amount_and_does_not_manufacture_completed_work(self):
        row_id=self.seed(); row=self.offer(row_id)
        self.assertNotIn('notes',row)
        self.sql('UPDATE unexpected_works SET agreement_number=37 WHERE id=%s',(row_id,))
        row = self.offer(row_id)
        self.assertEqual(row["agreementNumber"], 37)
        self.assertEqual((row['companyId'],row['projectId']),(2,self.fixture['projectId']))
        body={'decision':'approve','revision':row['revision']}
        self.api(self.customer,'POST',f'/unexpected-works/{row_id}/customer-decision',body)
        self.assertEqual(self.sql('SELECT status,price,total FROM unexpected_works WHERE id=%s',(row_id,))[0],
                         ('Утверждено отдельной допработой',150,300))
        self.assertEqual(self.sql('SELECT COUNT(*) FROM work_journal WHERE unexpected_work_id=%s',(row_id,)),[(0,)])
        self.api(self.customer,'POST',f'/unexpected-works/{row_id}/customer-decision',body)
        self.assertEqual(self.offer(row_id)["agreementNumber"], 37)
        self.assertEqual(self.sql("SELECT COUNT(*) FROM audit_log WHERE entity_type='unexpected_work' AND entity_id=%s AND action='customer_decision'",(row_id,)),[(1,)])
        self.api(self.customer,'POST',f'/unexpected-works/{row_id}/customer-decision',dict(body,decision='reject'),expected=409)

    def test_number_is_assigned_once_and_shared_with_project(self):
        row_id = self.seed()
        body = {"decision": "approve", "revision": self.offer(row_id)["revision"]}
        path = f"/unexpected-works/{row_id}/customer-decision"
        self.api(self.customer, "POST", path, body)
        number = self.offer(row_id)["agreementNumber"]
        self.assertGreater(number, 0)
        self.api(self.customer, "POST", path, body)
        self.assertEqual(self.offer(row_id)["agreementNumber"], number)
        self.assertEqual(self.sql("SELECT agreement_number FROM unexpected_works WHERE id=%s", (row_id,)), [(number,)])

    def test_changed_terms_and_extra_fields_cannot_be_approved(self):
        row_id=self.seed(); row=self.offer(row_id)
        body={'decision':'approve','revision':row['revision']}
        self.api(self.customer,'POST',f'/unexpected-works/{row_id}/customer-decision',dict(body,total=1),expected=422)
        self.api(self.customer,'POST',f'/unexpected-works/{row_id}/customer-decision',dict(body,decision=[]),expected=422)
        self.api(self.customer,'GET','/unexpected-works',expected=403)
        self.sql('UPDATE unexpected_works SET price=200,total=400 WHERE id=%s',(row_id,))
        self.api(self.customer,'POST',f'/unexpected-works/{row_id}/customer-decision',body,expected=409)
        self.assertEqual(self.sql('SELECT status FROM unexpected_works WHERE id=%s',(row_id,)),[('Ожидает согласования',)])

    def test_foreign_company_and_unassigned_project_and_staff_cannot_decide(self):
        row_id=self.seed(); row=self.offer(row_id); body={'decision':'reject','revision':row['revision']}
        self.api(self.customer,'POST',f'/unexpected-works/{row_id}/customer-decision',body,company=3,expected=403)
        self.api(self.fixture['users']['director'],'POST',f'/unexpected-works/{row_id}/customer-decision',body,expected=403)
        other=self.sql("INSERT INTO projects(company_id,name) VALUES(2,'Other customer project') RETURNING id")[0][0]
        self.sql('UPDATE unexpected_works SET project_id=%s WHERE id=%s',(other,row_id))
        self.api(self.customer,'POST',f'/unexpected-works/{row_id}/customer-decision',body,expected=404)

    def test_reject_is_recorded_and_not_listed_as_approved(self):
        row_id=self.seed(); row=self.offer(row_id)
        self.api(self.customer,'POST',f'/unexpected-works/{row_id}/customer-decision',
                 {'decision':'reject','revision':row['revision']})
        self.assertEqual(self.offer(row_id)['status'],'Отклонено')
        self.sql("UPDATE unexpected_works SET status='На рассмотрении' WHERE id=%s",(row_id,))
        self.assertNotIn(row_id,[r['id'] for r in self.api(self.customer,'GET','/unexpected-works/customer-visible')])

    def test_director_sends_priced_terms_to_assigned_customer_before_numbering(self):
        row_id = self.seed()
        self.sql("UPDATE unexpected_works SET added_by_role='мастер',price=0,total=0 WHERE id=%s", (row_id,))
        path = f'/unexpected-works/{row_id}'
        self.assertNotIn(row_id, [r['id'] for r in self.api(self.customer,'GET','/unexpected-works/customer-visible')])
        self.api(self.fixture['users']['director'], 'PUT', path,
                 {'status':'Утверждено отдельной допработой','price':151})
        row = self.offer(row_id)
        director = self.fixture['users']['director']
        self.api(director,'PUT',path,{'status':'Утверждено отдельной допработой','price':151})
        self.api(director,'PUT',path,{'status':'Ожидает согласования','price':123},expected=409)
        self.api(director,'DELETE',path,expected=409)
        self.assertEqual((row['status'],row['total'],row['agreementNumber']), ('Ожидает согласования',302,None))
        self.assertEqual(self.sql('SELECT id FROM work_journal WHERE unexpected_work_id=%s',(row_id,)), [])
        self.api(self.customer,'POST',path+'/customer-decision',{'decision':'approve','revision':row['revision']})
        self.assertGreater(self.offer(row_id)['agreementNumber'],0)

    def test_customer_act_is_released_by_supervisor_and_recalled_on_return(self):
        from .test_hidden_acts_postgres import install_review, seed_act, review_step
        install_review(self)
        act = seed_act(self)
        path = f'/hidden-works-acts/{act}/customer-confirm'

        def published():
            rows = self.api(self.customer, 'GET', '/hidden-works-acts/customer-visible')
            return next((r for r in rows if r['id'] == act), None)

        self.assertIsNone(published())
        self.api(self.customer, 'POST', path, {'revision':'not-released'}, expected=404)
        self.sql("UPDATE hidden_works_acts SET signed_supervisor='Введено вручную' WHERE id=%s", (act,))
        self.assertIsNone(published())
        self.assertEqual(review_step(self, act, 'технадзор')['nextRole'], 'главный_инженер')
        initial = published()
        self.assertEqual(initial['projectId'], self.fixture['projectId'])
        self.assertFalse({'total','internalReview','comments','release','pricePerUnit'} & set(initial))
        old = {'revision':initial['revision']}
        review_step(self, act, 'главный_инженер', 'return')
        self.assertIsNone(published())
        self.api(self.customer, 'POST', path, old, expected=404)
        review_step(self, act, 'прораб', 'resubmit')
        self.assertIsNone(published())
        review_step(self, act, 'технадзор')
        self.assertNotEqual(published()['revision'], old['revision'])
        self.api(self.customer, 'POST', path, old, expected=409)
        # A material change to the journal invalidates an unchanged customer projection.
        self.sql("""UPDATE work_journal SET description='Сверили объём'
                    WHERE id=(SELECT work_journal_id FROM hidden_works_acts WHERE id=%s)""", (act,))
        self.assertIsNone(published())
        self.api(self.customer, 'POST', path, old, expected=404)
        review_step(self, act, 'технадзор')
        body = {'revision':published()['revision']}
        self.api(self.customer, 'POST', path, body)
        self.assertEqual(published()['signedCustomer'], self.customer['name'])
        self.assertEqual(review_step(self, act, 'главный_инженер')['nextRole'], 'директор')
        self.assertTrue(review_step(self, act, 'director')['complete'])
        self.assertEqual(published()['revision'], body['revision'])
        self.api(self.customer, 'POST', path, body)
        self.assertEqual(self.sql("""SELECT COUNT(*) FROM audit_log WHERE entity_type='hidden_works_act'
            AND action='customer_confirm' AND entity_id=%s AND company_id=2""", (act,)), [(1,)])
        self.api(self.customer, 'GET', '/hidden-works-acts/customer-visible', company=3, expected=403)

    def test_customer_receipts_in_parts_replay_and_reversal_after_extra_work(self):
        f = self.fixture
        work = self.seed()
        def receipts():
            rows = self.api(self.customer, 'GET', '/project-payments/customer-visible')
            self.assertTrue(all(set(r) == {'id','companyId','projectId','amount','date'} for r in rows))
            return {r['id']:r['amount'] for r in rows if r['projectId'] == f['projectId']}
        before = receipts()
        self.api(self.customer, 'POST', f'/unexpected-works/{work}/customer-decision',
                 {'decision':'approve', 'revision':self.offer(work)['revision']})
        self.assertEqual(receipts(), before)
        base = dict(projectName=f['project'], projectId=f['projectId'], companyId=2,
                    workPackage=f['workPackage'], note='Поступление от заказчика QA', date='2026-12-16')
        def receive(amount):
            return self.api(f['users']['accountant'], 'POST', '/project-payments', dict(base, amount=amount))
        first = receive(100)['id']
        self.assertEqual(receive(100)['id'], first)
        self.assertEqual(receipts(), {**before, first:100})
        second = receive(200)['id']
        self.assertEqual(receipts(), {**before, first:100, second:200})
        for _ in range(2):
            self.api(f['users']['director'], 'DELETE', f'/project-payments/{first}')
        self.assertEqual(receipts(), {**before, second:200})
        self.assertEqual(self.sql('SELECT total FROM unexpected_works WHERE id=%s', (work,)), [(300,)])
        self.assertFalse(self.sql('SELECT id FROM work_journal WHERE unexpected_work_id=%s', (work,)))
