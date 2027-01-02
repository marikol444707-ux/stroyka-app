import React from 'react';
import {formatRub} from '../../utils/formatMoney';
import {formatRuDate} from '../../utils/ruDate';
import {ruCount} from '../../utils/ruPlural';

const GROUP_LABELS = {
  balances: 'Остатки',
  obligations: 'Обязательства',
  deviations: 'Отклонения',
};

// Present the canonical metrics in six management sections; do not sum
// overlapping money/overdue/deviation indicators into another total.
const DIRECTOR_GROUPS = [
  {id: 'money', label: 'Деньги', keys: ['moneyTotal', 'cash', 'bank', 'internalTransfers']},
  {id: 'receivables', label: 'Нам должны', keys: ['receivables']},
  {id: 'payables', label: 'Мы должны', keys: ['payables']},
  {id: 'projects', label: 'Объекты', keys: []},
  {id: 'result', label: 'Результат', keys: ['budgetDeviation', 'estimateDeviation']},
  {id: 'attention', label: 'Внимание', keys: ['overdueInvoices', 'overdueActs', 'overduePayouts', 'deadlineOverdue', 'overspend']},
];

const formatMetric = (metric) => {
  if (!metric || metric.amount == null || metric.amount === '') return '—';
  if (metric.unit === 'count') return String(metric.amount);
  return formatRub(metric.amount);
};

