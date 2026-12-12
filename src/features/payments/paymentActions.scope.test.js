import { createPaymentActions } from './paymentActions';

test('a late payment reply stays in the company that started it', async () => {
  localStorage.setItem('user', JSON.stringify({ id: 7, role: 'директор', email: 'a@example.test', name: 'Директор' }));
  localStorage.setItem('stroyka.companyContext.v1.7', JSON.stringify({ mode: 'company', companyId: 2 }));
  localStorage.setItem('stroyka.private.v1.2.7.actPayments', JSON.stringify([{ actId: 1, amount: 10 }]));
  let finish;
  global.fetch = jest.fn(() => new Promise(resolve => { finish = resolve; }));
  const setActPayments = jest.fn();
  const actions = createPaymentActions({
    API: '',
    actPayments: [{ actId: 1, amount: 10 }],
    interimActs: [{ id: 4, masterName: 'Мастер' }],
    newPayment: { amount: '50', date: '2026-12-11', notes: '', paidBy: 'Директор' },
    refreshData: jest.fn(),
    setActPayments,
    setNewPayment: jest.fn(),
    setShowPayActModal: jest.fn(),
    user: { name: 'Директор' },
  });
  const pending = actions.saveActPayment(4);
  localStorage.setItem('stroyka.companyContext.v1.7', JSON.stringify({ mode: 'company', companyId: 9 }));
  finish({ ok: true, json: async () => ({ ok: true }) });
  await pending;
  expect(setActPayments).not.toHaveBeenCalled();
  const kept = JSON.parse(localStorage.getItem('stroyka.private.v1.2.7.actPayments'));
  expect(kept.map(row => row.actId)).toEqual([1, 4]);
  expect(localStorage.getItem('stroyka.private.v1.9.7.actPayments')).toBeNull();
  localStorage.clear();
});
