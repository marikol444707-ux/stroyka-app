import { supplierInvoiceSettlement } from './supplierInvoiceSettlement';

test('invoice, partial payment, credit and refund keep one remainder', () => {
  const invoice = { amount: 200, totalAmount: 200, paidAmount: 0, status: 'Утверждён' };
  expect(supplierInvoiceSettlement(invoice).debt).toBe(200);

  const partial = { ...invoice, paidAmount: 120, remainingAmount: 80, status: 'Частично оплачен' };
  expect(supplierInvoiceSettlement(partial).debt).toBe(80);

  const credited = {
    ...partial, creditAmount: 40, effectiveAmount: 160, remainingAmount: 40,
  };
  expect(supplierInvoiceSettlement(credited)).toMatchObject({ effective: 160, paid: 120, debt: 40 });

  const refunded = { ...credited, paidAmount: 95, remainingAmount: 65 };
  expect(supplierInvoiceSettlement(refunded).debt).toBe(65);
});

test('server remainder wins over a local paid subtraction', () => {
  const invoice = {
    amount: 200, paidAmount: 120, effectiveAmount: 160,
    remainingAmount: 40, overpaidAmount: 0, status: 'Частично оплачен',
  };
  expect(supplierInvoiceSettlement(invoice).debt).toBe(40);
});

test('cancelled invoice and a repeated read leave no hanging debt', () => {
  const cancelled = {
    amount: 200, paidAmount: 50, creditAmount: 20, remainingAmount: 130,
    status: 'Аннулирован',
  };
  expect(supplierInvoiceSettlement(cancelled).debt).toBe(0);
  expect(supplierInvoiceSettlement(cancelled).overpaid).toBe(0);
  expect(supplierInvoiceSettlement({ ...cancelled, remainingAmount: 0 }).debt).toBe(0);
});
