import React from 'react';
import {ArrowLeftRight, BookOpen, Boxes, ClipboardCheck, ClipboardList, FileCheck, PackageCheck,
  Receipt, Truck, Warehouse, Wrench} from 'lucide-react';
import './logisticsDay.css';

const inventory = [
  ['Приёмка по накладной', 'invoices', PackageCheck],
  ['Остатки склада', 'main', Boxes],
  ['Выдача и возврат', 'move', ArrowLeftRight],
  ['Инструмент', 'tools', Wrench],
  ['Инвентаризация', 'inventory', ClipboardCheck],
  ['Склады', 'warehouses', Warehouse],
];

function QuickLinks({label, items, open}) {
  if (!open) return null;
  return (
    <nav className="logistics-links" aria-label={label}>
      {items.map(([title, tab, Icon, detail]) => (
        <button key={tab} type="button" onClick={() => open(tab)}>
          <Icon size={23} aria-hidden="true"/>
          <span>{title}</span>
          {detail && <small>{detail}</small>}
        </button>
      ))}
    </nav>
  );
}

export default function LogisticsDay({buyer, warehouse, supply, requests, approved, offers, invoices, children}) {
  const requestText = requests != null ? 'В работе: ' + requests : '';
  const offerText = offers != null ? 'Получено КП: ' + offers : '';
  const approvedLink = count => ['Утверждённые заявки' + (count != null ? ' · ' + count : ''), 'approved', FileCheck];
  const procurement = [
    ['Заявки и КП', 'all', ClipboardList, [requestText, offerText].filter(Boolean).join(' · ')],
    // An unavailable count (null) must not hide an accessible tab.
    ...(approved === undefined ? [] : [approvedLink(approved)]),
    ['Каталоги и цены', 'catalog', BookOpen],
    ['Поставки', 'deliveries', Truck],
    ['Счета', 'invoices', Receipt, invoices != null ? 'Не закрыто: ' + invoices : ''],
  ];
  const incoming = [
    approvedLink(requests),
    ['Поставки по заявкам', 'deliveries', Truck],
  ];
  const title = buyer ? 'Заявки и поставки' : 'Движение за смену';
  return (
    <div className="day-grid logistics-day">
      <section className="day-focus" aria-label={title}>
        <h2>{title}</h2>
        <QuickLinks label="Рабочие разделы снабженца" items={procurement} open={buyer}/>
        <QuickLinks label="Рабочие разделы кладовщика" items={inventory} open={warehouse}/>
        <QuickLinks label="Заявки и поставки кладовщика" items={incoming} open={supply}/>
      </section>
      <section className="day-focus" aria-label="Поручения и предупреждения">
        <h2>Требует внимания</h2>
        {children}
      </section>
    </div>
  );
}
