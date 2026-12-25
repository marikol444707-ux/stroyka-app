import React from 'react';
import {formatRub} from '../../utils/formatMoney';

const GROUP_LABELS = {
  balances: 'Остатки',
  obligations: 'Обязательства',
  deviations: 'Отклонения',
};

const formatMetric = (metric) => {
  if (!metric) return '—';
  if (metric.unit === 'count') return String(metric.amount ?? '0');
  return formatRub(metric.amount);
};

export default function DirectorSummaryPanel({
  summaryState = {},
  recordsState = {},
  onOpenMetric,
  onCloseMetric,
  onOpenRecord,
  onOpenHistory,
  isMobile = false,
}) {
  const status = summaryState.status || 'idle';
  if (status === 'idle') return null;

  const openMetric = typeof onOpenMetric === 'function' ? onOpenMetric : () => {};
  const closeMetric = typeof onCloseMetric === 'function' ? onCloseMetric : () => {};
  const openRecord = typeof onOpenRecord === 'function' ? onOpenRecord : () => {};
  const openHistory = typeof onOpenHistory === 'function' ? onOpenHistory : () => {};
  const metrics = Array.isArray(summaryState.data?.metrics) ? summaryState.data.metrics : [];
  const groups = ['balances', 'obligations', 'deviations'];

  return (
    <section
      aria-label="Сводка директора"
      style={{
        marginBottom: isMobile ? '12px' : '20px',
        background: 'rgba(17,24,39,.88)',
        border: '1px solid rgba(148,163,184,.18)',
        borderRadius: isMobile ? '14px' : '22px',
        padding: isMobile ? '12px' : '20px',
      }}
    >
      <div style={{display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', marginBottom: '12px'}}>
        <div>
          <h2 style={{margin: 0, fontSize: isMobile ? '16px' : '18px', color: '#f8fafc'}}>Сводка директора</h2>
          <p style={{margin: '4px 0 0', color: '#94a3b8', fontSize: '12px'}}>
            Остатки, обязательства и отклонения раскрываются до первичных записей
          </p>
        </div>
        {summaryState.data?.historyCount > 0 && (
          <button type="button" onClick={openHistory} style={ghostButton}>
            История · {summaryState.data.historyCount}
          </button>
        )}
      </div>

      {status === 'loading' && <p role="status" style={muted}>Загружаю остатки, обязательства и отклонения...</p>}
      {status === 'select-company' && <p role="status" style={muted}>Выберите одну компанию, чтобы увидеть её сводку.</p>}
      {status === 'error' && <p role="alert" style={alert}>{summaryState.error || 'Не удалось загрузить сводку.'}</p>}
      {status === 'ready' && metrics.length === 0 && <p role="status" style={muted}>По выбранной компании пока нет показателей.</p>}

      {status === 'ready' && groups.map((group) => {
        const items = metrics.filter((item) => item.group === group);
        if (!items.length) return null;
        return (
          <div key={group} style={{marginBottom: '14px'}}>
            <h3 style={{margin: '0 0 8px', color: '#cbd5e1', fontSize: '13px'}}>{GROUP_LABELS[group]}</h3>
            <div style={{display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'repeat(auto-fit,minmax(160px,1fr))', gap: '8px'}}>
              {items.map((metric) => (
                <button
                  type="button"
                  key={metric.key}
                  onClick={() => openMetric(metric.key)}
                  aria-pressed={recordsState.metric === metric.key}
                  style={{
                    textAlign: 'left',
                    padding: '12px',
                    borderRadius: '14px',
                    border: recordsState.metric === metric.key ? '1px solid rgba(249,115,22,.55)' : '1px solid rgba(148,163,184,.18)',
                    background: 'rgba(30,41,59,.62)',
                    color: '#f8fafc',
                    cursor: 'pointer',
                  }}
                >
                  <span style={{display: 'block', color: '#94a3b8', fontSize: '11px'}}>{metric.label}</span>
                  <b style={{display: 'block', marginTop: '4px', fontSize: '16px'}}>{formatMetric(metric)}</b>
                  <span style={{display: 'block', marginTop: '4px', color: '#94a3b8', fontSize: '11px'}}>
                    {metric.count || 0} запис.
                  </span>
                </button>
              ))}
            </div>
          </div>
        );
      })}

      {recordsState.metric && (
        <div style={{marginTop: '8px', padding: '12px', borderRadius: '14px', background: 'rgba(15,23,42,.72)', border: '1px solid rgba(148,163,184,.18)'}}>
          <div style={{display: 'flex', justifyContent: 'space-between', gap: '8px', marginBottom: '8px'}}>
            <b style={{color: '#f8fafc'}}>Первичные записи</b>
            <button type="button" onClick={closeMetric} style={ghostButton}>Закрыть</button>
          </div>
          {recordsState.status === 'loading' && <p role="status" style={muted}>Загружаю первичные записи...</p>}
          {recordsState.status === 'error' && <p role="alert" style={alert}>{recordsState.error || 'Не удалось раскрыть показатель.'}</p>}
          {recordsState.status === 'empty' && <p role="status" style={muted}>По этому показателю первичных записей нет.</p>}
          {recordsState.status === 'ready' && (
            <>
              <p style={{...muted, marginBottom: '8px'}}>
                Сумма записей {recordsState.data?.unit === 'count' ? recordsState.data.recordSum : formatRub(recordsState.data?.recordSum)}
                {recordsState.data?.matched ? ' · сходится с итогом' : ' · нужна сверка'}
              </p>
              <ul style={{listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: '8px'}}>
                {recordsState.data.records.map((record) => (
                  <li key={record.type + '-' + record.id}>
                    <button
                      type="button"
                      onClick={() => openRecord(record)}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '10px 12px',
                        borderRadius: '12px',
                        border: '1px solid rgba(148,163,184,.18)',
                        background: 'rgba(30,41,59,.62)',
                        color: '#e2e8f0',
                        cursor: 'pointer',
                      }}
                    >
                      <b style={{display: 'block'}}>{record.title}</b>
                      <span style={{display: 'block', marginTop: '3px', color: '#94a3b8', fontSize: '12px'}}>
                        {record.documentType} · №{record.id} · {record.status || 'без статуса'} · {record.date || 'без даты'}
                        {record.amount != null ? ' · ' + formatRub(record.amount) : ''}
                      </span>
                      {(record.actor || record.basis) && (
                        <span style={{display: 'block', marginTop: '3px', color: '#cbd5e1', fontSize: '12px'}}>
                          {[record.actor, record.basis, record.previous ? 'было ' + record.previous : '']
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}

const muted = {margin: 0, color: '#94a3b8', fontSize: '13px'};
const alert = {margin: 0, color: '#fca5a5', fontSize: '13px'};
const ghostButton = {
  border: '1px solid rgba(148,163,184,.28)',
  background: 'rgba(30,41,59,.72)',
  color: '#e2e8f0',
  borderRadius: '10px',
  padding: '6px 10px',
  cursor: 'pointer',
};
