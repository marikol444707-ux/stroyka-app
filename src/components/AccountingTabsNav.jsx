import React from 'react';

const LABELS = {
  incoming: 'Входящие',
  supplierDocs: 'Документы поставщиков',
  contracts: 'Договоры',
  acts: 'Акты',
  saby: 'СБИС',
  payments: 'Платежи',
  cash: 'Касса',
  exchange: 'Обмен с 1С',
  performerClosing: 'Закрытие',
  salary: 'Зарплата',
  expenses: 'Авансовые отчёты',
  reconciliation: 'Сверка связей',
  audit: 'Аудит',
};

const SECTIONS = [
  ['Сводка', ['summary']],
  ['Документы', ['incoming', 'supplierDocs', 'contracts', 'acts', 'saby']],
  ['Деньги', ['payments', 'cash', 'exchange']],
  ['Расчёты с людьми', ['performerClosing', 'salary', 'expenses']],
  ['По объектам', ['documents']],
  ['Контроль', ['reconciliation', 'audit']],
];

export default function AccountingTabsNav({
  role, accountingTab, setAccountingTab, setShowForm, isLeadership, loadAuditLog, btnO, btnG,
}) {
  function visible(tab) {
    if (['cash', 'exchange', 'saby'].includes(tab)) return ['директор', 'бухгалтер'].includes(role);
    if (['salary', 'performerClosing', 'acts'].includes(tab)) return role !== 'зам_директора';
    return tab !== 'audit' || isLeadership;
  }

  function open(tab) {
    if (tab === accountingTab) return;
    setAccountingTab(tab);
    setShowForm(false);
    if (tab === 'audit') loadAuditLog();
  }

  const active = SECTIONS.find(([, tabs]) => tabs.includes(accountingTab) && visible(accountingTab));
  const row = { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 };
  const style = selected => ({
    ...(selected ? btnO : btnG), fontSize: 13, padding: '8px 12px', minHeight: 44,
    whiteSpace: 'normal', overflowWrap: 'anywhere', justifyContent: 'center',
  });

  return (
    <nav aria-label="Бухгалтерия">
      <div className="accounting-tabs-nav" style={row} role="group" aria-label="Разделы бухгалтерии">
        {SECTIONS.map(section => {
          const [label, tabs] = section;
          const selected = active === section;
          return (
            <button key={label} type="button" aria-pressed={selected} style={style(selected)}
              onClick={() => !selected && open(tabs.find(visible))}>
              {label}
            </button>
          );
        })}
      </div>
      {active && active[1].length > 1 && (
        <div className="accounting-tabs-nav" style={row} role="group" aria-label={active[0]}>
          {active[1].filter(visible).map(tab => (
            <button key={tab} type="button" aria-pressed={accountingTab === tab}
              style={style(accountingTab === tab)} onClick={() => open(tab)}>
              {LABELS[tab]}
            </button>
          ))}
        </div>
      )}
    </nav>
  );
}
