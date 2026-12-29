import React from 'react';
import { ACCOUNTING_SECTIONS as SECTIONS, isAccountingTabVisible } from '../features/accounting/accountingTabs';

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

export default function AccountingTabsNav({
  role, accountingTab, setAccountingTab, setShowForm, isLeadership, loadAuditLog, btnO, btnG,
}) {
  function visible(tab) {
    return isAccountingTabVisible(tab, role, isLeadership);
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
