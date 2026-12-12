import React from 'react';

export default function FormErrorNotice({ message, onClose, children }) {
  if (!message) return null;
  return (
    <div role="alert" style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', padding: '10px 12px', borderRadius: '8px', background: '#fef2f2', color: '#991b1b', border: '1px solid #fecaca', margin: '8px 0' }}>
      <div style={{ flex: 1, whiteSpace: 'pre-wrap', fontSize: '13px', lineHeight: 1.45 }}>
        {message}
        {children}
      </div>
      {onClose ? (
        <button type="button" onClick={onClose} aria-label="Закрыть ошибку" style={{ border: 'none', background: 'transparent', color: '#991b1b', cursor: 'pointer', fontWeight: 700 }}>
          Закрыть
        </button>
      ) : null}
    </div>
  );
}
