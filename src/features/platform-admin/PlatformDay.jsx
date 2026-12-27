import { useEffect, useRef } from 'react';
import { ArrowLeft, ArrowUpRight, Building2, ClipboardList, FileText, Headphones, HeartPulse, Layers, ShieldCheck, UserPlus } from 'lucide-react';
import './platformDay.css';

const metric = (label, value) => <>{label} — <strong>{value ?? 'нет данных'}</strong></>;

const workspaces = {
  system_owner: ['Обзор платформы', 'companies', 'system', 'followups'],
  platform_admin: ['Обслуживание аккаунтов', 'companies', 'demos', 'followups'],
  platform_support: ['Поддержка клиентов', 'followups', 'support', 'dataSupport'],
  billing_admin: ['Расчёты за сервис', 'payments', 'tariffs', 'followups'],
};

export default function PlatformDay({role, tabs, tab, select, totals, dashboard}) {
  const heading = useRef(null);
  const previous = useRef(tab);
  useEffect(() => {
    if (previous.current !== tab) heading.current?.focus();
    previous.current = tab;
  }, [tab]);

  const workspace = workspaces[role];
  if (!workspace || !tabs.some(item => item.id === 'dashboard')) return null;
  if (tab !== 'dashboard') {
    return <button type="button" ref={heading} className="platform-back" onClick={() => select('dashboard')}>
      <ArrowLeft size={18} aria-hidden="true" /> К обзору
    </button>;
  }
  const [title, ...order] = workspace;
  const cards = {
    companies: [Building2, 'Реестр компаний', metric('Клиентских аккаунтов', totals?.clients)],
    system: [HeartPulse, 'Состояние сервиса', 'Проверки и фоновые задачи'],
    demos: [UserPlus, 'Заявки на демо', metric('Новых заявок', dashboard?.newDemoRequests)],
    followups: [ClipboardList, 'Рабочая очередь', metric('Открытых задач', dashboard?.openFollowups)],
    support: [Headphones, 'Сеансы поддержки', 'Сроки и границы доступа'],
    dataSupport: [ShieldCheck, 'Разрешения на просмотр', 'Запросы и история'],
    payments: [FileText, 'Счета и оплаты', metric('Подписки истекают в ближайшие 7 дней', dashboard?.paymentExpiring)],
    tariffs: [Layers, 'Условия подписки', 'Тарифы платформы'],
  };
  return <section aria-labelledby="platform-day-title" className="platform-day">
    <h1 id="platform-day-title" ref={heading} tabIndex={-1}>{title}</h1>
    <div>
      {order.filter(id => tabs.some(item => item.id === id)).map(id => {
        const [Icon, label, description] = cards[id];
        return <button type="button" key={id} onClick={() => select(id)}>
          <Icon size={22} aria-hidden="true"/><ArrowUpRight size={18} aria-hidden="true"/>
          <b>{label}</b>
          <span>{description}</span>
        </button>;
      })}
    </div>
  </section>;
}
