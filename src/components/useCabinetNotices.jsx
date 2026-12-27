import React, { useId, useState } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import './cabinetNotices.css';

export function useCabinetNotices(items, destinations, openSection) {
  const prefix = useId();
  const [origin, setOrigin] = useState(null);
  const visible = items.slice(0, 5);
  const keyFor = (item, index) => item.id ?? [item.type, item.text, index].join(':');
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
        if (!target) return <div className="cabinet-notice" key={key}>{content}</div>;
        return (
          <button key={key} type="button" id={prefix + index} className="cabinet-notice" aria-controls={target}
            onClick={() => {
              setOrigin({ target, index, key });
              openSection(target);
            }}>
            {content}
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        );
      })}
    </section>
  );

  const activeTarget = origin && visible[origin.index]
    && keyFor(visible[origin.index], origin.index) === origin.key ? origin.target : null;

  function backToNotice(target) {
    if (activeTarget !== target) return null;
    return (
      <button className="cabinet-notice-back" type="button" onClick={() => {
        openSection(prefix + origin.index);
        setOrigin(null);
      }}>
        <ArrowLeft size={16} aria-hidden="true" /> К уведомлению
      </button>
    );
  }
  const activeItem = activeTarget ? visible[origin.index] : null;
  return {list, backToNotice, activeTarget, activeItem};
}
