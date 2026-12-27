"""Published legal-document versions recorded with each acceptance."""

SOGLASIE_ERP_VERSION = "soglasie-erp-v1-2026-12-27"
SOGLASIE_SITE_VERSION = "soglasie-v1-2026-11-30"
PRIVACY_VERSION = "privacy-v3-2026-11-30"
TERMS_VERSION = "terms-v1-2026-11-01"
LEGACY_REGISTRATION_CONSENT_VERSION = SOGLASIE_SITE_VERSION

ACCEPTED_ERP_CONSENT_VERSIONS = frozenset({
    SOGLASIE_ERP_VERSION,
    LEGACY_REGISTRATION_CONSENT_VERSION,
})
ACCEPTED_SITE_CONSENT_VERSIONS = frozenset({
    SOGLASIE_SITE_VERSION,
})

DOC_TYPES = frozenset({
    "soglasie_erp",
    "soglasie_site",
    "privacy",
    "terms",
})
