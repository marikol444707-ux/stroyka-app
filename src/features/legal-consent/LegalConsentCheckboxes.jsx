import React from 'react';

const boxStyle = { width: '18px', height: '18px', marginTop: '2px' };

export default function LegalConsentCheckboxes({
  consentHref,
  consentChecked,
  privacyChecked,
  termsChecked,
  onConsentChange,
  onPrivacyChange,
  onTermsChange,
  variant = 'erp',
}) {
  const consentLabel = 'Согласие на обработку персональных данных';
  const privacyLabel = 'Политика обработки персональных данных';
  const termsLabel = 'Условия использования';
  const wrapClass = variant === 'public' ? 'public-consent-group' : undefined;
  const labelClass = variant === 'public' ? 'public-consent' : undefined;
  const labelStyle = variant === 'public'
    ? undefined
    : {
      display: 'grid',
      gridTemplateColumns: '20px minmax(0, 1fr)',
      gap: '10px',
      alignItems: 'start',
      marginTop: '12px',
      color: 'inherit',
      fontSize: '13px',
      lineHeight: 1.45,
    };

  return (
    <div className={wrapClass}>
      <label className={labelClass} style={labelStyle}>
        <input
          type="checkbox"
          checked={consentChecked}
          onChange={(event) => onConsentChange(event.target.checked)}
          required
          aria-label={consentLabel}
          style={boxStyle}
        />
        <span>
          Даю согласие на обработку персональных данных на условиях{' '}
          <a
            className={variant === 'public' ? 'public-consent-link' : undefined}
            href={consentHref}
            target="_blank"
            rel="noopener noreferrer"
          >
            Согласия
          </a>
          .
        </span>
      </label>
      <label className={labelClass} style={labelStyle}>
        <input
          type="checkbox"
          checked={privacyChecked}
          onChange={(event) => onPrivacyChange(event.target.checked)}
          required
          aria-label={privacyLabel}
          style={boxStyle}
        />
        <span>
          Подтверждаю ознакомление с{' '}
          <a href="/privacy.html" target="_blank" rel="noopener noreferrer">
            Политикой обработки персональных данных
          </a>
          .
        </span>
      </label>
      <label className={labelClass} style={labelStyle}>
        <input
          type="checkbox"
          checked={termsChecked}
          onChange={(event) => onTermsChange(event.target.checked)}
          required
          aria-label={termsLabel}
          style={boxStyle}
        />
        <span>
          Подтверждаю ознакомление с{' '}
          <a href="/terms.html" target="_blank" rel="noopener noreferrer">
            Условиями использования
          </a>
          .
        </span>
      </label>
    </div>
  );
}
