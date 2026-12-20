import base64
import io
import json
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from importlib import import_module
from threading import Event
from unittest.mock import patch
from uuid import uuid4

import httpx
from PIL import Image

from ..model_gateway import marketing as gateway
from . import test_drafts as drafts, yandex
from .generation import ROOT

SETTINGS = dict(MARKETING_EDITOR_ENABLED='1', MARKETING_AI_ENABLED='1', MARKETING_AI_KEY='mock',
                MARKETING_AI_FOLDER='fixture', MARKETING_AI_SCOPES='8:11,9:11,8:12,8:none',
                MARKETING_AI_INPUT_KOP='10', MARKETING_AI_OUTPUT_KOP='20',
                MARKETING_AI_IMAGE_KOP='230', MARKETING_AI_TASK_KOP='230',
                MARKETING_AI_DAY_KOP='400', MARKETING_AI_MONTH_KOP='900')
PAYLOAD = dict(kind='copy', tone='Деловой', brief='Доставка бетона', reserveKop=53)
IMAGE = {**PAYLOAD, 'kind': 'image', 'reserveKop': 230}


def reply(**overrides):
    variants = [dict(title=title, name='Раствор', button='Запросить цену',
                     description='Обсудите условия', background='На стройке миксер')
                for title in ('Доставка бетона', 'Бетон на объект', 'Нужен бетон?')]
    variants[1].update(overrides)
    return dict(usage=dict(prompt_tokens=100, completion_tokens=200),
                choices=[dict(finish_reason='stop', message=dict(content=json.dumps(dict(variants=variants))))])


class AdapterTests(unittest.TestCase):
    def test_untrusted_output(self):
        for bad in [dict(title='Скидка 10%'), dict(title='Бесплатно'), dict(name='a'*96),
                    dict(button='Купить'), dict(url='x'), dict(description='www.example.org'),
                    dict(background='x'*261), dict(title='Нужен бетон?')]:
            with self.assertRaises(ValueError):
                yandex.validate('copy', reply(**bad))

    def test_fixed_transport_and_reencoding(self):
        buf = io.BytesIO()
        Image.new('RGB', (1024, 1024), 'blue').save(buf, format='PNG')
        calls = []

        def respond(req):
            calls.append(req)
            if req.url.path == '/v1/images/generations':
                return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(buf.getvalue()).decode()}]})
            return httpx.Response(200, json=reply())

        http = httpx.Client
        with patch.dict(os.environ, SETTINGS), patch.object(
                httpx, 'Client', side_effect=lambda **opts: http(transport=httpx.MockTransport(respond), **opts)):
            answer = gateway.generate('image', 'Цемент', 'Деловой')
            self.assertTrue(yandex.validate('image', answer)['photo'].startswith('data:image/jpeg;base64,'))
            gateway.generate('copy', 'Песок', 'Короче')
        self.assertEqual(len(calls), 2)
        for req in calls:
            self.assertEqual(req.headers['x-data-logging-enabled'], 'false')
        self.assertEqual(calls[1].url.path, '/v1/chat/completions')
        self.assertEqual(calls[1].headers['OpenAI-Project'], 'fixture')
        self.assertLessEqual(len(json.loads(calls[0].content)['prompt']), 500)
        self.assertNotIn('mock', calls[1].content.decode())

    def test_default_off_scope_and_input_guards(self):
        def fail():
            self.fail('Unexpected database access')

        actor = dict(drafts.OWNER)
        with drafts.client(actor, fail, None) as api, patch.dict(os.environ, SETTINGS):
            url = ROOT + '/' + str(uuid4())
            os.environ['MARKETING_AI_ENABLED'] = '0'
            self.assertEqual(api.put(url, json=PAYLOAD).status_code, 404)
            os.environ['MARKETING_AI_ENABLED'] = '1'
            actor['id'] = 33
            self.assertEqual(api.get(ROOT).status_code, 404)
            actor.update(drafts.OWNER)
            self.assertEqual(api.get(ROOT, headers={'X-Company-Id': '12'}).status_code, 403)
            for extra in [dict(draftId='d'), dict(brief='до 10%'), dict(brief='name@test.net'),
                          dict(brief='+7 (900) 000-00-00'), dict(tone='x'), dict(photo='x')]:
                self.assertEqual(api.put(url, json={**PAYLOAD, **extra}).status_code, 422)
            actor['role'] = 'директор'
            self.assertEqual(api.put(url, json=PAYLOAD).status_code, 403)


@unittest.skipUnless(os.getenv('COMPANY_CONTEXT_RUN_POSTGRES_INTEGRATION') == '1' and drafts.DB,
                     'dedicated PostgreSQL required')
