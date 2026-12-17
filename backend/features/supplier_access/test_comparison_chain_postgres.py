"""Request -> two supplier cabinets -> comparison -> explicit approval, local DB only."""
import datetime as dt
import json
import os
import unittest
from unittest.mock import patch

from . import test_postgres_chain as support


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL opt-in')
class ComparisonChainPostgresTests(unittest.TestCase):
    api = support.PostgresSupplyChainTests.api
    sql = support.PostgresSupplyChainTests.sql

    @classmethod
    def setUpClass(cls):
        support.PostgresSupplyChainTests.setUpClass.__func__(cls)
        cls.second_supplier = cls.sql(cls, 'SELECT id FROM suppliers WHERE user_id=%s',
                                     (cls.fixture['users']['stranger_supplier']['id'],))[0][0]
        cls.sql(cls, 'INSERT INTO company_supplier_links(company_id,supplier_id,platform_account_id) VALUES(2,%s,1)',
                (cls.second_supplier,))
        sections = json.loads(cls.sql(cls, 'SELECT sections_json FROM estimates WHERE id=%s',
                                      (cls.fixture['estimateId'],))[0][0])
        first = sections[0]['items'][0]
        first['quantity'] = 1000
        sections[0]['items'].append(dict(first, id='comparison-second', name=first['name']+' second'))
        cls.sql(cls, 'UPDATE estimates SET sections_json=%s WHERE id=%s',
                (json.dumps(sections), cls.fixture['estimateId']))

    def chain(self):
        f = self.fixture
        items = [dict(materialName=f['materialName'], quantity=1, unit='шт', workPackage=f['workPackage']),
                 dict(materialName=f['materialName']+' second', quantity=100, unit='шт', workPackage=f['workPackage'])]
        request = self.api('director', 'POST', '/supply-requests', dict(companyId=2,
            project=f['project'], workPackage=f['workPackage'], items=items, notes='Disposable comparison QA'))
        path = '/supply-requests/'+str(request['id'])
        self.api('foreman', 'PUT', path, {'action': 'confirm_prorab'})
        recipients = {'supplierIds': [f['supplierId'], self.second_supplier]}
        self.api('director', 'POST', path+'/request-kp', recipients)
        self.api('director', 'POST', path+'/request-kp', recipients)
        self.assertEqual(self.sql('SELECT COUNT(*) FROM supplier_offers WHERE request_id=%s', (request['id'],)), [(2,)])
        ids = []
        for actor, prices in [('supplier', [1, 100]), ('stranger_supplier', [10, 10])]:
            offer = next(row for row in self.api(actor, 'GET', '/supplier-offers') if row['requestId'] == request['id'])
            ids.append(offer['id'])
            self.api(actor, 'PUT', '/supplier-offers/'+str(offer['id']), dict(action='respond',
                pricePerUnit=prices[0], totalPrice=sum(item['quantity']*price for item, price in zip(items, prices)),
                deliveryDays=2, paymentTerms='Постоплата', vatIncluded=True,
                itemsKp=[dict(item, pricePerUnit=price) for item, price in zip(items, prices)]))
        return path, ids

    def test_complete_chain_and_provider_failure_do_not_approve_or_post_stock(self):
        path, ids = self.chain()
        before = self.sql('SELECT status,total_price FROM supplier_offers WHERE id IN (%s,%s) ORDER BY id', tuple(ids))
        with patch.object(self.main, 'generate_supply_kp_comparison', side_effect=RuntimeError('offline test')):
            result = self.api('director', 'GET', path+'/compare-kp')
        self.assertEqual(result['bestOfferId'], ids[1])
        self.assertEqual(result['ranking'][0]['totalPrice'], 1010)
        self.assertEqual(result['aiStatus'], 'unavailable')
        self.assertFalse(result['automaticApprovalAllowed'])
        self.assertEqual(self.sql('SELECT status,total_price FROM supplier_offers WHERE id IN (%s,%s) ORDER BY id', tuple(ids)), before)
        self.assertEqual(self.sql('SELECT COUNT(*) FROM supplier_invoices WHERE offer_id IN (%s,%s)', tuple(ids)), [(0,)])
        self.api('stranger', 'GET', path+'/compare-kp', expected=403)
        self.api('foreman', 'GET', path+'/compare-kp', expected=403)
        self.api('supplier', 'GET', path+'/compare-kp', expected=403)
        self.api('director', 'PUT', '/supplier-offers/'+str(ids[1]), {'action': 'select'})
        self.assertEqual(self.sql('SELECT status FROM supplier_offers WHERE id=%s', (ids[1],)), [('Утверждено',)])

    def test_warehouse_sees_status_but_buyer_keeps_offer_prices(self):
        from ..company_context.test_december_boundaries_postgres import CompanyBoundaries
        path, ids = self.chain()
        for role in ('кладовщик', 'снабженец'):
            if role not in self.fixture['users']:
                CompanyBoundaries.add_role(self, role)
            check = self.api(role, 'GET', path + '/stock-check')
            self.assertIn('stockMatches', check)
            self.assertTrue({'projectBudget', 'projectApprovedCost', 'projectPendingCost',
                             'budgetRiskPercent'}.isdisjoint(check))
            rows = [r for r in self.api(role, 'GET', '/supplier-offers') if r['id'] in ids]
            self.assertEqual(len(rows), 2)
            for row in rows:
                self.assertIn('status', row)
                if role == 'кладовщик':
                    self.assertTrue({'pricePerUnit','totalPrice','itemsKpJson','pdfUrl','awardedItemsJson'}.isdisjoint(row))
                else:
                    self.assertGreater(row['totalPrice'], 0)
        self.api('кладовщик', 'GET', path+'/compare-kp', expected=403)
        self.assertTrue(all('payloadJson' not in entry for entry in self.api(
            'кладовщик', 'GET', '/supplier-offers/'+str(ids[0])+'/history')))

    def test_expired_quote_and_model_disagreement_are_excluded(self):
        path, ids = self.chain()
        self.sql('UPDATE supplier_offers SET valid_until=%s WHERE id=%s', (dt.date.today()-dt.timedelta(days=1), ids[1]))
        def explanation(*args):
            winner = json.loads(args[0])['bestOfferId']
            return json.dumps(dict(bestOfferId=winner, explanation='Сравнена полная заявка.'))
        with patch.object(self.main, 'generate_supply_kp_comparison', side_effect=explanation):
            result = self.api('director', 'GET', path+'/compare-kp')
        self.assertEqual(result['bestOfferId'], ids[0])
        self.assertEqual(result['excludedOffers'][0]['offerId'], ids[1])
        self.assertEqual(result['aiStatus'], 'available')
        with patch.object(self.main, 'generate_supply_kp_comparison', return_value=json.dumps(dict(bestOfferId=ids[1], explanation='Другой'))):
            result = self.api('director', 'GET', path+'/compare-kp')
        self.assertIsNone(result['aiText'])
        self.assertEqual(result['bestOfferId'], ids[0])

    def test_incomplete_legacy_quote_does_not_beat_complete_quote(self):
        path, ids = self.chain()
        self.sql("UPDATE supplier_offers SET items_kp_json='[]',total_price=1,price_per_unit=1 WHERE id=%s", (ids[1],))
        with patch.object(self.main, 'generate_supply_kp_comparison', side_effect=RuntimeError('offline test')):
            result = self.api('director', 'GET', path+'/compare-kp')
        self.assertEqual(result['bestOfferId'], ids[0])
        self.assertEqual(len(result['excludedOffers']), 1)

    def test_auto_dispatch_skips_disabled_user_and_unrelated_category(self):
        f = self.fixture
        uid = f['users']['stranger_supplier']['id']
        self.sql("UPDATE users SET active=false WHERE id=%s",(uid,))
        try:
            self.sql("UPDATE company_supplier_links SET local_category='Авто' WHERE company_id=2 AND supplier_id=%s",(self.second_supplier,))
            item = dict(materialName=f['materialName'],quantity=1,unit='шт',workPackage=f['workPackage'])
            request = self.api('director','POST','/supply-requests',dict(companyId=2,project=f['project'],
                category='Авто',workPackage=f['workPackage'],items=[item]))
            path = '/supply-requests/'+str(request['id'])
            confirmed = self.api('foreman','PUT',path,{'action':'confirm_prorab'})
            self.assertEqual(confirmed['status'], 'Утверждена')
            self.assertEqual(self.sql("SELECT id FROM supplier_offers WHERE request_id=%s",(request['id'],)), [])
        finally:
            self.sql("UPDATE users SET active=true WHERE id=%s",(uid,))
            self.sql("UPDATE company_supplier_links SET local_category=DEFAULT WHERE company_id=2 AND supplier_id=%s",(self.second_supplier,))

    def test_three_category_suppliers_price_delivery_and_deferred_payment(self):
        f = self.fixture
        # The minimal supply fixture predates migration 0022.
        self.sql("ALTER TABLE company_supplier_links ADD COLUMN IF NOT EXISTS profile jsonb NOT NULL DEFAULT '{}'::jsonb")
        uid = self.sql("""INSERT INTO users(name,email,password,role,active)
            SELECT 'Третий','third@supply-chain.invalid',password,role,true FROM users WHERE id=%s
            RETURNING id""",(f['users']['supplier']['id'],))[0][0]
        f['users']['third'] = dict(f['users']['supplier'], id=uid, name='Третий',email='third@supply-chain.invalid')
        third = self.sql("""INSERT INTO suppliers(name,email,inn,status,user_id,registered_at)
            VALUES('Третий','third@supply-chain.invalid','7703333333','Активный',%s,NOW()) RETURNING id""",(uid,))[0][0]
        self.sql('INSERT INTO company_supplier_links(company_id,supplier_id,platform_account_id) VALUES(2,%s,1)',(third,))
        ids = [f['supplierId'],self.second_supplier,third]
        self.sql("UPDATE company_supplier_links SET local_category='Категория А' WHERE company_id=2 AND supplier_id=ANY(%s)",(ids,))
        item = dict(materialName=f['materialName'],quantity=1,unit='шт',workPackage=f['workPackage'])
        request = self.api('director','POST','/supply-requests',dict(companyId=2,project=f['project'],
            category='Категория А',workPackage=f['workPackage'],items=[item]))
        path = '/supply-requests/'+str(request['id'])
        self.assertEqual(self.sql("SELECT id FROM supplier_offers WHERE request_id=%s",(request['id'],)), [])
        confirmed = self.api('foreman','PUT',path,{'action':'confirm_prorab'})
        self.assertEqual(confirmed['status'], 'КП запрошены')
        stock = self.api('foreman','GET',path+'/stock-check')
        self.assertIn('stockMatches',stock)
        self.assertTrue(set(stock).isdisjoint(('projectBudget','projectApprovedCost','projectPendingCost','budgetRiskPercent')))
        self.assertCountEqual([r[0] for r in self.sql(
            'SELECT supplier_id FROM supply_request_recipients WHERE request_id=%s AND company_id=2 AND visible_to_supplier',
            (request['id'],))], ids)
        self.assertCountEqual([r[0] for r in self.sql(
            'SELECT supplier_id FROM supplier_offers WHERE request_id=%s',(request['id'],))], ids)
        offers = []
        for actor,price,days,terms in [('supplier',9,9,'Предоплата 100%'),
                                        ('stranger_supplier',12,2,'Постоплата'),('third',10,2,'Отсрочка 14 дней')]:
            row = next(o for o in self.api(actor,'GET','/supplier-offers') if o['requestId']==request['id'])
            offers.append(row['id'])
            self.api(actor,'PUT','/supplier-offers/'+str(row['id']),dict(action='respond',pricePerUnit=price,
                totalPrice=price,deliveryDays=days,paymentTerms=terms,vatIncluded=True,itemsKp=[dict(item,pricePerUnit=price)]))
        with patch.object(self.main,'generate_supply_kp_comparison',side_effect=RuntimeError('offline')):
            result = self.api('director','GET',path+'/compare-kp')
        self.assertEqual(result['comparableOffersCount'],3)
        self.assertEqual(result['bestOfferId'],offers[2])
        self.assertFalse(result['automaticApprovalAllowed'])
        self.api('director','PUT','/supplier-offers/'+str(offers[2]),{'action':'select'})
        chosen = [o for o in self.api('director','GET','/supplier-offers') if o['requestId']==request['id']
                  and o['status']=='Утверждено']
        self.assertEqual([o['id'] for o in chosen],[offers[2]])
        self.assertIsNotNone(dt.datetime.fromisoformat(chosen[0]['requestedAt']).utcoffset())
        received = self.api('director', 'GET', path + '/recipients')
        self.assertTrue(received)
        for recipient in received:
            self.assertIsNotNone(dt.datetime.fromisoformat(recipient['requestedAt']).utcoffset())

    def test_category_approval_sends_email_after_commit(self):
        f = self.fixture
        supplier = f['supplierId']
        self.sql("UPDATE suppliers SET email='synthetic@example.com' WHERE id=%s",(supplier,))
        self.sql("UPDATE company_supplier_links SET local_category='Почта' WHERE company_id=2 AND supplier_id=%s",(supplier,))
        try:
            item = dict(materialName=f['materialName'],quantity=1,unit='шт',workPackage=f['workPackage'])
            request = self.api('director','POST','/supply-requests',dict(companyId=2,project=f['project'],
                category='Почта',workPackage=f['workPackage'],items=[item]))
            rid = request['id']
            states = []
            def smtp(*args, **kwargs):
                states.extend(self.sql("SELECT status FROM supply_requests WHERE id=%s",(rid,)))
                return True
            with patch.object(self.main,'_smtp_configured',return_value=True), patch.object(self.main,'_send_rfq_email',side_effect=smtp) as send:
                self.api('foreman','PUT',f'/supply-requests/{rid}',{'action':'confirm_prorab'})
                send.assert_called_once()
            self.assertEqual(states,[('КП запрошены',)])
            saved = next(r for r in self.api('director','GET','/supply-requests') if r['id']==rid)
            self.assertEqual(saved['dispatchEvidence'][0]['emailNotificationStatus'], 'Отправлено')
            self.assertNotIn('dispatchEvidence',next(r for r in self.api('supplier','GET','/supply-requests') if r['id']==rid))
            self.assertEqual(self.sql("SELECT email_notification_status,email_sent_at IS NOT NULL FROM supply_request_recipients WHERE request_id=%s",(rid,)),[('Отправлено',True)])

            # Continue the same request through explicit choice and a lost invoice response.
            offer, = [row for row in self.api('supplier', 'GET', '/supplier-offers')
                      if row['requestId'] == rid]
            path = f"/supplier-offers/{offer['id']}"
            terms = dict(pricePerUnit=175.50, totalPrice=175.50, deliveryDays=3)
            self.api('supplier', 'PUT', path, dict(
                action='respond', paymentTerms='Постоплата', vatIncluded=False,
                itemsKp=[dict(item, **terms)], **terms))
            shown, = [row for row in self.api('director', 'GET', '/supplier-offers')
                      if row['requestId'] == rid]
            self.assertEqual((shown['id'], float(shown['totalPrice']), shown['deliveryDays']),
                             (offer['id'], 175.50, 3))
            invoice = dict(invoiceNumber=f'RFQ-{rid}', invoiceDate=dt.date.today().isoformat(),
                           amount=175.50, vatAmount=0)
            refused = self.api('supplier', 'POST', path + '/create-invoice', invoice)
            self.assertIn('error', refused)
            self.assertEqual(self.sql('SELECT id FROM supplier_invoices WHERE request_id=%s', (rid,)), [])
            self.api('director', 'PUT', path, {'action': 'select'})
            saved_invoice = self.api('supplier', 'POST', path + '/create-invoice', invoice)
            repeated = self.api('supplier', 'POST', path + '/create-invoice', invoice)
            self.assertTrue(repeated['alreadyExists'])
            self.assertEqual(repeated['id'], saved_invoice['id'])
            self.assertEqual(self.sql(
                'SELECT id,company_id,supplier_id,offer_id,amount FROM supplier_invoices WHERE request_id=%s',
                (rid,)), [(saved_invoice['id'], 2, supplier, offer['id'], 175.50)])
        finally:
            self.sql("UPDATE suppliers SET email=%s WHERE id=%s",(f['users']['supplier']['email'],supplier))
            self.sql("UPDATE company_supplier_links SET local_category=DEFAULT WHERE company_id=2 AND supplier_id=%s",(supplier,))

    def test_deputy_combines_without_gaining_approval_outside_estimate(self):
        from ..company_context.test_december_boundaries_postgres import CompanyBoundaries
        f = self.fixture
        for role in ('зам_директора', 'мастер', 'кладовщик'):
            if role not in f['users']:
                CompanyBoundaries.add_role(self, role)
            uid = f['users'][role]['id']
            self.sql("UPDATE users SET assigned_packages=%s WHERE id=%s", (json.dumps([f['workPackage']]), uid))
            self.sql("UPDATE user_company_roles SET assigned_packages=%s WHERE user_id=%s AND company_id=2",
                     (json.dumps([f['workPackage']]), uid))
        ids = []
        for qty in [1, 2]:
            item = dict(materialName='Новая позиция вне сметы 9', unit='шт', quantity=qty,
                        workPackage=f['workPackage'])
            req = self.api('мастер', 'POST', '/supply-requests', dict(
                companyId=2, project=f['project'], workPackage=f['workPackage'], items=[item]))
            ids.append(req['id'])
        endpoint = '/supply-requests/combine'
        data = dict(companyId=2, requestIds=ids)
        self.api('кладовщик', 'POST', endpoint, data, expected=403)
        row = self.api('зам_директора', 'POST', endpoint, data)
        self.assertEqual(row['quantity'], 3)
        self.assertTrue(row['outsideEstimate'])
        self.api('зам_директора', 'POST', endpoint, data, expected=409)
        path = f"/supply-requests/{row['id']}"
        self.api('зам_директора', 'PUT', path, dict(action='approve_director'), expected=403)
        self.api('director', 'PUT', path, dict(action='approve_director'))

    def test_collect_three_requests_and_approve_once(self):
        f = self.fixture
        ids = []
        category = 'Сбор'
        for i in range(3):
            uid = self.sql("""INSERT INTO users(name,email,password,role,company_id,active,assigned_projects,assigned_packages)
                SELECT %s,%s,password,'мастер',2,true,assigned_projects,assigned_packages FROM users WHERE id=%s RETURNING id""",
                (f'Мастер {i}', f'combine{i}@example.invalid',f['users']['foreman']['id']))[0][0]
            self.sql("""INSERT INTO user_company_roles(user_id,company_id,role,platform_account_id,active,is_default,assigned_projects,assigned_packages)
                SELECT %s,2,'мастер',1,true,true,assigned_projects,assigned_packages FROM user_company_roles
                WHERE user_id=%s AND company_id=2""",(uid,f['users']['foreman']['id']))
            f['users'][f'master{i}'] = dict(f['users']['foreman'],id=uid,role='мастер',name=f'Мастер {i}',email=f'combine{i}@example.invalid')
            req = self.api(f'master{i}','POST','/supply-requests',dict(companyId=2,project=f['project'],
                category=category,workPackage=f['workPackage'],items=[dict(materialName=f['materialName'],
                    quantity=1,unit='шт',workPackage=f['workPackage'])]))
            ids.append(req['id'])
        path = '/supply-requests/combine'
        data = dict(companyId=2,requestIds=ids)
        self.api('master0','POST',path,data,expected=403)
        self.api('foreman','POST',path,dict(data,requestIds=[ids[0],999999]),expected=409)
        self.sql("UPDATE company_supplier_links SET local_category=%s WHERE company_id=2 AND supplier_id=ANY(%s)",
                 (category,[f['supplierId'],self.second_supplier]))
        self.api('foreman','POST',path,dict(data,category='Другая'),expected=409)
        # For a second batch there is no category on the sources.
        raw = [self.api(f'master{i}','POST','/supply-requests',dict(companyId=2,project=f['project'],
            workPackage=f['workPackage'],items=[dict(materialName=f['materialName'],quantity=1,unit='шт',
            workPackage=f['workPackage'])]))['id'] for i in range(2)]
        carried = self.api('foreman','POST',path,dict(companyId=2,requestIds=raw,category=category))
        self.assertEqual(carried['category'],category)
        self.api('foreman','PUT',f"/supply-requests/{carried['id']}",{'action':'confirm_prorab'})
        self.assertEqual(self.sql('SELECT count(*) FROM supplier_offers WHERE request_id=%s',(carried['id'],)),[(2,)])
        merged = self.api('foreman','POST',path,data)
        self.assertEqual(merged['category'],category)
        self.assertEqual(merged['status'],'Новая')
        self.assertEqual([i['quantity'] for i in json.loads(merged['itemsJson'])],[3])
        self.assertEqual((merged['quantity'],merged['unit']),(3,'шт'))
        self.assertNotIn('customerPrice',str(merged))
        self.api('foreman','POST',path,data,expected=409)
        self.assertEqual(self.sql("SELECT count(*) FROM supply_requests WHERE id=ANY(%s) AND status='Отменена'",(ids,)),[(3,)])
        approve = '/supply-requests/'+str(merged['id'])
        self.api('foreman','PUT',approve,{'action':'confirm_prorab'})
        self.assertEqual(self.sql('SELECT count(*) FROM supplier_offers WHERE request_id=%s',(merged['id'],)),[(2,)])
        self.api('foreman','PUT',approve,{'action':'confirm_prorab'},expected=409)
        self.api('director','POST',approve+'/request-kp', {'supplierIds':[f['supplierId'], self.second_supplier]})
        self.assertEqual(self.sql('SELECT count(*),count(distinct supplier_id) FROM supplier_offers WHERE request_id=%s',(merged['id'],)),[(2,2)])

    def test_broken_category_dispatch_keeps_approval(self):
        f=self.fixture
        self.sql("UPDATE company_supplier_links SET local_category='Сбой' WHERE company_id=2 AND supplier_id=%s",(f['supplierId'],))
        item=dict(materialName=f['materialName'],quantity=1,unit='шт',workPackage=f['workPackage'])
        req=self.api('director','POST','/supply-requests',dict(companyId=2,project=f['project'],category='Сбой',
            workPackage=f['workPackage'],items=[item]))
        self.sql("ALTER TABLE supplier_offers ADD CONSTRAINT simulate_rfq_failure CHECK (request_id<>%s)",(req['id'],))
        try:
            row=self.api('foreman','PUT',f"/supply-requests/{req['id']}",{'action':'confirm_prorab'})
            self.assertEqual(row['status'],'Утверждена')
            self.assertTrue(row['dispatchFailed'])
            self.assertEqual(self.sql("SELECT count(*) FROM supply_request_recipients WHERE request_id=%s",(req['id'],)),[(0,)])
            shown=next(r for r in self.api('director','GET','/supply-requests') if r['id']==req['id'])
            self.assertTrue(shown['dispatchFailed'])
        finally:
            self.sql("ALTER TABLE supplier_offers DROP CONSTRAINT simulate_rfq_failure")

    def _request_six(self, outside=False, category=''):
        f = self.fixture
        line = dict(materialName='Тестовая вставка Р6' if outside else f['materialName'],
                    quantity=1, unit='шт', workPackage=f['workPackage'])
        return self.api('foreman','POST','/supply-requests',dict(companyId=2, project=f['project'],
                        category=category, workPackage=f['workPackage'], items=[line]))

    def test_outside_requires_actual_director(self):
        supplier = self.fixture['supplierId']
        self.sql("UPDATE company_supplier_links SET local_category='Синтетика6' WHERE company_id=2 AND supplier_id=%s",(supplier,))
        try:
            from ..company_context.test_december_boundaries_postgres import CompanyBoundaries
            if 'зам_директора' not in self.fixture['users']:
                CompanyBoundaries.add_role(self,'зам_директора')
            req = self._request_six(True,'Синтетика6')
            rid = req['id']
            path = f'/supply-requests/{rid}'
            self.api('зам_директора','PUT',path,dict(action='approve_director'),expected=403)
            self.assertTrue(req['outsideEstimate'])
            self.assertEqual(req['status'],'Новая')
            self.api('foreman','PUT',path,dict(action='approve_director'),expected=403)
            self.assertFalse(self.sql("SELECT id FROM supplier_offers WHERE request_id=%s",(rid,)))
            self.api('director','PUT',path,dict(action='approve_director'))
            self.api('director','PUT',path,dict(action='approve_director'),expected=409)
            self.api('зам_директора','PUT',path,dict(action='cancel',reason='Тест'),expected=403)
            self.assertEqual(self.sql("SELECT supplier_id FROM supplier_offers WHERE request_id=%s",(rid,)),[(supplier,)])
        finally:
            self.sql("UPDATE company_supplier_links SET local_category=DEFAULT WHERE company_id=2 AND supplier_id=%s",(supplier,))

    def test_approved_director_cancellation(self):
        rid = self._request_six()['id']
        path = f'/supply-requests/{rid}'
        self.api('foreman','PUT',path,dict(action='confirm_prorab'))
        self.api('director','POST',path+'/request-kp',dict(supplierIds=[self.fixture['supplierId']]))
        payload = dict(action='cancel',reason='Повторная заявка')
        self.api('foreman','PUT',path,payload,expected=403)
        self.api('stranger','PUT',path,payload,expected=403)
        self.api('director','PUT',path,dict(action='cancel'),expected=400)
        self.api('director','DELETE',path,expected=409)
        result = self.api('director','PUT',path,payload)
        self.assertEqual((result['status'],result['rejectReason']),('Отменена',payload['reason']))
        self.assertEqual(self.sql('SELECT status FROM supplier_offers WHERE request_id=%s',(rid,)),[('Отклонено',)])
        self.assertEqual(next(r['status'] for r in self.api('supplier','GET','/supply-requests') if r['id']==rid),'Отменена')
        self.assertEqual(self.sql("SELECT count(*) FROM audit_log WHERE entity_type='supply_request' AND entity_id=%s AND action='cancel' AND company_id=2",(rid,)),[(1,)])

    def test_cannot_cancel_with_delivery_or_payment(self):
        for table,fields in [('supply_deliveries',''),('supplier_invoices',',paid_amount')]:
            rid = self._request_six()['id']
            path = f'/supply-requests/{rid}'
            self.api('foreman','PUT',path,dict(action='confirm_prorab'))
            self.sql(f"INSERT INTO {table}(company_id,request_id{fields}) VALUES(2,%s{',10' if fields else ''})",(rid,))
            self.api('director','PUT',path,dict(action='cancel',reason='Повтор'),expected=409)
            self.assertEqual(self.sql("SELECT status FROM supply_requests WHERE id=%s",(rid,)),[('Утверждена',)])

    def test_supplier_scope_only_addressed_companies(self):
        rid = self._request_six()['id']
        path = f'/supply-requests/{rid}'
        self.api('foreman','PUT',path,dict(action='confirm_prorab'))
        self.api('director','POST',path+'/request-kp',dict(supplierIds=[self.fixture['supplierId']]))
        self.assertNotIn(rid,[r['id'] for r in self.api('stranger_supplier','GET','/supply-requests')])
        row=next(r for r in self.api('supplier','GET','/supply-requests') if r['id']==rid)
        self.assertTrue({'budget','expenses','selectedSuppliers','notes','directorId','companyEmail'}.isdisjoint(row))

    def test_seven_offer_visibility(self):
        req = self._request_six()
        path = '/supply-requests/'+str(req['id'])
        self.api('director','PUT',path,{'action':'approve_director'})
        self.api('director','POST',path+'/request-kp',{'supplierIds':[self.fixture['supplierId']]})
        self.sql("UPDATE supplier_offers SET total_price=123.456,price_per_unit=123.456 WHERE request_id=%s",(req['id'],))
        self.sql("INSERT INTO supply_history(company_id,supplier_id,material_name,quantity,unit,price_per_unit,total_price,project,work_package) VALUES(2,%s,'Проверка цены',1,'шт',123,123,%s,%s)",
                 (self.fixture['supplierId'],self.fixture['project'],self.fixture['workPackage']))
        for actor in ('director','foreman'):
            history=next(r for r in self.api(actor,'GET','/supply-history') if r['materialName']=='Проверка цены')
            self.assertEqual('totalPrice' in history, actor=='director')
            offer = next(o for o in self.api(actor,'GET','/supplier-offers') if o['requestId']==req['id'])
            if actor=='director':
                self.assertEqual(offer['totalPrice'],123.46)
            else:
                self.assertTrue({'pricePerUnit','totalPrice','itemsJson','pdfUrl','supplierMessage'}.isdisjoint(offer))

    def test_seven_no_category(self):
        req = self._request_six()
        row = self.api('director','PUT','/supply-requests/'+str(req['id']),{'action':'approve_director'})
        self.assertIn('категори',row.get('dispatchReason',''))

    def test_seven_exact_material(self):
        f = self.fixture
        for name, unit in [(f['materialName']+' новая модель','шт'),(f['materialName'],'мешок')]:
            with self.subTest(unit=unit):
                req = self.api('foreman','POST','/supply-requests',dict(companyId=2,project=f['project'],
                    workPackage=f['workPackage'],items=[dict(materialName=name,quantity=1,unit=unit,workPackage=f['workPackage'])]))
                ctrl = json.loads(req['itemsJson'])[0]['estimateControl']
                self.assertEqual(ctrl['plannedQty'],0)
                if unit=='мешок':
                    self.assertGreater(ctrl['matchedWithDifferentUnit'],0)
                self.assertTrue(req.get('outsideEstimate'))

    def test_seven_merge_key(self):
        from backend.features.supply_requests.decisions import merge_lines
        a=dict(materialName='Смесь',quantity=1,unit='шт',workPackage='Основная')
        lines=merge_lines([a,dict(a,quantity=2),dict(a,unit='мешок'),dict(a,estimateItemKey='b'),dict(a,estimateItemKey='c')])
        self.assertEqual([r['quantity'] for r in lines],[3,1,1,1])

    def test_seven_legacy_combined_order(self):
        self.sql('ALTER TABLE supplier_offers ADD COLUMN IF NOT EXISTS requested_items_json TEXT')
        req = self._request_six()
        path = '/supply-requests/'+str(req['id'])
        self.api('director','PUT',path,{'action':'approve_director'})
        line=json.loads(req['itemsJson'])[0]
        self.sql("""UPDATE supply_requests SET quantity=2,unit='поз.',notes='Объединены заявки №1, №2',
                 items_json=%s WHERE id=%s""",(json.dumps([line,dict(line,quantity=2)]),req['id']))
        key=str(self.fixture['supplierId'])
        data={'supplierIds':[int(key)],'supplierItems':{key:[0,1]}}
        self.api('director','POST',path+'/request-kp',data)
        stored=self.sql('SELECT quantity,unit,items_json FROM supply_requests WHERE id=%s',(req['id'],))[0]
        self.assertEqual(stored[:2],(3,'шт'))
        self.assertEqual(len(json.loads(stored[2])),1)

    def test_chief_approves_estimated_bags_for_matching_supplier_only(self):
        from ..company_context.test_december_boundaries_postgres import CompanyBoundaries
        f = self.fixture
        role = 'главный_инженер'
        if role not in f['users']:
            CompanyBoundaries.add_role(self, role)
        uid = f['users'][role]['id']
        args = (json.dumps([f['workPackage']]), uid)
        self.sql("UPDATE users SET assigned_packages=%s WHERE id=%s", args)
        self.sql("UPDATE user_company_roles SET assigned_packages=%s WHERE user_id=%s AND company_id=2", args)
        original = self.sql("SELECT sections_json FROM estimates WHERE id=%s", (f['estimateId'],))[0][0]
        sections = json.loads(original)
        name = 'Сухая смесь для проверки единиц'
        lines = sections[0]['items']
        lines.append(dict(lines[0], id='bag-1', name=name, unit='мешок', quantity=9))
        category = 'Смеси QA'
        supplier = f['supplierId']
        try:
            self.sql("UPDATE estimates SET sections_json=%s WHERE id=%s", (json.dumps(sections), f['estimateId']))
            self.sql("UPDATE company_supplier_links SET local_category=%s WHERE company_id=2 AND supplier_id=%s",
                     (category, supplier))
            options = self.api('foreman', 'GET', '/supply-requests/material-options?companyId=2&withPlan=true&projectId='+str(f['projectId']))
            option = next(x for x in options if x['materialName'] == name)
            self.assertEqual((option['unit'], option['planQuantity']), ('мешок', 9))
            item = {key:option[key] for key in ('materialName','unit','workPackage')}
            req = self.api('foreman', 'POST', '/supply-requests', dict(companyId=2, project=f['project'],
                           category=category, workPackage=f['workPackage'], items=[dict(item, quantity=3)]))
            self.assertFalse(req.get('outsideEstimate'))
            self.assertEqual(json.loads(req['itemsJson'])[0]['estimateControl']['plannedQty'], 9)
            rid = req['id']
            path = f'/supply-requests/{rid}'
            cmd = {'action':'confirm_prorab'}
            with patch.object(self.main, '_smtp_configured', return_value=False):
                self.api(role, 'PUT', path, cmd)
                self.api(role, 'PUT', path, cmd, expected=409)
            self.assertEqual(self.sql("SELECT supplier_id FROM supplier_offers WHERE request_id=%s", (rid,)), [(supplier,)])
            visible = next(x for x in self.api('supplier', 'GET', '/supply-requests') if x['id']==rid)
            line = json.loads(visible['itemsJson'])[0]
            self.assertEqual((line['materialName'],line['quantity'],line['unit']), (name,3,'мешок'))
            self.assertNotIn(rid, [x['id'] for x in self.api('stranger_supplier', 'GET', '/supply-requests')])
            other = self._request_six(True, category)['id']
            self.api(role, 'PUT', f'/supply-requests/{other}', cmd, expected=403)
            self.assertFalse(self.sql("SELECT id FROM supplier_offers WHERE request_id=%s", (other,)))
        finally:
            self.sql("UPDATE estimates SET sections_json=%s WHERE id=%s", (original, f['estimateId']))
            self.sql("UPDATE company_supplier_links SET local_category=DEFAULT WHERE company_id=2 AND supplier_id=%s", (supplier,))
