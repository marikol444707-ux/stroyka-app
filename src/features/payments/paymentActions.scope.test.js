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

test('a saved act payment refreshes accounting totals without a page reload', async () => {
  const refreshData = jest.fn().mockResolvedValue(undefined);
  global.fetch = jest.fn().mockResolvedValue({ok:true, json:async()=>({ok:true})});
  const actions = createPaymentActions({
    API:'', actPayments:[], interimActs:[{id:4, masterName:'Мастер'}],
    newPayment:{amount:'50', date:'2026-12-11', notes:'', paidBy:'Директор'},
    refreshData, setActPayments:jest.fn(), setNewPayment:jest.fn(), setShowPayActModal:jest.fn(),
    user:{id:7, name:'Директор'},
  });
  await actions.saveActPayment(4);
  expect(refreshData).toHaveBeenCalledWith('accounting', {afterWrite: true});
});

test.each(['1 500,25', '1500.25', '1500,25 ₽', '1e3', '1.234'])('act and brigade payments validate rubles before posting %s', async amount => {
  const valid = amount.includes('500');
  const previous = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({ok:false, json:async()=>({detail:'Отклонено'})});
  try {
    const actions = createPaymentActions({
      API:'', interimActs:[{id:4}], user:{name:'Директор'},
      newPayment:{amount,date:'2026-12-23'}, selectedBrigadeContract:{id:5},
      newBrigadePayment:{amount}, setNewPayment:jest.fn(), setNewBrigadePayment:jest.fn(),
    });
    await actions.saveActPayment(4);
    await actions.saveBrigadePayment();
    expect(global.fetch).toHaveBeenCalledTimes(valid ? 2 : 0);
    for(const [,request] of global.fetch.mock.calls) expect(JSON.parse(request.body).amount).toBe(1500.25);
  } finally {global.fetch = previous;}
});