export default function DirectorSummaryPanel({
  title = 'Сводка директора',
  summaryRef, recordsRef,
  summaryState = {},
  recordsState = {},
  onOpenMetric,
  onCloseMetric,
  onOpenRecord,
  onOpenHistory,
  projectStats = null,
  includeArchived,
  onChangeArchive,
  isMobile = false,
}) {
  const status = summaryState.status || 'idle';
  if (status === 'idle') return null;

  const openMetric = typeof onOpenMetric === 'function' ? onOpenMetric : () => {};
  const closeMetric = typeof onCloseMetric === 'function' ? onCloseMetric : () => {};
  const openRecord = typeof onOpenRecord === 'function' ? onOpenRecord : () => {};
  const openHistory = typeof onOpenHistory === 'function' ? onOpenHistory : () => {};
  const metrics = Array.isArray(summaryState.data?.metrics) ? summaryState.data.metrics : [];
  const selectedLabel = metrics.find(item => item.key === recordsState.metric)?.label;
  const directorView = Boolean(projectStats);
  const groups = directorView ? DIRECTOR_GROUPS.map(group => ({
    ...group,
    items: group.keys.map(key => metrics.find(metric => metric.key === key)).filter(Boolean),
  })) : ['balances', 'obligations', 'deviations'].map(id => ({
    id, label: GROUP_LABELS[id], items: metrics.filter(metric => metric.group === id),
  })).filter(group => group.items.length);
  const knownKeys = new Set(DIRECTOR_GROUPS.flatMap(group => group.keys));
  // Future canonical metrics remain available rather than silently disappearing.
  if (directorView) groups.find(group => group.id === 'attention').items.push(
    ...metrics.filter(metric => !knownKeys.has(metric.key)),
  );


  return (
    <section
      ref={summaryRef} tabIndex={summaryRef ? -1 : undefined}
      aria-label={title}
      style={{
        marginBottom: isMobile ? '12px' : '20px',
        overflowWrap: 'anywhere',
        background: 'var(--day-card, rgba(17,24,39,.88))',
        border: '1px solid var(--day-line, rgba(148,163,184,.18))',
        borderRadius: isMobile ? '14px' : '22px',
        padding: isMobile ? '12px' : '20px',
      }}
    >
      <div style={{display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', marginBottom: '12px'}}>
        <div>
          <h2 style={{margin: 0, fontSize: isMobile ? '16px' : '18px', color: 'var(--day-ink, #f8fafc)'}}>{title}</h2>
          <p style={{margin: '4px 0 0', color: 'var(--day-muted, #94a3b8)', fontSize: '12px'}}>
            Остатки, обязательства и отклонения раскрываются до первичных записей
          </p>
          {summaryState.data?.generatedOn && (
            <p style={{...muted, marginTop: '6px'}}>Данные на {formatRuDate(summaryState.data.generatedOn)}
              {typeof summaryState.data.includeArchived === 'boolean' &&
                ' · Архивные объекты: ' + (summaryState.data.includeArchived ? 'включены' : 'исключены')}
            </p>
          )}
        </div>
        {summaryState.data?.historyCount > 0 && (
          <button type="button" onClick={openHistory} style={ghostButton}>
            История · {summaryState.data.historyCount}
          </button>
        )}
      </div>

      {typeof includeArchived === 'boolean' && typeof onChangeArchive === 'function' && status !== 'select-company' && (
        <div style={{display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '12px'}}>
          <label htmlFor="director-summary-archive" style={{color: 'var(--day-ink, #cbd5e1)', fontSize: '13px'}}>Объекты в финансовой сводке</label>
          <select id="director-summary-archive" value={includeArchived ? 'all' : 'active'}
            onChange={event => onChangeArchive(event.target.value === 'all')}
            style={{...ghostButton, minHeight: 44, maxWidth: '100%', minWidth: 0}}>
            <option value="all">Все объекты, включая архив</option>
            <option value="active">Без архивных объектов</option>
          </select>
          <p style={{...muted, flex: '1 1 100%'}}>Остатки кассы и банковских счетов — по всей компании.</p>
        </div>
      )}

      {status === 'loading' && <p role="status" style={muted}>Загружаю остатки, обязательства и отклонения...</p>}
      {status === 'select-company' && <p role="status" style={muted}>Выберите одну компанию, чтобы увидеть её сводку.</p>}
      {status === 'error' && <p role="alert" style={alert}>{summaryState.error || 'Не удалось загрузить сводку.'}</p>}
      {status === 'ready' && metrics.length === 0 && <p role="status" style={muted}>По выбранной компании пока нет показателей.</p>}

      {status === 'ready' && (
        <div style={directorView ? {
          display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'repeat(auto-fit,minmax(min(100%,300px),1fr))',
          gap: '10px', alignItems: 'start',
        } : undefined}>
          {groups.map(group => (
            <section key={group.id} aria-label={group.label} style={{
              minWidth: 0, marginBottom: directorView ? 0 : '14px',
              ...(directorView ? { padding: '10px', borderRadius: '14px', border: '1px solid var(--day-line, rgba(148,163,184,.18))' } : {}),
            }}>
              <h3 style={{margin: '0 0 8px', color: 'var(--day-ink, #cbd5e1)', fontSize: directorView ? '15px' : '13px'}}>{group.label}</h3>
              {directorView && group.id === 'projects' ? (
                <>
                  <p style={{...muted, marginBottom: '8px'}}>Оперативная сводка: только активные объекты</p>
                  {projectStats}
                </>
              ) : (
                <>
                  {directorView && group.id === 'result' && <p style={{...muted, marginBottom: '8px'}}>Отклонения плана и факта, не прибыль</p>}
                  {!group.items.length && <p style={muted}>Нет данных</p>}
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'repeat(auto-fit,minmax(min(100%,140px),1fr))',
                    gap: '8px',
                  }}>
                    {group.items.map(metric => (
                      <button
                        type="button"
                        key={metric.key}
                        onClick={() => openMetric(metric.key)}
                        aria-pressed={recordsState.metric === metric.key}
                        style={{
                          textAlign: 'left',
                          padding: '12px',
                          minWidth: 0,
                          minHeight: 44,
                          overflowWrap: 'anywhere',
                          ...(directorView && metric.key === 'moneyTotal' ? {gridColumn: '1 / -1'} : {}),
                          borderRadius: '14px',
                          border: recordsState.metric === metric.key ? '1px solid var(--day-green, rgba(249,115,22,.55))' : '1px solid var(--day-line, rgba(148,163,184,.18))',
                          background: recordsState.metric === metric.key
                            ? 'var(--day-hover, rgba(30,41,59,.62))' : 'var(--day-paper, rgba(30,41,59,.62))',
                          color: 'var(--day-ink, #f8fafc)',
                          cursor: 'pointer',
                        }}
                      >
                        <span style={{display: 'block', color: 'var(--day-muted, #94a3b8)', fontSize: '13px'}}>{metric.label}</span>
                        <b style={{display: 'block', marginTop: '4px', fontSize: '16px'}}>{formatMetric(metric)}</b>
                        {metric.count != null && <span style={{display: 'block', marginTop: '4px', color: 'var(--day-muted, #94a3b8)', fontSize: '13px'}}>
                          {ruCount(metric.count, 'запись', 'записи', 'записей')}
                        </span>}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </section>
          ))}
        </div>
      )}

      {recordsState.metric && (
        <div role="region" aria-label={selectedLabel ? 'Первичные записи · ' + selectedLabel : 'Первичные записи'}
          ref={recordsRef} tabIndex={recordsRef ? -1 : undefined} style={{marginTop: '8px', padding: '12px', borderRadius: '14px', background: 'var(--day-paper, rgba(15,23,42,.72))', border: '1px solid var(--day-line, rgba(148,163,184,.18))'}}>
          <div style={{display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '8px'}}>
            <div>
              <b style={{color: 'var(--day-ink, #f8fafc)'}}>Первичные записи</b>
              {selectedLabel && <p style={{...muted, marginTop: '4px'}}>{selectedLabel}</p>}
            </div>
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
              <ul style={{listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: '8px'}}>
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
                        border: '1px solid var(--day-line, rgba(148,163,184,.18))',
                        background: 'var(--day-paper, rgba(30,41,59,.62))',
                        color: 'var(--day-ink, #e2e8f0)',
                        cursor: 'pointer',
                      }}
                    >
                      <b style={{display: 'block'}}>{record.title}</b>
                      <span style={{display: 'block', marginTop: '3px', color: 'var(--day-muted, #94a3b8)', fontSize: '12px'}}>
                        {record.documentType} · №{record.id} · {record.status || 'без статуса'} · {formatRuDate(record.date) || 'без даты'}
                        {record.amount != null ? ' · ' + formatRub(record.amount) : ''}
                      </span>
                      {(record.actor || record.basis) && (
                        <span style={{display: 'block', marginTop: '3px', color: 'var(--day-ink, #cbd5e1)', fontSize: '12px'}}>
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

const muted = {margin: 0, color: 'var(--day-muted, #94a3b8)', fontSize: '13px'};
const alert = {margin: 0, color: 'var(--day-danger, #fca5a5)', fontSize: '13px'};
const ghostButton = {
  border: '1px solid var(--day-line, rgba(148,163,184,.28))',
  background: 'var(--day-card, rgba(30,41,59,.72))',
  color: 'var(--day-ink, #e2e8f0)',
  borderRadius: '10px',
  padding: '6px 10px',
  minHeight: 44,
  cursor: 'pointer',
};
