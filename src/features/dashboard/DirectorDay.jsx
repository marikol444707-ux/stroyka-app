import React from 'react';
import {ArrowDownRight, ArrowUpRight, ArrowRight, ChevronRight, Coins} from 'lucide-react';
import {formatRub} from '../../utils/formatMoney';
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

export function DayProject({project, reading, budget, spent, profit, onOpen}) {
  const {percent, label} = reading;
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
        {percent !== null && <span>{percent < 40 ? "AI: низкий темп" : percent > 80 ? "AI: близко к сдаче" : "AI: темп в норме"}</span>}
        <span>{label}</span><span>Срок · {project.deadline || '—'}</span>
      </div>
      <details>
        <summary>Экономика объекта</summary>
        <div className="day-amounts">
          <span>Бюджет <b>{formatRub(budget)}</b></span>
          <span>Расходы <b>{formatRub(spent.total)}</b></span>
          {profit !== null && <span>Прибыль <b>{formatRub(profit)}</b></span>}
          <span>Работы <b>{formatRub(spent.works)}</b></span>
          <span>Материалы <b>{formatRub(spent.materials)}</b></span>
          {spent.unexpected > 0 && <span>Допсоглашения <b>{formatRub(spent.unexpected)}</b></span>}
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
