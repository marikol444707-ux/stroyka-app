"""Email preparation must never turn an ambiguous delivery into a new send."""
import unittest
from unittest.mock import Mock
from backend.features.supplier_access.email_attempts import (
    EMAIL_QUEUED, EMAIL_REJECTED, EMAIL_UNCONFIRMED, prepare_email_status,
    prepare_guest_email_for_new_offer,
)


class EmailAttemptPolicyTests(unittest.TestCase):
    def test_new_email_is_queued_without_sending(self):
        self.assertEqual(prepare_email_status('', 'supplier@example.com', True, False), EMAIL_QUEUED)

    def test_sent_and_ambiguous_states_survive_repeated_request(self):
        for status in ('Отправлено', EMAIL_UNCONFIRMED, 'Ошибка отправки'):
            with self.subTest(status=status):
                self.assertEqual(prepare_email_status(status, 'changed@example.com', True, False), status)

    def test_preflight_block_can_be_rechecked_after_configuration_changes(self):
        for status in ('', 'Нет email', 'SMTP не настроен', 'Пропущено: тестовый email', EMAIL_QUEUED):
            self.assertEqual(prepare_email_status(status, '', True, False), 'Нет email')
            self.assertEqual(prepare_email_status(status, 'a@example.com', False, False), 'SMTP не настроен')
            self.assertEqual(prepare_email_status(status, 'a@test.local', True, True), 'Пропущено: тестовый email')
            self.assertEqual(prepare_email_status(status, 'a@example.com', True, False), EMAIL_QUEUED)

    def test_unrecognized_historical_status_is_not_automatically_retried(self):
        self.assertEqual(prepare_email_status('legacy custom status', 'a@example.com', True, False), 'legacy custom status')

    def test_explicit_new_guest_offer_resets_confirmed_delivery_only(self):
        for status in ("Отправлено", EMAIL_REJECTED):
            with self.subTest(status=status):
                cur = Mock()
                cur.fetchone.return_value = {"email_notification_status": status}
                cur.rowcount = 1
                prepare_guest_email_for_new_offer(cur, 13, 2, 5)
                self.assertEqual(cur.execute.call_count, 2)
                query, params = cur.execute.call_args.args
                self.assertIn("email_sent_at=NULL", query)
                self.assertIn("allow_guest_quote=TRUE", query)
                self.assertEqual(params, (EMAIL_QUEUED, 13, 2, 5, 5))

    def test_new_guest_offer_keeps_queued_and_preflight_states(self):
        for status in (None, EMAIL_QUEUED, "SMTP не настроен"):
            with self.subTest(status=status):
                cur = Mock()
                cur.fetchone.return_value = {"email_notification_status": status}
                prepare_guest_email_for_new_offer(cur, 13, 2, 5)
                cur.execute.assert_called_once()

    def test_new_guest_offer_cannot_overwrite_ambiguous_or_missing_recipient(self):
        for row in (None, {"email_notification_status": EMAIL_UNCONFIRMED},
                    {"email_notification_status": "Ошибка отправки"}):
            with self.subTest(row=row):
                cur = Mock()
                cur.fetchone.return_value = row
                with self.assertRaises(ValueError):
                    prepare_guest_email_for_new_offer(cur, 13, 2, 5)
                cur.execute.assert_called_once()
