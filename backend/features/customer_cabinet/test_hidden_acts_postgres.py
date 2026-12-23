import os
import unittest
from . import test_extra_works_postgres as support



def install_review(case):
    from importlib import import_module
    from unittest.mock import patch
    from ..company_context.test_december_boundaries_postgres import CompanyBoundaries
    CompanyBoundaries.ensure_act_table(case)
    if not case.sql("SELECT to_regclass('public.hidden_act_reviews')")[0][0]:
        migration = import_module("migrations.versions.0152_hidden_act_review")
        with patch.object(migration.op, 'execute', case.sql):
            migration.upgrade()
    for role in ('технадзор', 'главный_инженер', 'прораб'):
        if role not in case.fixture['users']:
            CompanyBoundaries.add_role(case, role)
            uid = case.fixture['users'][role]['id']
            case.sql("UPDATE users SET assigned_packages='[\"Основная\"]' WHERE id=%s", (uid,))
            case.sql("""UPDATE user_company_roles SET assigned_packages='["Основная"]'
                        WHERE user_id=%s AND company_id=2""", (uid,))


def review_step(case, act, role, decision='approve'):
    actor = case.fixture['users'][role]
    rows = case.api(actor, 'GET', '/hidden-works-acts')
    current = next(r['internalReview'] for r in rows if r['id'] == act)
    case.assertEqual(current['nextRole'], actor['role'])
    payload = {'decision': decision, 'version': current['version']}
    if decision == 'return':
        payload['reason'] = 'Сверить замер'
    return case.api(actor, 'POST', f'/hidden-works-acts/{act}/internal-review', payload)['internalReview']


