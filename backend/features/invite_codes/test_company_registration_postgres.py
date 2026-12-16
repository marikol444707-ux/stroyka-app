"""Company invitations bind membership and assignments without guessed ownership."""
import json
import os
import importlib
import unittest
from ..customer_cabinet import test_extra_works_postgres as support


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL required')
class CompanyInvitationTests(unittest.TestCase):
    api = support.CustomerExtraWorksTests.api
    sql = support.CustomerExtraWorksTests.sql

    @classmethod
    def setUpClass(cls):
        support.CustomerExtraWorksTests.setUpClass.__func__(cls)
        conn = cls.main.get_db()
        try:
            with conn.cursor() as cur:
                cur.execute(importlib.import_module('migrations.versions.0036_supplier_invite_company').SCHEMA_SQL)
        finally:
            conn.close()

    def test_company_is_server_bound_and_other_company_invite_is_private(self):
        director = self.fixture['users']['director']
        self.api(director, 'POST', '/invite-codes', {'role':'бухгалтер', 'companyId':3}, expected=403)
        invite = self.api(director, 'POST', '/invite-codes', {'role':'бухгалтер'})
        self.assertEqual(invite['company_id'], 2)
        foreign = self.sql("INSERT INTO invite_codes(code,role,company_id) VALUES('FOREIGNCOMPANYTEST','бухгалтер',3) RETURNING id")[0][0]
        self.assertNotIn(foreign, [r['id'] for r in self.api(director, 'GET', '/invite-codes')])
        self.api(director, 'DELETE', f'/invite-codes/{foreign}', expected=403)
        self.api(director, 'POST', '/invite-codes', {'role':'system_owner'}, expected=403)

    def test_register_creates_explicit_membership_and_code_is_single_use(self):
        director = self.fixture['users']['director']
        invite = self.api(director, 'POST', '/invite-codes', {'role':'директор'})
        body = {'code':invite['code'], 'name':'New director', 'email':'new-director@company.test', 'password':'test-password', 'consentAccepted': True, 'consentVersion': 'soglasie-v1-2026-11-30'}
        response = self.client.post('/register', json=body)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.sql("SELECT m.company_id,m.role,m.active FROM user_company_roles m JOIN users u ON u.id=m.user_id WHERE u.email=%s", (body['email'],)), [(2,'директор',True)])
        self.assertEqual(self.client.post('/register', json=dict(body,email='replay@company.test')).status_code,400)

    def test_project_is_resolved_inside_invitation_company_and_expired_code_rejected(self):
        director = self.fixture['users']['director']
        self.sql('INSERT INTO projects(company_id,name) VALUES(3,%s)',(self.fixture['project'],))
        invite = self.api(director,'POST','/invite-codes',{'role':'заказчик','projectId':self.fixture['projectId']})
        body = {'code':invite['code'],'name':'Customer','email':'new-customer@company.test','password':'test-password','consentAccepted':True,'consentVersion':'soglasie-v1-2026-11-30'}
        response = self.client.post('/register',json=body)
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(self.sql('SELECT company_id,project_id FROM users WHERE email=%s',(body['email'],)),[(2,self.fixture['projectId'])])
        expired = self.api(director,'POST','/invite-codes',{'role':'бухгалтер'})
        self.sql("UPDATE invite_codes SET expires_at=NOW()-INTERVAL '1 day' WHERE id=%s",(expired['id'],))
        self.assertEqual(self.client.post('/register',json=dict(body,code=expired['code'],email='expired@company.test')).status_code,400)
        foreign = self.sql("INSERT INTO projects(company_id,name) VALUES(3,'Foreign invite project') RETURNING id")[0][0]
        self.api(director,'POST','/invite-codes',{'role':'заказчик','projectId':foreign},expected=404)

    def test_unowned_legacy_invitation_cannot_guess_company_from_name(self):
        name = self.sql('SELECT name FROM companies WHERE id=2')[0][0]
        self.sql("INSERT INTO invite_codes(code,role,preset_name) VALUES('UNOWNEDCOMPANYTEST','директор',%s)",(name,))
        response=self.client.post('/register',json={'code':'UNOWNEDCOMPANYTEST','name':'Legacy','email':'legacy@company.test','password':'test-password','consentAccepted':True,'consentVersion':'soglasie-v1-2026-11-30'})
        self.assertEqual(response.status_code,409,response.text)
        self.assertEqual(self.sql("SELECT COUNT(*) FROM users WHERE email='legacy@company.test'"),[(0,)])

    def test_platform_onboarding_director_employee_and_project_chain(self):
        self.sql("SELECT setval(pg_get_serial_sequence('companies','id'),(SELECT MAX(id) FROM companies))")
        self.sql("SELECT setval(pg_get_serial_sequence('platform_accounts','id'),(SELECT MAX(id) FROM platform_accounts))")
        uid=self.sql("INSERT INTO users(name,email,password,role) VALUES('Platform test','platform-onboarding@local.test','unused','system_owner') RETURNING id")[0][0]
        operator={'id':uid,'role':'system_owner','name':'Platform test','email':'platform-onboarding@local.test'}
        created=self.api(operator,'POST','/system/companies',{'name':'Isolated onboarding company','inn':'7707083893','contactName':'Director','contactEmail':'onboarding-director@local.test','plan':'demo'})
        cid=created['id']
        body={'code':created['inviteCode'],'name':'Director','email':'onboarding-director@local.test','password':'test-password','consentAccepted':True,'consentVersion':'soglasie-v1-2026-11-30'}
        response=self.client.post('/register',json=body)
        self.assertEqual(response.status_code,200,response.text)
        uid=self.sql('SELECT id FROM users WHERE email=%s',(body['email'],))[0][0]
        director={'id':uid,'role':'директор','name':'Director','email':body['email'],'companyId':cid}
        self.assertEqual(self.sql('SELECT company_id,role FROM user_company_roles WHERE user_id=%s AND active',(uid,)),[(cid,'директор')])
        project=self.api(director,'POST','/projects',{'name':'First onboarding project'},company=cid)
        employee=self.api(director,'POST','/users',{'name':'Accountant','email':'onboarding-accountant@local.test','password':'test-password','role':'бухгалтер'},company=cid)
        self.assertEqual(employee['companyId'],cid)
        own=self.api(director,'GET','/projects',company=cid)
        self.assertEqual([row['id'] for row in own],[project['id']])
        self.api(director,'GET','/users',company=2,expected=403)

    def test_platform_master_invite_requires_company_object_and_registration_uses_it(self):
        self.sql("UPDATE companies SET platform_account_id=1 WHERE id=2")
        self.sql("""DO $$ BEGIN
            IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                           WHERE table_name='invite_codes' AND column_name='link_issue_count') THEN
                ALTER TABLE invite_codes ADD COLUMN link_issue_count smallint NOT NULL DEFAULT 1;
            END IF;
        END $$""")
        self.sql('CREATE TABLE IF NOT EXISTS supplier_team_invites (invite_id INTEGER PRIMARY KEY)')
        uid=self.sql("INSERT INTO users(name,email,password,role,active) VALUES('Platform invite','platform-invite-object@local.test','unused','system_owner',TRUE) RETURNING id")[0][0]
        operator={'id':uid,'role':'system_owner','name':'Platform invite','email':'platform-invite-object@local.test'}
        other=self.sql("INSERT INTO projects(company_id,name) VALUES(2,'Other company object') RETURNING id")[0][0]
        foreign=self.sql("INSERT INTO projects(company_id,name) VALUES(3,'Foreign company object') RETURNING id")[0][0]
        own_id=self.fixture['projectId']
        listed=self.api(operator,'GET','/system/companies/2/projects')
        self.assertIn(own_id,[row['id'] for row in listed])
        self.assertIn(other,[row['id'] for row in listed])
        self.assertNotIn(foreign,[row['id'] for row in listed])
        self.api(self.fixture['users']['director'],'GET','/system/companies/2/projects',expected=403)
        missing=self.api(operator,'POST','/system/client-users/invite',{
            'role':'мастер','companyId':2,'name':'Иван Мастеров','email':'master-missing@company.test'},expected=400)
        self.assertIn('Назначьте хотя бы один объект', missing['detail'])
        self.assertEqual(self.sql("SELECT COUNT(*) FROM users WHERE email='master-missing@company.test'"),[(0,)])
        foreign_invite=self.api(operator,'POST','/system/client-users/invite',{
            'role':'мастер','companyId':2,'name':'Иван Мастеров','projectIds':[foreign]},expected=403)
        self.assertIn('другой компании', foreign_invite['detail'])
        created=self.api(operator,'POST','/system/client-users/invite',{
            'role':'мастер','companyId':2,'name':'Иван Мастеров','email':'master-object@company.test','projectIds':[own_id]})
        self.assertEqual(created['assignedProjects'],[self.fixture['project']])
        info=self.client.get('/invite-codes/'+created['code']+'/info').json()
        self.assertTrue(info['valid'])
        self.assertEqual(info['companyName'],'SUPPLY CHAIN company 2')
        self.assertEqual(info['presetName'],'Иван Мастеров')
        self.assertNotEqual(info['companyName'], info['presetName'])
        body={'code':created['code'],'name':'Учебный мастер','email':'master-object@company.test','password':'test-password','consentAccepted':True,'consentVersion':'soglasie-v1-2026-11-30'}
        response=self.client.post('/register',json=body)
        self.assertEqual(response.status_code,200,response.text)
        master_id=self.sql('SELECT id,company_id,project_id FROM users WHERE email=%s',(body['email'],))[0]
        self.assertEqual(master_id[1:],(2,own_id))
        stored=self.sql('SELECT assigned_projects FROM user_company_roles WHERE user_id=%s AND company_id=2',(master_id[0],))[0][0]
        if isinstance(stored, str):
            stored=json.loads(stored)
        self.assertEqual(stored,[self.fixture['project']])
        visible=self.api({'id':master_id[0],'role':'мастер','name':'Учебный мастер','email':body['email']},'GET','/projects')
        self.assertEqual([row['id'] for row in visible],[own_id])
        old=self.sql("""INSERT INTO invite_codes(code,role,preset_name,preset_category,created_by,expires_at,company_id,platform_account_id,link_issue_count)
                        VALUES('OLDMASTEROBJECT1','мастер','Старый мастер','client_user','platform',NOW()+INTERVAL '7 day',2,1,1) RETURNING id""")[0][0]
        blocked=self.client.post('/register',json=dict(body,code='OLDMASTEROBJECT1',email='old-master@company.test'))
        self.assertEqual(blocked.status_code,400,blocked.text)
        self.assertIn('Попросите администратора назначить объект в приглашении', blocked.json()['detail'])
        self.assertEqual(self.sql("SELECT COUNT(*) FROM users WHERE email='old-master@company.test'"),[(0,)])
        reissued=self.api(operator,'POST',f'/system/companies/2/participant-invitations/{old}/reissue',{'expectedCount':1,'projectIds':[own_id]})
        self.assertEqual(reissued['issuedCount'],2)
        self.assertEqual(self.sql('SELECT COUNT(*) FROM invite_codes WHERE id=%s',(old,)),[(1,)])
        accepted=self.client.post('/register',json=dict(body,code=reissued['code'],email='reissued-master@company.test'))
        self.assertEqual(accepted.status_code,200,accepted.text)
        reissued_id=self.sql("SELECT id FROM users WHERE email='reissued-master@company.test'")[0][0]
        seen=self.api({'id':reissued_id,'role':'мастер','name':'Учебный мастер','email':'reissued-master@company.test'},'GET','/projects')
        self.assertEqual([row['id'] for row in seen],[own_id])

    def test_revocation_preserves_history_and_prevents_redemption(self):
        actor = self.fixture['users']['director']
        invite = self.api(actor,'POST','/invite-codes',{'role':'бухгалтер'})
        self.assertTrue(invite['created_by'])
        self.assertTrue(invite['expires_at'])
        for _ in range(2):
            self.api(actor,'DELETE',f"/invite-codes/{invite['id']}")
        self.assertEqual(self.sql('SELECT used FROM invite_codes WHERE id=%s',(invite['id'],)),[(True,)])
        self.assertEqual(self.sql("""SELECT count(*) FROM audit_log WHERE company_id=2 AND
                  action='invite_revoked' AND entity_id=%s AND user_id=%s""",
                  (invite['id'],actor['id'])), [(1,)])
        info = self.client.get('/invite-codes/'+invite['code']+'/info').json()
        self.assertFalse(info['valid'])
        self.assertIn('отозван',info['error'].lower())
        item = next(r for r in self.api(actor,'GET','/invite-codes') if r['id']==invite['id'])
        self.assertTrue(item['revoked'])
        body = {'code':invite['code'], 'name':'Employee', 'email':'revoked@example.test',
                'password':'test-password', 'consentAccepted':True, 'consentVersion':'soglasie-v1-2026-11-30'}
        self.assertEqual(self.client.post('/register', json=body).status_code,400)

    def test_crm_project_invite_opens_exact_customer_object_once(self):
        from urllib.parse import parse_qs,urlsplit
        for table in ("crm_leads","crm_lead_tasks","crm_lead_documents"):
            self.sql(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS company_id INT, ADD COLUMN IF NOT EXISTS project_id INT")
        director = self.fixture["users"]["director"]
        lead = self.api(director,"POST","/crm/leads",{"name":"Учебный заказчик","leadType":"Клиент"})
        path = f"/crm/leads/{lead['id']}"
        name = "Учебный объект из CRM"
        self.api(director,"POST",path+"/create-invite",dict(role="заказчик"),expected=400)
        project = self.api(director,"POST",path+"/create-project",dict(projectName=name))["project"]
        again = self.api(director,"POST",path+"/create-project",dict(projectName=name))
        self.assertTrue(again["alreadyExists"])
        self.assertEqual(again["project"]["id"],project["id"])
        self.sql("INSERT INTO projects(company_id,name) VALUES(3,%s)",(name,))
        def invite():
            result = self.api(director,"POST",path+"/create-invite",dict(role="заказчик"))
            code = parse_qs(urlsplit(result["link"]).query)["invite"][0]
            self.assertEqual(result["invite"]["code"],code)
            self.assertTrue(self.client.get(f"/invite-codes/{code}/info").json()["valid"])
            return result["invite"]
        active = invite()
        self.assertEqual(active["project_name"],name)
        self.assertEqual(active["assigned_projects"],[name])
        data = dict(code=active["code"],name="Учебный заказчик",email="crm-client@example.invalid",
                    password="training-invitation-only",consentAccepted=True,consentVersion="soglasie-v1-2026-11-30")
        response = self.client.post("/register",json=data)
        self.assertEqual(response.status_code,200,response.text)
        uid,company,pid = self.sql("SELECT id,company_id,project_id FROM users WHERE email=%s",(data["email"],))[0]
        self.assertEqual((company,pid),(2,project["id"]))
        customer = dict(id=uid,name=data["name"],email=data["email"],role="заказчик")
        self.assertEqual([(p["companyId"],p["id"]) for p in self.api(customer,"GET","/projects")],[(2,pid)])
        from fastapi.testclient import TestClient
        revoked = invite()
        self.api(director, "DELETE", f"/invite-codes/{revoked['id']}")

        # A new client has no session from registration or the inviter.
        retry = "retry-crm@example.invalid"
        cancelled = "cancel-crm@example.invalid"
        second = TestClient(self.main.app, base_url="https://testserver")
        self.addCleanup(second.close)
        for entry, email in ((active, retry), (revoked, cancelled)):
            info = second.get(f"/invite-codes/{entry['code']}/info")
            self.assertEqual(info.status_code, 200)
            self.assertFalse(info.json()["valid"])
            rejected = second.post("/register", json=dict(data, code=entry["code"], email=email))
            self.assertEqual(rejected.status_code, 400)
        self.assertEqual(self.sql("SELECT id FROM users WHERE email IN (%s,%s,%s)",
                                  (data["email"], retry, cancelled)), [(uid,)])

        # Check the real sign-in cookie across clients, without minting an API token.
        login = second.post("/login", json={key: data[key] for key in ("email", "password")})
        self.assertEqual(login.status_code, 200)
        restored = TestClient(self.main.app, base_url="https://testserver")
        self.addCleanup(restored.close)
        self.assertEqual(restored.get("/auth/session").status_code, 401)
        restored.cookies.update(second.cookies)
        session = restored.get("/auth/session")
        self.assertEqual(session.status_code, 200)
        self.assertEqual((session.json()["id"], session.json()["role"]), (uid, "заказчик"))
        projects = restored.get("/projects", headers={"X-Company-Id": "2", "X-Company-Mode": "company"})
        self.assertEqual(projects.status_code, 200)
        self.assertEqual([(p["companyId"], p["id"]) for p in projects.json()], [(2, pid)])
        for wrong in (dict(projectName=self.fixture["project"]), dict(projectId=self.fixture["projectId"]),
                      dict(assignedProjects=[name,self.fixture["project"]])):
            self.api(director,"POST",path+"/create-invite",dict(role="заказчик",**wrong),expected=409)
