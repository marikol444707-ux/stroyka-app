"""Retention HTTP and database regression tests on a disposable PostgreSQL cluster."""
import os
import unittest
import psycopg2
from concurrent.futures import ThreadPoolExecutor
from ..accountable_payments import test_advances_postgres as fixture

@unittest.skipUnless(fixture.guarded.RUN_POSTGRES or os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1",
                     "Requires an isolated PostgreSQL launcher")
class RetentionPostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from importlib import import_module
        if os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1":
            from ..supplier_access.test_postgres_chain_support import connection_settings, _assert_empty_database
            settings = connection_settings(os.environ)
            cls.connect = staticmethod(lambda: psycopg2.connect(**settings))
            cls.connection = cls.conn = cls.connect()
            cls.addClassCleanup(cls.conn.close)
            cls.conn.autocommit = True
            _assert_empty_database(cls.conn, settings)
            fixture.guarded.A93ResourceLimitsPostgresTests._create_fixture_schema.__func__(cls)
            fixture.AdvancePostgresTests.setup_advance_schema.__func__(cls)
        else:
            fixture.AdvancePostgresTests.setUpClass.__func__(cls)
        migration = import_module("migrations.versions.0142_retention_status")
        with cls.conn.cursor() as cur:
            cur.execute(migration.SCHEMA_SQL)
            cur.execute(migration.SCHEMA_SQL)

    setup_advance_schema = classmethod(fixture.AdvancePostgresTests.setup_advance_schema.__func__)
    tearDownClass = classmethod(fixture.AdvancePostgresTests.tearDownClass.__func__)
    setUp = fixture.AdvancePostgresTests.setUp
    sql = fixture.AdvancePostgresTests.sql
    allocate = fixture.AdvancePostgresTests.allocate

    def hold(self, amount=500, revision=0, act=1, **kwargs):
        return self.client.put(f'/interim-acts/{act}/retention',json={
            'amount':amount,'expectedRevision':revision,'basis':'Договор, пункт 5','confirmed':True,**kwargs})

    def release(self, amount=500, revision=1, act=1, **kwargs):
        return self.client.post(f'/interim-acts/{act}/retention-release',json={
            'amount':amount,'expectedRevision':revision,'basis':'Условия договора проверены','confirmed':True,**kwargs})

    def act_row(self):
        response=self.client.get('/interim-acts')
        self.assertEqual(response.status_code,200,response.text)
        return next(a for a in response.json() if a['id']==1)

    def test_overlapping_periods_do_not_settle_the_same_work_twice(self):
        self.sql("""UPDATE interim_acts SET work_journal_ids='[42]', status='Оплачен',
                       paid_amount=10000, period_start='2026-07-30' WHERE id=2;
                    UPDATE interim_acts SET work_journal_ids='["42", 43]' WHERE id=1""")
        for response in (self.client.post('/interim-acts/1/pay', json={'amount': 500}),
                         self.allocate(amount=500)):
            self.assertEqual(response.status_code, 400, response.text)
            self.assertIn('уже включены', response.json()['detail'])
        self.assertEqual(self.sql('SELECT count(*) FROM project_payments'), [(0,)])
        self.assertEqual(self.sql('SELECT count(*) FROM performer_advance_allocations'), [(0,)])
        self.assertEqual(self.sql('SELECT paid_amount FROM interim_acts WHERE id=1'), [(0,)])
        self.assertEqual(self.client.delete('/interim-acts/1').status_code, 200)
        self.assertEqual(self.client.put('/interim-acts/1', json={'status': 'Новый'}).status_code, 400)
        self.assertEqual(self.client.post('/interim-acts/1/pay', json={'amount': 1}).status_code, 400)

    def test_cash_cannot_be_reset_or_invented_by_editing_an_act(self):
        self.sql("UPDATE interim_acts SET work_journal_ids='[42]' WHERE id=1")
        self.assertEqual(self.client.put('/interim-acts/1', json={'paidAmount': 500}).status_code, 409)
        self.assertEqual(self.client.post('/interim-acts/1/pay', json={'amount': 10000}).status_code, 200)
        self.assertEqual(self.client.put('/interim-acts/1', json={'paidAmount': 0, 'status': 'Новый'}).status_code, 409)
        self.assertEqual(self.client.post('/interim-acts/1/pay', json={'amount': 10000}).status_code, 400)
        self.assertEqual(self.sql('SELECT paid_amount,status FROM interim_acts WHERE id=1'), [(10000, 'Оплачен')])
        self.assertEqual(self.sql('SELECT count(*),sum(amount) FROM project_payments'), [(1, -10000)])

    def test_two_periods_compete_for_one_journal_entry_and_edit_cannot_reuse_it(self):
        self.sql("""ALTER TABLE work_journal ADD COLUMN IF NOT EXISTS room_id integer,
                                            ADD COLUMN IF NOT EXISTS room_name text,
                                            ADD COLUMN IF NOT EXISTS execution_total numeric(14,2);
                    SELECT setval('interim_acts_id_seq', 5);
                    INSERT INTO work_journal(id,company_id,master_id,project,work_package,status,date,room_id,execution_total)
                       VALUES (42,4,100,'Object','Finish','Подтверждено','2026-07-30',1,800),
                              (43,4,100,'Object','Finish','Подтверждено','2026-07-30',1,800)""")
        payload = dict(masterId=100, masterName='Same name', project='Object', workPackage='Finish',
                       periodEnd='2026-07-31', totalAmount=800, workJournalIds=[42])
        def create(start):
            return self.client.post('/interim-acts', json=dict(payload, periodStart=start))
        prepaid = dict(payload, periodStart='2026-07-01', paidAmount=800)
        self.assertEqual(self.client.post('/interim-acts', json=prepaid).status_code, 409)
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(create, ['2026-07-01', '2026-07-30']))
        self.assertEqual(sorted(r.status_code for r in results), [200, 400], [r.text for r in results])
        self.assertIn('уже включены', next(r for r in results if r.status_code == 400).json()['detail'])
        change = dict(totalAmount=800, workJournalIds=[42])
        self.assertEqual(self.client.put('/interim-acts/1', json=change).status_code, 400)
        change['workJournalIds'] = [43, 43]
        self.assertEqual(self.client.put('/interim-acts/1', json=change).status_code, 400)
        change['workJournalIds'] = [43]
        for _ in range(2):
            saved = self.client.put('/interim-acts/1', json=change)
            self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(self.sql("SELECT work_journal_ids FROM interim_acts WHERE id=1"), [('[43]',)])

    def test_work_claim_excludes_self_daily_unpaid_cancelled_and_other_company(self):
        self.sql("""UPDATE interim_acts SET work_journal_ids='[42]' WHERE id IN (1,3);
                    UPDATE interim_acts SET work_journal_ids='["42"]', status='Аннулирован' WHERE id=2;
                    UPDATE interim_acts SET work_journal_ids='[42]', source_type='daily_work' WHERE id=4""")
        response = self.client.post('/interim-acts/1/pay', json={'amount': 100})
        self.assertEqual(response.status_code, 200, response.text)
        self.sql("UPDATE interim_acts SET status='Новый' WHERE id=2")
        self.assertEqual(self.client.post('/interim-acts/1/pay', json={'amount': 100}).status_code, 400)
        self.assertEqual(self.sql('SELECT sum(amount) FROM project_payments'), [(-100,)])

    def test_journal_card_is_scoped_and_never_confused_with_another_user(self):
        from ..work_journal.performer import journal_staff_id_sql
        self.sql("""INSERT INTO user_company_roles(id,company_id,user_id,staff_id,active)
                    VALUES(8301,4,102,100,TRUE),(8302,5,102,101,TRUE),
                          (8303,4,100,102,TRUE),(8304,4,103,NULL,TRUE),
                          (8305,4,104,100,TRUE),(8306,4,104,102,TRUE),
                          (8307,4,105,999,FALSE),(8308,5,105,NULL,FALSE)""")
        self.addCleanup(self.sql, "DELETE FROM user_company_roles WHERE id BETWEEN 8301 AND 8308")
        self.assertEqual(self.sql(f"""SELECT {journal_staff_id_sql("wj")}
                            FROM (VALUES (4,102),(5,102),(4,100),(4,103),(4,104),(4,105),(5,105))
                            AS wj(company_id,master_id)"""), [(100,), (101,), (102,), (None,), (None,), (999,), (None,)])
        self.user.update(role='мастер', id=102, staffId=100, name='Same name')
        response=self.client.get('/interim-acts')
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual({row['masterId'] for row in response.json()},{100})

    def test_unbound_user_resolves_unique_verified_staff_by_name_and_role(self):
        from ..work_journal.performer import journal_staff_id_sql

        user_id, staff_id, membership_id = 9105, 9357, 9310
        self.sql("""INSERT INTO users(id,name,email,password,role,active)
                    VALUES(%s,'Андрей Волков','','unused','мастер',TRUE)""", (user_id,))
        self.sql("""INSERT INTO staff(id,company_id,name,role,status,company_scope_verified,email_work,email_personal)
                    VALUES(%s,4,'Андрей Волков','мастер','Активен',TRUE,'','')""", (staff_id,))
        self.sql("""INSERT INTO user_company_roles(id,company_id,user_id,staff_id,active)
                    VALUES(%s,4,%s,NULL,TRUE)""", (membership_id, user_id))
        self.addCleanup(self.sql, "DELETE FROM user_company_roles WHERE id=%s", (membership_id,))
        self.addCleanup(self.sql, "DELETE FROM staff WHERE id=%s", (staff_id,))
        self.addCleanup(self.sql, "DELETE FROM users WHERE id=%s", (user_id,))

        self.assertEqual(self.sql(f"""SELECT {journal_staff_id_sql('wj')}
                            FROM (VALUES (4,%s)) AS wj(company_id,master_id)""", (user_id,)), [(staff_id,)])

    def test_name_role_fallback_requires_missing_user_email(self):
        from ..work_journal.performer import journal_staff_id_sql

        user_id, staff_id, membership_id = 9106, 9358, 9311
        self.sql("""INSERT INTO users(id,name,email,password,role,active)
                    VALUES(%s,'Андрей Волков','different@example.test','unused','мастер',TRUE)""", (user_id,))
        self.sql("""INSERT INTO staff(id,company_id,name,role,status,company_scope_verified,email_work,email_personal)
                    VALUES(%s,4,'Андрей Волков','мастер','Активен',TRUE,'worker@example.test','')""", (staff_id,))
        self.sql("""INSERT INTO user_company_roles(id,company_id,user_id,staff_id,active)
                    VALUES(%s,4,%s,NULL,TRUE)""", (membership_id, user_id))
        self.addCleanup(self.sql, "DELETE FROM user_company_roles WHERE id=%s", (membership_id,))
        self.addCleanup(self.sql, "DELETE FROM staff WHERE id=%s", (staff_id,))
        self.addCleanup(self.sql, "DELETE FROM users WHERE id=%s", (user_id,))

        self.assertEqual(self.sql(f"""SELECT {journal_staff_id_sql('wj')}
                            FROM (VALUES (4,%s)) AS wj(company_id,master_id)""", (user_id,)), [(None,)])

    def test_email_fallback_does_not_use_staff_card_occupied_by_another_user(self):
        from ..work_journal.performer import journal_staff_id_sql

        owner_id, target_id, staff_id = 9107, 9108, 9359
        self.sql("""INSERT INTO users(id,name,email,password,role,active)
                    VALUES(%s,'Owner','shared@example.test','unused','мастер',TRUE),
                          (%s,'Target','shared@example.test','unused','мастер',TRUE)""", (owner_id, target_id))
        self.sql("""INSERT INTO staff(id,company_id,name,role,status,company_scope_verified,email_work,email_personal)
                    VALUES(%s,4,'Owner','мастер','Активен',TRUE,'shared@example.test','')""", (staff_id,))
        self.sql("""INSERT INTO user_company_roles(id,company_id,user_id,staff_id,active)
                    VALUES(9312,4,%s,%s,TRUE),(9313,4,%s,NULL,TRUE)""", (owner_id, staff_id, target_id))
        self.addCleanup(self.sql, "DELETE FROM user_company_roles WHERE id IN (9312,9313)")
        self.addCleanup(self.sql, "DELETE FROM staff WHERE id=%s", (staff_id,))
        self.addCleanup(self.sql, "DELETE FROM users WHERE id IN (%s,%s)", (owner_id, target_id))

        self.assertEqual(self.sql(f"""SELECT {journal_staff_id_sql('wj')}
                            FROM (VALUES (4,%s)) AS wj(company_id,master_id)""", (target_id,)), [(None,)])

    def test_default_zero_then_confirm_hold_pay_release_and_final_payment(self):
        self.assertEqual((self.act_row()['retentionOutstanding'],self.act_row()['remainingAmount']),(0,10000))
        response=self.hold();self.assertEqual(response.status_code,200,response.text)
        self.assertFalse(response.json()['paymentCreated'])
        self.assertEqual(self.act_row()['remainingAmount'],9500)
        self.assertEqual(self.client.post('/interim-acts/1/pay',json={'amount':9501}).status_code,400)
        paid=self.client.post('/interim-acts/1/pay',json={'amount':9500})
        self.assertEqual(paid.status_code,200,paid.text)
        self.assertEqual((self.act_row()['remainingAmount'],self.act_row()['status']),(0,'Оплачен'))
        self.assertEqual(self.hold(0,1).status_code,409)
        result=self.release();self.assertEqual(result.status_code,200,result.text)
        self.assertEqual(self.act_row()['status'],'Частично оплачен')
        self.assertEqual(self.sql('SELECT count(*) FROM project_payments')[0][0],1)
        self.assertEqual((self.act_row()['remainingAmount'],self.act_row()['paidAmount']),(500,9500))
        self.assertEqual(self.release(revision=2).status_code,409)
        paid=self.client.post('/interim-acts/1/pay',json={'amount':500})
        self.assertEqual(paid.status_code,200,paid.text)
        self.assertEqual(self.act_row()['status'],'Оплачен')
        self.assertEqual(self.sql('SELECT sum(amount) FROM project_payments')[0][0],-10000)

    def test_two_release_tabs_do_not_unlock_twice(self):
        self.assertEqual(self.hold().status_code,200)
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses=list(pool.map(lambda _:self.release(300),range(2)))
        self.assertEqual(sorted(r.status_code for r in responses),[200,409])
        self.assertEqual(self.act_row()['retentionOutstanding'],200)
        self.assertEqual(self.sql('SELECT count(*) FROM performer_retention_events')[0][0],2)
        self.assertEqual(self.sql('SELECT count(*) FROM project_payments')[0][0],0)

    def test_hold_competes_with_advance_without_overallocation(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            a=pool.submit(self.hold,7000);b=pool.submit(self.allocate,amount=7000)
            responses=[a.result(),b.result()]
        self.assertEqual(sorted(r.status_code for r in responses),[200,409])
        row=self.act_row()
        self.assertEqual(row['retentionOutstanding']+row['advanceAmount'],7000)
        self.assertEqual(row['remainingAmount'],3000)

    def test_hold_competes_with_cash_without_overpayment(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            a=pool.submit(self.hold,7000)
            b=pool.submit(self.client.post,'/interim-acts/1/pay',json={'amount':7000})
            responses=[a.result(),b.result()]
        self.assertEqual(sum(r.status_code==200 for r in responses),1)
        row=self.act_row();self.assertEqual(row['paidAmount']+row['retentionOutstanding'],7000)

    def test_confirmation_basis_revision_and_exact_cents(self):
        for kwargs,code in [({'confirmed':False},409),({'expectedRevision':None},409),({'basis':''},400)]:
            r=self.hold(**kwargs);self.assertEqual(r.status_code,code,r.text)
        for amount in [None,True,-1,0.001,'NaN']:
            self.assertEqual(self.hold(amount).status_code,400)
        self.assertEqual(self.hold('0.30').status_code,200)
        self.assertEqual(self.release('0.10').status_code,200)
        self.assertEqual(self.act_row()['retentionOutstanding'],0.2)
        self.assertEqual(self.release('0.20',revision=2).status_code,200)
        self.assertEqual(self.act_row()['remainingAmount'],10000)

    def test_company_role_and_daily_v2_boundaries(self):
        self.assertEqual(self.hold(act=3).status_code,404)
        self.user['role']='мастер';self.assertEqual(self.hold().status_code,403)
        self.user['role']='бухгалтер'
        self.sql("UPDATE interim_acts SET source_type='daily_work' WHERE id=1")
        self.assertEqual(self.hold().status_code,409)
        self.sql("INSERT INTO brigade_contracts(id,company_id,settlement_version) VALUES(40,4,2)")
        self.sql("INSERT INTO brigade_contract_items(id,contract_id) VALUES(41,40)")
        self.sql("INSERT INTO work_journal(id,company_id,contract_item_id) VALUES(42,4,41)")
        self.sql("UPDATE interim_acts SET work_journal_ids='[42]' WHERE id=2")
        self.assertEqual(self.hold(act=2).status_code,409)
        self.assertEqual(self.sql('SELECT count(*) FROM performer_retention_events')[0][0],0)

    def test_old_writers_cannot_bypass_hold_and_unrelated_scan_edit_stays_available(self):
        import psycopg2
        self.assertEqual(self.hold().status_code,200)
        for data in [{'paidAmount':10000},{'totalAmount':1},{'status':'Аннулирован'}]:
            self.assertEqual(self.client.put('/interim-acts/1',json=data).status_code,409)
        self.assertEqual(self.client.delete('/interim-acts/1').status_code,409)
        for query in ["UPDATE interim_acts SET paid_amount=10000 WHERE id=1",
                      "UPDATE interim_acts SET total_amount=1 WHERE id=1",
                      "UPDATE interim_acts SET company_id=5 WHERE id=1",
                      "UPDATE interim_acts SET status='Аннулирован' WHERE id=1",
                      "DELETE FROM interim_acts WHERE id=1"]:
            with self.subTest(query=query),self.assertRaises(psycopg2.Error):self.sql(query)
        self.assertEqual(self.act_row()['paidAmount'],0)
        self.assertEqual(self.client.put('/interim-acts/1',json={'scanUrl':'/test-signed.pdf','status':'Подписан'}).status_code,200)

    def test_set_zero_allows_cancellation_and_preserves_audit(self):
        self.assertEqual(self.hold().status_code,200)
        self.assertEqual(self.hold(0,1).status_code,200)
        self.assertEqual(self.act_row()['remainingAmount'],10000)
        self.assertEqual(self.client.delete('/interim-acts/1').status_code,200)
        self.assertEqual(self.sql('SELECT count(*) FROM performer_retention_events')[0][0],2)

    def test_first_confirmation_on_old_partially_paid_act_is_limited_to_unpaid_amount(self):
        self.sql("UPDATE interim_acts SET paid_amount=9500,status='Частично оплачен' WHERE id=1")
        self.assertEqual(self.hold(501).status_code,409)
        response=self.hold(500);self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(self.act_row()['remainingAmount'],0)
        self.assertEqual(self.hold(400,1).status_code,409)
        self.assertEqual(self.release().status_code,200)
        self.assertEqual(self.act_row()['remainingAmount'],500)

    def test_null_legacy_cash_is_zero_for_explicit_confirmation(self):
        self.sql('UPDATE interim_acts SET paid_amount=NULL WHERE id=1')
        result=self.hold();self.assertEqual(result.status_code,200,result.text)
        self.assertEqual((self.act_row()['paidAmount'],self.act_row()['remainingAmount']),(0,9500))

    def test_npd_requires_number_date_and_own_file_before_any_payment(self):
        self.sql("""ALTER TABLE staff ADD COLUMN IF NOT EXISTS employment_type text;
            UPDATE staff SET employment_type='Самозанятый' WHERE id=100;
            CREATE TABLE IF NOT EXISTS file_ownership(id int primary key,company_id int,project_id int,
                context text,uploaded_by_id int,deletion_status text,retained_at timestamptz);
            INSERT INTO file_ownership(id,company_id,project_id,context,uploaded_by_id,deletion_status)
                VALUES(41,5,20,'npd',8,'active'),(42,4,19,'npd',8,'active');""")
        path='/interim-acts/1/pay'
        receipt={'number':'QA-1','date':'2026-07-01','fileId':42}
        for invalid in (None,dict(receipt,fileId=41),dict(receipt,date='x'),dict(receipt,number='')):
            result=self.client.post(path,json={'amount':12.36,'npdReceipt':invalid})
            self.assertIn(result.status_code,(400,404,422),result.text)
        self.assertEqual(self.sql('SELECT count(*) FROM project_payments'),[(0,)])
        result=self.client.post(path,json={'amount':12.36,'npdReceipt':receipt})
        self.assertEqual(result.status_code,200,result.text)
        self.assertEqual(self.sql('SELECT retained_at IS NOT NULL FROM file_ownership WHERE id=42'),[(True,)])
        self.assertEqual(self.sql("SELECT npd_receipt->>'number',npd_receipt->>'date' FROM project_payments"),[('QA-1','2026-07-01')])
        self.assertEqual(self.client.post(path,json={'amount':12.36,'npdReceipt':receipt}).status_code,409)
        self.assertEqual(self.sql('SELECT count(*) FROM project_payments'),[(1,)])

    def test_salary_npd_and_act_cannot_reuse_the_same_receipt(self):
        from ..salary_payments.routes import register_salary_payments_module
        register_salary_payments_module(self.app, dict(get_db=self.connect,get_current_user=lambda:self.user,
            resolve_work_company_context=lambda *a,**k:{'companyId':4,'mode':'company'},
            effective_company_actors=lambda u,c:[u],finance_roles=('бухгалтер','директор')))
        self.sql("""TRUNCATE salary_payments;
            UPDATE staff SET employment_type='Самозанятый' WHERE id=100;
            CREATE TABLE IF NOT EXISTS file_ownership(id int primary key,company_id int,project_id int,
                context text,uploaded_by_id int,deletion_status text,retained_at timestamptz);
            INSERT INTO file_ownership(id,company_id,context,uploaded_by_id,deletion_status)
                VALUES (78,4,'npd',8,'active'),(79,4,'npd',8,'active');""")
        rows=self.client.get('/salary-tool-deductions',params={'month':'2026-07'}).json()['rows']
        row=next(r for r in rows if r['staffId']==100)
        payload=dict(staffId=100,month='2026-07',amount=15.02,expectedToolState=row['state'],toolDeductionAmount=0)
        self.assertEqual(self.client.post('/salary-payments',json=payload).status_code,422)
        receipt={'number':'QA-78','date':'2026-07-01','fileId':78}
        paid=self.client.post('/salary-payments',json=dict(payload,npdReceipt=receipt))
        self.assertEqual(paid.status_code,200,paid.text)
        self.assertEqual(self.client.get('/salary-payments').json()[0]['npdReceipt']['fileId'],78)
        for file_id in (78,79):
            response=self.client.post('/interim-acts/1/pay',json=dict(amount=15.02,npdReceipt=dict(receipt,fileId=file_id)))
            self.assertEqual(response.status_code,409,response.text)
        self.assertEqual(self.sql('SELECT count(*) FROM project_payments'),[(0,)])

    def _prepare_claim_journal(self):
        self.sql("""ALTER TABLE work_journal ADD COLUMN IF NOT EXISTS room_id integer,
                                            ADD COLUMN IF NOT EXISTS room_name text,
                                            ADD COLUMN IF NOT EXISTS execution_total numeric(14,2),
                                            ADD COLUMN IF NOT EXISTS photo_url text,
                                            ADD COLUMN IF NOT EXISTS master_name text;
                    SELECT setval('interim_acts_id_seq', 5);
                    INSERT INTO work_journal(id,company_id,master_id,master_name,project,work_package,status,date,room_id,room_name,execution_total)
                       VALUES (42,4,100,'Same name','Object','Finish','Подтверждено','2026-07-30',1,'Room',800),
                              (43,4,100,'Same name','Object','Finish','Подтверждено','2026-07-30',1,'Room',800)""")
        return dict(masterId=100, masterName='Same name', project='Object', workPackage='Finish',
                    periodStart='2026-07-01', periodEnd='2026-07-31', totalAmount=800, workJournalIds=[42])

    def test_repeated_act_create_keeps_one_claim_and_cancelled_draft_releases_work(self):
        payload = self._prepare_claim_journal()
        first = self.client.post('/interim-acts', json=payload)
        self.assertEqual(first.status_code, 200, first.text)
        act_id = first.json()['id']
        repeated = self.client.post('/interim-acts', json=payload)
        self.assertEqual(repeated.status_code, 400, repeated.text)
        self.assertIn('уже включены', repeated.json()['detail'])
        self.assertEqual(self.sql("""SELECT count(*) FROM interim_acts
            WHERE work_journal_ids LIKE %s AND COALESCE(source_type,'')<>'daily_work'
              AND COALESCE(status,'')<>'Аннулирован'""", ('%42%',)), [(1,)])
        self.assertEqual(self.client.put(f'/interim-acts/{act_id}', json={'status': 'Подписан'}).status_code, 400)
        self.assertEqual(self.client.put(f'/interim-acts/{act_id}', json={'scanUrl': '/test-signed.pdf', 'status': 'Подписан'}).status_code, 200)
        signed_retry = self.client.post('/interim-acts', json=payload)
        self.assertEqual(signed_retry.status_code, 400, signed_retry.text)
        self.assertIn('уже включены', signed_retry.json()['detail'])
        self.assertEqual(self.client.delete(f'/interim-acts/{act_id}').status_code, 200)
        released = self.client.post('/interim-acts', json=payload)
        self.assertEqual(released.status_code, 200, released.text)
        self.assertEqual(self.sql("""SELECT count(*) FROM interim_acts
            WHERE work_journal_ids LIKE %s AND COALESCE(source_type,'')<>'daily_work'
              AND COALESCE(status,'')<>'Аннулирован'""", ('%42%',)), [(1,)])

    def test_daily_sync_sees_numeric_journal_ids_already_held_by_another_act(self):
        from backend.core.shared import _row_get
        from backend.features.work_journal import helpers
        payload = self._prepare_claim_journal()
        created = self.client.post('/interim-acts', json=payload)
        self.assertEqual(created.status_code, 200, created.text)
        helpers.bind_main_dependencies(
            DAILY_WORK_ACT_SOURCE_TYPE='daily_work',
            INTERIM_ACT_LOCKED_STATUSES={'Подписан', 'Оплачен', 'Частично оплачен', 'Оплачен частично'},
            _row_get=_row_get,
            _positive_int_or_none=lambda value: int(value) if value not in (None, '', 0, '0') else None,
        )
        conn = self.connect()
        conn.autocommit = False
        try:
            with conn.cursor() as cur:
                helpers._sync_daily_interim_act_group(
                    cur, project='Object', company_id=4, master_id=100, master_name='Same name',
                    work_package='Finish', work_date='2026-07-30')
            conn.commit()
        finally:
            conn.close()
        daily = self.sql("""SELECT work_journal_ids FROM interim_acts
                            WHERE source_type='daily_work' AND COALESCE(status,'')<>'Аннулирован'""")
        self.assertEqual(len(daily), 1)
        self.assertEqual(daily[0][0], '[43]')
        self.assertNotIn('42', daily[0][0])

    def test_cancelled_paid_act_keeps_journal_claim_until_payment_is_reversed(self):
        from backend.core.shared import _row_get
        from backend.features.interim_acts.work_claims import other_act_holding_journal
        from backend.features.work_journal import helpers
        payload = self._prepare_claim_journal()
        created = self.client.post('/interim-acts', json=payload)
        self.assertEqual(created.status_code, 200, created.text)
        act_id = created.json()['id']
        self.sql("UPDATE interim_acts SET status='Аннулирован', paid_amount=10 WHERE id=%s", (act_id,))
        blocked = self.client.post('/interim-acts', json=payload)
        self.assertEqual(blocked.status_code, 400, blocked.text)
        self.assertIn('уже включены', blocked.json()['detail'])
        conn = self.connect()
        try:
            with conn.cursor() as cur:
                self.assertIsNotNone(other_act_holding_journal(cur, 4, 42))
        finally:
            conn.close()
        helpers.bind_main_dependencies(
            DAILY_WORK_ACT_SOURCE_TYPE='daily_work',
            INTERIM_ACT_LOCKED_STATUSES={'Подписан', 'Оплачен', 'Частично оплачен', 'Оплачен частично'},
            _row_get=_row_get,
            _positive_int_or_none=lambda value: int(value) if value not in (None, '', 0, '0') else None,
        )
        conn = self.connect()
        conn.autocommit = False
        try:
            with conn.cursor() as cur:
                helpers._sync_daily_interim_act_group(
                    cur, project='Object', company_id=4, master_id=100, master_name='Same name',
                    work_package='Finish', work_date='2026-07-30')
            conn.commit()
        finally:
            conn.close()
        daily = self.sql("""SELECT work_journal_ids FROM interim_acts
                            WHERE source_type='daily_work' AND COALESCE(status,'')<>'Аннулирован'""")
        self.assertEqual(len(daily), 1)
        self.assertEqual(daily[0][0], '[43]')
        self.sql("UPDATE interim_acts SET paid_amount=0 WHERE id=%s", (act_id,))
        conn = self.connect()
        try:
            with conn.cursor() as cur:
                self.assertIsNone(other_act_holding_journal(cur, 4, 42))
        finally:
            conn.close()
        released = self.client.post('/interim-acts', json=payload)
        self.assertEqual(released.status_code, 200, released.text)


    def test_active_user_without_staff_id_resolves_unique_same_company_staff_email(self):
        from ..work_journal.performer import journal_staff_id_sql
        user_id = 9103
        self.sql("""INSERT INTO users(id,name,email,password,role,active)
                    VALUES(%s,'Андрей Волков','andrey-company56@example.test','unused','мастер',TRUE)""",
                 (user_id,))
        self.addCleanup(self.sql, "DELETE FROM user_company_roles WHERE user_id=%s", (user_id,))
        self.addCleanup(self.sql, "DELETE FROM staff WHERE id=9355")
        self.addCleanup(self.sql, "DELETE FROM users WHERE id=%s", (user_id,))
        self.sql("""INSERT INTO staff(id,company_id,name,email_work,company_scope_verified)
                    VALUES(9355,4,'Андрей Волков','andrey-company56@example.test',TRUE);
                    INSERT INTO user_company_roles(id,company_id,user_id,staff_id,active)
                    VALUES(9308,4,%s,NULL,TRUE)""", (user_id,))
        self.assertEqual(self.sql(f"""SELECT {journal_staff_id_sql('wj')}
                            FROM (VALUES (4,%s),(5,%s)) AS wj(company_id,master_id)""",
                                 (user_id, user_id)), [(9355,), (user_id,)])

    def test_inactive_historical_staff_link_is_retained(self):
        from ..work_journal.performer import journal_staff_id_sql
        user_id = 9104
        self.sql("""INSERT INTO users(id,name,email,password,role,active)
                    VALUES(%s,'Исторический мастер','historical-master@example.test','unused','мастер',TRUE)""",
                 (user_id,))
        self.addCleanup(self.sql, "DELETE FROM user_company_roles WHERE user_id=%s", (user_id,))
        self.addCleanup(self.sql, "DELETE FROM staff WHERE id=9356")
        self.addCleanup(self.sql, "DELETE FROM users WHERE id=%s", (user_id,))
        self.sql("""INSERT INTO staff(id,company_id,name,email_work,company_scope_verified)
                    VALUES(9356,4,'Исторический мастер','',TRUE);
                    INSERT INTO user_company_roles(id,company_id,user_id,staff_id,active)
                    VALUES(9309,4,%s,9356,FALSE)""", (user_id,))
        self.assertEqual(self.sql(f"""SELECT {journal_staff_id_sql('wj')}
                            FROM (VALUES (4,%s)) AS wj(company_id,master_id)""",
                                 (user_id,)), [(9356,)])