class GenerationTests(unittest.TestCase):
    connection = drafts.DraftStoreTests.connection
    cleanup_schema = drafts.DraftStoreTests.cleanup_schema

    def setUp(self):
        drafts.DraftStoreTests.setUp(self)
        with closing(self.connection()) as conn, conn.cursor() as cur:
            for _ in range(2):
                cur.execute(import_module('migrations.versions.0166_marketing_ai').SCHEMA_SQL)
        self.url = ROOT + '/' + str(uuid4())
        self.enterContext(patch.dict(os.environ, SETTINGS))
        self.enabled = self.enterContext(patch('backend.features.marketing.generation.company_ai_is_enabled',
                                               return_value=True))
        self.call = self.enterContext(patch.object(gateway, 'generate', return_value=reply()))

    def audit(self, cur, user, action, entity_type, **values):
        self.assertNotIn(PAYLOAD['brief'], str(values))
        if getattr(self, 'fail', '') == action:
            raise RuntimeError('audit')

    def test_replay_company_and_author(self):
        self.assertEqual(self.api.get(ROOT).json()['copy'], 53)
        data = self.api.put(self.url, json=PAYLOAD).json()
        self.assertEqual(data['status'], 'ready')
        self.assertEqual(data['estimateKop'], 5)
        self.assertEqual(self.api.put(self.url, json=PAYLOAD).json(), data)
        self.assertEqual(self.api.put(self.url, json=IMAGE).status_code, 409)
        self.assertEqual(self.api.get(self.url).json(), data)
        for author, company in [(9, 11), (8, 12), (8, None)]:
            self.actor.update(id=author, companyId=company)
            self.assertEqual(self.api.get(self.url).status_code, 404)
            self.assertIsNone(self.api.get(ROOT).json()['last'])
            self.assertEqual(self.api.put(self.url, json=PAYLOAD).status_code, 409)
        self.call.assert_called_once_with('copy', 'Доставка бетона', 'Деловой')

    def test_parallel_double_click_does_not_hold_db_or_pay_twice(self):
        started, release = Event(), Event()

        def pending(*args):
            started.set()
            release.wait(5)
            return reply()

        self.call.side_effect = pending
        with ThreadPoolExecutor(2) as pool:
            first = pool.submit(self.api.put, self.url, json=PAYLOAD)
            try:
                self.assertTrue(started.wait(4))
                self.assertEqual(self.api.put(self.url, json=PAYLOAD).json()['status'], 'pending')
                self.assertEqual(self.api.put(ROOT+'/'+str(uuid4()), json=PAYLOAD).status_code, 409)
            finally:
                release.set()
            self.assertEqual(first.result().json()['status'], 'ready')
        self.call.assert_called_once()

    def test_unknown_image_blocks_retry_and_reserves_shared_budget(self):
        self.call.side_effect = httpx.ReadTimeout('private')
        response = self.api.put(self.url, json=IMAGE)
        self.assertEqual(response.json()['status'], 'unknown')
        self.assertNotIn('private', response.text)
        self.assertEqual(self.api.put(self.url, json=IMAGE).json(), response.json())
        other = ROOT + '/' + str(uuid4())
        self.assertEqual(self.api.put(other, json=IMAGE).status_code, 409)
        self.actor['id'] = 9
        self.assertEqual(self.api.put(other, json=IMAGE).status_code, 429)
        self.call.assert_called_once()

    def test_quota_consent_and_price_checked_before_spend(self):
        self.enabled.return_value = False
        self.assertEqual(self.api.put(self.url, json=PAYLOAD).status_code, 403)
        self.enabled.return_value = True
        self.assertEqual(self.api.put(self.url, json={**PAYLOAD, 'reserveKop': 1}).status_code, 409)
        for period in ('TASK', 'DAY', 'MONTH'):
            with patch.dict(os.environ, {'MARKETING_AI_' + period + '_KOP': '52'}):
                self.assertEqual(self.api.put(self.url, json=PAYLOAD).status_code, 429)
        self.call.assert_not_called()

    def test_rejected_copy_still_records_usage(self):
        self.call.return_value = reply(title='Скидка 10%')
        row = self.api.put(self.url, json=PAYLOAD).json()
        self.assertEqual((row['status'], row['estimateKop'], row['result']), ('rejected', 5, None))

    def test_audit_failures_never_repeat_call(self):
        self.fail = 'marketing_ai_reserved'
        with self.assertRaises(RuntimeError):
            self.api.put(self.url, json=PAYLOAD)
        self.call.assert_not_called()
        self.fail = 'marketing_ai_finished'
        with self.assertRaises(RuntimeError):
            self.api.put(self.url, json=PAYLOAD)
        self.assertEqual(self.api.put(self.url, json=PAYLOAD).json()['status'], 'pending')
        self.call.assert_called_once()
