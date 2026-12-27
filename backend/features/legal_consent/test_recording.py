import unittest
from datetime import datetime, timezone

from fastapi import HTTPException

from backend.features.account_registration.password_policy import (
    REGISTRATION_CONSENT_VERSION,
    registration_consent_for_invite,
    require_registration_consent,
)
from backend.features.legal_consent.recording import (
    record_user_consents,
    registration_documents,
    reject_explicit_consent_refusal,
)
from backend.features.legal_consent.versions import (
    LEGACY_REGISTRATION_CONSENT_VERSION,
    PRIVACY_VERSION,
    SOGLASIE_ERP_VERSION,
    TERMS_VERSION,
)


class _Cursor:
    def __init__(self, table_ready=True):
        self.table_ready = table_ready
        self.statements = []
        self.last_query = ""

    def execute(self, query, params=None):
        self.last_query = " ".join(str(query).split())
        self.statements.append((self.last_query, params))

    def fetchone(self):
        if "to_regclass" in self.last_query:
            return ("user_consents",) if self.table_ready else (None,)
        return None


class LegalConsentRecordingTests(unittest.TestCase):
    def test_legacy_registration_version_is_still_accepted(self):
        self.assertEqual(
            require_registration_consent({
                "consentAccepted": True,
                "consentVersion": LEGACY_REGISTRATION_CONSENT_VERSION,
            }),
            LEGACY_REGISTRATION_CONSENT_VERSION,
        )
        self.assertEqual(REGISTRATION_CONSENT_VERSION, SOGLASIE_ERP_VERSION)

    def test_explicit_false_privacy_or_terms_is_refused(self):
        with self.assertRaises(HTTPException) as privacy:
            reject_explicit_consent_refusal({"privacyAccepted": False})
        self.assertEqual(privacy.exception.status_code, 400)
        with self.assertRaises(HTTPException):
            registration_consent_for_invite({
                "consentAccepted": True,
                "consentVersion": SOGLASIE_ERP_VERSION,
                "termsAccepted": False,
            }, company_employee=False)

    def test_records_accepted_documents_with_request_metadata(self):
        cur = _Cursor()
        written = record_user_consents(
            cur,
            user_id=15,
            company_id=3,
            documents=registration_documents({
                "consentAccepted": True,
                "privacyAccepted": True,
                "termsAccepted": True,
                "privacyVersion": PRIVACY_VERSION,
                "termsVersion": TERMS_VERSION,
            }, SOGLASIE_ERP_VERSION),
            ip_address="203.0.113.10",
            user_agent="TestAgent",
            accepted_at=datetime(2026, 12, 27, tzinfo=timezone.utc),
        )
        inserts = [item for item in cur.statements if item[0].startswith("INSERT INTO user_consents")]
        self.assertEqual(written, 3)
        self.assertEqual(len(inserts), 3)
        self.assertEqual(inserts[0][1][0:4], (15, 3, "soglasie_erp", SOGLASIE_ERP_VERSION))
        self.assertEqual(inserts[1][1][2], "privacy")
        self.assertEqual(inserts[2][1][2], "terms")
        self.assertEqual(inserts[0][1][5:], ("203.0.113.10", "TestAgent", None))

    def test_site_lead_consent_keeps_the_lead_id(self):
        cur = _Cursor()
        record_user_consents(
            cur,
            user_id=None,
            company_id=7,
            documents=[("soglasie_site", LEGACY_REGISTRATION_CONSENT_VERSION)],
            ip_address="203.0.113.10",
            user_agent="LeadAgent",
            lead_id=501,
        )
        insert = next(item for item in cur.statements if item[0].startswith("INSERT INTO user_consents"))
        self.assertEqual(insert[1][0], None)
        self.assertEqual(insert[1][-1], 501)

    def test_site_consent_version_does_not_invent_the_current_document(self):
        from backend.features.legal_consent.recording import site_consent_version

        self.assertEqual(site_consent_version({}), "unspecified")
        self.assertEqual(site_consent_version({"consentVersion": "old-site-v0"}), "old-site-v0")
        self.assertEqual(
            site_consent_version({"consentVersion": LEGACY_REGISTRATION_CONSENT_VERSION}),
            LEGACY_REGISTRATION_CONSENT_VERSION,
        )

    def test_consent_metadata_uses_proxy_appended_ip_and_header_user_agent(self):
        from types import SimpleNamespace
        from backend.features.legal_consent.recording import request_ip, request_user_agent

        request = SimpleNamespace(
            headers={
                "x-forwarded-for": "198.51.100.9, 203.0.113.77",
                "user-agent": "HeaderAgent",
            },
            client=SimpleNamespace(host="127.0.0.1"),
        )
        self.assertEqual(request_ip(request), "203.0.113.77")
        self.assertEqual(request_user_agent(request), "HeaderAgent")

    def test_missing_table_does_not_block_registration(self):
        cur = _Cursor(table_ready=False)
        written = record_user_consents(
            cur,
            user_id=None,
            company_id=7,
            documents=[("soglasie_site", LEGACY_REGISTRATION_CONSENT_VERSION)],
            ip_address="127.0.0.1",
            user_agent="LeadAgent",
        )
        self.assertEqual(written, 0)
        self.assertFalse(any(item[0].startswith("INSERT INTO user_consents") for item in cur.statements))

    def test_published_erp_consent_page_carries_the_current_version(self):
        from pathlib import Path

        page = (Path(__file__).resolve().parents[3] / "public/soglasie-erp.html").read_text(encoding="utf-8")
        self.assertIn(SOGLASIE_ERP_VERSION, page)
        self.assertIn("/privacy.html", page)
        self.assertIn("/terms.html", page)


if __name__ == "__main__":
    unittest.main()
