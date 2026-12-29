import os
import unittest
from ..customer_cabinet import test_extra_works_postgres as support


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL required')
class CompanyUserTests(unittest.TestCase):
    api=support.CustomerExtraWorksTests.api
    sql=support.CustomerExtraWorksTests.sql

    @classmethod
    def setUpClass(cls):
        support.CustomerExtraWorksTests.setUpClass.__func__(cls)
        # The isolated supply fixture starts from init_db, not the full migration chain.
        cls().sql('ALTER TABLE staff ADD COLUMN IF NOT EXISTS company_scope_verified BOOLEAN NOT NULL DEFAULT FALSE')
        # GET /users reads login-block state even before any login in this fixture.
        from ..auth_login.attempt_limits import LOGIN_ATTEMPT_BUCKETS_SQL
        cls().sql(LOGIN_ATTEMPT_BUCKETS_SQL)

    def test_directory_and_commands_cannot_target_another_company(self):
        director=self.fixture['users']['director'];foreign=self.fixture['users']['stranger']
        rows=self.api(director,'GET','/users')
        self.assertNotIn(foreign['id'],[row['id'] for row in rows])
        for method,path,body in [('PUT',f"/users/{foreign['id']}",{'name':'Foreign','email':'foreign@example.test','role':'бухгалтер'}),
             ('PUT',f"/users/{foreign['id']}/assigned-projects",{'assignedProjects':[self.fixture['project']]}),
             ('DELETE',f"/users/{foreign['id']}",None),('POST',f"/users/{foreign['id']}/2fa-reset",{})]:
            self.api(director,method,path,body,expected=404)

    def test_new_access_owns_company_and_rejects_platform_role(self):
        director=self.fixture['users']['director']
        body={'name':'Owned accountant','email':'owned-accountant@example.test','password':'local-test-password','role':'бухгалтер'}
        row=self.api(director,'POST','/users',body)
        self.assertEqual(self.sql('SELECT company_id FROM users WHERE id=%s',(row['id'],)),[(2,)])
        self.assertEqual(self.sql('SELECT company_id,role,active FROM user_company_roles WHERE user_id=%s',(row['id'],)),[(2,'бухгалтер',True)])
        self.api(director,'POST','/users',dict(body,email='forbidden@example.test',role='system_owner'),expected=403)

    def test_create_performer_access_with_explicit_staff_card(self):
        director=self.fixture['users']['director']
        body={'name':'New performer','email':'new-performer@example.test','password':'local-test-password',
              'role':'мастер','assignedProjects':[self.fixture['project']],
              'assignedPackages':[self.fixture['workPackage']], 'createStaffCard':True}
        row=self.api(director,'POST','/users',body)
        uid,sid=row['id'],row['staffId']
        self.assertGreater(sid,0)
        self.assertEqual(self.sql('SELECT company_id,company_scope_verified,email_work,role,salary,pay_type,project,status FROM staff WHERE id=%s',(sid,)),
                         [(2,True,body['email'],'мастер',0,'',self.fixture['project'],'Активен')])
        self.assertEqual(self.sql('SELECT company_id,staff_id,role,active FROM user_company_roles WHERE user_id=%s',(uid,)),[(2,sid,'мастер',True)])
        listing=next(item for item in self.api(director,'GET','/users') if item['id']==uid)
        self.assertEqual(listing['staffId'],sid)
        self.api(director,'PUT',f'/users/{uid}',body,expected=400)
        self.api(director,'POST','/users',dict(body,email='wrong-role@example.test',role='бухгалтер'),expected=400)
        self.api(director,'POST','/users',dict(body,email='inactive-performer@example.test',active=False),expected=400)
        legacy=self.api(director,'POST','/users',dict(body,email='login-only@example.test',createStaffCard=False))
        self.assertIsNone(legacy['staffId'])
        self.assertEqual(self.sql('SELECT id FROM staff WHERE email_work=%s',('login-only@example.test',)),[])
        foreign_email='foreign-personnel@example.test'
        self.sql("INSERT INTO staff(name,email_work,role,company_id,company_scope_verified,status) VALUES('Foreign',%s,'мастер',3,TRUE,'Активен')",(foreign_email,))
        owned=self.api(director,'POST','/users',dict(body,email=foreign_email))
        self.assertEqual(self.sql('SELECT company_id FROM staff WHERE id=%s',(owned['staffId'],)),[(2,)])
        self.assertEqual(self.sql('SELECT COUNT(*) FROM staff WHERE company_id=3 AND email_work=%s',(foreign_email,)),[(1,)])
        duplicate='existing-personnel@example.test'
        self.sql("INSERT INTO staff(name,email_work,role,company_id,company_scope_verified,status) VALUES('Existing',%s,'мастер',2,TRUE,'Активен')",(duplicate,))
        self.api(director,'POST','/users',dict(body,email=duplicate),expected=409)
        self.assertEqual(self.sql('SELECT id FROM users WHERE email=%s',(duplicate,)),[])
        self.assertEqual(self.sql('SELECT COUNT(*) FROM staff WHERE company_id=2 AND email_work=%s',(duplicate,)),[(1,)])

    def test_shared_identity_changes_only_selected_membership(self):
        director=self.fixture['users']['director'];target=self.fixture['users']['accountant'];uid=target['id']
        self.sql("INSERT INTO user_company_roles(user_id,company_id,role,active) VALUES(%s,3,'бухгалтер',TRUE)",(uid,))
        original=self.sql('SELECT name,email,password,role,active FROM users WHERE id=%s',(uid,))[0]
        body={'name':original[0],'email':original[1],'role':'сметчик','password':''}
        self.api(director,'PUT',f'/users/{uid}',body)
        self.assertEqual(self.sql('SELECT name,email,password,role,active FROM users WHERE id=%s',(uid,))[0],original)
        self.assertEqual(self.sql('SELECT role FROM user_company_roles WHERE user_id=%s AND company_id=2 AND active',(uid,)),[('сметчик',)])
        self.api(director,'PUT',f'/users/{uid}',dict(body,password='changed-password'),expected=409)
        self.api(director,'POST',f'/users/{uid}/2fa-reset',{},expected=409)
        self.api(director,'DELETE',f'/users/{uid}')
        self.assertEqual(self.sql('SELECT role,active FROM user_company_roles WHERE user_id=%s AND company_id=3',(uid,)),[('бухгалтер',True)])
        self.assertEqual(self.sql('SELECT active FROM users WHERE id=%s',(uid,)),[(True,)])
        self.assertEqual(self.sql('SELECT COUNT(*) FROM user_company_roles WHERE user_id=%s AND company_id=2 AND active',(uid,)),[(0,)])
        self.api(director,'PUT',f'/users/{uid}',dict(body,active=True))
        self.assertEqual(self.sql('SELECT role,active FROM user_company_roles WHERE user_id=%s AND company_id=2 AND active',(uid,)),[('сметчик',True)])
        self.assertEqual(self.sql('SELECT role,active FROM user_company_roles WHERE user_id=%s AND company_id=3',(uid,)),[('бухгалтер',True)])

    def test_platform_and_account_identities_cannot_be_converted_or_reset(self):
        director=self.fixture['users']['director']
        for role in ('system_owner','platform_admin','platform_support','billing_admin','account_owner','account_admin','поставщик'):
            uid=self.sql("INSERT INTO users(name,email,password,role,company_id) VALUES('Protected',%s,'hash',%s,2) RETURNING id",(role+'@protected.test',role))[0][0]
            for method,path,body in [('PUT',f'/users/{uid}',{'name':'Changed','email':role+'@protected.test','role':'бухгалтер'}),
                                    ('DELETE',f'/users/{uid}',None),('POST',f'/users/{uid}/2fa-reset',{})]:
                self.api(director,method,path,body,expected=404)
            self.assertNotIn(uid,[r['id'] for r in self.api(director,'GET','/users')])

    def test_assignment_endpoint_cannot_change_role_or_accept_foreign_project(self):
        director=self.fixture['users']['director']
        row=self.api(director,'POST','/users',{'name':'Scoped user','email':'scoped-user@example.test','password':'test-password','role':'бухгалтер'})
        uid=row['id']
        self.api(director,'PUT',f'/users/{uid}/assigned-projects',{'role':'директор'},expected=422)
        foreign='Foreign assignment only'
        self.sql('INSERT INTO projects(company_id,name) VALUES(3,%s)',(foreign,))
        self.api(director,'PUT',f'/users/{uid}/assigned-projects',{'assignedProjects':[foreign]},expected=404)
        self.assertEqual(self.sql('SELECT role FROM user_company_roles WHERE user_id=%s AND active',(uid,)),[('бухгалтер',)])

    def test_failed_audit_rolls_back_new_account_and_membership(self):
        self.sql("""CREATE FUNCTION reject_company_user_audit() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.entity_type='user' THEN RAISE EXCEPTION 'test audit failure'; END IF; RETURN NEW; END $$""")
        self.sql('CREATE TRIGGER reject_company_user_audit BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION reject_company_user_audit()')
        try:
            with self.assertRaises(Exception):
                self.api(self.fixture['users']['director'],'POST','/users',{'name':'Rollback','email':'rollback-user@example.test','password':'test-password','role':'бухгалтер'})
            self.assertEqual(self.sql("SELECT COUNT(*) FROM users WHERE email='rollback-user@example.test'"),[(0,)])
            with self.assertRaises(Exception):
                self.api(self.fixture['users']['director'],'POST','/users',{'name':'Rollback performer','email':'rollback-performer@example.test','password':'test-password','role':'мастер','assignedProjects':[self.fixture['project']],'assignedPackages':[self.fixture['workPackage']], 'createStaffCard':True})
            self.assertEqual(self.sql("SELECT COUNT(*) FROM users WHERE email='rollback-performer@example.test'"),[(0,)])
            self.assertEqual(self.sql("SELECT COUNT(*) FROM staff WHERE email_work='rollback-performer@example.test'"),[(0,)])
        finally:
            self.sql('DROP TRIGGER reject_company_user_audit ON audit_log')
            self.sql('DROP FUNCTION reject_company_user_audit()')

    def test_seats_disable_reason_and_safe_login(self):
        from ..auth_login.attempt_limits import LOGIN_ATTEMPT_BUCKETS_SQL
        self.sql(LOGIN_ATTEMPT_BUCKETS_SQL)
        actor = self.fixture['users']['director']
        body = {'name':'Test worker','email':'seats@example.test','password':'a-strong-test-password','role':'бухгалтер'}
        uid = self.api(actor,'POST','/users',body)['id']
        def directory_row():
            return next(u for u in self.api(actor,'GET','/users') if u['id']==uid)
        self.sql('UPDATE companies SET max_users=100 WHERE id=2')
        try:
            capacity = directory_row()['userCapacity']
            self.assertEqual(capacity['limit'],100)
            self.assertEqual(capacity['available'],100-capacity['used'])
            self.api(actor,'DELETE',f'/users/{uid}',{'reason':'Завершение работ'})
            row = directory_row()
            self.assertFalse(row['active'])
            self.assertEqual(row['userCapacity']['used'],capacity['used']-1)
            self.assertEqual(row['disabledBy'],actor['name'])
            self.assertTrue(row['disabledAt'])
            self.assertEqual(row['disabledReason'],'Завершение работ')
            credentials = {k:body[k] for k in ('email','password')}
            bad = self.client.post('/login',json=dict(credentials,password='not-this-one'))
            self.assertEqual(bad.status_code,401,bad.text)
            self.assertNotIn('Завершение работ',bad.text)
            login = self.client.post('/login',json=credentials)
            self.assertEqual(login.status_code,403,login.text)
            self.assertIn('Завершение работ',login.text)
            self.assertIn('руководител',login.text)
            self.sql('UPDATE companies SET max_users=%s WHERE id=2',(capacity['used']-1,))
            error=self.api(actor,'PUT',f'/users/{uid}',dict(body,active=True,password=''),expected=409)
            self.assertIn(f"Занято {capacity['used']-1} из {capacity['used']-1}",error['detail'])
            self.sql('UPDATE companies SET max_users=100 WHERE id=2')
            self.api(actor,'PUT',f'/users/{uid}',dict(body,active=True,password=''))
            self.assertTrue(directory_row()['active'])
            self.assertIsNone(directory_row().get('disabledReason'))
        finally:
            self.sql('UPDATE companies SET max_users=NULL WHERE id=2')

    def test_director_unlocks_only_own_single_company_account(self):
        from ..auth_login.attempt_limits import LOGIN_ATTEMPT_BUCKETS_SQL,account_key
        self.sql(LOGIN_ATTEMPT_BUCKETS_SQL)
        users=self.fixture['users']
        director=users['director']
        body=dict(name='Тест доступа',role='бухгалтер',email='unlock@example.invalid',password='test-account-login')
        uid=self.api(director,'POST','/users',body)['id']
        key=account_key(body['email'])
        self.sql("""INSERT INTO login_attempt_buckets(ip_address,account_key,failed_count,window_started_at,blocked_until)
            VALUES ('_account_',%s,10,now(),now()+interval '30 minutes'),('local',%s,5,now(),now()+interval '30 minutes'),
            ('local','ip',60,now(),now()+interval '30 minutes')""",(key,key))
        def blocked():
            return next(r for r in self.api(director,'GET','/users') if r['id']==uid)['loginBlocked']
        path=f'/users/{uid}/unlock'
        self.assertTrue(blocked())
        self.api(users['accountant'],'POST',path,{},expected=403)
        self.api(director,'POST',f"/users/{users['stranger']['id']}/unlock",{},expected=404)
        self.api(director,'POST',path,{})
        self.assertFalse(blocked())
        self.assertEqual(self.sql("SELECT account_key FROM login_attempt_buckets WHERE ip_address='local'"),[('ip',)])
        self.sql("INSERT INTO user_company_roles(user_id,company_id,role,active) VALUES(%s,3,'бухгалтер',true)",(uid,))
        self.api(director,'POST',path,{},expected=409)
