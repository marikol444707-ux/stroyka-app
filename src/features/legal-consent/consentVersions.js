export const SOGLASIE_ERP_VERSION = 'soglasie-erp-v1-2026-12-27';
export const SOGLASIE_SITE_VERSION = 'soglasie-v1-2026-11-30';
export const PRIVACY_VERSION = 'privacy-v3-2026-11-30';
export const TERMS_VERSION = 'terms-v1-2026-11-01';

export const CONSENT_ERROR = 'Подтвердите согласие на обработку персональных данных.';
export const PRIVACY_ERROR = 'Подтвердите ознакомление с политикой обработки персональных данных.';
export const TERMS_ERROR = 'Подтвердите ознакомление с условиями использования.';

export const missingConsentMessage = ({ consent, privacy, terms }) => {
  if (!consent) return CONSENT_ERROR;
  if (!privacy) return PRIVACY_ERROR;
  if (!terms) return TERMS_ERROR;
  return '';
};
