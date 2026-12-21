"""Exercise private drafts in memory and in a dedicated PostgreSQL test schema."""
import base64
from concurrent.futures import ThreadPoolExecutor
from importlib import import_module
import io
import os
import re
import unittest
from unittest.mock import patch
from uuid import uuid4

import psycopg2
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from PIL import Image
from PIL.PngImagePlugin import PngInfo

from .drafts import _picture, _validate, register_marketing

ROOT = '/system/marketing/drafts'
CONTENT = dict(name='Первый', title='Бетон', description='Доставка', button='Запросить условия',
               conditions='До 10%', advertiser='Демо', theme='pine', topic='partner', photo='', logo='')
OWNER = dict(id=8, companyId=11, role='system_owner')
DB = os.getenv('COMPANY_CONTEXT_TEST_DATABASE_URL')


def png():
    raw = io.BytesIO()
    meta = PngInfo()
    meta.add_text('private', 'internal-only')
    Image.new('RGB', (270, 32), 'red').save(raw, format='PNG', pnginfo=meta)
    return 'data:image/png;base64,' + base64.b64encode(raw.getvalue()).decode()


def client(actor, get_db, audit):
    app = FastAPI()

    def roles(*allowed):
        def current():
            if actor['role'] not in allowed:
                raise HTTPException(403)
            return actor
        return current

    register_marketing(app, {'get_db': get_db, 'require_roles': roles},
                       ('system_owner', 'platform_admin'), audit)
    return TestClient(app)


class GuardTests(unittest.TestCase):
    def test_disabled_or_insufficient_role_and_unrelated_context_do_not_open_db(self):
        def no_db():
            self.fail('Unexpected connection')

        actor = dict(OWNER)
        with client(actor, no_db, None) as api, patch.dict(os.environ, MARKETING_EDITOR_ENABLED='0'):
            self.assertEqual(api.get(ROOT).status_code, 404)
            os.environ['MARKETING_EDITOR_ENABLED'] = '1'
            self.assertEqual(api.get(ROOT, headers={'X-Company-Id': '22'}).status_code, 403)
            for role in ['platform_support', 'billing_admin', 'директор', 'поставщик']:
                actor['role'] = role
                url = ROOT + '/' + str(uuid4())
                self.assertEqual(api.get(ROOT).status_code, 403)
                self.assertEqual(api.get(url).status_code, 403)
                self.assertEqual(api.put(url, json={}).status_code, 403)
            actor['role'] = 'platform_admin'
            for body in (dict(version=False, content=CONTENT), dict(companyId=12, version=0, content=CONTENT)):
                self.assertEqual(api.put(url, json=body).status_code, 422)

    def test_validation(self):
        for change in (dict(topic='bad'), dict(title='x' * 61), dict(theme='url()'), dict(name=' '),
                       dict(companyId=6), dict(redirect='https://example.org'), dict(title='\x00')):
            with self.assertRaises(HTTPException):
                _validate({**CONTENT, **change})
        self.assertEqual(_validate(CONTENT), CONTENT)

    def test_picture_reencoded_private_metadata_removed(self):
        logo = _picture(png(), True)
        raw = base64.b64decode(logo.split(',')[1])
        self.assertNotIn(b'internal-only', raw)
        self.assertEqual(Image.open(io.BytesIO(raw)).width, 240)
        for bad in [png().replace('png', 'jpeg'), 'data:image/svg+xml;base64,AAAA',
                    'data:image/png;base64,///=', 'https://example.org/logo', None, 'A'*140001]:
            with self.assertRaises(HTTPException):
                _picture(bad, True)


@unittest.skipUnless(os.getenv('COMPANY_CONTEXT_RUN_POSTGRES_INTEGRATION') == '1' and DB,
                     'dedicated PostgreSQL required')
