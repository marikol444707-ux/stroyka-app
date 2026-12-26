import {signedPiecework} from '../utils/signedPiecework';
import {companyExpenseSummary,portfolioTotals,expenseBasis} from '../utils/projectEconomyUtils';
import React from 'react';
import { paymentPrimaryGap } from '../utils/paymentPrimaryGap';
import { isBrigadeReversal, isSupplierLedgerPayment, projectPaymentObjectCost, projectPaymentOutgoingAmount } from '../utils/projectPaymentUtils';
import {
  ACCOUNTING_INVOICE_STATUSES,
  accountingStatusGroupLabels,
  accountingQueueAmount,
  accountingQueueHint,
  buildAccountingInvoiceRows,
} from '../utils/accountingInvoices';
import { accountableOutflow, formatRub, roundKopecks } from '../utils/formatMoney';

const recordKey = (company, id) => {
  const scope = Number(company);
  const number = Number(id);
  return Number.isSafeInteger(scope) && scope > 0 && Number.isSafeInteger(number) && number > 0
    ? scope + ':' + number : null;
};

// Project payment ids and supplier operation ids belong to different tables.
function journalRows(payments, selectedCompanyId) {
  const seenPayments = new Set();
  const seenOperations = new Set();
  return (payments || []).filter(payment => {
    const company = payment.companyId ?? selectedCompanyId;
    const key = recordKey(company, payment.id);
    const operation = isSupplierLedgerPayment(payment) && recordKey(company, payment.operationId);
    if ((key && seenPayments.has(key)) || (operation && seenOperations.has(operation))) return false;
    if (key) seenPayments.add(key);
    if (operation) seenOperations.add(operation);
    return true;
  });
}

