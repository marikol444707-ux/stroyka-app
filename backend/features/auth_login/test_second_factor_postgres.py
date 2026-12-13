"""Two-factor login with locally generated, throwaway credentials."""
import os
import unittest
from pathlib import Path
from ..supplier_access import test_postgres_chain as chain


class CompanyProxy(unittest.TestCase):
    def test_exact_ai_route(self):
        root = Path(__file__).resolve().parents[3]
        config = (root / 'ops-nginx-stroyka-public-api.conf').read_text()
        self.assertIn("company", (root / 'docs/nginx-proxied-prefixes.txt').read_text().splitlines())
        self.assertIn('location = /company/ai-feature {', config)
        rule = config.split('location = /company/ai-feature {')[1].split('}')[0]
        for part in ('proxy_pass http://127.0.0.1:8001;', 'Host $host', 'X-Real-IP $remote_addr',
                     'X-Forwarded-For $proxy_add_x_forwarded_for', 'X-Forwarded-Proto $scheme'):
            self.assertIn(part, rule)


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'requires isolated PostgreSQL')
class LoginProtection(unittest.TestCase):
    sql = chain.PostgresSupplyChainTests.sql

    @classmethod
    def setUpClass(cls):
        chain.PostgresSupplyChainTests.setUpClass.__func__(cls)

    def setUp(self):
        from backend import auth
        from .attempt_limits import LOGIN_ATTEMPT_BUCKETS_SQL
        self.auth = auth
        self.sql(LOGIN_ATTEMPT_BUCKETS_SQL)
        self.sql("DELETE FROM login_attempt_buckets")
        self.client.cookies.clear()
        self.actor = self.fixture['users']['director']
        self.key = auth._generate_totp_secret()
        self.sql("UPDATE users SET two_factor_required=true,two_factor_enabled=true,two_factor_secret=%s WHERE id=%s",
                 (self.key, self.actor["id"]))

    def challenge(self, setup=False):
        return (self.auth._two_factor_setup_response(self.actor, self.key)['setupToken'] if setup
                else self.auth._two_factor_challenge_response(self.actor)['challengeToken'])

    def submit(self, token, valid=False, setup=False, ip="127.0.0.1"):
        code = self.auth._totp_code(self.key) if valid else ''
        return self.client.post('/login/2fa/' + ('setup-confirm' if setup else 'verify'),
            json={'setupToken' if setup else 'challengeToken': token, 'code': code},
            headers={'X-Forwarded-For': ip})

    def exercise(self, setup):
        if setup:
            self.sql("UPDATE users SET two_factor_enabled=false WHERE id=%s", (self.actor['id'],))
        token = self.challenge(setup)
        for _ in range(5):
            self.assertEqual(self.submit(token, setup=setup).status_code, 401)
        blocked = self.submit(token, True, setup)
        self.assertEqual(blocked.status_code, 401)
        self.assertIn('Войдите заново', blocked.json()['detail'])
        self.assertEqual(self.submit(self.challenge(setup), True, setup).status_code, 200)
        self.client.cookies.clear()
        self.assertEqual(self.submit(self.challenge(), True).status_code, 401)

    def test_setup(self):
        self.exercise(True)

    def test_verify(self):
        self.exercise(False)

    def test_user_limit(self):
        for i in range(10):
            self.submit(self.challenge(), ip=f'127.0.0.{i+1}')
        result = self.submit(self.challenge(), True)
        self.assertEqual(result.status_code, 429)
        self.assertGreater(int(result.headers['Retry-After']), 0)

    def test_ip_limit(self):
        for _ in range(10):
            self.submit(self.challenge())
        self.actor = self.fixture['users']['stranger']
        self.sql("UPDATE users SET two_factor_required=true,two_factor_enabled=true,two_factor_secret=%s WHERE id=%s",
                 (self.key, self.actor["id"]))
        self.assertEqual(self.submit(self.challenge(), True).status_code, 429)
