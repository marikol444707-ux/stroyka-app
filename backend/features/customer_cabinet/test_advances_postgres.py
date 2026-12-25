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

    def test_director_receipt_uses_stored_project_name_for_access_and_replay(self):
        for name in (' Объект оплаты ', 'Другой объект\u00a0'):
            with self.subTest(name=name):
                project_id = self.sql(
                    "INSERT INTO projects(name,company_id,status,budget) VALUES(%s,2,'В работе',150) RETURNING id",
                    (name,),
                )[0][0]
                body = dict(projectName=name, projectId=project_id, amount=12500.75, date='2026-12-16', note='Аванс')
                path = '/project-payments'
                self.api(self.director, 'POST', path, dict(body, projectName=self.name), expected=409)
                saved = self.api(self.director, 'POST', path, body)
                replay = self.api(self.director, 'POST', path, dict(body, projectName=name.strip()))
                self.assertTrue(replay['duplicate'])
                self.assertEqual(replay['id'], saved['id'])
                self.assertEqual(self.sql(
                    "SELECT id,amount FROM project_payments WHERE company_id=2 AND project_name=%s", (name,)
                ), [(saved['id'], 12500.75)])
                rows = self.api(self.director, 'GET', path)
                self.assertTrue(any(r['id'] == saved['id'] and r['projectName'] == name for r in rows))
                self.api(self.director, 'DELETE', f"{path}/{saved['id']}")

    def test_payment_for_exact_id_uses_selected_company_even_with_stale_name_cache(self):
        path = '/project-payments'
        body = dict(self.common, date='2026-12-16', amount=30, note='Проверка по ID')
        other_id = self.sql("INSERT INTO projects(company_id,name) VALUES(3,%s) RETURNING id",
                            ('Другой объект для проверки ID',))[0][0]
        # Simulate the independent request-local list missing the actual project.
        with patch.object(self.main, '_project_names_cache', wraps=self.main._project_names_cache) as cache:
            cache.get.return_value = {2: frozenset()}
            self.api(self.director, 'POST', path, dict(body, projectId=other_id), expected=404)
            self.api(self.director, 'POST', path, dict(body, projectName='Другой'), expected=409)
            self.api(self.customer, 'POST', path, body, expected=403)
            saved = self.api(self.director, 'POST', path, body)
        self.assertEqual(self.sql("SELECT company_id,project_name FROM project_payments WHERE id=%s",
                                  (saved['id'],)), [(2, self.name)])

    def test_invoice_comment_is_incoming_replayable_and_available_for_credit(self):
        path = '/project-payments'
        cert = self.statement(200)
        for note in ('Оплата счёта №42', '  ОПЛАТА СЧЕТА 43', 'Возмещение затрат заказчиком'):
            with self.subTest(note=note):
                body = dict(self.common, date='2026-12-16', amount=32.75, note=note)
                self.api(self.customer, 'POST', path, body, expected=403)
                payment = self.api(self.director, 'POST', path, body)['id']
                replay = self.api(self.director, 'POST', path, body)
                self.assertEqual((replay['id'], replay['duplicate']), (payment, True))
                public = {p['id']: p for p in self.api(self.customer, 'GET', path+'/customer-visible')}
                self.assertIn(payment, public)
                self.assertNotIn('note', public[payment])
                self.assertEqual(public[payment]['amount'], 32.75)
                self.assertEqual(self.post(self.intent(payment, cert))['available'], '32.75')
                self.api(self.director, 'DELETE', f'{path}/{payment}')
                self.api(self.director, 'POST', path, body, expected=409)
                self.assertNotIn(payment, {p['id'] for p in self.api(self.customer, 'GET', path+'/customer-visible')})

    def test_legacy_payout_is_neither_a_receipt_nor_a_reason_to_recreate_cash(self):
        path = '/project-payments'
        note = 'Оплата счёта по накладной 523'
        day = '2026-12-16'
        old_id = self.sql("""INSERT INTO project_payments
            (company_id,project_name,amount,note,date,added_by,company_scope_verified)
            VALUES(2,%s,25,%s,%s,%s,TRUE) RETURNING id""",
            (self.name, note, day, self.director['name']))[0][0]
        before = self.money()
        body = dict(self.common, date=day, amount=25, note=note)
        self.api(self.director, 'POST', path, body, expected=409)
        self.assertEqual(self.money(), before)
        self.assertNotIn(old_id, {r['id'] for r in self.api(self.customer, 'GET', path+'/customer-visible')})

    def test_act_reversal_only_marks_the_cancelled_receipt_even_for_equal_amounts(self):
        cert = self.statement(200)
        first = self.receive(50, cert)
        second = self.receive(50, cert)
        reversal = self.api(self.director, 'DELETE', f'/project-payments/{first}')['reversalId']
        for user in (self.director, self.accountant):
            rows = {r['id']: r for r in self.api(user, 'GET', '/project-payments')}
            self.assertEqual(rows[first].get('customerReceiptReversalId'), reversal)
            self.assertEqual(rows[reversal].get('reversedCustomerReceiptId'), first)
            self.assertNotIn('customerReceiptReversalId', rows[second])
            self.assertEqual(sum(rows[k]['amount'] for k in (first, second, reversal)), 50)
        deputy = self.api(self.users['зам_директора'], 'GET', '/project-payments')
        self.assertEqual({r['id'] for r in deputy} & {first, second, reversal}, {second})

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

    def test_saby_two_way_drafts_inbox_and_company_boundaries(self):
        import base64
        from backend.features.saby import client
        from backend.features.saby.test_saby import CONFIG, DOC, XML
        migration=import_module('migrations.versions.0160_saby_exchange')
        with patch.object(migration.op,'execute',self.sql):
            migration.upgrade()
            import_module('migrations.versions.0161_saby_inbox').upgrade()
        root='/company-documents/saby/2/'+str(self.project)
        def call(path='',data=None,status=200,who=None):
            return self.api(who or self.accountant,'POST' if data is not None else 'GET',
                            root+path,data,expected=status)
        def raw(path,who=None,**kwargs):
            token=self.main.create_auth_token(who or self.accountant,two_factor_passed=True)
            return self.client.request('POST' if kwargs else 'GET',root+path,
                headers={'Authorization':'Bearer '+token,'X-Company-Id':'2','X-Company-Mode':'company'},**kwargs)
        self.assertFalse(call()['configured'])
        self.assertIn(raw('',self.customer).status_code,(403,409))
        self.assertIn(raw('',self.users['stranger']).status_code,(403,409))
        files={'file':('invoice.xml',XML,'application/xml')}
        preview=raw('/xml',files=files)
        self.assertEqual(preview.status_code,200,preview.text)
        self.assertFalse(call()['history'])
        self.assertEqual(raw('/xml',files=files,data={'confirmation':'wrong'}).status_code,409)
        payments_before=self.sql('SELECT count(*) FROM project_payments')
        saved=raw('/xml',files=files,data={'confirmation':preview.json()['stamp']}).json()
        self.assertFalse(saved['duplicate'])
        waiting=call()['history'][0]
        self.assertEqual(waiting['state'],'received')
        self.assertTrue(waiting['needsReview'])
        self.assertFalse(waiting['paymentConfirmed'])
        self.assertEqual(payments_before,self.sql('SELECT count(*) FROM project_payments'))
        attachment='/in/'+str(saved['id'])
        self.assertEqual(raw(attachment,self.director).content,XML)
        self.assertIn(raw(attachment,self.customer).status_code,(403,409))
        self.assertIn(raw(attachment,self.users['stranger']).status_code,(403,409))
        issued=[]
        def remote(url,data=None,token=None,**kw):
            if url.endswith('/oauth/service/'):
                return {'token':'fixture'}
            self.assertEqual(token,'fixture')
            if url.endswith('/file/verify'):
                return base64.b64decode(issued[-1]['Вложение'][0]['Файл']['ДвоичныеДанные'])
            if url.endswith('/file/test'):
                return XML
            method=data['method']
            if method=='СБИС.СписокДокументов':
                self.assertEqual(data['params']['Фильтр']['НашаОрганизация'],DOC['НашаОрганизация'])
                return {'result':{'Документ':[DOC,{**DOC,'НашаОрганизация':{}}]}}
            if method=='СБИС.ПрочитатьДокумент':
                if data['params']['Документ']['Идентификатор']=='lost-id':
                    name=issued[-1]['Вложение'][0]['Файл']['Имя']
                    return {'result':{**issued[-1],'Направление':'Исходящий','Идентификатор':'lost-id',
                        'Вложение':[{'Файл':{'Имя':name,'Ссылка':client.ORIGIN+'/file/verify'}}]}}
                return {'result':DOC}
            self.assertEqual(method,'СБИС.ЗаписатьДокумент')
            issued.append(data['params']['Документ'])
            if len(issued)>1:
                raise client.unavailable()
            return {'result':{'Идентификатор':'draft-id'}}
        cert=self.statement('300.00')
        with patch.dict(os.environ,CONFIG),patch.object(client,'transport',side_effect=remote):
            docs=call()
            self.assertTrue(docs['configured'])
            self.assertNotIn('test-key',str(docs))
            query={'kind':'ДокОтгрВх','from':'2026-12-01','to':'2026-12-17'}
            self.assertEqual(len(call('/list',query)['rows']),1)
            item=call('/files',{'remoteId':'abc'})[0]
            self.assertNotIn('/file/test',str(item))
            call('/import',dict(item,stamp='stale'),409)
            self.assertTrue(call('/import',item)['duplicate'])
            self.assertEqual(len(call()['history']),1)
            target=next(d for d in docs['documents'] if d['documentId']==cert['id'])
            path='/draft/'+str(cert['id'])
            payload=dict(stamp=target['stamp'],confirm=True)
            call(path,dict(payload,stamp='changed'),409)
            call(path,dict(payload,confirm=False),422)
            self.sql("UPDATE clients SET name='Изменённое имя' WHERE company_id=2 AND id=%s",(self.customer_client_id,))
            with ThreadPoolExecutor(max_workers=2) as pool:
                results=list(pool.map(lambda _:raw(path,json=payload),range(2)))
            self.assertTrue(any(r.status_code==200 for r in results))
            self.assertEqual(len(issued),1)
            self.assertTrue(call(path,payload)['duplicate'])
            self.assertEqual(len(issued),1)
            self.assertEqual(issued[0]['Контрагент']['СвЮЛ']['ИНН'],'2632090186')
            self.assertEqual(issued[0]['Тип'],'ДокОтгрИсх')
            source=raw('/out/'+str(cert['id'])+'?version='+target['stamp'])
            self.assertEqual(source.status_code,200)
            self.assertTrue(source.content.startswith(b'%PDF'))
            self.assertEqual(base64.b64decode(issued[0]['Вложение'][0]['Файл']['ДвоичныеДанные']),source.content)
            path='/draft/'+str(self.contract['id'])
            payload=dict(stamp=self.contract['partySnapshotHash'],confirm=True)
            payments_before=self.sql('SELECT count(*) FROM project_payments')
            call(path,payload,502)
            call(path,payload,409)
            self.assertEqual(len(issued),2)
            unknown=call()['history'][0]
            self.assertEqual(unknown['state'],'unknown')
            self.assertTrue(unknown['needsReconcile'])
            self.assertFalse(unknown['paymentConfirmed'])
            self.assertEqual(payments_before,self.sql('SELECT count(*) FROM project_payments'))
            self.assertEqual(issued[1]['Тип'],'ДоговорДок')

            check='/check/'+str(call()['history'][0]['id'])
            call(check,{'remoteId':'abc'},409)
            self.assertEqual(call(check,{'remoteId':'lost-id'})['remoteId'],'lost-id')
            self.assertEqual(call()['history'][0]['state'],'draft')
            self.assertTrue(call(path,payload)['duplicate'])
            self.assertEqual(len(issued),2)

        from backend.features.saby.inbox import synchronize
        from backend.features.saby.test_saby import invoice
        material=self.fixture['materialName']
        actual=invoice(material,'796')
        def automatic(url,data=None,token=None,**kw):
            if url.endswith('/file/test'):
                return actual
            return remote(url,data,token,**kw)
        counts=self.sql('SELECT (SELECT count(*) FROM warehouse_invoices),(SELECT count(*) FROM project_payments)')
        with patch.dict(os.environ,CONFIG),patch.object(client,'transport',side_effect=automatic):
            self.assertEqual(synchronize(self.main.get_db,2),dict(added=1,errors=0,skipped=0))
            self.assertEqual(synchronize(self.main.get_db,2)['added'],0)
            self.assertIn(raw('/pending',self.users['stranger']).status_code,(403,409))
            row,=call('/pending')['rows']
            path='/pending/'+str(row['id'])
            self.assertEqual(call(path)['over'],'20.00')
            self.assertEqual(call(path+'?basis=gross')['over'],'64.00')
            self.assertIn(raw(path,self.customer).status_code,(403,409))
            call(path,dict(projectId=self.project+1,stamp=row['stamp']),409)
            call(path,dict(projectId=self.project,stamp='stale'),409)
            assigned=call(path,dict(projectId=self.project,stamp=row['stamp']))
            self.assertFalse(call('/pending')['rows'])
            self.assertEqual(synchronize(self.main.get_db,2)['added'],0)
            self.assertEqual(call('/register')['rows'][0]['id'],assigned['id'])
            path='/review/'+str(assigned['id'])
            self.assertIn(raw(path,self.customer).status_code,(403,409))
            self.assertIn(raw(path,self.users['stranger']).status_code,(403,409))
            call(path+'?basis=other',None,422)
            self.assertEqual(call(path)['over'],'20.00')
            report=call(path+'?basis=gross',who=self.director)
            self.assertEqual(report['over'],'64.00')
            self.assertEqual(report['lines'][0]['plan']['estimateId'],self.fixture['estimateId'])
            self.assertEqual(counts,self.sql('SELECT (SELECT count(*) FROM warehouse_invoices),(SELECT count(*) FROM project_payments)'))
            self.assertEqual(call('/connection',{}),{'ok':True,'addressConfirmed':True})
            msg=dict(jsonrpc='2.0',id=1,method='initialize',params=dict(protocolVersion='2025-11-25'))
            def mcp(method,**kwargs):
                return call('/mcp',dict(msg,method=method,params=kwargs),who=self.director)
            call('/mcp',msg,403)
            for actor in [self.customer,self.users['foreman'],self.users['stranger']]:
                self.assertIn(raw('/mcp',actor,json=msg).status_code,(403,409))
            self.assertEqual(call('/mcp',msg,who=self.director)['result']['protocolVersion'],'2025-11-25')
            notification=dict(jsonrpc='2.0',method='notifications/initialized')
            self.assertEqual(raw('/mcp',self.director,json=notification).status_code,202)
            tools=mcp('tools/list')['result']['tools']
            self.assertEqual([tool['name'] for tool in tools],['list_documents','compare_invoice'])
            self.assertTrue(all(tool['annotations']['readOnlyHint'] for tool in tools))
            rows=mcp('tools/call',name='list_documents')['result']['structuredContent']['rows']
            self.assertEqual(rows[0]['id'],assigned['id'])
            args=dict(item_id=assigned['id'],basis='gross')
            full=mcp('tools/call',name='compare_invoice',arguments=args)
            self.assertEqual(full['result']['structuredContent'],report)
            for param in ['original','token','secret_key','app_secret']:
                self.assertNotIn(param,full['result']['content'][0]['text'])
            for bad in [dict(args,company_id=3),dict(args,project_id=42),dict(args,item_id=True),dict(args,basis='other')]:
                self.assertIn('error',mcp('tools/call',name='compare_invoice',arguments=bad))
            self.assertIn('error',mcp('tools/call',name='create_draft'))
            token=self.main.create_auth_token(self.director,two_factor_passed=True)
            headers={'Authorization':'Bearer '+token,'X-Company-Id':'2','X-Company-Mode':'company','Origin':'https://wrong.invalid'}
            self.assertEqual(self.client.post(root+'/mcp',json=msg,headers=headers).status_code,403)
            self.assertEqual(len(issued),2)
            self.assertEqual(counts,self.sql('SELECT (SELECT count(*) FROM warehouse_invoices),(SELECT count(*) FROM project_payments)'))
        call('/connection',{},409)

    def one_c(self, cert, amount='18.35'):
        row = dict(documentId=cert['id'], snapshotHash=cert['partySnapshotHash'],
                   amount=amount, date='2026-12-17', externalId='bank-'+uuid4().hex)
        packet = dict(schema='stroyka.payments.v1', companyId=2, projectId=self.project,
                      currency='RUB', payments=[row])
        return dict(file=packet, action='preview', projectName=self.name)

    def exchange(self, body, status=200, actor=None):
        return self.api(actor or self.accountant, 'POST','/project-payments/one-c',body,expected=status)

    def test_one_c_preview_collision_credit_reversal_and_retry(self):
        cert = self.statement(300)
        self.confirm(self.intent(self.receive(50),cert,1000))
        body = self.one_c(cert)
        before = self.money()
        preview = self.exchange(body)['rows'][0]
        self.assertEqual((preview['state'],preview['credited'],preview['remaining']),('ready','30.00','270.00'))
        self.assertEqual(before,self.money())
        confirm = dict(body,action='confirm',confirmed=True,preview=preview['preview'])
        manual = self.api(self.accountant,'POST','/project-payments',dict(self.common,amount=18.35,
            date='2026-12-17',note='Банк вручную',customerActDocumentId=cert['id'],
            customerActSnapshotHash=cert['partySnapshotHash'],customerActPaymentKey=uuid4().hex))
        self.exchange(confirm,409)
        hit = self.exchange(body)['rows'][0]
        self.assertEqual(hit['state'],'review')
        self.assertIn(manual['id'],hit['matches'])
        confirm['preview'] = hit['preview']
        self.exchange(confirm,409)
        confirm['distinctPayment'] = True
        before = self.money()
        with ThreadPoolExecutor(max_workers=2) as pool:
            result = list(pool.map(lambda _: self.exchange(confirm), range(2)))
        self.assertEqual(result[0]['id'],result[1]['id'])
        self.assertEqual(sum(bool(r.get('duplicate')) for r in result),1)
        self.assertEqual(self.money()[0],(before[0][0]+1,before[0][1]+Decimal('18.35')))
        self.assertEqual(self.exchange(body)['rows'][0]['state'],'posted')
        self.assertEqual(self.exchange(self.one_c(cert,'250.00'))['rows'][0]['state'],'excess')
        body['file']['payments'][0]['amount']='18.36'
        self.assertEqual(self.exchange(body)['rows'][0]['state'],'conflict')
        body['file']['payments'][0]['amount']='18.35'
        self.api(self.director,'DELETE','/project-payments/'+str(result[0]['id']))
        self.assertEqual(self.exchange(body)['rows'][0]['state'],'reversed')
        self.exchange(confirm,409)

    def test_one_c_scope_format_and_previously_unlinked_payment(self):
        cert = self.statement(90)
        body = self.one_c(cert,'11.01')
        row = body['file']['payments'][0]
        for actor in (self.director,self.customer,self.users['зам_директора'],self.users['stranger']):
            self.exchange(body,403,actor)
        self.exchange(dict(body,file=dict(body['file'],companyId=3)),403)
        for change in (dict(date='2026-02-30'),dict(externalId=''),dict(amount='1e1'),dict(documentId=True)):
            self.exchange(dict(body,file=dict(body['file'],payments=[dict(row,**change)])),422)
        self.exchange(dict(body,file=dict(body['file'],payments=[row,row])),422)
        self.exchange(dict(body,file=dict(body['file'],payments=[dict(row,snapshotHash='f'*64)])),409)
        self.exchange(dict(body,action='confirm',confirmed=True),422)
        key = self.api(self.accountant,'POST','/project-payments',dict(self.common,
            date=row['date'],amount=11.01,note='Не привязано'))['id']
        hit = self.exchange(body)['rows'][0]
        self.assertIn(key,hit['matches'])
        self.api(self.director,'DELETE','/project-payments/'+str(key))
        self.assertNotIn(key,self.exchange(body)['rows'][0]['matches'])

    def test_one_c_legacy_key_and_file_boundaries(self):
        from ..project_payment_access.one_c import command_id
        # First browser importer computed the UUID with crypto.subtle.
        self.assertEqual(command_id(2,'demo-2026'),'41f1b6c8-004a-8634-9e12-3ca81e726551')
        cert = self.statement(300)
        body = self.one_c(cert)
        sample = body['file']['payments'][0]
        before = self.money()
        self.api(self.accountant,'POST','/project-payments',dict(self.common,amount=18.35,
            date=sample['date'],note='1С · '+sample['externalId'],customerActDocumentId=cert['id'],
            customerActSnapshotHash=cert['partySnapshotHash'],
            customerActPaymentKey=command_id(2,sample['externalId'])),expected=409)
        batch = [dict(sample,externalId='demo-'+str(index)) for index in range(500)]
        body['file']['payments'] = batch
        checks = self.exchange(body)['rows']
        self.assertEqual([r['externalId'] for r in checks],[r['externalId'] for r in batch])
        self.exchange(dict(body,action='confirm',confirmed=True,preview=checks[0].get('preview')),422)
        batch.append(dict(sample,externalId='demo-501'))
        self.exchange(body,422)
        self.assertEqual(before,self.money())

    def test_one_c_reimport_keeps_confirmed_count_and_reports_duplicates(self):
        cert = self.statement(300)
        body = self.one_c(cert, '18.35')
        preview = self.exchange(body)
        self.assertEqual(preview['summary'], dict(new=1, posted=0, skipped=0, errors=0, confirmed=0))
        self.assertFalse(preview.get('autoSync'))
        confirm = dict(body, action='confirm', confirmed=True, preview=preview['rows'][0]['preview'],
                       distinctPayment=preview['rows'][0]['state']=='review')
        saved = self.exchange(confirm)
        before = self.money()
        again = self.exchange(body)
        self.assertEqual(again['rows'][0]['state'], 'posted')
        self.assertEqual(again['summary'], dict(new=0, posted=1, skipped=1, errors=0, confirmed=1))
        duplicate = self.exchange(confirm)
        self.assertTrue(duplicate.get('duplicate'))
        self.assertEqual(duplicate['id'], saved['id'])
        self.assertEqual(before, self.money())
        mixed = dict(body, file=dict(body['file'], payments=[
            body['file']['payments'][0],
            dict(body['file']['payments'][0], externalId='bank-other', amount='10.00'),
        ]))
        report = self.exchange(mixed)
        self.assertEqual(report['summary']['skipped'], 1)
        self.assertEqual(report['summary']['new'], 1)
        self.assertEqual(before, self.money())
