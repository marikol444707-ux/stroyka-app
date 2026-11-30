import React from 'react';

export default function PublicLeadConsent({ checked, onChange }) {
  return (
    <>
      <label className="public-consent">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          required
        />
        <span>
          Даю согласие на обработку персональных данных на условиях{' '}
          <a className="public-consent-link" href="/soglasie.html" target="_blank" rel="noopener noreferrer">Согласия</a>
        </span>
      </label>
      <p className="public-consent-policy">
        <a href="/privacy.html" target="_blank" rel="noopener noreferrer">Политика обработки персональных данных</a>
      </p>
    </>
  );
}
