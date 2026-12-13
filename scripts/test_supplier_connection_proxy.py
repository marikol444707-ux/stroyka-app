import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
INBOX = '/supplier/connection-requests'


class SupplierConnectionProxyTest(unittest.TestCase):
    def test_inbox_is_proxied_and_checked(self):
        config = (ROOT / 'ops-nginx-stroyka-public-api.conf').read_text()
        self.assertRegex(config, re.escape(f'location = {INBOX} {{') + r'\s+proxy_pass http://127\.0\.0\.1:8001;')
        smoke = (ROOT / 'scripts/check-public-api-proxy.sh').read_text()
        self.assertIn(f'"{INBOX}?limit=25&offset=0" "401 403"', smoke)

    def test_only_exact_decision_paths_match(self):
        config = (ROOT / 'ops-nginx-stroyka-public-api.conf').read_text()
        pattern = re.search(r'location ~ "([^"]*supplier/connection-requests/[^"]+)"', config).group(1)
        prefix = INBOX + '/'
        request_id = 'a938ae59-721d-4a93-9cee-928902b1eeb5'
        for suffix in (request_id + '/accept', request_id + '/decline'):
            self.assertIsNotNone(re.fullmatch(pattern, prefix + suffix))
        for suffix in ('', 'bad/accept', request_id + '/revoke', request_id + '/accept/extra'):
            self.assertIsNone(re.fullmatch(pattern, prefix + suffix))


if __name__ == '__main__':
    unittest.main()
