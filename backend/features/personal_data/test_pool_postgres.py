"""HTTP and script regressions using only the guarded empty supply-chain database."""
import base64
import io
import os
import unittest
from contextlib import redirect_stdout
from importlib import import_module
from unittest.mock import MagicMock, patch

from backend.features.supplier_access import test_postgres_chain as chain
from backend.features.personal_data.crypto import is_encrypted
from scripts import encrypt_personal_data as migrate


class MigrationGuards(unittest.TestCase):
    def test_requires_company_before_connecting(self):
        with patch.object(migrate, 'load_keyring', return_value=({}, 'fixture')), \
             patch.object(migrate, '_run') as run, redirect_stdout(io.StringIO()):
            for args in ([], ['--company-id', '-1'], ['--dry-run']):
                self.assertEqual(migrate.main(args), 2)
            run.assert_not_called()

    def test_scope_applies_to_reads_and_writes(self):
        cur = MagicMock(rowcount=1)
        cur.fetchall.side_effect = [[dict(id=1, passport_number='432187')], [dict(id=2, inn='123456789012')]]
        with patch.dict(os.environ, {'PD_ENCRYPTION_KEY': base64.urlsafe_b64encode(os.urandom(32)).decode(),
                                     'PD_ENCRYPTION_KEY_ID': 'fixture', 'PD_ENCRYPTION_KEYS': ''}):
            migrate.encrypt_existing(cur, company_id=7, dry_run=False)
        self.assertEqual(cur.execute.call_count, 4)
        for call in cur.execute.call_args_list:
            sql, args = call.args
            self.assertEqual(args[-1], 7)
            if 'public.staff' in sql:
                self.assertIn('t.company_id=%s AND t.company_scope_verified IS TRUE', sql)
            else:
                self.assertIn('u.company_id=%s', sql)
                self.assertIn('r.company_id IS DISTINCT FROM %s', sql)
            if sql.startswith('SELECT'):
                self.assertIn('FOR UPDATE OF t', sql)


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'isolated PostgreSQL')
class PersonalPoolPostgres(unittest.TestCase):
    sql = chain.PostgresSupplyChainTests.sql
    api = chain.PostgresSupplyChainTests.api

    @classmethod
    def setUpClass(cls):
        chain.PostgresSupplyChainTests.setUpClass.__func__(cls)
        from backend import db
        cls.db = db
        db.close_pool()
        env = patch.dict(os.environ, {
            'DB_POOL_MIN': '1', 'DB_POOL_MAX': '1', 'DB_POOL_TIMEOUT': '0.12',
            'PD_ENCRYPTION_KEY': base64.urlsafe_b64encode(os.urandom(32)).decode(),
            'PD_ENCRYPTION_KEY_ID': 'fixture', 'PD_ENCRYPTION_KEYS': '',
        })
        env.start()
        cls.addClassCleanup(env.stop)
        cls.addClassCleanup(db.close_pool)
        self = cls()
        self.sql('ALTER TABLE staff ADD COLUMN IF NOT EXISTS company_scope_verified BOOLEAN NOT NULL DEFAULT FALSE')
        links = import_module('migrations.versions.0006_user_company_staff_links')
        for sql in (links._ADD_STAFF_LINK, links._ADD_INDEXES, links._ADD_FOREIGN_KEY):
            self.sql(sql)

    def idle(self):
        from psycopg2.extensions import TRANSACTION_STATUS_IDLE
        pool = self.db._get_pool()
        self.assertEqual(pool.maxconn, 1)
        self.assertFalse(pool._used)
        self.assertEqual(pool._pool[0].get_transaction_status(), TRANSACTION_STATUS_IDLE)
        conn = self.db.get_db()
        try:
            self.assertTrue(conn.autocommit)
        finally:
            conn.close()

    def request(self, path, actor='director', status=200, body=None):
        result = self.api(actor, 'GET' if body is None else 'POST', path, body, expected=status,
                          **{'X-Company-Id': '3' if actor == 'stranger' else '2', 'X-Company-Mode': 'company'})
        self.idle()
        return result

    def test_access(self):
        uid = self.fixture['users']['foreman']['id']
        sid = self.sql("""INSERT INTO staff(company_id,company_scope_verified,name,passport_number)
                          VALUES (2,TRUE,'Fixture','342678') RETURNING id""")[0][0]
        path = f'/master-profile/{uid}'
        body = dict(userId=uid, fullName='Fixture', passport='4510 342678', inn='123456789012',
                    bankAccount='40802810000000001234')
        saved = self.request('/master-profile', body=body)
        for data in (saved, self.request(path), self.request('/master-profiles')):
            for key in ('passport', 'inn', 'bankAccount'):
                self.assertNotIn(body[key], str(data))
        self.assertNotIn('342678', str(self.request('/staff')))
        for url, field, expected in [(f'/staff/{sid}', 'passportNumber', '342678'), (path, 'inn', body['inn'])]:
            self.request(url + '/reveal', status=400)
            query = url + '/reveal?reason=fixture&purpose=contract'
            self.request(query, actor='stranger', status=404 if field == 'passportNumber' else 403)
            self.assertEqual(self.request(query)[field], expected)
        self.assertEqual(self.sql("""SELECT entity_type FROM audit_log WHERE company_id=2 AND action='pd_contract'
                                     ORDER BY entity_type"""), [('master_profile',), ('staff',)])

    def test_migration(self):
        users = self.fixture['users']
        own, other, shared = [users[key]['id'] for key in ('director', 'stranger', 'accountant')]
        self.sql("""INSERT INTO user_company_roles(user_id,company_id,role,active)
                    VALUES (%s,3,'бухгалтер',TRUE)""", (shared,))
        for uid in (own, other, shared):
            self.sql("""INSERT INTO master_profiles(user_id,full_name,passport,inn,bank_account)
                        VALUES (%s,'Fixture','4510 432187','123456789012','40802810000000001234')""", (uid,))
        ids = [self.sql("""INSERT INTO staff(company_id,company_scope_verified,name,passport_number)
                           VALUES (%s,%s,'Fixture','432187') RETURNING id""", pair)[0][0]
               for pair in ((2, True), (3, True), (2, False))]

        def snapshot():
            staff = self.sql('SELECT passport_number FROM staff WHERE id=ANY(%s) ORDER BY id', (ids,))
            profiles = [self.sql('SELECT passport,inn,bank_account FROM master_profiles WHERE user_id=%s',
                                 (uid,))[0] for uid in (own, other, shared)]
            return staff[0] + profiles[0], staff[1:] + profiles[1:]

        def run(*args, code=0):
            with redirect_stdout(io.StringIO()) as out:
                self.assertEqual(migrate.main(list(args)), code)
            self.assertNotIn('432187', out.getvalue())
            self.idle()
            return out.getvalue()

        original, untouched = snapshot()
        args = ('--company-id', '2')
        run(code=2)
        run('--company-id', '0', code=2)
        run(*args, '--dry-run')
        self.assertEqual(snapshot(), (original, untouched))
        self.sql("""ALTER TABLE master_profiles ADD CONSTRAINT fail_test
                    CHECK (user_id <> %s OR inn='123456789012')""", (own,))
        try:
            run(*args, code=1)
            self.assertEqual(snapshot(), (original, untouched))
        finally:
            self.sql('ALTER TABLE master_profiles DROP CONSTRAINT fail_test')
        run(*args)
        encrypted, remaining = snapshot()
        self.assertTrue(all(is_encrypted(value) for value in encrypted))
        self.assertEqual(remaining, untouched)
        self.assertIn('public.staff: 0', run(*args))
        self.assertEqual(snapshot(), (encrypted, untouched))
        self.assertNotIn('432187', str(self.request('/staff')))
        for url, field in [(f'/staff/{ids[0]}', 'passportNumber'), (f'/master-profile/{own}', 'passport')]:
            self.assertIn('432187', self.request(url + '/reveal?reason=fixture')[field])
