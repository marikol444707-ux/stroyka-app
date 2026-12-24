import { formatRub } from './formatMoney';
export const isSupplierLedgerPayment = payment => payment?.sourceKind === 'supplier_payment_ledger';

export const isBrigadeReversal = payment => Number.isSafeInteger(payment?.reversedBrigadePaymentId)
  && payment.reversedBrigadePaymentId > 0 && Number(payment.amount) < 0;

export const projectPaymentSignedAmountValue = (payment) => {
  const amount = Number(payment?.amount || 0);
  if (isSupplierLedgerPayment(payment) || isBrigadeReversal(payment)) return -amount;
  const note = String(payment?.note || '').trim().toLowerCase();
  const outgoing = (
    amount < 0
    || note.startsWith('оплата счёта')
    || note.startsWith('оплата счета')
    || note.startsWith('оплата исполнителю')
    || note.startsWith('оплата бригаде')
    || note.startsWith('возмещение')
    || note.startsWith('выплата исполнителю')
  );
  return outgoing ? -Math.abs(amount) : Math.max(0, amount);
};

// A linked customer reversal reduces receipts. The amount sign alone cannot
// distinguish this transaction from a payment to a performer.
const isLinkedReceipt = payment => [payment?.customerActDocumentId, payment?.reversedCustomerReceiptId]
  .some(id => Number.isSafeInteger(id) && id > 0);

export const projectPaymentIncomingAmount = payment => {
  if (isSupplierLedgerPayment(payment) || isBrigadeReversal(payment)) return 0;
  if (isLinkedReceipt(payment)) return Number(payment.amount || 0);
  return Math.max(0, projectPaymentSignedAmountValue(payment));
};

// Ledger reversals reduce supplier expense; they are not customer receipts.
export const projectPaymentOutgoingAmount = payment => {
  if (isSupplierLedgerPayment(payment) || isBrigadeReversal(payment)) return Number(payment.amount || 0);
  if (isLinkedReceipt(payment)) return 0;
  return Math.max(0, -projectPaymentSignedAmountValue(payment));
};

const positiveId = value => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

export const isDirectObjectExpense = expense => Boolean(expense)
  && !positiveId(expense.ownExpenseId ?? expense.own_expense_id)
  && expense.source !== 'own_expense';

// A payout is debt settlement only when its stored expense id is a direct
// object cost. A link to the hidden own-expense mirror still counts once,
// through the payout. Matching notes or descriptions is intentionally absent.
export const isWarehouseLinkedOwnExpense = expense => Boolean(expense)
  && positiveId(expense.linkedWarehouseInvoiceId ?? expense.linked_warehouse_invoice_id);

export const projectPaymentSettlesDirectExpense = (payment, expenses) => {
  const expenseId = positiveId(payment?.expenseId ?? payment?.expense_id);
  if (!expenseId || isSupplierLedgerPayment(payment)) return false;
  const paymentCompany = positiveId(payment?.companyId ?? payment?.company_id);
  const paymentProject = positiveId(payment?.projectId ?? payment?.project_id);
  return (expenses || []).some(expense => {
    const sameExpense = positiveId(expense.id) === expenseId;
    if (!sameExpense) return false;
    if (!isDirectObjectExpense(expense) && !isWarehouseLinkedOwnExpense(expense)) return false;
    const expenseCompany = positiveId(expense.companyId ?? expense.company_id);
    if (paymentCompany && expenseCompany && paymentCompany !== expenseCompany) return false;
    const expenseProject = positiveId(expense.projectId ?? expense.project_id);
    if (paymentProject && expenseProject && paymentProject !== expenseProject) return false;
    return true;
  });
};

export const projectPaymentObjectCost = (payment, expenses) => (
  projectPaymentSettlesDirectExpense(payment, expenses) ? 0 : projectPaymentOutgoingAmount(payment)
);

// Drop the payout only when this same total already includes that direct expense.
// A link to an expense counted on another screen must not turn every term into zero.
export const projectPaymentCostBesideDirectExpenses = (payment, countedDirectExpenses) => {
  const expenseId = positiveId(payment?.expenseId ?? payment?.expense_id);
  if (!expenseId || isSupplierLedgerPayment(payment)) return projectPaymentOutgoingAmount(payment);
  const counted = (countedDirectExpenses || []).some(expense => (
    (isDirectObjectExpense(expense) || isWarehouseLinkedOwnExpense(expense)) && positiveId(expense.id) === expenseId
  ));
  return counted ? 0 : projectPaymentOutgoingAmount(payment);
};

export const formatSignedRubValue = (amount) => (
  `${amount >= 0 ? '+' : '-'}${formatRub(Math.abs(amount))}`
);