def seed_act(case, company=2, status='Подтверждено'):
    f = case.fixture
    journal = case.sql("""INSERT INTO work_journal(company_id,project_id,project,status,description,
            quantity,unit,work_package,date) VALUES(%s,%s,%s,%s,'Hidden work',1,'м',%s,'2026-12-16')
            RETURNING id""", (company,f['projectId'] if company == 2 else None,
                              f['project'],status,f['workPackage']))[0][0]
    return case.sql("""INSERT INTO hidden_works_acts(company_id,project_name,work_journal_id,work_package,
            work_name,quantity,status,comments,total,signed_contractor)
            VALUES(%s,%s,%s,%s,'Hidden work',1,'Черновик','PRIVATE',99,'Contractor') RETURNING id""",
            (company,f['project'],journal,f['workPackage']))[0][0]


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL required')
class CustomerHiddenActTests(unittest.TestCase):
    api = support.CustomerExtraWorksTests.api
    sql = support.CustomerExtraWorksTests.sql

    @classmethod
    def setUpClass(cls):
        support.CustomerExtraWorksTests.setUpClass.__func__(cls)
        install_review(cls())

    def seed(self, company=2, status='Подтверждено'):
        act = seed_act(self, company, status)
        if company == 2 and status == 'Подтверждено':
            review_step(self, act, 'технадзор')
        return act

    def rows(self):
        return self.api(self.customer,'GET','/hidden-works-acts/customer-visible')

    def test_manual_draft_never_silently_changes_the_journal_volume(self):
        f = self.fixture
        for quantity, expected in ((0.000125, 422), (0.00001, 422), (0.0001, 200), (1.2345, 200)):
            with self.subTest(quantity=quantity):
                journal = self.sql("""INSERT INTO work_journal(company_id,project_id,project,status,description,
                        quantity,unit,work_package,date) VALUES(2,%s,%s,'Подтверждено','Крепёж',%s,'т',%s,'2026-12-17')
                        RETURNING id""", (f['projectId'], f['project'], quantity, f['workPackage']))[0][0]
                self.api(f['users']['director'], 'POST', '/hidden-works-acts',
                         dict(projectId=f['projectId'], workJournalId=journal), expected=expected)
                stored = self.sql('SELECT quantity::float8 FROM hidden_works_acts WHERE work_journal_id=%s', (journal,))
                self.assertEqual(stored, [(quantity,)] if expected == 200 else [])

    def test_room_is_specific_to_reviewed_journal_and_changes_require_new_release(self):
        first, second = seed_act(self), seed_act(self)
        def set_room(act, name):
            self.sql("""UPDATE work_journal j SET room_name=%s FROM hidden_works_acts h
                        WHERE h.id=%s AND j.id=h.work_journal_id AND h.company_id=j.company_id""",
                     (name, act))
        set_room(first, 'Зал 101')
        set_room(second, 'Зал 102')
        acts = self.api(self.fixture['users']['технадзор'], 'GET', '/hidden-works-acts')
        self.assertEqual({r['id']: r['internalReview']['roomName'] for r in acts if r['id'] in (first, second)},
                         {first: 'Зал 101', second: 'Зал 102'})
        review_step(self, first, 'технадзор')
        rows = {r['id']: r for r in self.rows()}
        self.assertNotIn(second, rows)
        self.assertEqual(rows[first]['roomName'], 'Зал 101')
        before = {'revision': rows[first]['revision']}
        set_room(first, 'Зал 103')
        self.assertNotIn(first, {r['id'] for r in self.rows()})
        review_step(self, first, 'технадзор')
        self.assertEqual(next(r for r in self.rows() if r['id'] == first)['roomName'], 'Зал 103')
        self.api(self.customer, 'POST', f'/hidden-works-acts/{first}/customer-confirm', before, expected=409)

    def test_month_end_review_does_not_release_or_sign_the_next_room(self):
        first, second = seed_act(self), seed_act(self)
        for act, date, room in ((first, '2026-11-30', 'Зал 101'), (second, '2026-12-01', 'Зал 102')):
            self.sql("""UPDATE work_journal j SET date=%s, room_name=%s
                        FROM hidden_works_acts h WHERE h.id=%s AND j.id=h.work_journal_id
                        AND h.company_id=j.company_id""", (date, room, act))
        review_step(self, first, 'технадзор')
        published = {row['id']: row for row in self.rows()}
        self.assertNotIn(second, published)
        check = {'revision': published[first]['revision']}
        self.api(self.customer, 'POST', f'/hidden-works-acts/{first}/customer-confirm', check)
        review_step(self, second, 'технадзор')
        for _ in range(2):
            rooms = {row['id']: row['roomName'] for row in self.rows() if row['id'] in (first, second)}
            self.assertEqual(rooms, {first: 'Зал 101', second: 'Зал 102'})
        self.assertEqual(self.sql(
            """SELECT h.id, j.date::date::text, COALESCE(h.signed_customer,'')
               FROM hidden_works_acts h JOIN work_journal j
               ON j.id=h.work_journal_id AND j.company_id=h.company_id
               WHERE h.id IN (%s,%s) ORDER BY h.id""", (first, second)),
            [(first, '2026-11-30', self.customer['name']), (second, '2026-12-01', '')])

    def test_published_act_confirmation_is_narrow_and_replay_safe(self):
        row_id=self.seed(); row=next(r for r in self.rows() if r['id']==row_id)
        self.assertEqual(row['projectId'],self.fixture['projectId'])
        self.assertNotIn('total',row); self.assertNotIn('comments',row)
        body={'revision':row['revision']}
        self.api(self.customer,'POST',f'/hidden-works-acts/{row_id}/customer-confirm',dict(body,signedContractor='Forgery'),expected=422)
        for _ in range(2):
            self.api(self.customer,'POST',f'/hidden-works-acts/{row_id}/customer-confirm',body)
        self.assertEqual(self.sql('SELECT signed_customer,signed_contractor,total,comments FROM hidden_works_acts WHERE id=%s',(row_id,)),[(self.customer['name'],'Contractor',99,'PRIVATE')])
        self.assertEqual(self.sql("SELECT COUNT(*) FROM audit_log WHERE entity_type='hidden_works_act' AND action='customer_confirm' AND entity_id=%s",(row_id,)),[(1,)])

    def test_foreign_unconfirmed_and_stale_acts_are_not_confirmable(self):
        foreign=self.seed(3); pending=self.seed(status='На проверке'); own=self.seed()
        rows=self.rows(); self.assertNotIn(foreign,[r['id'] for r in rows]);self.assertNotIn(pending,[r['id'] for r in rows])
        body={'revision':next(r['revision'] for r in rows if r['id']==own)}
        for row_id in (foreign,pending):
            self.api(self.customer,'POST',f'/hidden-works-acts/{row_id}/customer-confirm',body,expected=404)
        self.sql("UPDATE hidden_works_acts SET quantity=2 WHERE id=%s",(own,))
        self.api(self.customer,'POST',f'/hidden-works-acts/{own}/customer-confirm',body,expected=404)
        review_step(self, own, 'технадзор')
        self.api(self.customer,'POST',f'/hidden-works-acts/{own}/customer-confirm',body,expected=409)
        self.api(self.fixture['users']['director'],'POST',f'/hidden-works-acts/{own}/customer-confirm',body,expected=403)
        self.api(self.customer,'GET','/hidden-works-acts',expected=403)
        self.api(self.customer,'PUT',f'/hidden-works-acts/{own}',{},expected=403)

    def test_internal_routes_also_reject_foreign_company_acts(self):
        foreign=self.seed(3); director=self.fixture['users']['director']
        rows=self.api(director,'GET','/hidden-works-acts')
        self.assertNotIn(foreign,[r['id'] for r in rows])
        for method,path,body in [('PUT',f'/hidden-works-acts/{foreign}',{}),
             ('POST',f'/hidden-works-acts/{foreign}/pay',{}),
             ('DELETE',f'/hidden-works-acts/{foreign}',None),
             ('POST',f'/hidden-works-acts/{foreign}/ai-prefill',{})]:
            self.api(director,method,path,body,expected=404)

    def test_last_signature_derives_status_when_no_manual_status_and_replay_is_safe(self):
        row_id=self.seed()
        self.sql("UPDATE hidden_works_acts SET status='',signed_supervisor='Supervisor',signed_subcontractor='Worker' WHERE id=%s",(row_id,))
        body={'revision':next(r['revision'] for r in self.rows() if r['id']==row_id)}
        for _ in range(2):
            self.api(self.customer,'POST',f'/hidden-works-acts/{row_id}/customer-confirm',body)
        self.assertEqual(self.sql('SELECT status FROM hidden_works_acts WHERE id=%s',(row_id,)),[('Подписан',)])
        self.api(self.fixture['users']['director'],'PUT',f'/hidden-works-acts/{row_id}',{'signedCustomer':'Forgery'},expected=409)

    def test_ai_does_not_apply_text_after_a_concurrent_act_edit(self):
        from unittest.mock import patch
        row_id=self.seed()
        self.sql("UPDATE hidden_works_acts SET conclusion='Keep' WHERE id=%s",(row_id,))
        def generate(**kwargs):
            self.sql('UPDATE hidden_works_acts SET quantity=2 WHERE id=%s',(row_id,))
            return '{"conclusion":"Stale","projectDocs":"Stale","normatives":""}'
        with patch.object(self.main,'generate_yandex_text',side_effect=generate):
            self.api(self.fixture['users']['director'],'POST',f'/hidden-works-acts/{row_id}/ai-prefill',{},expected=409)
        self.assertEqual(self.sql('SELECT conclusion,quantity FROM hidden_works_acts WHERE id=%s',(row_id,)),[('Keep',2)])

    def test_audit_failure_rolls_back_customer_signature(self):
        import psycopg2
        row_id=self.seed();body={'revision':next(r['revision'] for r in self.rows() if r['id']==row_id)}
        self.sql("""CREATE FUNCTION test_reject_customer_audit() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN IF NEW.action='customer_confirm' THEN RAISE EXCEPTION 'audit failure'; END IF;
            RETURN NEW; END; $$;
            CREATE TRIGGER test_reject_customer_audit BEFORE INSERT ON audit_log
            FOR EACH ROW EXECUTE FUNCTION test_reject_customer_audit();""")
        try:
            with self.assertRaises(psycopg2.Error):
                self.api(self.customer,'POST',f'/hidden-works-acts/{row_id}/customer-confirm',body)
            self.assertFalse(self.sql('SELECT signed_customer FROM hidden_works_acts WHERE id=%s',(row_id,))[0][0])
        finally:
            self.sql('DROP TRIGGER test_reject_customer_audit ON audit_log; DROP FUNCTION test_reject_customer_audit()')
