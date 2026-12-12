import unittest

from backend.auth import _pending_two_factor_action, _role_requires_2fa


class TwoFactorRoleTests(unittest.TestCase):
    def test_accountant_hr_and_platform_admin_must_set_up_2fa(self):
        for role in ("бухгалтер", "platform_admin", "кадры", "Кадровик", "HR", "специалист по кадрам"):
            with self.subTest(role=role):
                self.assertTrue(_role_requires_2fa(role))
                self.assertEqual(
                    _pending_two_factor_action({"role": role, "two_factor_enabled": False, "two_factor_secret": None}),
                    "setup",
                )

    def test_a_confirmed_code_is_a_challenge_not_a_lockout(self):
        self.assertEqual(
            _pending_two_factor_action({
                "role": "кадры",
                "two_factor_enabled": True,
                "two_factor_secret": "secret",
            }),
            "challenge",
        )

    def test_a_foreman_is_not_forced_into_2fa(self):
        self.assertFalse(_role_requires_2fa("прораб"))
        self.assertEqual(_pending_two_factor_action({"role": "прораб"}), "none")

    def test_directors_keep_the_existing_requirement(self):
        self.assertTrue(_role_requires_2fa("директор"))
        self.assertTrue(_role_requires_2fa("зам_директора"))


if __name__ == "__main__":
    unittest.main()
