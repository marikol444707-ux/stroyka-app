import React from 'react';

export default function InvoiceLineList({ items, step, buttonStyle, children }) {
  const [limit, setLimit] = React.useState(step);
  const shown = Math.min(limit, items.length);
  return (
    <>
      {children(items.slice(0, shown))}
      {items.length > step && (
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
          <span role="status" style={{ fontSize: 12 }}>Показано {shown} из {items.length}</span>
          {shown < items.length && (
            <button type="button" style={{ ...buttonStyle, minHeight: 44, whiteSpace: 'normal' }}
              onClick={() => setLimit(current => current + step)}>
              Показать следующие позиции
            </button>
          )}
        </div>
      )}
    </>
  );
}
