import React from 'react';
import {ArrowDownRight, ArrowUpRight, ArrowRight, ChevronRight, Coins} from 'lucide-react';
import {formatRub} from '../../utils/formatMoney';
import {moscowTime, useCompanyZone} from '../../utils/moscowTime';
import './directorDay.css';

const balanceRows = [
  ['moneyTotal', 'Общий остаток', Coins],
  ['receivables', 'Нам должны', ArrowUpRight],
  ['payables', 'Мы должны', ArrowDownRight],
];

function Balance({summary, onDetails}) {
  const {state, openMetric} = summary;
  const ready = state.status === 'ready';
  const metrics = ready && Array.isArray(state.data?.metrics) ? state.data.metrics : [];
  const message = {
    loading: 'Загружаем финансовую сводку…',
    'select-company': 'Выберите одну компанию',
    error: 'Не удалось загрузить сводку',
  }[state.status];
  return (
    <section className="day-balance" aria-label="Финансовый баланс">
      <h2>Финансовый баланс</h2>
      {ready ? balanceRows.map(([key, label, Icon]) => {
        const value = metrics.find(metric => metric.key === key)?.amount;
        const known = value != null && String(value).trim() !== '' && Number.isFinite(Number(value));
        return (
          <button type="button" key={key} disabled={!known}
            onClick={() => { openMetric(key); onDetails(true); }}>
            <Icon size={21} aria-hidden="true"/>
            <span>{label}</span>
            <b>{known ? formatRub(value) : '—'}</b>
          </button>
        );
      }) : <p role="status">{message || 'Сводка недоступна'}</p>}
      {ready && <>
        <small>Остаток по всей компании<br/>{summary.includeArchived ? 'Долги с учётом архива' : 'Долги без архивных объектов'}</small>
        <button type="button" className="day-more" onClick={() => onDetails(false)}>
          Вся сводка <ArrowRight size={19} aria-hidden="true"/>
        </button>
      </>}
    </section>
  );
}

function spentBreakdownTitle(spent) {
  return 'Работы: ' + formatRub(spent.works)
    + '\nМатериалы: ' + formatRub(spent.materials)
    + (Number(spent.unexpected) > 0 ? '\nДоп.соглашения: ' + formatRub(spent.unexpected) : '');
}

export function DayProject({project, reading, budget, spent, profit, onOpen}) {
  const zone = useCompanyZone();
  const {percent, label} = reading;
  const spentTitle = spentBreakdownTitle(spent);
  return (
    <div className="day-project">
      <button type="button" onClick={onOpen}>
        <span><strong>{project.name}</strong><small>{project.client || 'Без заказчика'} · {project.status}</small></span>
        <span className="day-progress">
          {percent !== null && <progress value={percent} max={100} aria-label={'Готовность объекта ' + project.name}/>}
          <b>{percent === null ? '—' : percent + '%'}</b>
        </span>
        <ChevronRight size={17} aria-hidden="true"/>
      </button>
      <div className="day-caption">
        <span>{label}</span><span>Срок · {moscowTime(project.deadline, false, zone)}</span>
      </div>
      <details>
        <summary>Экономика объекта</summary>
        <div className="day-amounts">
          <span>Бюджет <b>{formatRub(budget)}</b></span>
          <span title={spentTitle}>Расходы <b>{formatRub(spent.total)}</b></span>
          {profit !== null && <span>Прибыль · {formatRub(profit)}</span>}
          <span>Работы: {formatRub(spent.works)}</span>
          <span>Материалы: {formatRub(spent.materials)}</span>
          {spent.unexpected > 0 && <span>Доп.соглашения: {formatRub(spent.unexpected)}</span>}
        </div>
      </details>
    </div>
  );
}

export default function DirectorDay({summary, onDetails, children}) {
  return (
    <div className="day-grid">
      <section className="day-focus" aria-label="Что требует внимания">
        <h2>Что требует внимания</h2>
        {children}
      </section>
      <Balance summary={summary} onDetails={onDetails}/>
    </div>
  );
}
