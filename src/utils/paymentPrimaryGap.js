import { invoicePhotos } from './accountingInvoices';
import { isBrigadeReversal, isSupplierLedgerPayment, projectPaymentOutgoingAmount } from './projectPaymentUtils';

const positive = value => Number.isSafeInteger(value) && value > 0;
const key = (company, kind, id) => positive(company) && positive(id) ? `${company}/${kind}/${id}` : null;

function documentKeys({ invoices, supplierInvoices, brigadeContracts, ownExpenses }) {
  const documents = new Set();
  const add = (kind, row) => {
    const id = key(row.companyId ?? row.company_id, kind, row.id);
    if (id) documents.add(id);
  };
  for (const { invoice, photos, status } of invoices) {
    const stored = invoice.accountingStatus || invoice.accounting_status || status;
    if (photos.length && ['К оплате', 'Частично оплачена', 'Оплачена', 'Расчёты по счёту'].includes(stored)) {
      add('warehouse', invoice);
    }
  }
  for (const row of supplierInvoices || []) {
    if (['Утверждён', 'Частично оплачен', 'Оплачен'].includes(row.status)) add('invoice', row);
  }
  for (const row of brigadeContracts || []) {
    if (row.status === 'Подписан') add('brigade_contract', row);
  }
  for (const row of ownExpenses || []) {
    if (row.status === 'Возмещено' && invoicePhotos(row).length) add('receipt', row);
  }
  return documents;
}

// The summary counts cash transactions, including reimbursements that are not
// a second project cost. Only an explicit reversal removes an original.
export function paymentPrimaryGap(payments, sources) {
  const documents = documentKeys(sources);
  const cancelled = new Set();
  for (const row of payments) {
    if (isBrigadeReversal(row)) cancelled.add(key(row.companyId, 'payment', row.reversedBrigadePaymentId));
    if (isSupplierLedgerPayment(row) && row.operationKind === 'reversal' && row.amount < 0) {
      cancelled.add(key(row.companyId, 'operation', row.reversesId));
    }
  }
  cancelled.delete(null);

  let count = 0;
  let cents = 0;
  for (const row of payments) {
    const amount = projectPaymentOutgoingAmount(row);
    if (!(amount > 0)) continue;
    const supplier = isSupplierLedgerPayment(row);
    const original = supplier ? key(row.companyId, 'operation', row.operationId) : key(row.companyId, 'payment', row.id);
    if (cancelled.has(original)) continue;

    const basis = row.paymentBasis;
    if (supplier) {
      if (row.operationKind === 'payment' && positive(row.operationId) &&
          ['invoice', 'warehouse'].includes(basis?.kind) && documents.has(key(row.companyId, basis.kind, basis.id))) continue;
    } else {
      if (row.npdReceipt?.number && row.npdReceipt.date) continue;
      if (documents.has(key(row.companyId, 'receipt', row.ownExpenseId))) continue;
      if (basis?.kind === 'brigade_contract' && documents.has(key(row.companyId, basis.kind, basis.id))) continue;
    }
    count += 1;
    cents += Math.round(amount * 100);
  }
  return count ? { count, amount: cents / 100 } : null;
}
