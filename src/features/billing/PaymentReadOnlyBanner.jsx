import React from 'react';

import { paymentReadOnlyNotice } from './paymentAccess';

export default function PaymentReadOnlyBanner({ companyContext }) {
  const text = paymentReadOnlyNotice(companyContext);
  if (!text) return null;
  return (
    <div
      role="status"
      style={{
        background: '#fef3c7',
        color: '#7c2d12',
        borderBottom: '2px solid #d97706',
        padding: '10px 16px',
        fontWeight: 700,
        fontSize: '14px',
        lineHeight: 1.4,
        textAlign: 'center',
      }}
    >
      {text}
    </div>
  );
}
