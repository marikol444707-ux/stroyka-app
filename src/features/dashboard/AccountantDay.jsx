import React from 'react';
import {BookOpen, Calculator, Files, Inbox, Landmark, Receipt, Scale, Users, Wallet} from 'lucide-react';
import './accountantDay.css';

const registers = [
  ['Входящие документы', 'incoming', Inbox],
  ['Документы поставщиков', 'supplierDocs', Files],
  ['Платежи', 'payments', Landmark],
  ['Касса', 'cash', Wallet],
  ['Расчёты с исполнителями', 'performerClosing', Users],
  ['Зарплата', 'salary', Calculator],
  ['Авансовые отчёты', 'expenses', Receipt],
  ['Сводка и сверки', 'summary', Scale],
];

export default function AccountantDay({isMobile, accounting, supply, children}) {
  return (
    <div className="day-grid accountant-day">
      <section className="day-focus">
        <h2>Платежи и сверки</h2>
        <nav aria-label="Рабочие разделы бухгалтера"
          style={{gridTemplateColumns:isMobile?'repeat(2,minmax(0,1fr))':'repeat(3,minmax(0,1fr))'}}>
          {accounting && registers.map(([label,tab,Icon]) => (
            <button key={tab} type="button" onClick={() => accounting(tab)}>
              <Icon size={22} aria-hidden="true"/>{label}
            </button>
          ))}
          {supply && <button type="button" onClick={() => supply('invoices')}>
            <BookOpen size={22} aria-hidden="true"/>Счета поставщиков
          </button>}
        </nav>
      </section>
      <section className="day-focus" aria-label="Контроль бухгалтера">
        <h2>Поручения и документы</h2>
        {children}
      </section>
    </div>
  );
}
