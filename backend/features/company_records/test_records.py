import importlib
import os
import unittest
from types import SimpleNamespace
from uuid import uuid4

import psycopg2
from psycopg2.extensions import parse_dsn
from fastapi import FastAPI, HTTPException

from ..customer_cabinet.record_scope import RecordScope
from .routes import normalize, owner, register_company_records

DSN = os.environ.get('COMPANY_CONTEXT_TEST_DATABASE_URL', '')
ACTIVE = os.environ.get('COMPANY_CONTEXT_RUN_POSTGRES_INTEGRATION') == '1'


class GuardTests(unittest.TestCase):
    def test_requires_one_selected_membership(self):
        for actors, cid, mode in [([], 1, 'company'), ([{'companyId': 2}], 1, 'company'),
                                  ([{'companyId': 1}], 1, 'all_companies'),
                                  ([{'companyId': 1}]*2, 1, 'company')]:
            with self.assertRaises(HTTPException):
                owner(SimpleNamespace(headers={'x-company-id': str(cid), 'x-company-mode': mode}), actors, {'id': 1})

    def test_invalid_values_and_impersonation_fail_before_writing(self):
        for role, body in [('прораб', dict(kind='bonus')), ('мастер', dict(kind='geo', userId=9)),
                           ('директор', dict(kind='extras', month='2026-12', items=[dict(id=5, name='X', amount=-1)])),
                           ('бухгалтер', dict(kind='weather')), ('мастер', dict(kind='geo', imported=True,
                            sourceId=1, lat=91, lng=0, time='12:00', date='2026-12-12'))]:
            with self.assertRaises(HTTPException):
                normalize(None, None, {'role': role}, 1, 7, body)


@unittest.skipUnless(DSN and ACTIVE, 'requires dedicated company context database')
class CompanyRecordsPostgres(unittest.TestCase):
    def setUp(self):
        self.assertRegex(parse_dsn(DSN)['dbname'], r'^stroyka_company_context_test(?:_[a-z0-9_]+)?$')
        schema = 'records_' + uuid4().hex
        db = psycopg2.connect(DSN)
        db.autocommit = True
        self.addCleanup(db.close)
        with db.cursor() as cur:
            cur.execute('CREATE SCHEMA ' + schema)
            self.addCleanup(lambda: db.cursor().execute('DROP SCHEMA ' + schema + ' CASCADE'))
            cur.execute('SET search_path TO ' + schema)
            cur.execute('CREATE TABLE staff(id INT,company_id INT,company_scope_verified BOOLEAN);'
                        'INSERT INTO staff VALUES(1,1,true),(2,2,true),(3,1,false);'
                        'CREATE TABLE projects(id INT,company_id INT,name TEXT);'
                        "INSERT INTO projects VALUES(11,1,'Школа'),(12,1,'Лицей'),(21,2,'Школа')")
            migration = importlib.import_module('migrations.versions.0174_company_records')
            cur.execute(migration.SCHEMA_SQL)
            cur.execute(migration.SCHEMA_SQL)
        scope = RecordScope(lambda: psycopg2.connect(DSN, options='-c search_path='+schema),
                            lambda *args, **kw: {}, lambda user, ctx: [user],
                            lambda u: ['Школа'] if u['role'] in ('мастер','прораб') else None)
        app = FastAPI()
        register_company_records(app, scope, lambda: None)
        self.api = {next(iter(r.methods)): r.endpoint for r in app.routes if r.path.endswith('company-records')}

    def call(self, body=None, role='директор', cid=1, uid=7):
        req = SimpleNamespace(headers={'x-company-id': str(cid), 'x-company-mode': 'company'})
        user = {'id': uid, 'name': 'Тест', 'role': role, 'companyId': cid}
        return self.api['GET'](req, user) if body is None else self.api['POST'](body, req, user)

    def test_salary_revision_concurrent_writers_and_import(self):
        for kind in ('bonus', 'deduct', 'extras'):
            row = dict(kind=kind, month='2026-12', staffId=1, value=55, items=[dict(id=9,name='Форма',amount=25)])
            initial = self.call(row, 'бухгалтер')
            self.assertEqual(initial, self.call(dict(row, imported=True)))
            update = dict(row, revision=1, value=60, items=[])
            self.assertEqual(self.call(update)['revision'], 2)
            for stale in (update, dict(row, imported=True)):
                with self.assertRaises(HTTPException) as exc:
                    self.call(stale)
                self.assertEqual(exc.exception.status_code, 409)
        self.assertEqual(len(self.call()), 3)
        self.assertEqual(self.call(role='прораб'), [])
        self.assertEqual(self.call(cid=2), [])
        for sid in (2, 3):
            with self.assertRaises(HTTPException):
                self.call(dict(kind='bonus', staffId=sid, value=1, month='2026-12'))

    def test_weather_exact_parent_and_duplicate_names(self):
        row = dict(kind='weather', projectName='Школа', date='2026-12-22', temperature=-5,
                   windSpeed=3, condition='Снег', imported=True)
        self.assertEqual(self.call(row), self.call(row))
        self.call(row, cid=2)
        self.assertEqual(self.call(role='прораб')[0]['projectId'], 11)
        self.assertEqual(self.call(cid=2)[0]['projectId'], 21)
        for change in [dict(projectId=21), dict(companyId=2), dict(temperature=12),
                       dict(projectName='Лицей',projectId=12), dict(date='2026-02-30')]:
            with self.assertRaises(HTTPException):
                self.call(dict(row, **change), 'прораб')

    def test_location_owner_and_visible_projects_only(self):
        row = dict(kind='geo', projectId=11, sourceId=9, lat=45.1, lng=41.1)
        self.assertEqual(self.call(row,'мастер'), self.call(row,'мастер'))
        self.call(dict(row, imported=True, projectId=None, sourceId=8,
                       time='10:00', date='2026-02-01'), 'мастер')
        self.assertEqual(len(self.call()), 2)
        self.assertEqual(len(self.call(role='прораб')), 1)
        self.assertEqual(self.call(role='мастер',uid=8), [])
        self.assertEqual(self.call(role='бухгалтер'), [])
        self.assertEqual(self.call(cid=2), [])
        with self.assertRaises(HTTPException):
            self.call(dict(row, projectId=12), 'мастер')