class DraftStoreTests(unittest.TestCase):
    def setUp(self):
        name = psycopg2.extensions.parse_dsn(DB)['dbname']
        if not re.fullmatch(r'stroyka_company_context_test(?:_[a-z0-9_]+)?', name):
            self.fail('A disposable database is required')
        self.schema = 'drafts_' + uuid4().hex
        db = psycopg2.connect(DB)
        db.autocommit = True
        self.addCleanup(db.close)
        with db.cursor() as cur:
            cur.execute('SELECT current_database()')
            self.assertEqual(cur.fetchone()[0], name)
            cur.execute('CREATE SCHEMA ' + self.schema)
            self.addCleanup(self.cleanup_schema, db)
            cur.execute('SET search_path TO ' + self.schema)
            migration = import_module('migrations.versions.0165_marketing_drafts')
            for _ in range(2):
                cur.execute(migration.SCHEMA_SQL)
            cur.execute('CREATE TABLE history (version integer)')
        self.actor = dict(OWNER)
        self.api = client(self.actor, self.connection, self.audit)
        self.addCleanup(self.api.close)
        flag = patch.dict(os.environ, MARKETING_EDITOR_ENABLED='1')
        flag.start()
        self.addCleanup(flag.stop)
        self.url = ROOT + '/' + str(uuid4())

    def cleanup_schema(self, db):
        with db.cursor() as cur:
            cur.execute('DROP SCHEMA ' + self.schema + ' CASCADE')

    def connection(self):
        db = psycopg2.connect(DB, options='-c search_path=' + self.schema)
        db.autocommit = True
        return db

    def audit(self, cur, user, action, entity_type, **values):
        if getattr(self, 'fail_audit', False):
            raise RuntimeError('audit failed')
        self.assertEqual(values['company_id'], self.actor['companyId'])
        cur.execute('INSERT INTO history VALUES(%s)', (values['details']['version'],))

    def put(self, version, **changes):
        return self.api.put(self.url, json=dict(version=version, content={**CONTENT, **changes}))

    def test_company_author_history_and_replay(self):
        first = self.put(0, photo=png()).json()
        item=self.api.get(ROOT).json()['items'][0]
        self.assertTrue(item['hasPhoto'])
        self.assertFalse(item['hasLogo'])
        self.assertNotIn('base64',str(item))
        self.assertEqual(first['version'], 1)
        self.assertEqual(self.put(1, name='Второй').json()['version'], 2)
        self.assertEqual(self.put(2, name='Второй').json()['version'], 2)
        self.assertEqual(self.api.get(self.url+'?version=1').json(), first)
        result = self.api.get(ROOT)
        self.assertIn('no-store', result.headers['cache-control'])
        self.assertEqual(len(result.json()['items']), 1)
        self.assertNotIn('photo', result.text)
        for user_id, company_id in [(8, 12), (9, 11), (8, None)]:
            self.actor.update(id=user_id, companyId=company_id)
            self.assertEqual(self.api.get(ROOT).json()['items'], [])
            self.assertEqual(self.api.get(self.url+'?version=1').status_code, 404)
            self.assertEqual(self.put(2).status_code, 404)
        self.actor.update(OWNER)
        self.assertEqual(self.api.get(self.url).json()['content']['name'], 'Второй')

    def test_no_company_platform_operator_and_concurrent_updates(self):
        self.actor.update(companyId=None, role='platform_admin')
        self.assertEqual(self.put(0).status_code, 200)
        with ThreadPoolExecutor(2) as pool:
            statuses = list(pool.map(lambda x: self.put(1, name=x).status_code, ['А', 'Б']))
        self.assertEqual(sorted(statuses), [200, 409])
        self.assertEqual(self.api.get(self.url).json()['version'], 2)
        self.actor.update(id=10)
        self.assertEqual(self.api.get(self.url).status_code, 404)

    def test_rollback_on_audit_failure(self):
        self.fail_audit = True
        with self.assertRaisesRegex(RuntimeError, 'audit failed'):
            self.put(0)
        self.assertEqual(self.api.get(ROOT).json()['items'], [])