// paidAmount is a balance without operation ids. It cannot be combined
// with the cash journal or used to discard an offsetting refund.
function paymentCard(hasPayments, paid, balance, basis) {
  if (!hasPayments) return {value:formatRub(balance), hint:balance ? basis : null};
  const different = roundKopecks(paid) !== roundKopecks(balance);
  return {
    value:formatRub(paid),
    hint:different && balance ? `По журналу. ${basis} — ${formatRub(balance)}. Нужна сверка.` : null,
  };
}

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
  const portfolio = (projects || []).filter(project => !project.archived && (
    !Number(selectedCompanyId) || Number(project.companyId ?? project.company_id) === Number(selectedCompanyId)
  ));
  const activeProjectsCount = portfolio.filter(project => project.status === 'В работе').length;

  const payments = journalRows(projectPayments, selectedCompanyId);
  const paidReceipts = new Set();
  const totalPayIn = payments.reduce((sum, payment) => sum + (isSupplierLedgerPayment(payment) ? 0 : projectPaymentInAmount(payment)), 0);
  const outgoingProjectPayments = payments.filter(payment => projectPaymentOutgoingAmount(payment) !== 0);
  const totalProjectPaymentsOut = outgoingProjectPayments.reduce((sum, payment) => sum + projectPaymentObjectCost(payment, manualExpenses), 0);
  const projectPaymentsOutByPurpose = outgoingProjectPayments.reduce((acc, payment) => {
    const note = String(payment?.note || '').trim().toLowerCase();
    const amount = projectPaymentOutgoingAmount(payment);
    const receipt = recordKey(payment.companyId ?? selectedCompanyId, payment.ownExpenseId);
    if (isSupplierLedgerPayment(payment) || (!receipt && /^оплата сч[её]та/.test(note))) {
      acc.hasSuppliers = true;
      acc.suppliers += amount;
    } else if (receipt) {
      paidReceipts.add(receipt);
      acc.reimbursements += amount;
    } else if (isBrigadeReversal(payment) || note.startsWith('оплата бригаде') || note.startsWith('выплата исполнителю') || note.startsWith('оплата исполнителю')) {
      acc.hasBrigades = true;
      acc.brigades += amount;
    } else if (note.startsWith('возмещение')) acc.reimbursements += amount;
    else acc.other += amount;
    return acc;
  }, { suppliers: 0, brigades: 0, reimbursements: 0, other: 0 });
  const pendingOwnExpenses = (ownExpenses || [])
    .filter(expense => expense.status === 'Ожидает')
    .reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  // Count a receipt outside the payment journal only once. Never use an
  // amount, employee name or the payment's own primary key to infer a link.
  let visibleReimbursedOwnExpenses = projectPaymentsOutByPurpose.reimbursements;
  let missingReceiptIdentity = false;
  for (const expense of ownExpenses || []) {
    if (expense.status !== 'Возмещено') continue;
    const key = recordKey(expense.companyId ?? selectedCompanyId, expense.id);
    if (!key && projectPaymentsOutByPurpose.reimbursements) {
      missingReceiptIdentity = true;
      continue;
    }
    if (key && paidReceipts.has(key)) continue;
    if (key) paidReceipts.add(key);
    visibleReimbursedOwnExpenses += Number(expense.amount || 0);
  }
  const {direct, overhead} = companyExpenseSummary(portfolio, manualExpenses, ownExpenses, selectedCompanyId);
  const directObjectExpenses = expByCategory ? direct : (manualExpenses || [])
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
  const {hasSuppliers, hasBrigades, suppliers, brigades} = projectPaymentsOutByPurpose;
  const totals=portfolioTotals(portfolio,estimatesList,expByCategory||(()=>({})));
  const totalBudget=totals.budget;
  const showResults = (isLeadership || showCompanyResult) && canSeeProfit;
  const totalExpenses = expByCategory
    ? roundKopecks(totals.expenses + (showResults ? overhead : 0))
    : totalAccountable + totalProjectPaymentsOut + directObjectExpenses;
  const netProfit = !expByCategory ? totalPayIn - totalExpenses
    : totals.profit === null ? null : roundKopecks(totals.profit - overhead);
  const resultCard = (label, value, hint) => ({
    label, hint, value: value === null ? 'Нужна сверка выполнения' : formatRub(value),
    color: value === null ? C.warning : value >= 0 ? C.success : C.danger,
  });
  const accountingInvoiceRows = React.useMemo(
    () => buildAccountingInvoiceRows(invoices, warehouseInvoiceEstimateControl, { includeControls: false }),
    [invoices, warehouseInvoiceEstimateControl]
  );
  const gap = paymentPrimaryGap(outgoingProjectPayments, {
    invoices: accountingInvoiceRows, supplierInvoices, brigadeContracts, ownExpenses,
  });
  const primaryDocumentGap = gap
    ? { ...gap, status: 'Нет первички', label: 'Оплаты без первички', tab: 'payments' }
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
    { label: 'Активных проектов', value: activeProjectsCount + ' из ' + portfolio.length, color: C.accent },
    { label: 'Общий бюджет', value: formatRub(totalBudget), color: C.text },
    ...(expByCategory && isLeadership && canSeeProfit ? [{label:'По актам исполнителей', value: totals.closed===null ? 'Нужна сверка' : formatRub(totals.closed),color:C.success}] : []),
    { label: 'Поступило от заказчиков', value: formatRub(totalPayIn), color: C.success },
    { label: 'Оплачено поставщикам', ...paymentCard(hasSuppliers, suppliers, totalSuppliers, 'По счетам поставщиков'), color: C.warning },
    ...(canSeeProfit ? [{ label: 'Оплачено бригадам', ...paymentCard(hasBrigades, brigades, totalBrigades, 'По договорам бригад'), color: C.warning }] : []),
    { label: 'Платежи по журналу', value: formatRub(totalProjectPaymentsOut), color: C.danger },
    { label: 'Прямые расходы объектов', value: formatRub(directObjectExpenses), color: C.danger },
    { label: 'К возмещению сотрудникам', value: formatRub(pendingOwnExpenses), color: C.warning },
    { label: 'Возмещено сотрудникам', value: formatRub(visibleReimbursedOwnExpenses), color: C.textSec,
      hint: missingReceiptIdentity ? 'Чеки без идентификатора требуют сверки и не добавлены к платежам.' : null },
    ...(projectPaymentsOutByPurpose.other > 0 ? [{ label: 'Прочие выплаты', value: formatRub(projectPaymentsOutByPurpose.other), color: C.danger }] : []),
    ...(reports.length ? [
      {label:'Выдано по авансовым отчётам',value:formatRub(issuedReports),color:C.warning},
      {label:'Остаток по авансовым отчётам',value:formatRub(reportBalance),color:C.textSec},
    ] : []),
    { label: 'Выдано через подотчёт', value: formatRub(totalAccountable), color: C.warning },
    ...(expByCategory && showResults ? [
      {label: 'Расходы по объектам', value: formatRub(totals.expenses), color: C.danger},
      resultCard('Результат объектов', totals.profit, 'Подтверждённое выполнение за вычетом затрат объектов'),
      {label: 'Расходы без объекта', value: formatRub(overhead), color: C.danger,
        hint: 'Прямые расходы компании и возмещённые чеки без объекта'},
    ] : []),
    ...(isLeadership || showCompanyResult ? [{ label: isLeadership && !canSeeProfit ? 'Доступные расходы' : 'Всего расходов', value: formatRub(totalExpenses), color: C.danger }] : []),
    ...(showResults ? [resultCard('Чистая прибыль', netProfit,
      expByCategory ? 'Результат компании после расходов без объекта' : null)] : []),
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
            {cardItem.hint && <small style={{display:'block',color:C.textSec}}>{cardItem.hint}</small>}
          </div>
        ))}
      </div>
    </div>
  );
}
