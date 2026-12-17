"""Retry only the explicit legacy lock-busy response, keeping the same command."""
import time
import unittest
from unittest.mock import Mock, patch


def api_after_busy(test, actor, method, path, payload, *, company_id=None):
    token = test.main.create_auth_token(test.fixture['users'][actor], two_factor_passed=True)
    headers = {'Authorization': 'Bearer ' + token}
    if company_id is not None:
        headers['X-Company-Id'] = str(company_id)
    deadline = time.monotonic() + 3
    while True:
        response = test.client.request(method, path, json=payload, headers=headers)
        if (response.status_code == 409
                and response.json().get('detail') == 'Документы снабжения заняты другой операцией. Повторите запрос.'
                and time.monotonic() < deadline):
            time.sleep(.05)
            continue
        test.assertEqual(response.status_code, 200, response.text)
        return response.json()


class SupplySetupRetryTests(unittest.TestCase):
    def setUp(self):
        self.fixture = {'users': {'director': {}}}
        self.main = Mock()
        self.main.create_auth_token.return_value = 'fixture'
        self.client = Mock()

    def test_same_selection_and_company_only_after_busy(self):
        busy = Mock(status_code=409)
        busy.json.return_value = {'detail': 'Документы снабжения заняты другой операцией. Повторите запрос.'}
        self.client.request.side_effect = [busy, Mock(status_code=200)]
        with patch.object(time, 'sleep'):
            api_after_busy(self, 'director', 'PUT', '/supplier-offers/31', {'action': 'select'}, company_id=2)
        first, second = self.client.request.call_args_list
        self.assertEqual(first, second)
        self.assertEqual(first.kwargs['headers']['X-Company-Id'], '2')
        self.assertEqual(first.kwargs['json'], {'action': 'select'})

    def test_other_conflict_is_not_retried(self):
        conflict = Mock(status_code=409)
        conflict.json.return_value = {'detail': 'Предложение изменено'}
        self.client.request.return_value = conflict
        with self.assertRaises(AssertionError):
            api_after_busy(self, 'director', 'PUT', '/supplier-offers/31', {'action': 'select'}, company_id=2)
        self.client.request.assert_called_once()

    def test_busy_at_deadline_still_fails(self):
        busy = Mock(status_code=409)
        busy.json.return_value = {'detail': 'Документы снабжения заняты другой операцией. Повторите запрос.'}
        self.client.request.return_value = busy
        with patch.object(time, 'monotonic', side_effect=[0, 3]), self.assertRaises(AssertionError):
            api_after_busy(self, 'director', 'PUT', '/supplier-offers/31', {'action': 'select'}, company_id=2)
        self.client.request.assert_called_once()
