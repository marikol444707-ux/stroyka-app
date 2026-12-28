import os, threading, unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import Mock, patch
from backend.features.supplier_access import test_delivery_evidence_postgres as support
from backend.features.supplier_offers import test_response_postgres as response
from fastapi import HTTPException
from .supplier_dispatch import dispatch_supplier_message
from .schema import ensure_messenger_schema

@unittest.skipUnless(os.environ.get('SUPPLY_CHAIN_RUN_POSTGRES')=='1','Requires isolated PostgreSQL')
class SupplierDispatchPostgresTests(unittest.TestCase):
    setUpClass=classmethod(response.SupplierResponsePostgresTests.setUpClass.__func__)
    api=support.DeliveryEvidencePostgresTests.api
    sql=support.DeliveryEvidencePostgresTests.sql
    quote=support.DeliveryEvidencePostgresTests.quote

    def queued(self):
        ensure_messenger_schema(self.main.get_db)
        offer,_,_=self.quote();rid=offer['requestId']
        mid=self.sql("""INSERT INTO messenger_outbox
          (owner_scope,company_id,provider,user_id,event_type,entity_type,entity_id,status)
          VALUES ('company',2,'max',%s,'supplier_kp_requested','supply_request',%s,'queued') RETURNING id""",
          (self.fixture['users']['supplier']['id'],rid))[0][0]
        account=self.sql('''INSERT INTO messenger_accounts(provider,user_id,external_user_id)
            VALUES ('max',%s,'synthetic') RETURNING id''',(self.fixture['users']['supplier']['id'],))[0][0]
        self.sql("UPDATE messenger_outbox SET messenger_account_id=%s,external_user_id='synthetic' WHERE id=%s",(account,mid))
        self.sql('UPDATE supply_request_recipients SET max_outbox_id=%s WHERE request_id=%s',(mid,rid))
        return mid,rid

    def test_concurrent_senders_commit_before_provider_and_send_once(self):
        mid,_=self.queued();entered=threading.Event();release=threading.Event()
        def send(row):
            self.assertEqual(self.sql('SELECT status FROM messenger_outbox WHERE id=%s',(mid,)),[('sending',)])
            entered.set();self.assertTrue(release.wait(10));return {},'synthetic',{}
        with ThreadPoolExecutor(max_workers=2) as pool:
            first=pool.submit(dispatch_supplier_message,self.main.get_db,mid,send)
            self.assertTrue(entered.wait(10))
            try:self.assertIsNone(pool.submit(dispatch_supplier_message,self.main.get_db,mid,send).result(10))
            finally:release.set()
            self.assertEqual(first.result(10)['status'],'sent')
        self.assertEqual(self.sql('SELECT status FROM messenger_outbox WHERE id=%s',(mid,)),[('sent',)])

    def test_uncertain_result_never_resends(self):
        mid,_=self.queued();send=Mock(side_effect=TimeoutError())
        self.assertEqual(dispatch_supplier_message(self.main.get_db,mid,send)['status'],'unconfirmed')
        self.assertIsNone(dispatch_supplier_message(self.main.get_db,mid,send))
        self.assertEqual(send.call_count,1)

    def test_foreign_company_and_revoked_recipient_never_send(self):
        for update in ("company_id=3", "status='sent'"):
            mid,_=self.queued();self.sql('UPDATE messenger_outbox SET '+update+' WHERE id=%s',(mid,))
            send=Mock();self.assertIsNone(dispatch_supplier_message(self.main.get_db,mid,send));send.assert_not_called()
        mid,rid=self.queued();self.sql('UPDATE supply_request_recipients SET visible_to_supplier=FALSE WHERE request_id=%s',(rid,))
        send=Mock();self.assertIsNone(dispatch_supplier_message(self.main.get_db,mid,send));send.assert_not_called()

    def test_legacy_worker_cannot_list_or_requeue_supplier_notifications(self):
        mid,_=self.queued()
        endpoints={r.path:r.endpoint for r in self.main.app.routes if hasattr(r,'endpoint')}
        listed=endpoints['/max/outbox'](limit=100,status='all',_bot={})
        self.assertNotIn(mid,[r['id'] for r in listed['items']])
        for state in ('queued','sent','failed','skipped'):
            with self.assertRaises(HTTPException) as exc:
                endpoints['/max/outbox/{message_id}/status'](mid,{'status':state},_bot={})
            self.assertEqual(exc.exception.status_code,404)
        self.assertEqual(self.sql('SELECT status FROM messenger_outbox WHERE id=%s',(mid,)),[('queued',)])

    def test_missing_ack_is_unconfirmed(self):
        mid,_=self.queued();send=Mock(return_value=({},'',{}))
        self.assertEqual(dispatch_supplier_message(self.main.get_db,mid,send)['status'],'unconfirmed')
        self.assertIsNone(dispatch_supplier_message(self.main.get_db,mid,send))
        self.assertEqual(send.call_count,1)

    def test_email_recovery_sends_only_currently_authorized_guest_rfq(self):
        # The shared legacy supply fixture intentionally predates migration 0186.
        # Apply its actual SQL in this isolated case, not in unrelated fixture suites.
        from importlib import import_module
        from psycopg2.extras import RealDictCursor
        self.sql(import_module("migrations.versions.0186_receipt_quality_docs").SCHEMA_SQL)
        _, rid = self.queued()
        guest_id = self.sql("""INSERT INTO suppliers(name,email,status)
            VALUES('Учебный гость','synthetic-guest@example.com','Активный') RETURNING id""")[0][0]
        self.sql("""INSERT INTO company_supplier_links(company_id,platform_account_id,supplier_id)
            SELECT id,platform_account_id,%s FROM companies WHERE id=2""", (guest_id,))
        self.sql("UPDATE supplier_offers SET supplier_id=%s,status='Ожидает ответа' WHERE request_id=%s", (guest_id, rid))
        recipient = self.sql("""UPDATE supply_request_recipients SET supplier_id=%s,target_supplier_id=%s,
            supplier_group_ids=ARRAY[%s],supplier_user_id=NULL,visible_to_supplier=FALSE,
            email_notification_status='В очереди email' WHERE request_id=%s RETURNING id""",
            (guest_id, guest_id, guest_id, rid))[0][0]
        endpoint = next(route.endpoint for route in self.main.app.routes
                        if getattr(route, 'path', None) == '/max/supplier-email/dispatch')
        with (patch.object(self.main, '_smtp_configured', return_value=True),
              patch.object(self.main, '_send_rfq_email', return_value=True) as smtp):
            endpoint(limit=5, _bot={})
            smtp.assert_not_called()
            self.sql("UPDATE supply_request_recipients SET allow_guest_quote=TRUE WHERE id=%s", (recipient,))
            endpoint(limit=5, _bot={})
            endpoint(limit=5, _bot={})
            smtp.assert_called_once()
            self.assertEqual(smtp.call_args.args[0], 'synthetic-guest@example.com')
            self.assertIn('/app?rfq=1#', smtp.call_args.args[2])
            first_message = smtp.call_args.args[2]
            history = self.sql("SELECT id,outcome FROM supplier_email_attempts WHERE recipient_id=%s ORDER BY id", (recipient,))
            self.assertEqual([row[1] for row in history], ["accepted"])
            self.sql("UPDATE supplier_offers SET status='Отклонено' WHERE request_id=%s", (rid,))
            conn = self.main.get_db()
            conn.autocommit = False
            try:
                with conn.cursor(cursor_factory=RealDictCursor) as cur:
                    target = dict(target_id=guest_id, scope_ids=[guest_id], guest_email="synthetic-guest@example.com")
                    self.assertEqual(len(self.main._create_supplier_offer_requests(cur, rid, [guest_id], company_id=2,
                                                                                  targets=[target])), 1)
                    # Repeating the same request must not open another generation.
                    self.assertEqual(self.main._create_supplier_offer_requests(cur, rid, [guest_id], company_id=2,
                                                                               targets=[target]), [])
                conn.commit()
            finally:
                conn.close()
            self.assertEqual(self.sql("SELECT email_notification_status,email_sent_at FROM supply_request_recipients WHERE id=%s",
                                      (recipient,)), [("В очереди email", None)])
            self.assertEqual(self.sql("SELECT id,outcome FROM supplier_email_attempts WHERE recipient_id=%s ORDER BY id",
                                      (recipient,)), history)
            endpoint(limit=5, _bot={})
            endpoint(limit=5, _bot={})
            self.assertEqual(smtp.call_count, 2)
            self.assertNotEqual(smtp.call_args.args[2], first_message)
            attempts = self.sql("SELECT id,outcome FROM supplier_email_attempts WHERE recipient_id=%s ORDER BY id", (recipient,))
            self.assertEqual(attempts[:1], history)
            self.assertEqual([row[1] for row in attempts], ["accepted", "accepted"])
        self.assertEqual(self.sql("SELECT email_notification_status FROM supply_request_recipients WHERE id=%s",
                                  (recipient,)), [('Отправлено',)])

    def test_invalid_candidates_do_not_fill_dispatch_batch(self):
        from .supplier_dispatch import SUPPLIER_MESSAGE_ELIGIBLE_SQL
        mid,_=self.queued()
        self.sql("UPDATE messenger_outbox SET status='sent' WHERE id=%s",(mid,))
        self.sql("""INSERT INTO messenger_outbox(owner_scope,company_id,provider,user_id,event_type,entity_type,entity_id,status)
            SELECT 'company',2,'max',NULL,'supplier_kp_requested','supply_request',NULL,'queued'
            FROM generate_series(1,25)""")
        valid,_=self.queued()
        rows=self.sql("SELECT id FROM messenger_outbox o WHERE status='queued' AND (COALESCE(event_type,'')<>'supplier_kp_requested' OR "+SUPPLIER_MESSAGE_ELIGIBLE_SQL+") ORDER BY id LIMIT 1")
        self.assertEqual(rows,[(valid,)])
        self.sql("UPDATE messenger_outbox SET status='sent' WHERE id=%s",(valid,))

    def test_revoke_while_claim_waits_prevents_network(self):
        import time
        mid,rid=self.queued();held=self.main.get_db();held.autocommit=False
        cur=held.cursor();cur.execute('SELECT id FROM supply_request_recipients WHERE request_id=%s FOR UPDATE',(rid,))
        user=self.fixture['users']['supplier']['id'];send=Mock()
        try:
            with ThreadPoolExecutor(max_workers=1) as pool:
                task=pool.submit(dispatch_supplier_message,self.main.get_db,mid,send)
                try:
                    deadline=time.monotonic()+10
                    while time.monotonic()<deadline:
                        waiting=self.sql("SELECT query FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock'")
                        if any('SELECT supplier_user_id' in q for (q,) in waiting):break
                        time.sleep(.025)
                    else:self.fail('claim did not wait for recipient')
                    self.sql('UPDATE users SET active=FALSE WHERE id=%s',(user,))
                finally:held.commit()
                self.assertIsNone(task.result(10))
            send.assert_not_called()
        finally:
            held.rollback();cur.close();held.close()
            self.sql('UPDATE users SET active=TRUE WHERE id=%s',(user,))

    def test_dispatch_endpoint_commits_each_quote_before_next_send(self):
        from contextlib import ExitStack
        endpoint = next(r.endpoint for r in self.main.app.routes
                        if getattr(r, 'path', None) == '/max/outbox/dispatch')
        ensure_messenger_schema(self.main.get_db)
        f = self.fixture
        self.sql("""INSERT INTO messenger_accounts(provider,user_id,external_user_id)
            VALUES('max',%s,'synthetic')""",(f['users']['supplier']['id'],))
        self.sql("""UPDATE company_supplier_links SET local_category='Тест MAX'
            WHERE company_id=2 AND supplier_id=%s""",(f['supplierId'],))

        def approve():
            request = self.api('director','POST','/supply-requests',dict(companyId=2,project=f['project'],
                category='Тест MAX', workPackage=f['workPackage'], items=[dict(materialName=f['materialName'],
                quantity=1, unit='шт', workPackage=f['workPackage'])]))
            result = self.api('foreman','PUT',f"/supply-requests/{request['id']}",{'action':'confirm_prorab'})
            self.assertEqual(result['status'], 'КП запрошены')
            rows = self.sql("""SELECT max_outbox_id FROM supply_request_recipients
                WHERE company_id=2 AND request_id=%s""",(request['id'],))
            self.assertEqual(len(rows), 1)
            self.assertIsNotNone(rows[0][0])
            return rows[0][0]

        first, second = approve(), approve()
        self.sql("UPDATE messenger_outbox SET priority=1 WHERE id IN (%s,%s)", (first, second))
        # Bound the regression even when the old dispatcher blocks its own connection.
        def cell(fn, name):
            return fn.__closure__[fn.__code__.co_freevars.index(name)]
        connect = cell(endpoint, 'get_db')
        original = connect.cell_contents
        def bounded():
            conn = original()
            with conn.cursor() as cur:
                cur.execute("SET lock_timeout='800ms'")
            return conn
        provider = cell(cell(endpoint, 'send_max_outbox_row').cell_contents, 'max_api_request')
        observations = []
        def post(method, path, data, query):
            observations.append((method, path, query, self.sql(
                'SELECT status FROM messenger_outbox WHERE id IN (%s,%s) ORDER BY id', (first, second))))
            if len(observations) == 2:
                raise TimeoutError()
            return {'message_id': 'delivered'}
        with ExitStack() as stack:
            for slot, replacement in ((connect, bounded), (provider, post)):
                stack.callback(setattr, slot, 'cell_contents', slot.cell_contents)
                slot.cell_contents = replacement
            endpoint(limit=2, dry_run=True, _bot={})
            self.assertFalse(observations)
            result = endpoint(limit=2, dry_run=False, _bot={})
            self.assertEqual([x['id'] for x in result['sent']], [first])
            self.assertEqual([x['id'] for x in result['failed']], [second])
            endpoint(limit=2, dry_run=False, _bot={})
        self.assertEqual(observations, [
            ('POST', '/messages', {'user_id':'synthetic'}, [('sending',), ('queued',)]),
            ('POST', '/messages', {'user_id':'synthetic'}, [('sent',), ('sending',)])])

    def test_review_max_after_timeout_requires_current_director_confirmation(self):
        mid, rid = self.queued()
        dispatch_supplier_message(self.main.get_db, mid, Mock(side_effect=TimeoutError()))
        path = '/messenger-outbox/max-review'
        action = f'{path}/{mid}'
        def review():
            return next(row for row in self.api('director','GET',path)['items'] if row['id']==mid)
        self.api('foreman','GET',path,expected=403)
        self.assertNotIn(mid,[r['id'] for r in self.api('stranger','GET',path)['items']])
        fresh = review()
        self.assertFalse(fresh['ready'])
        self.assertFalse(fresh['overdue'])
        check = dict(confirmed=True, decision='retry', version=fresh['version'])
        self.api('director','POST',action,check,expected=409)
        self.sql("UPDATE messenger_outbox SET updated_at=now()-interval '15 minutes' WHERE id=%s",(mid,))
        stale = review()
        self.assertTrue(stale['ready'])
        self.assertTrue(stale['overdue'])
        self.api('director','POST',action,check,expected=409)
        check.update(version=stale['version'])
        self.api('foreman','POST',action,check,expected=403)
        self.api('stranger','POST',action,check,expected=409)
        self.api('director','POST',action,dict(check,confirmed=False),expected=400)
        current = self.api('director','GET',f'{path}/{mid}')
        self.assertEqual(current['status'],'sending')
        self.assertTrue(current['needsStatusCheck'])
        self.assertEqual(current['entityId'], rid)
        queued_retry = self.api('director','POST',action,check)
        self.assertEqual(queued_retry['status'],'queued')
        self.assertEqual(queued_retry['entityId'], rid)
        self.assertFalse(queued_retry['duplicateTask'])
        self.assertTrue(queued_retry['history'])
        after = self.api('director','GET',f'{path}/{mid}')
        self.assertEqual(after['status'],'queued')
        self.assertEqual(after['entityId'], rid)
        self.assertEqual(self.sql("SELECT count(*) FROM messenger_outbox WHERE id=%s",(mid,)),[(1,)])
        self.assertEqual(self.sql("SELECT entity_id FROM messenger_outbox WHERE id=%s",(mid,)),[(rid,)])
        self.api('director','POST',action,check,expected=409)
        send = Mock(return_value=({},'confirmed',{}))
        self.assertEqual(dispatch_supplier_message(self.main.get_db,mid,send)['status'],'sent')
        self.assertIsNone(dispatch_supplier_message(self.main.get_db,mid,send))
        send.assert_called_once()
        self.assertEqual(self.sql("SELECT count(*) FROM audit_log WHERE entity_type='messenger_outbox' AND entity_id=%s AND company_id=2",(mid,)),[(1,)])

    def test_review_max_prevents_revoked_retry_and_confirmed_duplicate(self):
        mid, rid = self.queued()
        self.sql("UPDATE messenger_outbox SET status='sending',updated_at=now()-interval '11 minutes' WHERE id=%s",(mid,))
        self.sql('UPDATE supply_request_recipients SET visible_to_supplier=false WHERE request_id=%s',(rid,))
        path = '/messenger-outbox/max-review'
        row = next(r for r in self.api('director','GET',path)['items'] if r['id']==mid)
        self.assertFalse(row['canRetry'])
        check = dict(confirmed=True, decision='retry', version=row['version'])
        self.api('director','POST',f'{path}/{mid}',check,expected=409)
        check.update(decision='delivered')
        self.assertEqual(self.api('director','POST',f'{path}/{mid}',check)['status'],'sent')
        self.assertIsNone(dispatch_supplier_message(self.main.get_db,mid,Mock()))

    def test_scoped_admin_can_review_ordinary_max_only_in_write_mode(self):
        from backend.features.platform_admin.support_data_access import overlay_user
        ensure_messenger_schema(self.main.get_db)
        mid = self.sql("""INSERT INTO messenger_outbox(owner_scope,company_id,provider,event_type,status,updated_at)
            VALUES('company',2,'max','notice','sending',now()-interval '11 minutes') RETURNING id""")[0][0]
        endpoints = {r.path:r.endpoint for r in self.main.app.routes if hasattr(r,'endpoint')}
        path = '/messenger-outbox/max-review'
        actor = dict(self.fixture['users']['director'],role='platform_admin')
        admin = overlay_user(actor,dict(id=13,company_id=2,platform_account_id=1,access_mode='read'))
        options = dict(x_company_id='2',x_company_mode='company',current_user=admin)
        row = next(r for r in endpoints[path](**options)['items'] if r['id']==mid)
        data = dict(confirmed=True,decision='retry',version=row['version'])
        action = endpoints[path+'/{message_id}']
        with self.assertRaises(HTTPException) as exc:
            action(mid,data,**options)
        self.assertEqual(exc.exception.status_code,403)
        admin['supportDataSession']['accessMode']='write'
        with self.assertRaises(HTTPException) as exc:
            action(mid,data,**dict(options,x_company_id='3'))
        self.assertEqual(exc.exception.status_code,403)
        self.assertEqual(action(mid,data,**options)['status'],'queued')
        self.sql("UPDATE messenger_outbox SET status='sent' WHERE id=%s",(mid,))

    def test_deputy_can_review_and_retry_current_max_once(self):
        from ..company_context.test_december_boundaries_postgres import CompanyBoundaries
        CompanyBoundaries.add_role(self,'зам_директора')
        mid,_ = self.queued()
        dispatch_supplier_message(self.main.get_db,mid,Mock(side_effect=TimeoutError()))
        self.sql("UPDATE messenger_outbox SET updated_at=now()-interval '16 minutes' WHERE id=%s",(mid,))
        path='/messenger-outbox/max-review'
        for role in ('директор','зам_директора'):
            rows=self.api('director' if role=='директор' else role,'GET',path)['items']
            row=next(item for item in rows if item['id']==mid)
            self.assertTrue(row['overdue'])
        action=f'{path}/{mid}'
        check=dict(confirmed=True,decision='retry',version=row['version'])
        self.assertEqual(self.api('зам_директора','POST',action,check)['status'],'queued')
        self.api('director','POST',action,check,expected=409)
        send=Mock(return_value=({},'received',{}))
        self.assertEqual(dispatch_supplier_message(self.main.get_db,mid,send)['status'],'sent')
        send.assert_called_once()
