import React from 'react';

const ACCOUNTING_TAB_LABELS = {
  cash: 'Касса',
  saby: 'СБИС',
  exchange: 'Обмен с 1С',
  summary: '📊 Сводка',
  incoming: '📥 Входящие',
  supplierDocs: '📦 Документы поставщиков',
  contracts: '🧾 Договоры',
  acts: '📄 Акты',
  performerClosing: '📘 Закрытие',
  payments: '💸 Платежи',
  documents: '🏗 По объектам',
  salary: '👥 Зарплата',
  expenses: '💼 Авансовые',
  audit: '📜 Аудит',
};

export default function AccountingTabsNav({
  role,
  accountingTab,
  setAccountingTab,
  setShowForm,
  isLeadership,
  loadAuditLog,
  btnO,
  btnG,
}) {
  const tabs = ['summary', 'incoming', 'supplierDocs', 'contracts', 'acts', 'performerClosing', 'payments', 'cash', 'exchange', 'saby', 'documents', 'salary', 'expenses', 'audit']
    .filter(tab => !['cash','exchange','saby'].includes(tab) || ['директор','бухгалтер'].includes(role))
    .filter(tab => role !== 'зам_директора' || !['salary','performerClosing','acts'].includes(tab))
    .filter(tab => tab !== 'audit' || isLeadership);

  return (
    <div className="accounting-tabs-nav" style={{ display: 'flex', gap: '8px', marginBottom: '20px', flexWrap: 'wrap' }}>
      {tabs.map(tab => (
        <button
          key={tab}
          onClick={() => {
            setAccountingTab(tab);
            setShowForm(false);
            if (tab === 'audit') loadAuditLog();
          }}
          style={{ ...(accountingTab === tab ? btnO : btnG), fontSize: '12px', padding: '7px 12px' }}
        >
          {ACCOUNTING_TAB_LABELS[tab]}
        </button>
      ))}
    </div>
  );
}
