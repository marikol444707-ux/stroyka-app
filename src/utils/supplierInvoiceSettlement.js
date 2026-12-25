import { roundKopecks } from './formatMoney';

// Keep the face value of the original document. A credit changes the amount
// due, never the money paid. A linked shipment is not another invoice.
export function supplierInvoiceSettlement(invoice) {
  const original = Number(invoice.totalAmount ?? invoice.amount ?? 0);
  const paid = Number(invoice.paidAmount ?? 0);
  const credit = Number(invoice.creditAmount ?? 0);
  const effective = Number(invoice.effectiveAmount ?? (original - credit));
  const inactive = invoice.status === 'Аннулирован' || invoice.status === 'Аннулирована'
    || invoice.accountingRequired === false;
  return {
    original, paid, effective,
    debt: inactive ? 0 : Math.max(0, roundKopecks(invoice.remainingAmount ?? (effective - paid))),
    overpaid: inactive ? 0 : Math.max(0, roundKopecks(invoice.overpaidAmount ?? (paid - effective))),
  };
}
