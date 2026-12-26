import {signedPiecework} from '../utils/signedPiecework';
import {portfolioTotals,expenseBasis} from '../utils/projectEconomyUtils';
import React from 'react';
import { isBrigadeReversal, isSupplierLedgerPayment, projectPaymentObjectCost, projectPaymentOutgoingAmount } from '../utils/projectPaymentUtils';
import {
  ACCOUNTING_INVOICE_STATUSES,
  accountingStatusGroupLabels,
  accountingQueueAmount,
  accountingQueueHint,
  buildAccountingInvoiceRows,
} from '../utils/accountingInvoices';
import { accountableOutflow, formatRub } from '../utils/formatMoney';

export default function AccountingSummaryPanel({
  canSeeProfit=true,
  C,
  card,
  projects, expByCategory, estimatesList,
  projectPayments,
  projectPaymentInAmount,
  ownExpenses,
  manualExpenses,
  accountablePayments,
  expenseReports, selectedCompanyId, staff, interimActs,
  supplierInvoices,
  brigadeContracts,
  piecework,
  isLeadership,
  showCompanyResult = false,
  invoices,
  warehouseInvoiceEstimateControl,
  setAccountingTab,
}) {
  const activeProjectsCount = (projects || []).filter(project => project.status === 'В работе').length;

  const totalPayIn = (projectPayments || []).reduce((sum, payment) => sum + (isSupplierLedgerPayment(payment) ? 0 : projectPaymentInAmount(payment)), 0);
  const outgoingProjectPayments = (projectPayments || []).filter(payment => projectPaymentOutgoingAmount(payment) !== 0);
  const totalProjectPaymentsOut = outgoingProjectPayments.reduce((sum, payment) => sum + projectPaymentObjectCost(payment, manualExpenses), 0);
  const projectPaymentsOutByPurpose = outgoingProjectPayments.reduce((acc, payment) => {
    const note = String(payment?.note || '').trim().toLowerCase();
    const amount = projectPaymentOutgoingAmount(payment);
    if (isSupplierLedgerPayment(payment) || note.startsWith('оплата счёта')) acc.suppliers += amount;
    else if (isBrigadeReversal(payment) || note.startsWith('оплата бригаде') || note.startsWith('выплата исполнителю')) acc.brigades += amount;
    else if (note.startsWith('возмещение')) acc.reimbursements += amount;
    else acc.other += amount;
    return acc;
  }, { suppliers: 0, brigades: 0, reimbursements: 0, other: 0 });
  const pendingOwnExpenses = (ownExpenses || [])
    .filter(expense => expense.status === 'Ожидает')
    .reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const reimbursedOwnExpenses = (ownExpenses || [])
    .filter(expense => expense.status === 'Возмещено')
    .reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const directObjectExpenses = (manualExpenses || [])
    .filter(expense => !expense.ownExpenseId && expense.source !== 'own_expense')
    .reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const reports = (expenseReports || []).filter(r=>Number(selectedCompanyId)>0 &&
    Number(r.companyId)===Number(selectedCompanyId) && ['На утверждении','Утверждён'].includes(r.status));
  const issuedReports = reports.reduce((s,r)=>s+Number(r.issuedAmount||0),0);
  const reportBalance = reports.reduce((s,r)=>s+Number(r.balance||0),0);
  const totalAccountable = (accountablePayments || []).reduce((sum, payment) => sum + accountableOutflow(payment), 0);
  const totalSuppliers = (supplierInvoices || []).reduce((sum, invoice) => sum + Number(invoice.paidAmount || 0), 0);
  const totalBrigades = (brigadeContracts || []).reduce((sum, contract) => sum + Number(contract.paidAmount || 0), 0);
  const ledger = signedPiecework(selectedCompanyId,staff,interimActs,piecework);
  const totalPiecework = [...ledger.rows,...ledger.journal].reduce((sum, row) => sum + Number(row.total || 0), 0);
  const visibleSupplierPaid = Math.max(totalSuppliers, projectPaymentsOutByPurpose.suppliers);
  const visibleBrigadePaid = Math.max(totalBrigades, projectPaymentsOutByPurpose.brigades);
  const visibleReimbursedOwnExpenses = Math.max(reimbursedOwnExpenses, projectPaymentsOutByPurpose.reimbursements);
  const totals=portfolioTotals((projects||[]).filter(p=>!p.archived),estimatesList,expByCategory||(()=>({})));
  const totalBudget=totals.budget;
  const totalExpenses=expByCategory ? totals.expenses : totalAccountable + totalProjectPaymentsOut + directObjectExpenses;
  const netProfit=expByCategory ? totals.profit : totalPayIn-totalExpenses;
  const accountingInvoiceRows = React.useMemo(
    () => buildAccountingInvoiceRows(invoices, warehouseInvoiceEstimateControl, { includeControls: false }),
    [invoices, warehouseInvoiceEstimateControl]
  );
  const checkedPrimaryRows = accountingInvoiceRows.filter(row => row.status !== 'Нет фото');
  const primaryDocumentGap = totalProjectPaymentsOut > 0 && checkedPrimaryRows.length === 0
    ? {
        status: 'Нет первички',
        label: 'Оплаты без первички',
        count: outgoingProjectPayments.length,
        amount: totalProjectPaymentsOut,
        tab: 'payments',
      }
    : null;
  const invoiceQueueCards = ACCOUNTING_INVOICE_STATUSES
    .map(status => {
      const rows = accountingInvoiceRows.filter(row => row.status === status);
      const hint = accountingQueueHint(status, rows);
      const amount = rows.reduce((sum, row) => sum + accountingQueueAmount(row), 0);
      return { status, count: rows.length, amount, hint };
    })
    .filter(item => item.count > 0 || ['Нет фото', 'На проверке', 'К оплате'].includes(item.status));
  if (primaryDocumentGap) invoiceQueueCards.unshift(primaryDocumentGap);

  const cards = [
    { label: 'Активных проектов', value: activeProjectsCount + ' из ' + (projects || []).length, color: C.accent },
    { label: 'Общий бюджет', value: formatRub(totalBudget), color: C.text },
    ...(expByCategory && isLeadership && canSeeProfit ? [{label:'По актам исполнителей', value: totals.closed===null ? 'Нужна сверка' : formatRub(totals.closed),color:C.success}] : []),
    { label: 'Поступило от заказчиков', value: formatRub(totalPayIn), color: C.success },
    { label: 'Оплачено поставщикам', value: formatRub(visibleSupplierPaid), color: C.warning },
    ...(canSeeProfit ? [{ label: 'Оплачено бригадам', value: formatRub(visibleBrigadePaid), color: C.warning }] : []),
    { label: 'Платежи по журналу', value: formatRub(totalProjectPaymentsOut), color: C.danger },
    { label: 'Прямые расходы объектов', value: formatRub(directObjectExpenses), color: C.danger },
    { label: 'К возмещению сотрудникам', value: formatRub(pendingOwnExpenses), color: C.warning },
    { label: 'Возмещено сотрудникам', value: formatRub(visibleReimbursedOwnExpenses), color: C.textSec },
    ...(projectPaymentsOutByPurpose.other > 0 ? [{ label: 'Прочие выплаты', value: formatRub(projectPaymentsOutByPurpose.other), color: C.danger }] : []),
    ...(reports.length ? [
      {label:'Выдано по авансовым отчётам',value:formatRub(issuedReports),color:C.warning},
      {label:'Остаток по авансовым отчётам',value:formatRub(reportBalance),color:C.textSec},
    ] : []),
    { label: 'Выдано через подотчёт', value: formatRub(totalAccountable), color: C.warning },
    ...(isLeadership || showCompanyResult ? [{ label: isLeadership && !canSeeProfit ? 'Доступные расходы' : 'Всего расходов', value: formatRub(totalExpenses), color: C.danger }] : []),
    ...((isLeadership && canSeeProfit) || (showCompanyResult && canSeeProfit) ? [{ label: 'Чистая прибыль', value: netProfit===null ? 'Нужна сверка выполнения' : formatRub(netProfit), color: netProfit >= 0 ? C.success : C.danger }] : []),
    ...(canSeeProfit ? [{ label: 'Зарплата-сделка (начислено)', value: formatRub(totalPiecework), color: C.textSec }] : []),
  ];

  return (
    <div>
      <b style={{ color: C.text, fontSize: '15px', fontWeight: '700', display: 'block', marginBottom: '15px' }}>
        📊 Финансовая сводка по компании
        {expByCategory && <small style={{display:'block'}}>{expenseBasis}</small>}
      </b>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: '10px', marginBottom: '20px' }}>
        {invoiceQueueCards.map(item => {
          const isPrimaryGap = item.status === 'Нет первички';
          const color = isPrimaryGap ? C.danger : item.status === 'Нет фото' ? C.danger : item.status === 'К оплате' ? C.accent : item.status === 'Оплачена' ? C.success : C.warning;
          const bg = isPrimaryGap ? C.dangerLight : item.status === 'Нет фото' ? C.dangerLight : item.status === 'К оплате' ? C.accentLight : item.status === 'Оплачена' ? C.successLight : C.warningLight;
          const border = isPrimaryGap ? C.dangerBorder : item.status === 'Нет фото' ? C.dangerBorder : item.status === 'К оплате' ? C.accentBorder : item.status === 'Оплачена' ? C.successBorder : C.warningBorder;
          return (
            <button
              key={item.status}
              onClick={() => setAccountingTab && setAccountingTab(item.tab || 'incoming')}
              style={{ ...card, padding: '14px', textAlign: 'left', cursor: 'pointer', backgroundColor: bg, border: '1.5px solid ' + border }}
            >
              <p style={{ color, fontSize: '11px', margin: '0 0 5px', fontWeight: 800 }}>{item.label || accountingStatusGroupLabels[item.status]}</p>
              <b style={{ color, fontSize: '18px' }}>{item.count}</b>
              <span style={{ display: 'block', color, fontSize: '11px', marginTop: '3px' }}>{item.hint || formatRub(item.amount)}</span>
            </button>
          );
        })}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: '12px', marginBottom: '20px' }}>
        {cards.map(cardItem => (
          <div key={cardItem.label} style={{ ...card, padding: '16px' }}>
            <p style={{ color: C.textSec, fontSize: '11px', margin: '0 0 6px' }}>{cardItem.label}</p>
            <b style={{ color: cardItem.color, fontSize: '18px' }}>{cardItem.value}</b>
          </div>
        ))}
      </div>
    </div>
  );
}
