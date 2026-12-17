"""Actual signed document snapshots and payment endpoints on an isolated database."""
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from importlib import import_module
from io import BytesIO
import os
import unittest
from unittest.mock import patch
from uuid import uuid4

from . import test_extra_works_postgres as base


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES')=='1','isolated PostgreSQL only')
class AdvanceTests(unittest.TestCase):
    api = base.CustomerExtraWorksTests.api
    sql = base.CustomerExtraWorksTests.sql
    setUpClass = classmethod(base.CustomerExtraWorksTests.setUpClass.__func__)
    path = '/project-payments/advance-credit'

    def setUp(self):
        base.CustomerExtraWorksTests.prepare_customer_contracts(self)
        if not self.sql("SELECT to_regclass('customer_advance_entries')")[0][0]:
            migration = import_module('migrations.versions.0154_customer_advances')
            with patch.object(migration.op, 'execute', self.sql):
                migration.upgrade()
        self.users = self.fixture['users']
        self.director = self.users['director']
        self.accountant = self.users['accountant']
        self.project = self.fixture['projectId']
        self.name = self.fixture['project']
        self.common = dict(projectId=self.project, projectName=self.name, companyId=2)
        self.contract = self.doc('Договор', '1000.00')

    def doc(self, kind, amount, **extra):
        from reportlab.pdfgen.canvas import Canvas
        stream = BytesIO()
        number = 'QA-' + uuid4().hex[:10]
        c = Canvas(stream)
        c.drawString(30,750,'TRAINING '+number+' '+str(amount)+' RUB')
        c.save()
        token = self.main.create_auth_token(self.director, two_factor_passed=True)
        res = self.client.post('/upload-photo', data=dict(projectId=self.project,
            projectName=self.name,context='project-documents'),
            headers={'Authorization':'Bearer '+token,'X-Company-Id':'2','X-Company-Mode':'company'},
            files={'file':(number+'.pdf',stream.getvalue(),'application/pdf')})
        self.assertEqual(res.status_code,200,res.text)
        url=res.json()['contentUrl']
        body=dict(side='customer',docDate='2026-12-16',projectId=self.project,number=number,
            docType=kind,amount=amount,counterparty='ООО Заказчик',signStatus='Подписан',scanUrl=url,**extra)
        if kind!='Договор':
            body.update(basisContractDocumentId=self.contract['id'],bothSignaturesVerified=True,verifiedScanUrl=url)
        key=self.api(self.director,'POST','/project-documents',body)['id']
        return next(d for d in self.api(self.director,'GET','/project-documents') if d['id']==key)

    def statement(self, amount):
        act=self.doc('Акт КС-2',amount)
        return self.doc('Акт КС-3',amount,ks2Documents=[
            dict(documentId=act['id'],partySnapshotHash=act['partySnapshotHash'])])

    def receive(self, amount, cert=None, expected=200):
        body=dict(self.common,date='2026-12-16',amount=amount,note='Аванс '+uuid4().hex)
        if cert:
            body.update(customerActDocumentId=cert['id'],customerActSnapshotHash=cert['partySnapshotHash'],
                        customerActPaymentKey=uuid4().hex)
        result=self.api(self.accountant,'POST','/project-payments',body,expected=expected)
        return result.get('id')

    def intent(self, payment, cert, rate=2500):
        return dict(self.common,paymentId=payment,documentId=cert['id'],snapshotHash=cert['partySnapshotHash'],
                    contractId=self.contract['id'],contractHash=self.contract['partySnapshotHash'],rateBps=rate)

    def post(self, data, user=None, expected=200):
        return self.api(user or self.director,'POST',self.path,data,expected=expected)

    def confirm(self, intent, actor=None):
        preview=self.post(intent,actor)
        body=dict(intent,preview=preview['preview'],confirmed=True,commandId=uuid4().hex)
        result=self.post(body,actor)
        self.assertEqual(self.post(body,actor)['id'],result['id'])
        return result

    def money(self):
        return self.sql("SELECT count(*),sum(amount) FROM project_payments WHERE company_id=2")

    def remaining(self):
        data=self.api(self.director,'GET',f'/projects/{self.project}/closure-check')
        return sum(Decimal(r['amount']) for r in data['warnings'] if r['code']=='customerKs')

    def test_split_no_cash_and_reversal(self):
        before=self.remaining()
        payment=self.receive(50)
        first=self.statement(100)
        second=self.statement(200)
        start=self.money()
        draft=self.intent(payment,first)
        self.assertEqual(self.post(draft)['amount'],'25.00')
        self.assertEqual(self.remaining(),before+300)
        self.post(dict(draft,confirmed=True),expected=422)
        first_event=self.confirm(draft)
        self.assertEqual(first_event['amount'],'25.00')
        self.post(self.intent(payment,second,1000),expected=409)
        self.post(draft,expected=409)
        previous=self.post(self.intent(payment,second),self.accountant)
        second_event=self.confirm(self.intent(payment,second),self.accountant)
        self.assertEqual(second_event['amount'],'25.00')
        self.assertEqual(self.money(),start)
        self.assertEqual(self.remaining(),before+250)
        source=next(p for p in self.api(self.director,'GET','/project-payments') if p['id']==payment)
        self.assertEqual(len(source['advanceCredits']),2)
        self.api(self.director,'DELETE',f'/project-payments/{payment}',expected=409)
        self.receive(75.01,first,409)
        self.receive(75,first)
        cash=self.receive(175,second)
        self.assertEqual(self.remaining(),before)
        self.api(self.director,'DELETE',f'/project-payments/{cash}')
        self.assertEqual(self.remaining(),before+175)
        start=self.money()
        undo=dict(self.intent(payment,second),reverseId=second_event['id'])
        self.confirm(undo)
        self.post(undo,expected=409)
        self.assertEqual(self.money(),start)
        self.assertEqual(self.remaining(),before+200)
        self.post(dict(self.intent(payment,second),preview=previous["preview"],confirmed=True,
                       commandId=uuid4().hex),self.accountant,409)
        self.confirm(self.intent(payment,second))
        self.assertEqual(self.remaining(),before+175)
        public=self.api(self.customer,'GET','/project-payments/customer-visible')
        self.assertEqual([p['amount'] for p in public if p['id']==payment],[50])
        self.assertFalse(any('advanceCredits' in p for p in public))

    def test_equal_value_receipts_and_certificates_never_share_an_advance(self):
        before = self.remaining()
        chosen = self.receive(50)
        other = self.receive(50)
        first, second = self.statement(200), self.statement(200)
        cash = self.money()
        draft = self.intent(chosen, first, 2000)
        preview = self.post(draft)
        self.assertEqual(preview['amount'], '40.00')
        self.assertEqual(self.remaining(), before + 400)
        self.confirm(draft)
        self.assertEqual(self.confirm(self.intent(chosen, second, 2000), self.accountant)['amount'], '10.00')
        rows = {p['id']: p for p in self.api(self.director, 'GET', '/project-payments')}
        self.assertEqual(len(rows[chosen]['advanceCredits']), 2)
        self.assertFalse(rows[other].get('advanceCredits'))
        self.assertEqual(self.money(), cash)
        self.assertEqual(self.remaining(), before + 350)
        self.receive(160.01, first, 409)
        self.receive(160, first)
        self.receive(190, second)
        self.assertEqual(self.remaining(), before)

    def test_no_guess_or_cross_company_and_no_cancelled_cash(self):
        pay=self.receive(60)
        cert=self.statement(100)
        other=self.doc('Договор',200)
        draft=self.intent(pay,cert)
        for key,value in [('rateBps',True),('rateBps',10001),('rateBps',0),('amount',99),('rateBps',1.1)]:
            self.post(dict(draft,**{key:value}),expected=422)
        self.post(dict(draft,contractId=other['id'],contractHash=other['partySnapshotHash']),expected=409)
        self.post(dict(draft,snapshotHash='f'*64),expected=409)
        for whom in [self.customer,self.users['зам_директора'],self.users['supplier']]:
            self.post(draft,whom,403)
        self.post(draft,self.accountant,403)
        self.api(self.users['stranger'],'POST',self.path,draft,company=3,expected=403)
        direct=self.receive(1,cert)
        self.post(dict(draft,paymentId=direct),expected=409)
        self.api(self.director,'DELETE',f'/project-payments/{pay}')
        self.post(draft,expected=409)
        self.assertFalse(self.sql("SELECT id FROM customer_advance_entries WHERE payment_id=%s",(pay,)))

    def test_rounding_and_concurrent_submissions(self):
        pay=self.receive(100)
        cert=self.statement(100.05)
        a=self.intent(pay,cert,1000)
        preview=self.post(a)
        self.assertEqual(preview['amount'],'10.01')
        changed=dict(a,preview=preview['preview'],confirmed=True,commandId=uuid4().hex)
        self.receive(98,cert)
        self.post(changed,expected=409)
        latest=self.post(a)
        self.assertEqual(latest['amount'],'2.05')
        body=dict(changed,preview=latest['preview'])
        with ThreadPoolExecutor(max_workers=2) as pool:
            replies=list(pool.map(lambda _:self.post(body),range(2)))
        self.assertEqual(replies[0]['id'],replies[1]['id'])
        self.assertEqual(self.sql("SELECT sum(amount) FROM customer_advance_entries WHERE payment_id=%s",(pay,)),
                         [(Decimal('2.05'),)])
        self.post(dict(body,rateBps=3000),expected=409)

    def test_undo_credit_then_reverse_receipt_keeps_two_distinct_history_rows(self):
        cert=self.statement(200.05)
        cash=self.receive(80.05)
        request=self.intent(cash,cert,5000)
        applied=self.confirm(request)
        self.confirm(dict(request,reverseId=applied['id']))
        self.assertEqual(self.post(request)['available'],'80.05')
        path=f'/project-payments/{cash}'
        reversal=self.api(self.director,'DELETE',path)['reversalId']
        self.assertEqual(self.api(self.director,'DELETE',path)['reversalId'],reversal)
        self.post(request,expected=409)
        self.api(self.director,'DELETE',f'/project-payments/{reversal}',expected=409)
        note=self.sql('SELECT note FROM project_payments WHERE id=%s',(cash,))[0][0]
        retry=dict(self.common,date='2026-12-16',amount=80.05,note=note)
        self.api(self.accountant,'POST','/project-payments',retry,expected=409)
        new=self.receive(80.05)
        for user in (self.director,self.accountant):
            rows={p['id']:p for p in self.api(user,'GET','/project-payments')}
            self.assertEqual(rows[cash].get('customerReceiptReversalId'),reversal)
            self.assertEqual(rows[reversal].get('reversedCustomerReceiptId'),cash)
            self.assertEqual(rows[reversal]['amount'],-80.05)
            self.assertNotIn('customerReceiptReversalId',rows[new])
        for user,url in [(self.customer,'/project-payments/customer-visible'),
                         (self.users['зам_директора'],'/project-payments')]:
            ids={p['id'] for p in self.api(user,'GET',url)}
            self.assertEqual(ids.intersection({cash,reversal,new}),{new})
        self.assertEqual(self.confirm(self.intent(new,cert,5000))['amount'],'80.05')
