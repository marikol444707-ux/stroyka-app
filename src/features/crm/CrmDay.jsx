import React from 'react';
import { Inbox, CalendarDays, ListChecks, Clock, Plus } from 'lucide-react';
import { formatRub } from '../../utils/formatMoney';
import './crmDay.css';

const queues = [
  ['fresh', 'Новые', Inbox],
  ['today', 'На сегодня', CalendarDays],
  ['overdue', 'Просрочено', Clock],
  ['openTasks', 'С задачами', ListChecks],
];

export default function CrmDay({summary, counts, attention, onQueue, onNew, possibleOrders}) {
  return (
    <section className="crm-day" aria-label="Рабочий день менеджера">
      <div className="crm-day-title">
        <h2>Обращения клиентов</h2>
        <button type="button" onClick={onNew}><Plus size={18} aria-hidden="true"/>Новая заявка</button>
      </div>
      <p>Всего заявок — {summary.total} · В работе — {summary.open} · Без ответственного — {summary.noResponsible} · Потенциал — {formatRub(summary.budget)}</p>
      <div className="crm-day-queues">
        {queues.map(([key, label, Icon]) => (
          <button key={key} type="button" aria-pressed={!possibleOrders && attention === key}
            onClick={() => onQueue(!possibleOrders && attention === key ? '' : key)}>
            <Icon size={19} aria-hidden="true"/><strong>{counts[key]}</strong>
            <span>{label}</span>
          </button>
        ))}
      </div>
      <div role="status">{possibleOrders ? 'Возможные заказы' : 'Показано заявок с учётом фильтров — ' + summary.visible}</div>
    </section>
  );
}
