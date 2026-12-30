import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import './cabinetNotices.css';

const PAGE_SIZE = 5;

export function useCabinetNotices(items, destinations, openSection, scope) {
  const prefix = useId();
  const [page, setPage] = useState({ scope, start: 0 });
  const [origin, setOrigin] = useState(null);
  const pendingFocus = useRef(null);
  const start = page.start;
  const visible = items.slice(start, start + PAGE_SIZE);
  const range = visible.length === 1 ? start + 1 : (start + 1) + '–' + (start + visible.length);
  const keyFor = (item, index) => item.id ?? [item.type, item.text, index].join(':');
  const activeItem = origin && visible[origin.index];
  const activeTarget = activeItem && keyFor(activeItem, origin.index) === origin.key ? origin.target : null;

  // Discard stale navigation even if a later refresh restores the same rows.
  if (page.scope !== scope || (start > 0 && start >= items.length)) {
    setPage({ scope, start: 0 });
    setOrigin(null);
  } else if (origin && !activeTarget) {
    setOrigin(null);
  }

  function changePage(nextStart) {
    pendingFocus.current = { scope, id: prefix + '0' };
    setOrigin(null);
    setPage({ scope, start: nextStart });
  }
  useLayoutEffect(() => {
    // The selected row and return button change the scroll position on mount.
    const request = pendingFocus.current;
    pendingFocus.current = null;
    if (request && request.scope === scope) openSection(request.id);
  }, [scope, start, origin, openSection]);

  const list = visible.length > 0 && (
    <section className="cabinet-notices" aria-label="Уведомления по объекту">
      {visible.map((item, index) => {
        const target = destinations[item.type];
        const key = keyFor(item, index);
        const content = (
          <>
            <span aria-hidden="true">{item.icon}</span>
            <span><strong>{item.title}</strong>{item.text}</span>
          </>
        );
        if (!target) return <div className="cabinet-notice" key={key} id={prefix + index} tabIndex={-1}>{content}</div>;
        return (
          <button key={key} type="button" id={prefix + index} className="cabinet-notice" aria-controls={target}
            onClick={() => {
              pendingFocus.current = { scope, id: target };
              setOrigin({ target, index, key });
            }}>
            {content}
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        );
      })}
      {items.length > PAGE_SIZE && (
        <div className="cabinet-notice-pages">
          <button type="button" className="cabinet-notice" aria-label="Предыдущие уведомления"
            disabled={start === 0} onClick={() => changePage(start - PAGE_SIZE)}>
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <span role="status">{range} из {items.length}</span>
          <button type="button" className="cabinet-notice" aria-label="Следующие уведомления"
            disabled={start + visible.length >= items.length} onClick={() => changePage(start + PAGE_SIZE)}>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
      )}
    </section>
  );

  function backToNotice(target) {
    if (activeTarget !== target) return null;
    return (
      <button className="cabinet-notice-back" type="button" onClick={() => {
        pendingFocus.current = { scope, id: prefix + origin.index };
        setOrigin(null);
      }}>
        <ArrowLeft size={16} aria-hidden="true" /> К уведомлению
      </button>
    );
  }
  return {list, backToNotice, activeTarget, activeItem: activeTarget ? activeItem : null};
}
