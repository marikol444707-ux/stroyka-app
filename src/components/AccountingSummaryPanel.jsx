import React from 'react';
import { isSupplierLedgerPayment, projectPaymentObjectCost, projectPaymentOutgoingAmount } from '../utils/projectPaymentUtils';
import {
  ACCOUNTING_INVOICE_STATUSES,
  accountingStatusGroupLabels,
  buildAccountingInvoiceRows,
} from '../utils/accountingInvoices';
import { formatRub } from '../utils/formatMoney';

export default function AccountingSummaryPanel({
  C,
  card,
  projects,
  projectPayments,
  projectPaymentInAmount,
  ownExpenses,
  manualExpenses,
  accountablePayments,
  supplierInvoices,
  brigadeContracts,
  piecework,
  isLeadership,
  invoices,
  warehouseInvoiceEstimateControl,
  setAccountingTab,
}) {
  const activeProjectsCount = (projects || []).filter(project => project.status === 'В работе').length;
  const totalBudget = (projects || []).reduce((sum, project) => sum + Number(project.budget || 0), 0);
  const totalPayIn = (projectPayments || []).reduce((sum, payment) => sum + (isSupplierLedgerPayment(payment) ? 0 : projectPaymentInAmount(payment)), 0);
  const outgoingProjectPayments = (projectPayments || []).filter(payment => projectPaymentOutgoingAmount(payment) !== 0);
  const totalProjectPaymentsOut = outgoingProjectPayments.reduce((sum, payment) => sum + projectPaymentObjectCost(payment, manualExpenses), 0);
  const projectPaymentsOutByPurpose = outgoingProjectPayments.reduce((acc, payment) => {
    const note = String(payment?.note || '').trim().toLowerCase();
    const amount = projectPaymentOutgoingAmount(payment);
    if (isSupplierLedgerPayment(payment) || note.startsWith('оплата счёта')) acc.suppliers += amount;
    else if (note.startsWith('оплата бригаде') || note.startsWith('выплата исполнителю')) acc.brigades += amount;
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
  const totalAccountable = (accountablePayments || []).reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  const totalSuppliers = (supplierInvoices || []).reduce((sum, invoice) => sum + Number(invoice.paidAmount || 0), 0);
  const totalBrigades = (brigadeContracts || []).reduce((sum, contract) => sum + Number(contract.paidAmount || 0), 0);
  const totalPiecework = (piecework || []).reduce((sum, row) => sum + Number(row.total || 0), 0);
  const visibleSupplierPaid = Math.max(totalSuppliers, projectPaymentsOutByPurpose.suppliers);
  const visibleBrigadePaid = Math.max(totalBrigades, projectPaymentsOutByPurpose.brigades);
  const visibleReimbursedOwnExpenses = Math.max(reimbursedOwnExpenses, projectPaymentsOutByPurpose.reimbursements);
  const totalExpenses = totalAccountable + totalProjectPaymentsOut + directObjectExpenses;
  const netProfit = totalPayIn - totalExpenses;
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
      const amount = rows.reduce((sum, row) => sum + (row.status === 'Оплачена' ? row.paidAmount : row.debt || row.amount), 0);
      return { status, count: rows.length, amount };
    })
    .filter(item => item.count > 0 || ['Нет фото', 'На проверке', 'К оплате'].includes(item.status));
  if (primaryDocumentGap) invoiceQueueCards.unshift(primaryDocumentGap);

  const cards = [
    { label: 'Активных проектов', value: activeProjectsCount + ' из ' + (projects || []).length, color: C.accent },
    { label: 'Общий бюджет', value: formatRub(Math.round(totalBudget)), color: C.text },
    { label: 'Поступило от заказчиков', value: formatRub(Math.round(totalPayIn)), color: C.success },
    { label: 'Оплачено поставщикам', value: formatRub(Math.round(visibleSupplierPaid)), color: C.warning },
    { label: 'Оплачено бригадам', value: formatRub(Math.round(visibleBrigadePaid)), color: C.warning },
    { label: 'Платежи по журналу', value: formatRub(Math.round(totalProjectPaymentsOut)), color: C.danger },
    { label: 'Прямые расходы объектов', value: formatRub(Math.round(directObjectExpenses)), color: C.danger },
    { label: 'К возмещению сотрудникам', value: formatRub(Math.round(pendingOwnExpenses)), color: C.warning },
    { label: 'Возмещено сотрудникам', value: formatRub(Math.round(visibleReimbursedOwnExpenses)), color: C.textSec },
    ...(projectPaymentsOutByPurpose.other > 0 ? [{ label: 'Прочие выплаты', value: formatRub(Math.round(projectPaymentsOutByPurpose.other)), color: C.danger }] : []),
    { label: 'Выдано сотрудникам (все типы)', value: formatRub(Math.round(totalAccountable)), color: C.warning },
    ...(isLeadership ? [{ label: 'Всего расходов', value: formatRub(Math.round(totalExpenses)), color: C.danger }] : []),
    ...(isLeadership ? [{ label: 'Чистая прибыль', value: formatRub(Math.round(netProfit)), color: netProfit >= 0 ? C.success : C.danger }] : []),
    { label: 'Зарплата-сделка (начислено)', value: formatRub(Math.round(totalPiecework)), color: C.textSec },
  ];

  return (
    <div>
      <b style={{ color: C.text, fontSize: '15px', fontWeight: '700', display: 'block', marginBottom: '15px' }}>
        📊 Финансовая сводка по компании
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
              <span style={{ display: 'block', color, fontSize: '11px', marginTop: '3px' }}>{formatRub(Math.round(item.amount))}</span>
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
