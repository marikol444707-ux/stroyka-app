import unittest

from fastapi import HTTPException

from backend.features.account_registration.password_policy import (
    MIN_PASSWORD_LENGTH,
    ensure_new_password,
)
from backend.features.public_site.routes import CURRENT_PUBLIC_CONSENT_VERSION


class PasswordPolicyTests(unittest.TestCase):
    def test_new_password_must_be_at_least_eight_characters(self):
        self.assertEqual(MIN_PASSWORD_LENGTH, 8)
        self.assertEqual(ensure_new_password("12345678"), "12345678")
        with self.assertRaises(HTTPException) as raised:
            ensure_new_password("1234567")
        self.assertEqual(raised.exception.status_code, 400)
        self.assertIn("8", raised.exception.detail)

    def test_empty_password_is_allowed_only_when_the_caller_keeps_the_old_one(self):
        self.assertEqual(ensure_new_password("   ", allow_empty=True), "")
        with self.assertRaises(HTTPException):
            ensure_new_password("")

    def test_public_consent_version_matches_the_published_document(self):
        from pathlib import Path

        root = Path(__file__).resolve().parents[3]
        page = (root / "src/features/public-site/publicSiteContent.jsx").read_text(encoding="utf-8")
        consent = (root / "public/soglasie.html").read_text(encoding="utf-8")
        self.assertIn(f"'{CURRENT_PUBLIC_CONSENT_VERSION}'", page)
        self.assertIn(CURRENT_PUBLIC_CONSENT_VERSION, consent)


if __name__ == "__main__":
    unittest.main()
