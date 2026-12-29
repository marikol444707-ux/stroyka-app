import React, { useMemo, useRef, useState } from 'react';
import { companyStamp, useCompanyZone } from '../utils/moscowTime';

const measureText = (fmtMeasure, quantity, unit) => (
  typeof fmtMeasure === 'function'
    ? fmtMeasure(quantity, unit)
    : [quantity, unit].filter((part) => part !== undefined && part !== null && String(part) !== '').join(' ')
);

const normalize = text => text.trim().toLowerCase().replace(/ё/g, 'е');
const join = parts => parts.filter(Boolean).join(' · ');

function RecordGroup({ title, rows, step, empty }) {
  const [limit, setLimit] = useState(step);
  const more = Math.min(step, rows.length - limit);
  return (
    <div>
      <h3>{title}</h3>
      {!rows.length && <p>{empty}</p>}
      {rows.slice(0, limit).map(({ id, name, details }) => (
        <article key={id}>
          <b>{name}</b>
          {details && <p>{details}</p>}
        </article>
      ))}
      {more > 0 && (
        <button type="button" aria-label={'Показать ещё ' + more + ' · ' + title}
          onClick={() => setLimit(value => value + step)}>
          Показать ещё {more} · {limit} из {rows.length}
        </button>
      )}
    </div>
  );
}

// The caller supplies only records of the selected object. Search the displayed fields only.
export default function ControlWorkRecords({ works, acts, inspections, fmtMeasure }) {
  const [query, setQuery] = useState('');
  const input = useRef(null);
  const zone = useCompanyZone();
  const term = normalize(query);
  const groups = useMemo(() => {
    const date = value => value && companyStamp(value, zone);
    return [
      {
        title: 'Работы', step: 30, empty: 'По этому объекту работ пока нет.',
        rows: works.map(row => ({
          id: row.id, name: row.description || 'Работа',
          details: join([row.status, row.masterName || row.master_name, date(row.confirmedAt || row.date),
            measureText(fmtMeasure, row.quantity, row.unit)]),
        })),
      },
      {
        title: 'Акты скрытых работ', step: 20, empty: 'Актов по объекту пока нет.',
        rows: acts.map(row => ({
          id: row.id, name: join([row.actNumber, row.workName]) || 'Акт',
          details: join([measureText(fmtMeasure, row.quantity, row.unit), date(row.workDate || row.date)]),
        })),
      },
      {
        title: 'Акты осмотра', step: 20, empty: 'Актов осмотра пока нет.',
        rows: inspections.map(row => ({
          id: row.id, name: join([row.actNumber, row.actType]) || 'Осмотр',
          details: join([row.description, date(row.date)]),
        })),
      },
    ];
  }, [works, acts, inspections, fmtMeasure, zone]);
  const visible = term ? groups.map(group => ({
    ...group, rows: group.rows.filter(row => normalize(row.name + ' ' + row.details).includes(term)),
  })).filter(group => group.rows.length) : groups;
  const total = works.length + acts.length + inspections.length;
  const found = visible.reduce((count, group) => count + group.rows.length, 0);

  return (
    <div className="control-records">
      {(total > 0 || query) && (
        <div className="control-record-search">
          <input type="search" ref={input} value={query} onChange={event => setQuery(event.target.value)}
            aria-label="Поиск по работам и актам объекта" placeholder="Работа, мастер, акт или дата"/>
          {query && <button type="button" onClick={() => { setQuery(''); input.current.focus(); }}>
            Очистить поиск
          </button>}
        </div>
      )}
      <div role="status">{term && (found ? 'Найдено ' + found + ' из ' + total : 'Ничего не найдено. Измените запрос.')}</div>
      {visible.map(group => <RecordGroup key={group.title + ':' + term} {...group}/>)}
    </div>
  );
}
