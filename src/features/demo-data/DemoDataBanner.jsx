import React from 'react';

import { demoDataNotice } from './demoDataNotice';

export default function DemoDataBanner({ companyContext }) {
  const text = demoDataNotice(companyContext);
  if (!text) return null;
  return (
    <div
      role="status"
      style={{
        background: '#eef6ff',
        color: '#1e3a5f',
        borderBottom: '1px solid #bfdbfe',
        padding: '6px 16px',
        fontSize: '13px',
        lineHeight: 1.4,
        textAlign: 'center',
      }}
    >
      {text}
    </div>
  );
}
