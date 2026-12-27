import React from 'react';
import LegalConsentCheckboxes from '../legal-consent/LegalConsentCheckboxes';

export default function PublicLeadConsent({
  checked,
  onChange,
  privacyChecked,
  onPrivacyChange,
  termsChecked,
  onTermsChange,
}) {
  return (
    <PublicLeadConsentFields
      consentChecked={checked}
      onConsentChange={onChange}
      privacyChecked={privacyChecked}
      onPrivacyChange={onPrivacyChange}
      termsChecked={termsChecked}
      onTermsChange={onTermsChange}
    />
  );
}

function PublicLeadConsentFields({
  consentChecked,
  onConsentChange,
  privacyChecked,
  onPrivacyChange,
  termsChecked,
  onTermsChange,
}) {
  return (
    <LegalConsentCheckboxes
      variant="public"
      consentHref="/soglasie.html"
      consentChecked={consentChecked}
      privacyChecked={privacyChecked}
      termsChecked={termsChecked}
      onConsentChange={onConsentChange}
      onPrivacyChange={onPrivacyChange}
      onTermsChange={onTermsChange}
    />
  );
}
