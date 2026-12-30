"""Employee account edits through authenticated HTTP and isolated PostgreSQL."""
import os
import importlib
import unittest

from backend.features.customer_cabinet import test_extra_works_postgres as support


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL required')
class StaffAccessPostgresTests(unittest.TestCase):
    api = support.CustomerExtraWorksTests.api
    sql = support.CustomerExtraWorksTests.sql

    @classmethod
    def setUpClass(cls):
        support.CustomerExtraWorksTests.setUpClass.__func__(cls)
        conn = cls.main.get_db()
        try:
            with conn, conn.cursor() as cur:
                cur.execute('ALTER TABLE staff ADD COLUMN IF NOT EXISTS company_scope_verified BOOLEAN NOT NULL DEFAULT FALSE')
                links = importlib.import_module('migrations.versions.0006_user_company_staff_links')
                for sql in (links._ADD_STAFF_LINK, links._ADD_INDEXES, links._ADD_FOREIGN_KEY):
                    cur.execute(sql)
        finally:
            conn.close()

    def seed_staff(self):
        email = self._testMethodName + '@staff.test'
        body = {'name': 'Employee regression', 'email': email,
                'password': 'Original-password-2026', 'systemRole': 'бухгалтер'}
        result = self.api(self.fixture['users']['director'], 'POST', '/staff', body)
        uid = self.sql('SELECT id FROM users WHERE email=%s', (email,))[0][0]
        return result['id'], uid, body

    def test_onboarding_reuses_prepared_card_and_rolls_back_duplicate(self):
        actor = self.fixture['users']['director']
        email = 'prepared-card@staff.test'
        prepared = {'name': 'Prepared employee', 'emailPersonal': email.upper()}
        sid = self.api(actor, 'POST', '/staff', prepared)['id']
        access = dict(prepared, email=email, emailWork=email, systemRole='прораб',
                      assignedProjects=[self.fixture['project']], password='Fixture-access-2026')
        self.api(actor, 'POST', '/staff', access, expected=409)
        self.assertEqual(self.sql('SELECT id FROM users WHERE email=%s', (email,)), [])
        self.api(actor, 'PUT', f'/staff/{sid}', access)
        self.assertEqual(self.sql(
            'SELECT id FROM staff WHERE company_id=2 AND lower(email_personal)=%s',
            (email,)), [(sid,)])
        self.assertEqual(self.sql(
            '''SELECT staff_id, assigned_projects FROM user_company_roles
                WHERE company_id=2 AND active AND user_id=(SELECT id FROM users WHERE email=%s)''',
            (email,)), [(sid, [self.fixture['project']])])

    def test_linked_employee_email_change_keeps_identity_and_original_password(self):
        sid, uid, body = self.seed_staff()
        new_email = 'changed-' + body['email']
        self.api(self.fixture['users']['director'], 'PUT', f'/staff/{sid}',
                 dict(body, email=new_email, password=''))
        self.assertEqual(self.sql('SELECT email FROM users WHERE id=%s', (uid,)), [(new_email,)])
        self.assertEqual(self.sql('SELECT user_id FROM user_company_roles WHERE company_id=2 AND staff_id=%s AND active', (sid,)), [(uid,)])
        login = self.client.post('/login', json={'email': new_email, 'password': body['password']})
        self.assertEqual(login.status_code, 200, login.text)
        self.assertEqual(self.client.post('/login', json={'email': body['email'], 'password': body['password']}).status_code, 401)

    def test_linked_employee_password_and_role_reach_login(self):
        sid, uid, body = self.seed_staff()
        password = 'Replacement-password-2026'
        self.api(self.fixture['users']['director'], 'PUT', f'/staff/{sid}',
                 dict(body, password=password, systemRole='сметчик'))
        login = self.client.post('/login', json={'email': body['email'], 'password': password})
        self.assertEqual(login.status_code, 200, login.text)
        self.assertEqual(self.sql('SELECT role FROM users WHERE id=%s', (uid,)), [('сметчик',)])
        self.assertEqual(self.sql('SELECT role FROM user_company_roles WHERE user_id=%s AND company_id=2 AND active', (uid,)), [('сметчик',)])
        self.assertEqual(self.client.post('/login', json={'email': body['email'], 'password': body['password']}).status_code, 401)

    def test_shared_employee_password_change_is_rejected_without_partial_staff_write(self):
        sid, uid, body = self.seed_staff()
        self.sql("INSERT INTO user_company_roles(user_id,company_id,role,active) VALUES(%s,3,'бухгалтер',TRUE)", (uid,))
        original = self.sql('SELECT email,password,role FROM users WHERE id=%s', (uid,))
        self.api(self.fixture['users']['director'], 'PUT', f'/staff/{sid}',
                 dict(body, name='Must roll back', password='Forbidden-password', systemRole='сметчик'), expected=409)
        self.assertEqual(self.sql('SELECT email,password,role FROM users WHERE id=%s', (uid,)), original)
        self.assertEqual(self.sql('SELECT name FROM staff WHERE id=%s', (sid,)), [(body['name'],)])
        self.assertEqual(self.sql('SELECT company_id,role FROM user_company_roles WHERE user_id=%s AND active ORDER BY company_id', (uid,)), [(2, 'бухгалтер'), (3, 'бухгалтер')])

    def test_occupied_email_cannot_rebind_staff_or_change_other_user(self):
        sid, uid, body = self.seed_staff()
        other = self.fixture['users']['stranger']['id']
        original = self.sql('SELECT email,password,role FROM users WHERE id=%s', (other,))
        self.api(self.fixture['users']['director'], 'PUT', f'/staff/{sid}',
                 dict(body, email=original[0][0], password='Forbidden-password'), expected=409)
        self.assertEqual(self.sql('SELECT email,password,role FROM users WHERE id=%s', (other,)), original)
        self.assertEqual(self.sql('SELECT user_id FROM user_company_roles WHERE company_id=2 AND staff_id=%s AND active', (sid,)), [(uid,)])

    def _staff_row(self, sid):
        return next(row for row in self.api(self.fixture['users']['director'], 'GET', '/staff') if row['id'] == sid)

    def test_staff_and_user_assignment_changes_stay_aligned_on_both_sides(self):
        actor = self.fixture['users']['director']
        garden = 'Сад двусторонней сверки'
        self.sql("INSERT INTO projects(name,company_id,status,budget,archived) VALUES(%s,2,'В работе',1,FALSE)", (garden,))
        email = 'sync-assign@staff.test'
        body = {
            'name': 'Мастер сверки', 'email': email, 'password': 'Original-password-2026',
            'systemRole': 'прораб', 'project': self.fixture['project'],
            'assignedProjects': [self.fixture['project']],
        }
        sid = self.api(actor, 'POST', '/staff', body)['id']
        uid = self.sql('SELECT id FROM users WHERE email=%s', (email,))[0][0]
        self.api(actor, 'PUT', f'/staff/{sid}', dict(body, password='', assignedProjects=[self.fixture['project'], garden], project=self.fixture['project']))
        row = self._staff_row(sid)
        self.assertEqual(sorted(row['accessAssignedProjects']), sorted([self.fixture['project'], garden]))
        self.assertEqual(row['project'], self.fixture['project'])
        self.api(actor, 'PUT', f'/staff/{sid}/assignments', {
            'assignedProjects': [garden], 'systemRole': 'прораб',
        })
        row = self._staff_row(sid)
        self.assertEqual(row['accessAssignedProjects'], [garden])
        self.assertEqual(row['project'], garden)
        self.assertIn(self.fixture['project'], row['assignedProjectHistory'])
        membership_projects = self.sql(
            'SELECT assigned_projects FROM user_company_roles WHERE user_id=%s AND company_id=2 AND active',
            (uid,),
        )[0][0]
        self.assertEqual(membership_projects, [garden])
        self.api(actor, 'PUT', f'/users/{uid}/assigned-projects', {
            'assignedProjects': [garden, self.fixture['project']],
        })
        row = self._staff_row(sid)
        self.assertEqual(sorted(row['accessAssignedProjects']), sorted([garden, self.fixture['project']]))
        self.assertEqual(row['project'], garden)
        self.api(actor, 'PUT', f'/staff/{sid}/assignments', {
            'assignedProjects': [garden, self.fixture['project']], 'systemRole': 'прораб',
        })
        self.assertEqual(self.sql(
            'SELECT assigned_projects FROM user_company_roles WHERE user_id=%s AND company_id=2 AND active',
            (uid,),
        )[0][0], [garden, self.fixture['project']])
        history = self.sql('SELECT assigned_project_history FROM staff WHERE id=%s', (sid,))[0][0]
        self.assertEqual(history.count(self.fixture['project']), 1)

    def test_role_change_updates_staff_card_and_keeps_other_company_role(self):
        actor = self.fixture['users']['director']
        email = 'sync-role@staff.test'
        body = {
            'name': 'Роль сверки', 'email': email, 'password': 'Original-password-2026',
            'systemRole': 'прораб', 'project': self.fixture['project'],
            'assignedProjects': [self.fixture['project']],
        }
        sid = self.api(actor, 'POST', '/staff', body)['id']
        uid = self.sql('SELECT id FROM users WHERE email=%s', (email,))[0][0]
        self.sql("INSERT INTO user_company_roles(user_id,company_id,role,active) VALUES(%s,3,'прораб',TRUE)", (uid,))
        self.api(actor, 'PUT', f'/staff/{sid}', dict(body, password='', systemRole='сметчик'))
        self.assertEqual(self._staff_row(sid)['accessRole'], 'сметчик')
        self.assertEqual(self.sql(
            'SELECT role FROM user_company_roles WHERE user_id=%s AND company_id=2 AND active', (uid,)
        ), [('сметчик',)])
        self.assertEqual(self.sql(
            'SELECT role FROM user_company_roles WHERE user_id=%s AND company_id=3 AND active', (uid,)
        ), [('прораб',)])
        self.api(actor, 'PUT', f'/users/{uid}', {
            'name': body['name'], 'email': email, 'role': 'бухгалтер', 'password': '',
            'assignedProjects': [self.fixture['project']],
        })
        self.assertEqual(self._staff_row(sid)['accessRole'], 'бухгалтер')
        self.api(actor, 'PUT', f'/staff/{sid}/assignments', {
            'assignedProjects': [self.fixture['project']], 'systemRole': 'прораб',
        })
        self.assertEqual(self._staff_row(sid)['accessRole'], 'прораб')
        login = self.client.post('/login', json={'email': email, 'password': body['password']})
        self.assertEqual(login.status_code, 200, login.text)
        self.assertEqual(self.sql(
            'SELECT role FROM user_company_roles WHERE user_id=%s AND company_id=3 AND active', (uid,)
        ), [('прораб',)])

    def test_assignment_writes_reject_foreign_company_objects_and_staff(self):
        actor = self.fixture['users']['director']
        email = 'sync-scope@staff.test'
        body = {
            'name': 'Изоляция сверки', 'email': email, 'password': 'Original-password-2026',
            'systemRole': 'прораб', 'project': self.fixture['project'],
            'assignedProjects': [self.fixture['project']],
        }
        sid = self.api(actor, 'POST', '/staff', body)['id']
        foreign = 'Чужой объект сверки'
        self.sql("INSERT INTO projects(name,company_id,status,budget,archived) VALUES(%s,3,'В работе',1,FALSE)", (foreign,))
        self.api(actor, 'PUT', f'/staff/{sid}/assignments', {'assignedProjects': [foreign]}, expected=404)
        self.api(actor, 'PUT', f'/staff/{sid}', dict(body, password='', assignedProjects=[foreign]), expected=404)
        self.api(self.fixture['users']['accountant'], 'PUT', f'/staff/{sid}/assignments', {
            'assignedProjects': [self.fixture['project']],
        }, expected=403)
        self.api(actor, 'PUT', '/staff/999999/assignments', {
            'assignedProjects': [self.fixture['project']],
        }, expected=404)
        self.assertEqual(self._staff_row(sid)['accessAssignedProjects'], [self.fixture['project']])

    def test_shared_role_change_requires_two_factor_without_rewriting_global_role(self):
        actor = self.fixture['users']['director']
        email = 'sync-2fa@staff.test'
        body = {
            'name': 'Общий доступ 2FA', 'email': email, 'password': 'Original-password-2026',
            'systemRole': 'прораб', 'project': self.fixture['project'],
            'assignedProjects': [self.fixture['project']],
        }
        sid = self.api(actor, 'POST', '/staff', body)['id']
        uid = self.sql('SELECT id FROM users WHERE email=%s', (email,))[0][0]
        self.sql("UPDATE users SET role='прораб', two_factor_required=FALSE WHERE id=%s", (uid,))
        self.sql("INSERT INTO user_company_roles(user_id,company_id,role,active) VALUES(%s,3,'прораб',TRUE)", (uid,))
        self.api(actor, 'PUT', f'/staff/{sid}/assignments', {
            'assignedProjects': [self.fixture['project']], 'systemRole': 'бухгалтер',
        })
        self.assertEqual(self.sql('SELECT role, two_factor_required FROM users WHERE id=%s', (uid,)), [('прораб', True)])
        self.assertEqual(self.sql(
            'SELECT role FROM user_company_roles WHERE user_id=%s AND company_id=2 AND active', (uid,)
        ), [('бухгалтер',)])
        self.assertEqual(self.sql(
            'SELECT role FROM user_company_roles WHERE user_id=%s AND company_id=3 AND active', (uid,)
        ), [('прораб',)])
        self.assertEqual(self._staff_row(sid)['accessRole'], 'бухгалтер')

    def test_unlinked_staff_transfer_keeps_a_single_primary_object(self):
        actor = self.fixture['users']['director']
        garden = 'Сад без входа'
        self.sql("INSERT INTO projects(name,company_id,status,budget,archived) VALUES(%s,2,'В работе',1,FALSE)", (garden,))
        sid = self.api(actor, 'POST', '/staff', {
            'name': 'Карточка без входа', 'project': self.fixture['project'],
        })['id']
        self.api(actor, 'PUT', f'/staff/{sid}/assignments', {
            'assignedProjects': [self.fixture['project'], garden],
        }, expected=400)
        self.api(actor, 'PUT', f'/staff/{sid}/assignments', {'assignedProjects': [garden]})
        row = self._staff_row(sid)
        self.assertEqual(row['project'], garden)
        self.assertIn(self.fixture['project'], row['assignedProjectHistory'])
        self.assertFalse(row.get('accessUserId'))

    def test_reordering_assignments_keeps_the_existing_primary_object(self):
        actor = self.fixture['users']['director']
        garden = 'Сад основного объекта'
        self.sql("INSERT INTO projects(name,company_id,status,budget,archived) VALUES(%s,2,'В работе',1,FALSE)", (garden,))
        email = 'sync-primary@staff.test'
        body = {
            'name': 'Основной объект', 'email': email, 'password': 'Original-password-2026',
            'systemRole': 'прораб', 'project': self.fixture['project'],
            'assignedProjects': [self.fixture['project']],
        }
        sid = self.api(actor, 'POST', '/staff', body)['id']
        uid = self.sql('SELECT id FROM users WHERE email=%s', (email,))[0][0]
        result = self.api(actor, 'PUT', f'/staff/{sid}/assignments', {
            'assignedProjects': [garden, self.fixture['project']], 'systemRole': 'прораб',
        })
        row = self._staff_row(sid)
        self.assertEqual(result['project'], self.fixture['project'])
        self.assertEqual(row['project'], self.fixture['project'])
        self.assertEqual(
            self.sql('SELECT project_name, project_id FROM users WHERE id=%s', (uid,)),
            [(self.fixture['project'], self.fixture['projectId'])],
        )
        self.assertEqual(sorted(row['accessAssignedProjects']), sorted([garden, self.fixture['project']]))
        garden_id = self.sql('SELECT id FROM projects WHERE company_id=2 AND name=%s', (garden,))[0][0]
        removed = self.api(actor, 'PUT', f'/staff/{sid}/assignments', {
            'assignedProjects': [garden], 'systemRole': 'прораб',
        })
        self.assertEqual(removed['project'], garden)
        self.assertEqual(self._staff_row(sid)['project'], garden)
        self.assertEqual(
            self.sql('SELECT project_name, project_id FROM users WHERE id=%s', (uid,)),
            [(garden, garden_id)],
        )
        self.assertEqual(self._staff_row(sid)['assignedProjectHistory'].count(self.fixture['project']), 1)
        repeated = self.api(actor, 'PUT', f'/staff/{sid}/assignments', {
            'assignedProjects': [garden], 'systemRole': 'прораб',
        })
        self.assertEqual(repeated['project'], garden)
        self.assertEqual(self._staff_row(sid)['project'], garden)
        self.assertEqual(
            self.sql('SELECT project_name, project_id FROM users WHERE id=%s', (uid,)),
            [(garden, garden_id)],
        )
        history = self.sql('SELECT assigned_project_history FROM staff WHERE id=%s', (sid,))[0][0]
        self.assertEqual(history.count(self.fixture['project']), 1)
        self.assertEqual(self._staff_row(sid)['accessAssignedProjects'], [garden])

    def test_unassigning_last_object_keeps_employee_in_staff_without_project_access(self):
        actor = self.fixture['users']['director']
        project = self.fixture['project']
        project_id = self.fixture['projectId']
        cases = (
            ('прораб', []),
            ('мастер', ['Отделка']),
            ('кладовщик', []),
        )
        for role, packages in cases:
            with self.subTest(role=role):
                email = role + '-last-object@staff.test'
                body = {
                    'name': 'Сотрудник ' + role, 'email': email, 'password': 'Original-password-2026',
                    'systemRole': role, 'project': project,
                    'assignedProjects': [project], 'assignedPackages': packages,
                }
                sid = self.api(actor, 'POST', '/staff', body)['id']
                uid = self.sql('SELECT id FROM users WHERE email=%s', (email,))[0][0]
                before = self.api({'id': uid, 'email': email, 'role': role, 'name': body['name']}, 'GET', '/projects')
                self.assertIn(project_id, [row['id'] for row in before])
                result = self.api(actor, 'PUT', f'/staff/{sid}/assignments', {
                    'assignedProjects': [], 'assignedPackages': packages, 'systemRole': role,
                })
                self.assertEqual(result['assignedProjects'], [])
                self.assertEqual(result['project'], '')
                row = self._staff_row(sid)
                self.assertEqual(row['status'], 'Активен')
                self.assertEqual(row.get('accessAssignedProjects') or [], [])
                self.assertEqual(row.get('project') or '', '')
                self.assertEqual(self.sql(
                    'SELECT assigned_projects FROM user_company_roles WHERE user_id=%s AND company_id=2 AND active',
                    (uid,),
                )[0][0], [])
                self.assertEqual(self.sql(
                    'SELECT assigned_projects, project_name, project_id FROM users WHERE id=%s',
                    (uid,),
                )[0], ([], '', None))
                after = self.api({'id': uid, 'email': email, 'role': role, 'name': body['name']}, 'GET', '/projects')
                visible_ids = [item['id'] for item in after]
                if role == 'кладовщик':
                    # Empty assignments grant company-wide object visibility.
                    self.assertIn(project_id, visible_ids)
                else:
                    self.assertNotIn(project_id, visible_ids)
                self.api(actor, 'PUT', f'/users/{uid}/assigned-projects', {
                    'assignedProjects': [], 'assignedPackages': packages,
                })
                self.assertEqual(self._staff_row(sid).get('accessAssignedProjects') or [], [])
                self.api(actor, 'PUT', f'/staff/{sid}', dict(body, password='', phone='555', project='', assignedProjects=[]))
                self.assertEqual(self._staff_row(sid).get('phone'), '555')
                self.assertEqual(self._staff_row(sid).get('accessAssignedProjects') or [], [])

    def test_new_storekeeper_login_still_requires_an_object(self):
        actor = self.fixture['users']['director']
        sid = self.api(actor, 'POST', '/staff', {'name': 'Кладовщик без входа'})['id']
        self.api(actor, 'PUT', f'/staff/{sid}', {
            'name': 'Кладовщик без входа', 'email': 'store-no-object@staff.test',
            'password': 'Original-password-2026', 'systemRole': 'кладовщик',
            'project': '', 'assignedProjects': [],
        }, expected=400)
        self.assertEqual(self.sql('SELECT id FROM users WHERE email=%s', ('store-no-object@staff.test',)), [])

    def test_shared_default_membership_unassign_clears_legacy_project_access(self):
        actor = self.fixture['users']['director']
        email = 'shared-unassign@staff.test'
        body = {
            'name': 'Общий прораб', 'email': email, 'password': 'Original-password-2026',
            'systemRole': 'прораб', 'project': self.fixture['project'],
            'assignedProjects': [self.fixture['project']],
        }
        sid = self.api(actor, 'POST', '/staff', body)['id']
        uid = self.sql('SELECT id FROM users WHERE email=%s', (email,))[0][0]
        self.sql("INSERT INTO user_company_roles(user_id,company_id,role,active) VALUES(%s,3,'прораб',TRUE)", (uid,))
        self.api(actor, 'PUT', f'/staff/{sid}/assignments', {
            'assignedProjects': [], 'systemRole': 'прораб',
        })
        self.assertEqual(self.sql(
            'SELECT assigned_projects, project_name, project_id FROM users WHERE id=%s', (uid,)
        )[0], ([], '', None))
        after = self.api({'id': uid, 'email': email, 'role': 'прораб', 'name': body['name']}, 'GET', '/projects')
        self.assertNotIn(self.fixture['projectId'], [row['id'] for row in after])
        self.assertEqual(self._staff_row(sid)['status'], 'Активен')

    def test_dismiss_and_restore_keep_history_and_revoke_company_access(self):
        actor = self.fixture['users']['director']
        email = 'lifecycle-restore@staff.test'
        body = {
            'name': 'Мастер жизненного цикла', 'email': email, 'password': 'Original-password-2026',
            'systemRole': 'прораб', 'project': self.fixture['project'],
            'assignedProjects': [self.fixture['project']],
        }
        sid = self.api(actor, 'POST', '/staff', body)['id']
        uid = self.sql('SELECT id FROM users WHERE email=%s', (email,))[0][0]
        self.sql("INSERT INTO timesheet(staff_id, day) VALUES(%s,'2026-12-01')", (sid,))
        preview = self.api(actor, 'GET', f'/staff/{sid}/lifecycle')
        self.assertEqual(preview['companyId'], 2)
        self.assertIn(self.fixture['project'], preview['assignedProjects'])
        self.assertEqual(preview['accessRole'], 'прораб')
        login = self.client.post('/login', json={'email': email, 'password': body['password']})
        self.assertEqual(login.status_code, 200, login.text)
        token = login.json().get('token') or login.json().get('authToken')
        self.api(actor, 'POST', f'/staff/{sid}/disable-login')
        row = self._staff_row(sid)
        self.assertEqual(row['status'], 'Активен')
        self.assertFalse(row.get('accessActive'))
        self.assertEqual(self.client.get('/staff', headers={'Authorization': 'Bearer ' + token, 'X-Company-Id': '2', 'X-Company-Mode': 'company'}).status_code, 403)
        self.api(actor, 'PUT', f'/users/{uid}', {
            'name': body['name'], 'email': email, 'role': 'прораб', 'password': '',
            'assignedProjects': [self.fixture['project']], 'active': True,
        })
        dismissed = self.api(actor, 'DELETE', f'/staff/{sid}')
        self.assertEqual(dismissed['status'], 'Уволен')
        fired = self._staff_row(sid)
        self.assertEqual(fired['status'], 'Уволен')
        self.assertTrue(fired.get('firedDate'))
        self.assertEqual(self.sql('SELECT staff_id FROM timesheet WHERE staff_id=%s AND day=%s', (sid, '2026-12-01')), [(sid,)])
        self.api(actor, 'PUT', f'/users/{uid}', {
            'name': body['name'], 'email': email, 'role': 'прораб', 'password': '',
            'assignedProjects': [self.fixture['project']], 'active': True,
        }, expected=409)
        restored = self.api(actor, 'POST', f'/staff/{sid}/restore')
        self.assertEqual(restored['status'], 'Активен')
        self.assertEqual(restored['accessRole'], 'прораб')
        self.assertEqual(restored['assignedProjects'], [self.fixture['project']])
        row = self._staff_row(sid)
        self.assertEqual(row['status'], 'Активен')
        self.assertEqual(row['accessAssignedProjects'], [self.fixture['project']])
        self.assertEqual(self.sql('SELECT COUNT(*) FROM staff WHERE company_id=2 AND id=%s', (sid,)), [(1,)])
        self.api(self.fixture['users']['accountant'], 'POST', f'/staff/{sid}/restore', expected=403)
        self.api(actor, 'POST', '/staff/999999/restore', expected=404)
