"""Exact user/staff selections through real contract and assignment HTTP APIs."""
import importlib
import json
import os
import unittest
from uuid import uuid4

from ..work_acceptance import test_integration_postgres as support


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL opt-in')
class TypedContractorSelectionPostgresTests(unittest.TestCase):
    sql = support.WorkAcceptanceIntegrationPostgresTests.sql
    api = support.WorkAcceptanceIntegrationPostgresTests.api
    request = support.WorkAcceptanceIntegrationPostgresTests.request

    @classmethod
    def setUpClass(cls):
        support.WorkAcceptanceIntegrationPostgresTests.setUpClass.__func__(cls)
        from .manual_schema import SCHEMA_SQL
        from .linked_assignment import SCHEMA_SQL as LINKED_SCHEMA_SQL
        before = cls.sql(cls,'SELECT to_jsonb(c) FROM brigade_contracts c ORDER BY id')
        cls.sql(cls, SCHEMA_SQL)
        cls.sql(cls, LINKED_SCHEMA_SQL)
        if cls.sql(cls,'SELECT to_jsonb(c) FROM brigade_contracts c ORDER BY id') != before:
            raise AssertionError('Manual origin migration modified historical contracts')
        if cls.sql(cls,'SELECT COUNT(*) FROM manual_brigade_contract_origins') != [(0,)]:
            raise AssertionError('Manual origin migration backfilled historical identities')
        migration=importlib.import_module('migrations.versions.0006_user_company_staff_links')
        cls.sql(cls,'ALTER TABLE staff ADD COLUMN IF NOT EXISTS company_scope_verified BOOLEAN NOT NULL DEFAULT FALSE')
        for statement in (migration._ADD_STAFF_LINK,migration._ADD_INDEXES,migration._ADD_FOREIGN_KEY):
            cls.sql(cls,statement)

    def setUp(self):
        self.f=self.fixture
        self.tag=uuid4().hex[:12]
        # One actual user has the exact same numeric ID/name/email as a staff
        # record whose persisted account link points to another actual user.
        self.collision=self.sql("""INSERT INTO users(name,email,role,active,company_id)
            VALUES(%s,%s,'мастер',TRUE,2) RETURNING id""",('Typed '+self.tag,self.tag+'@local.invalid'))[0][0]
        self.sql("""INSERT INTO user_company_roles(user_id,company_id,role,active,assigned_projects,assigned_packages)
            VALUES(%s,2,'мастер',TRUE,'[]','[]')""",(self.collision,))
        self.target=self.sql("""INSERT INTO users(name,email,role,active,company_id)
            VALUES(%s,%s,'мастер',TRUE,2) RETURNING id""",('Typed '+self.tag,'target-'+self.tag+'@local.invalid'))[0][0]
        self.sql("""INSERT INTO staff(id,company_id,name,email_work,status,company_scope_verified)
            VALUES(%s,2,%s,%s,'Активен',TRUE)""",(self.collision,'Typed '+self.tag,self.tag+'@local.invalid'))
        self.sql("""INSERT INTO user_company_roles(user_id,company_id,staff_id,role,active,assigned_projects,assigned_packages)
            VALUES(%s,2,%s,'мастер',TRUE,'[]','[]')""",(self.target,self.collision))
        for actor,uid in (('typed_collision',self.collision),('typed_target',self.target)):
            self.f['users'][actor]={'id':uid,'name':'Typed '+self.tag,'role':'мастер','companyId':2,'company_id':2}
        self.name='Typed '+self.tag
        self.contract={'projectId':self.f['projectId'],'projectName':self.f['project'],
            'brigadeName':self.name,'workPackage':self.f['workPackage'],'contractorType':'Мастер'}

    def state(self):
        return [(table,self.sql('SELECT to_jsonb(t) FROM '+table+' t ORDER BY id')) for table in
            ('brigade_contracts','brigade_contract_items','users','user_company_roles','estimates','estimate_versions')]

    def test_same_number_selects_different_exact_user_and_staff_accounts(self):
        for kind,owner in (('staff',self.target),('user',self.collision)):
            selected=self.api('director','POST','/brigade-contracts',{**self.contract,
                'contractorId':self.collision,'contractorRef':{'type':kind,'id':self.collision}})
            self.assertEqual(selected['contractorId'],owner)
            self.assertEqual(self.sql('SELECT contractor_id FROM brigade_contracts WHERE id=%s',(selected['id'],)),[(owner,)])
            self.api('director','POST','/brigade-contract-items',{'contractId':selected['id'],
                'name':'Typed contract work','unit':'м','quantity':5,'priceBrigade':60,'priceSmeta':100})
            visible=self.api('typed_target' if kind=='staff' else 'typed_collision','GET','/brigade-contracts')
            self.assertIn(selected['id'],[row['id'] for row in visible])
            foreign=self.api('typed_collision' if kind=='staff' else 'typed_target','GET','/brigade-contracts')
            self.assertNotIn(selected['id'],[row['id'] for row in foreign])

    def test_revoked_user_membership_does_not_fall_back_to_users_company_id(self):
        self.sql('UPDATE user_company_roles SET active=FALSE WHERE user_id=%s AND company_id=2',(self.collision,))
        before=self.state()
        self.api('director','POST','/brigade-contracts',{**self.contract,
            'contractorRef':{'type':'user','id':self.collision}},expected=409)
        self.assertEqual(before,self.state())

    def test_fired_staff_and_foreign_staff_cannot_use_name_email_or_numeric_collision(self):
        for change,restore,args in (
            ("UPDATE staff SET status='Уволен' WHERE id=%s","UPDATE staff SET status='Активен' WHERE id=%s",(self.collision,)),
            ('UPDATE user_company_roles SET active=FALSE WHERE user_id=%s',
             'UPDATE user_company_roles SET active=TRUE WHERE user_id=%s',(self.target,)),
        ):
            with self.subTest(change=change):
                self.sql(change,args)
                before=self.state()
                try:
                    self.api('director','POST','/brigade-contracts',{**self.contract,
                        'contractorRef':{'type':'staff','id':self.collision}},expected=409)
                    self.assertEqual(before,self.state())
                finally:self.sql(restore,args)
        foreign=self.sql("INSERT INTO staff(company_id,name,status,company_scope_verified) VALUES(3,%s,'Активен',TRUE) RETURNING id",(self.name,))[0][0]
        self.api('director','POST','/brigade-contracts',{**self.contract,
            'contractorRef':{'type':'staff','id':foreign}},expected=409)

    def test_invalid_explicit_reference_does_not_downgrade_to_legacy_matching(self):
        before=self.state()
        for reference in (None,{'type':'unknown','id':self.collision},{'type':'user','id':True}):
            with self.subTest(reference=reference):
                self.api('director','POST','/brigade-contracts',{**self.contract,
                    'contractorId':self.collision,'contractorRef':reference},expected=400)
        self.api('director','POST','/brigade-contracts',{**self.contract,'contractorId':self.target,
            'contractorRef':{'type':'staff','id':self.collision}},expected=400)
        self.assertEqual(before,self.state())

    def test_staff_without_login_is_not_saved_until_one_company_name_matches(self):
        from .selection import NO_CABINET_ACCESS
        estimate = self.f['estimateId']
        key = 'unlinked-staff-' + self.tag
        staff_name = 'Без входа ' + self.tag
        staff_id = self.sql("""INSERT INTO staff(company_id,name,status,company_scope_verified)
            VALUES(2,%s,'Активен',TRUE) RETURNING id""", (staff_name,))[0][0]
        self.sql('UPDATE estimates SET sections_json=%s WHERE id=%s', (json.dumps([{'name':'Typed section','items':[
            {'name':'Unlinked work','type':'work','unit':'м','quantity':5,'priceWork':100,'estimateItemKey':key}]}]), estimate))
        payload = {'assignee': {'contractorId': staff_id, 'contractorRef': {'type':'staff','id':staff_id},
            'brigadeName': staff_name}, 'priceMode': 'coefficient', 'coefficient': 0.6,
            'items': [{'sectionIndex': 0, 'itemIndex': 0, 'estimateItemKey': key}]}
        before = self.state()
        denied = self.request('POST', f'/estimates/{estimate}/work-assignment', payload, actor='director')
        self.assertEqual(denied.status_code, 400, denied.text)
        self.assertEqual(denied.json()['detail'], NO_CABINET_ACCESS)
        self.assertEqual(before, self.state())
        user_id = self.sql("""INSERT INTO users(name,email,role,active,company_id)
            VALUES(%s,%s,'мастер',TRUE,2) RETURNING id""", (staff_name, 'unlinked-'+self.tag+'@local.invalid'))[0][0]
        self.sql("""INSERT INTO user_company_roles(user_id,company_id,role,active,assigned_projects,assigned_packages)
            VALUES(%s,2,'мастер',TRUE,'[]','[]')""", (user_id,))
        self.sql("""INSERT INTO users(name,email,role,active,company_id)
            VALUES(%s,%s,'мастер',TRUE,3)""", (staff_name, 'foreign-staff-'+self.tag+'@local.invalid'))
        assigned = self.api('director', 'POST', f'/estimates/{estimate}/work-assignment', payload)
        self.assertEqual(assigned['contractorId'], user_id)
        self.f['users']['unlinked'] = {'id': user_id, 'name': staff_name, 'role': 'мастер', 'companyId': 2, 'company_id': 2}
        visible = self.api('unlinked', 'GET', f"/brigade-contract-items/{assigned['contractId']}")
        self.assertEqual([row['name'] for row in visible], ['Unlinked work'])

    def test_estimate_assignment_uses_the_same_typed_staff_link_and_preserves_failed_attempts(self):
        estimate=self.f['estimateId']
        key='typed-work-'+self.tag
        self.sql('UPDATE estimates SET sections_json=%s WHERE id=%s',(json.dumps([{'name':'Typed section','items':[
            {'name':'Typed work','type':'work','unit':'м','quantity':5,'priceWork':100,'estimateItemKey':key}]}]),estimate))
        payload={'assignee':{'contractorId':self.collision,'contractorRef':{'type':'staff','id':self.collision},
            'brigadeName':self.name},'priceMode':'coefficient','coefficient':0.6,
            'items':[{'sectionIndex':0,'itemIndex':0,'estimateItemKey':key}]}
        initial=self.state()
        self.api('director','POST',f'/estimates/{estimate}/work-assignment',
            {**payload,'contractorRef':{'type':'user','id':self.collision}},expected=400)
        self.api('director','POST',f'/estimates/{estimate}/work-assignment',
            {**payload,'assignee':{**payload['assignee'],'contractorId':0}},expected=400)
        self.assertEqual(initial,self.state())
        self.sql('UPDATE user_company_roles SET active=FALSE WHERE user_id=%s',(self.target,))
        before=self.state()
        self.api('director','POST',f'/estimates/{estimate}/work-assignment',payload,expected=409)
        self.assertEqual(before,self.state())
        self.sql('UPDATE user_company_roles SET active=TRUE WHERE user_id=%s',(self.target,))
        assigned=self.api('director','POST',f'/estimates/{estimate}/work-assignment',payload)
        self.assertEqual(assigned['contractorId'],self.target)
        self.assertEqual(self.api('typed_collision','GET',f"/brigade-contract-items/{assigned['contractId']}"),[])
        items=self.api('typed_target','GET',f"/brigade-contract-items/{assigned['contractId']}")
        self.assertEqual([row['name'] for row in items],['Typed work'])

    def test_selected_staff_membership_is_pinned_until_the_command_transaction_ends(self):
        from concurrent.futures import ThreadPoolExecutor
        import psycopg2
        from .selection import resolve_selected_user
        conn=self.main.get_db()
        conn.autocommit=False
        try:
            with conn.cursor() as cur:
                self.assertEqual(resolve_selected_user(cur,2,{'type':'staff','id':self.collision}),self.target)
            def revoke():
                other=self.main.get_db()
                other.autocommit=False
                try:
                    with other.cursor() as cur:
                        cur.execute("SET LOCAL lock_timeout='100ms'")
                        cur.execute('UPDATE user_company_roles SET active=FALSE WHERE company_id=2 AND user_id=%s',(self.target,))
                    other.commit()
                finally:other.close()
            with ThreadPoolExecutor(max_workers=1) as pool:
                future=pool.submit(revoke)
                with self.assertRaises(psycopg2.errors.LockNotAvailable):future.result(timeout=3)
        finally:
            conn.rollback();conn.close()
        self.sql('UPDATE user_company_roles SET active=FALSE WHERE company_id=2 AND user_id=%s',(self.target,))
        self.api('director','POST','/brigade-contracts',{**self.contract,
            'contractorRef':{'type':'staff','id':self.collision}},expected=409)

    def test_issued_naryad_is_visible_to_each_executor_and_the_director_queue(self):
        """Invite-style accounts, staff cards matched by email, and a different package."""
        from urllib.parse import quote
        estimate = self.f['estimateId']
        roles = ('бригадир', 'субподрядчик', 'мастер')
        work_names = ['Выданная работа ' + role + ' ' + self.tag for role in roles]
        self.sql('UPDATE estimates SET work_package=%s, sections_json=%s WHERE id=%s', (
            'Основная', json.dumps([{'name': 'Импорт', 'items': [
                {'name': name, 'type': 'work', 'unit': 'м', 'quantity': 4, 'priceWork': 100}
                for name in work_names
            ]}]), estimate))
        foreign_email = 'foreign-' + self.tag + '@qa.test'
        foreign_name = 'Чужая компания ' + self.tag
        foreign_user = self.sql('''INSERT INTO users(name,email,password,role,active,company_id)
            VALUES(%s,%s,'x','бригадир',TRUE,3) RETURNING id''', (foreign_name, foreign_email))[0][0]
        self.sql('''INSERT INTO user_company_roles(user_id,company_id,role,active,is_default,
            assigned_projects,assigned_packages)
            VALUES(%s,3,'бригадир',TRUE,TRUE,%s::jsonb,%s::jsonb)''',
            (foreign_user, json.dumps([self.f['project']]), json.dumps(['Основная'])))
        foreign_staff = self.sql('''INSERT INTO staff(company_id,name,email_work,status,company_scope_verified)
            VALUES(2,%s,%s,'Активен',TRUE) RETURNING id''', ('Карточка без входа ' + self.tag, foreign_email))[0][0]
        denied = self.request('POST', f'/estimates/{estimate}/work-assignment', {
            'assignee': {'contractorId': foreign_staff, 'contractorRef': {'type': 'staff', 'id': foreign_staff},
                'brigadeName': 'Карточка без входа ' + self.tag},
            'priceMode': 'coefficient', 'coefficient': 0.6,
            'items': [{'sectionIndex': 0, 'itemIndex': 0, 'estimateItemKey': f'{estimate}:0:0'}],
        }, actor='director')
        self.assertEqual(denied.status_code, 400, denied.text)
        self.f['users']['foreign_executor'] = {
            'id': foreign_user, 'name': foreign_name, 'role': 'бригадир', 'companyId': 3, 'company_id': 3,
        }
        journal_ids = []
        for index, role in enumerate(roles):
            email = role + '-' + self.tag + '@qa.test'
            account_name = 'Аккаунт ' + role + ' ' + self.tag
            card_name = 'Карточка ' + role + ' ' + self.tag
            user_id = self.sql('''INSERT INTO users(name,email,password,role,active,company_id,project_name,
                assigned_projects,assigned_packages)
                VALUES(%s,%s,'x',%s,TRUE,2,%s,%s::jsonb,%s::jsonb) RETURNING id''',
                (account_name, email, role, self.f['project'],
                 json.dumps([self.f['project']], ensure_ascii=False), json.dumps(['Отделка'])))[0][0]
            self.sql('''INSERT INTO user_company_roles(user_id,company_id,role,active,is_default,
                assigned_projects,assigned_packages)
                VALUES(%s,2,%s,TRUE,TRUE,%s::jsonb,%s::jsonb)''',
                (user_id, role, json.dumps([self.f['project']], ensure_ascii=False), json.dumps(['Отделка'])))
            staff_id = self.sql('''INSERT INTO staff(company_id,name,email_work,status,company_scope_verified,role)
                VALUES(2,%s,%s,'Активен',TRUE,%s) RETURNING id''', (card_name, email, role))[0][0]
            assigned = self.api('director', 'POST', f'/estimates/{estimate}/work-assignment', {
                'assignee': {'contractorId': staff_id, 'contractorRef': {'type': 'staff', 'id': staff_id},
                    'brigadeName': card_name, 'contractorType': role},
                'priceMode': 'coefficient', 'coefficient': 0.6,
                'items': [{'sectionIndex': 0, 'itemIndex': index, 'estimateItemKey': f'{estimate}:0:{index}'}],
            })
            self.assertEqual(assigned['contractorId'], user_id)
            self.assertEqual(assigned['workPackage'], 'Основная')
            self.assertEqual(self.sql('''SELECT staff_id FROM user_company_roles
                WHERE company_id=2 AND user_id=%s AND role=%s''', (user_id, role)), [(staff_id,)])
            self.sql('''UPDATE user_company_roles SET assigned_packages=%s::jsonb
                WHERE company_id=2 AND user_id=%s''', (json.dumps(['Отделка']), user_id))
            self.sql('UPDATE users SET assigned_packages=%s::jsonb WHERE id=%s', (json.dumps(['Отделка']), user_id))
            actor = 'issued_' + role
            self.f['users'][actor] = {
                'id': user_id, 'name': account_name, 'role': role, 'companyId': 2, 'company_id': 2,
            }
            visible = self.api(actor, 'GET', '/brigade-contract-items-all')
            own = [row for row in visible if row['name'] == work_names[index]]
            self.assertEqual(len(own), 1, visible)
            self.assertEqual(own[0]['workPackage'], 'Основная')
            other_names = [name for name in work_names if name != work_names[index]]
            self.assertFalse(any(row['name'] in other_names for row in visible))
            sections = [
                section for estimate_row in self.api(actor, 'GET', '/estimates?summary=false')
                for section in estimate_row.get('sections') or []
            ]
            self.assertIn(work_names[index], [item.get('name') for section in sections for item in section.get('items') or []])
            submitted = self.api(actor, 'POST', '/work-journal', {
                'masterId': user_id, 'masterName': account_name, 'project': self.f['project'],
                'workPackage': 'Основная', 'description': work_names[index], 'unit': 'м', 'quantity': 1,
                'date': '2026-10-11', 'contractItemId': own[0]['id'], 'materialsUsed': [],
                'materialAccountingVersion': 2, 'requestId': str(uuid4()),
            })
            self.assertEqual(submitted.get('status') or self.sql(
                'SELECT status FROM work_journal WHERE id=%s', (submitted['id'],))[0][0], 'На проверке')
            journal_ids.append(submitted['id'])
            self.assertEqual(self.api('foreign_executor', 'GET', f"/brigade-contract-items/{assigned['contractId']}"), [])
        queue = self.api('director', 'GET', '/work-journal?status=' + quote('На проверке'))
        self.assertTrue(set(journal_ids).issubset({row['id'] for row in queue}))
        foreign_queue = self.api('stranger', 'GET', '/work-journal?status=' + quote('На проверке'))
        self.assertFalse(set(journal_ids) & {row['id'] for row in foreign_queue})
        foreign_items = self.api('foreign_executor', 'GET', '/brigade-contract-items-all')
        self.assertFalse(any(self.tag in str(row.get('name') or '') for row in foreign_items))
