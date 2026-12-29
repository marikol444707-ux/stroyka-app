import React from 'react';

export default function InvoiceLineList({ items, step, buttonStyle, children }) {
  const [limit, setLimit] = React.useState(step);
  const shown = Math.min(limit, items.length);
  const firstAdded = React.useRef(null);
  const lineProps = index => limit > step && index === limit - step
    ? { ref: firstAdded, tabIndex: -1 }
    : {};

  // Move only after the user asks for another batch, never on initial render.
  React.useLayoutEffect(() => {
    const row = firstAdded.current;
    if (!row) return;
    row.focus({ preventScroll: true });
    row.scrollIntoView?.({ block: 'nearest', inline: 'start' });
  }, [limit]);

  return (
    <>
      {children(items.slice(0, shown), lineProps)}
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
