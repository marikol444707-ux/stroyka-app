import { projectPaymentSignedAmountValue as signed, projectPaymentIncomingAmount as incoming,
  projectPaymentCostBesideDirectExpenses, projectPaymentObjectCost,
  projectPaymentOutgoingAmount as outgoing } from './projectPaymentUtils';

test.each(['Аванс', 'Оплата бригаде', 'Оплата счёта'])('ledger ignores arbitrary reason %s', note => {
  const payment = { sourceKind: 'supplier_payment_ledger', operationKind: 'payment', amount: 100, note };
  const reversal = { ...payment, operationKind: 'reversal', amount: -100 };
  expect(signed(payment)).toBe(-100);
  expect(signed(reversal)).toBe(100);
  expect(incoming(payment)).toBe(0);
  expect(incoming(reversal)).toBe(0);
  expect(outgoing(payment) + outgoing(reversal)).toBe(0);
});

test.each([['Оплата бригаде', 100, -100], ['Выплата исполнителю по акту', 20, -20],
  ['Оплата счёта', 30, -30], ['От заказчика', 50, 50], ['Сторно платежа', -10, -10]])(
  'legacy %s preserves existing interpretation', (note, amount, expected) => {
    expect(signed({ note, amount })).toBe(expected);
  });

const wagonPayment = {
  companyId: 2, projectId: 127, amount: -15000, ownExpenseId: 4,
  note: 'Возмещение «Доставка вагона.» — Директор', date: '2026-12-07',
};
const wagonDirect = {
  id: 15, companyId: 2, projectId: 127, amount: 15000, category: 'delivery',
  note: 'Доставка лесов и вагона', source: 'manual', addedBy: 'Директор', date: '2026-12-07',
};
const wagonMirror = {
  id: 16, companyId: 2, projectId: 127, amount: 15000, source: 'own_expense', ownExpenseId: 4,
  note: 'Моя трата: Доставка вагона. · сотрудник: Директор',
};

test('a payout stays in the object fact when its expense is not in that fact', () => {
  expect(projectPaymentCostBesideDirectExpenses(
    { ...wagonPayment, expenseId: 15 },
    [],
  )).toBe(15000);
  expect(projectPaymentCostBesideDirectExpenses(
    { ...wagonPayment, expenseId: 15 },
    [wagonDirect],
  )).toBe(0);
});

test('reimbursement linked to an already recorded direct expense is not a second cost', () => {
  expect(projectPaymentObjectCost({ ...wagonPayment, expenseId: 15 }, [wagonDirect, wagonMirror])).toBe(0);
  expect(outgoing(wagonPayment)).toBe(15000);
});

test('reimbursement linked only to its hidden mirror still counts once', () => {
  expect(projectPaymentObjectCost({ ...wagonPayment, expenseId: 16 }, [wagonDirect, wagonMirror])).toBe(15000);
});

test('reimbursement without an expense id keeps its historical cost', () => {
  expect(projectPaymentObjectCost(wagonPayment, [wagonDirect, wagonMirror])).toBe(15000);
});

test('another company expense id does not cancel this payment', () => {
  expect(projectPaymentObjectCost(
    { ...wagonPayment, expenseId: 15 },
    [{ ...wagonDirect, companyId: 9 }],
  )).toBe(15000);
});

test('KS-3 adjustments follow the stored document link, never a free-form label', () => {
  const receipt = {customerActDocumentId:45, amount:100.05};
  const reversal = {...receipt,amount:-100.05,note:'Сторно платежа #5'};
  expect(incoming(receipt)+incoming(reversal)).toBe(0);
  expect(outgoing(reversal)).toBe(0);
  expect(incoming({...reversal,customerActDocumentId:null})).toBe(0);
  expect(outgoing({...reversal,customerActDocumentId:null})).toBe(100.05);
});

test('cancelling an unallocated customer receipt reduces income without creating a cost', () => {
  const original={id:5,customerReceiptReversalId:7,amount:80.05};
  const reversal={id:7,reversedCustomerReceiptId:5,amount:-80.05,note:'Сторно платежа #5'};
  expect(incoming(original)+incoming(reversal)).toBe(0);
  expect(outgoing(reversal)).toBe(0);
  expect(projectPaymentObjectCost(reversal,[])).toBe(0);
  expect(signed(reversal)).toBe(-80.05);
  expect(outgoing({...reversal,reversedCustomerReceiptId:undefined})).toBe(80.05);
});

test('only an identified brigade reversal reduces spending and never increases receipts', () => {
  const item = { id: 21, amount: -50.25, note: 'Сторно платежа #20: Оплата бригаде Монтаж' };
  const linked = { ...item, reversedBrigadePaymentId: 20 };
  expect(signed(linked)).toBe(50.25);
  expect(incoming(linked)).toBe(0);
  expect(outgoing(linked)).toBe(-50.25);
  expect(projectPaymentObjectCost(linked, [])).toBe(-50.25);
  expect(outgoing(item)).toBe(50.25);
  expect(outgoing({ ...item, reversedBrigadePaymentId: 0 })).toBe(50.25);
});
