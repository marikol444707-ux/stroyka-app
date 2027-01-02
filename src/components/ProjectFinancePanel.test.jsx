import { projectPaymentIncomingAmount } from '../utils/projectPaymentUtils';
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import ProjectFinancePanel from './ProjectFinancePanel';

const C = new Proxy({}, { get: () => '#111' });

function renderPanel(documents=[],payments=[],projectFields={},manualExpenses=[]) {
  return render(
    <ProjectFinancePanel
      project={{ id: 17, name: ' Школа ', companyId: 7, ...projectFields }}
      projectName=" Школа "
      projectDocuments={documents}
      projectPayments={[...payments,
        { id: 1, projectName: 'Школа', companyId: 7, amount: 12, note: 'старая' },
        { id: 2, projectName: 'Школа', companyId: 3, amount: 99, note: 'чужая' },
      ]}
      accountablePayments={[]}
      ownExpenses={[]}
      manualExpenses={manualExpenses}
      expenseCategories={[]}
      expByCategory={() => ({})}
      projectPaymentInAmount={projectPaymentIncomingAmount}
      projectPaymentSignedAmount={pay => Number(pay.amount || 0)}
      formatSignedRub={value => String(value)}
      user={{ name: 'Директор' }}
      C={C}
      card={{}}
      btnO={{}}
      btnB={{}}
      btnG={{}}
      btnR={{}}
      inp={{}}
      showBalanceDetails={false}
      setShowBalanceDetails={jest.fn()}
      setAddExpenseProject={jest.fn()}
      setNewManualExpense={jest.fn()}
      setShowAccountableForm={jest.fn()}
      setNewAccountable={jest.fn()}
      loadAll={jest.fn()}
      showProfit={false}
      canAddExpense={false}
    />
  );
}

test('balance keeps this company payment and save sends the object id with the comment', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, id: 5, companyId: 7 }) });
  renderPanel();
  expect(screen.getByText('12,00 ₽')).toBeTruthy();
  expect(screen.queryByText('99,00 ₽')).toBeNull();
  expect(screen.queryByText('111,00 ₽')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: /Оплата от заказчика/ }));
  fireEvent.change(screen.getByPlaceholderText('Сумма, ₽'), { target: { value: '500 000,00 ₽' } });
  fireEvent.change(screen.getByPlaceholderText('Договор, счёт или комментарий'), { target: { value: '12' } });
  fireEvent.change(screen.getByDisplayValue(/\d{4}-\d{2}-\d{2}/), { target: { value: '2026-12-07' } });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить оплату' }));

  await waitFor(() => expect(global.fetch.mock.calls.some(([url]) => String(url).includes('/project-payments'))).toBe(true));
  const [url, request] = global.fetch.mock.calls.find(([item]) => String(item).includes('/project-payments'));
  expect(String(url)).toContain('/project-payments');
  expect(JSON.parse(request.body)).toEqual(expect.objectContaining({
    projectId: 17,
    projectName: ' Школа ',
    amount: 500000,
    note: '12',
    date: '2026-12-07',
    addedBy: 'Директор',
    moneyAccount: 'bank',
  }));
});

test('a fraction of a kopeck is not posted or silently rounded', () => {
  global.fetch = jest.fn();
  renderPanel();
  fireEvent.click(screen.getByRole('button', {name: /Оплата от заказчика/}));
  fireEvent.change(screen.getByPlaceholderText('Сумма, ₽'), {target:{value:'100.005'}});
  fireEvent.click(screen.getByRole('button', {name:'Сохранить оплату'}));
  expect(global.fetch.mock.calls.filter(([url]) => String(url).includes('/project-payments'))).toHaveLength(0);
  expect(screen.getByText(/точностью до копейки/)).toBeInTheDocument();
});

test.each([ {ok:true}, {ok:true,id:22,companyId:9}, null ])(
  'unconfirmed cash requires checking the journal before a new submission (%j)', async result => {
  global.fetch = jest.fn().mockResolvedValue({ok:true, json:async()=>result});
  renderPanel();
  fireEvent.click(screen.getByRole('button', {name: /Оплата от заказчика/}));
  const amount = screen.getByPlaceholderText('Сумма, ₽');
  fireEvent.change(amount, {target:{value:'40.25'}});
  fireEvent.click(screen.getByRole('button', {name:'Сохранить оплату'}));
  expect(await screen.findByText(/проверьте журнал/i)).toBeInTheDocument();
  expect(amount).toHaveValue('40.25');
  expect(screen.getByRole('button',{name:'Сохранить оплату'})).toBeDisabled();
});

test('act payment sends the approved original, not another project or unconfirmed scan',async()=>{
  const prior=global.fetch, previousCrypto=Object.getOwnPropertyDescriptor(window,'crypto');
  // The old random bytes could produce a UUIDv8 reserved for 1C.
  Object.defineProperty(window,'crypto',{
    value:{getRandomValues:arr=>arr.fill(0x88)},configurable:true});
  const paymentReplies=[
    {ok:true,json:async()=>({ok:true,id:93,companyId:7,customerActDocumentId:6})},
    {ok:true,json:async()=>({ok:true,id:93,companyId:7,customerActDocumentId:5,duplicate:true})},
  ];
  global.fetch=jest.fn(url=>String(url).includes('/customer-settlement')
    ? Promise.resolve({ok:false,json:async()=>({})})
    : Promise.resolve(paymentReplies.shift()));
  try {
    const file='/tenant-files/23/content';
    const act={id:5,side:'customer',companyId:7,projectId:17,docType:'Акт КС-3',number:'Д-5',
      signStatus:'Подписан',scanUrl:file,amount:300,partySnapshotHash:'a'.repeat(64),
      partySnapshot:{includedKs2:[{documentId:84}],bothSignaturesVerified:true,frozenBy:{role:'директор'},source:{fileUrl:file}}};
    renderPanel([act,{...act,id:10,docType:'Акт КС-2'},{...act,id:11,partySnapshot:{...act.partySnapshot,includedKs2:[]}},
      {...act,id:6,companyId:3},{...act,id:7,projectId:28},
      {...act,id:8,partySnapshot:null},{...act,id:9,scanUrl:'/tenant-files/24/content'}]);
    fireEvent.click(screen.getByRole('button',{name:/Оплата от заказчика/}));
    const choice=screen.getByLabelText('Основание поступления');
    expect(Array.from(choice.options,opt=>opt.value)).toEqual(['','5']);
    fireEvent.change(choice,{target:{value:'5'}});
    fireEvent.change(screen.getByPlaceholderText('Сумма, ₽'),{target:{value:'301'}});
    fireEvent.click(screen.getByRole('button',{name:'Сохранить оплату'}));
    expect(global.fetch.mock.calls.filter(([url]) => String(url).includes('/project-payments'))).toHaveLength(0);
    fireEvent.change(screen.getByPlaceholderText('Сумма, ₽'),{target:{value:'100'}});
    fireEvent.click(screen.getByRole('button',{name:'Сохранить оплату'}));
    await waitFor(()=>expect(global.fetch.mock.calls.filter(([url]) => String(url).includes('/project-payments'))).toHaveLength(1));
    expect(JSON.parse(global.fetch.mock.calls.find(([url]) => String(url).includes('/project-payments'))[1].body)).toMatchObject({
      projectId:17,companyId:7,amount:100,customerActDocumentId:5,customerActSnapshotHash:act.partySnapshotHash,
      customerActPaymentKey:expect.stringMatching(/^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/)});
    expect(await screen.findByText(/подтверждение/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Сохранить оплату'}));
    await waitFor(()=>expect(screen.queryByPlaceholderText('Сумма, ₽')).toBeNull());
    const payments=global.fetch.mock.calls.filter(([url]) => String(url).includes('/project-payments'));
    expect(payments[1][1].body).toBe(payments[0][1].body);
    expect(screen.getByText(/Поступление №93 уже есть в журнале/)).toBeInTheDocument();
  } finally {
    global.fetch=prior;
    if (previousCrypto) Object.defineProperty(window,'crypto',previousCrypto);
    else delete window.crypto;
  }
});

test('archived project shows outstanding KS-3 only, separately from unlinked receipts', () => {
  const file='/tenant-files/20/content';
  const doc={id:9,side:'customer',companyId:7,projectId:17,docType:'Акт КС-3',number:'QA-3',
    signStatus:'Подписан',scanUrl:file,amount:300.10,partySnapshotHash:'a'.repeat(64),
    partySnapshot:{includedKs2:[{documentId:11}],bothSignaturesVerified:true,
      frozenBy:{role:'директор'},source:{fileUrl:file}}};
  const payments=[100.05,200.05,-100.05].map((amount,i)=>({
    id:i+3,companyId:7,projectId:17,amount,customerActDocumentId:9}));
  renderPanel([doc,{...doc,docType:'Акт КС-2',id:11}],[
    ...payments,{...payments[0],id:81,companyId:3},{...payments[1],id:82,projectId:83},
  ],{archived:true});
  const report=screen.getByRole('region',{name:'Расчёты по КС-3'});
  expect(report).toHaveTextContent('Остаток по подтверждённым КС-3 — 100,05 ₽');
  expect(report).toHaveTextContent('сумма 300,10 ₽ · учтено 200,05 ₽ · остаток 100,05 ₽');
});

test('two KS-3 certificates stay separate from a general receipt and performer acts', () => {
  const cert=(id,amount)=>({
    id,side:'customer',companyId:7,projectId:17,docType:'Акт КС-3',number:'QA-'+id,
    signStatus:'Подписан',scanUrl:'/tenant-files/'+id+'/content',amount,partySnapshotHash:'b'.repeat(64),
    partySnapshot:{includedKs2:[{documentId:id+100}],bothSignaturesVerified:true,
      frozenBy:{role:'директор'},source:{fileUrl:'/tenant-files/'+id+'/content'}}});
  const linked={companyId:7,projectId:17,amount:100.05,customerActDocumentId:9};
  const unlinked={companyId:7,projectId:17,amount:68.05,note:'Аванс'};
  renderPanel([cert(9,100.05),cert(10,200.05),{...cert(11,800),companyId:3},
    {...cert(12,100.05),docType:'Акт КС-2'}],[
    linked,{...linked,customerActDocumentId:10,amount:120},unlinked,
    {...unlinked,projectId:23},{...unlinked,companyId:3},
    {...unlinked,sourceKind:'supplier_payment_ledger'},
    {...unlinked,amount:-150},{...unlinked,amount:175,note:'Оплата бригаде'},
  ].map((payment,index)=>({...payment,id:index+3})),{signedActSummary:{count:1,total:45}});
  const report=screen.getByRole('region',{name:'Расчёты по КС-3'});
  expect(report).toHaveTextContent('Сумма подтверждённых КС-3 — 300,10 ₽');
  expect(report).toHaveTextContent('Остаток по подтверждённым КС-3 — 80,05 ₽');
  // The shared setup includes a second unlinked receipt of 12 and a foreign receipt of 99.
  expect(report).toHaveTextContent('Поступления без привязки к КС-3 — 80,05 ₽');
  expect(report).toHaveTextContent('КС-3 № QA-9');
  expect(report).toHaveTextContent('учтено 120,00 ₽ · остаток 80,05 ₽');
  expect(screen.getByText('Получено от заказчика').parentElement).toHaveTextContent('300,10 ₽');
  expect(screen.getByText('Получено от заказчика').parentElement).not.toHaveTextContent('актам');
  expect(screen.getByText('По актам исполнителей').parentElement).toHaveTextContent('45,00 ₽');
});

test('warns about a matching receipt without blocking another, and explains a denied attempt', async () => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: false, status: 403, json: async () => ({detail: 'Нет доступа к объекту'}),
  });
  const row = {companyId: 7, projectName: ' Школа ', amount: 12500.75, date: '2026-12-16'};
  renderPanel([], [
    {...row, id: 3, note: 'Первое поступление'},
    {...row, id: 4, amount: 100, customerReceiptReversalId: 5},
    {...row, id: 5, amount: -100, reversedCustomerReceiptId: 4},
    {...row, id: 6, amount: 100, companyId: 3},
    {...row, id: 7, amount: 100, projectName: 'Другой объект'},
    {...row, id: 8, amount: 100, sourceKind: 'supplier_payment_ledger'},
  ]);
  fireEvent.click(screen.getByRole('button', {name: /Оплата от заказчика/}));
  const amount = screen.getByPlaceholderText('Сумма, ₽');
  const date = screen.getByDisplayValue(/\d{4}-\d{2}-\d{2}/);
  fireEvent.change(date, {target: {value: row.date}});
  fireEvent.change(amount, {target: {value: '100'}});
  expect(screen.queryByText(/уже есть поступление/)).toBeNull();
  fireEvent.change(amount, {target: {value: '12500.75'}});
  expect(screen.getByText(/уже есть поступление/)).toHaveTextContent('Движение денег по объекту');
  fireEvent.change(date, {target: {value: '2026-12-17'}});
  expect(screen.queryByText(/уже есть поступление/)).toBeNull();
  fireEvent.change(date, {target: {value: row.date}});
  fireEvent.click(screen.getByRole('button', {name: 'Сохранить оплату'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Сервер отклонил эту попытку');
  expect(amount).toHaveValue('12500.75');
  expect(global.fetch.mock.calls.filter(([url]) => String(url).includes('/project-payments'))).toHaveLength(1);
});


test('project finance displays calendar dates and a readable manual expense source', () => {
  renderPanel([], [
    {id: 31, companyId: 7, projectId: 17, amount: 1234.50, date: '2026-12-30', note: 'Оплата по договору'},
    {id: 32, companyId: 7, projectId: 17, amount: 10, date: '2028-02-29', note: 'Аванс'},
  ], {}, [
    {id: 41, companyId: 7, projectId: 17, amount: 345.25, date: '2026-12-30', note: 'Доставка', source: 'manual'},
    {id: 42, companyId: 7, projectId: 17, amount: 10, date: '', note: 'Без даты', source: 'other'},
  ]);
  expect(screen.getAllByText('Введено вручную')).toHaveLength(2);
  expect(screen.queryByText('manual')).not.toBeInTheDocument();
  expect(screen.getByText('Доставка · 30.12.2026')).toBeInTheDocument();
  expect(screen.getByText('Расход: Доставка')).toBeInTheDocument();
  for (const amount of ['-345.25', '1234.5']) {
    const money = screen.getByText(amount);
    expect(money).toHaveStyle({whiteSpace:'nowrap'});
    expect(money.previousElementSibling).toHaveStyle({overflowWrap:'anywhere'});
  }
  expect(screen.getAllByText('30.12.2026')).toHaveLength(2);
  expect(screen.getByText('29.02.2028')).toBeInTheDocument();
  expect(screen.queryByText(/2026-12-30/)).not.toBeInTheDocument();
  expect(screen.getByText('Без даты')).toBeInTheDocument();
  expect(screen.getByText('other')).toBeInTheDocument();
  expect(screen.getByText('345,25 ₽')).toBeInTheDocument();
});


test('linked payout is not duplicated when the direct expense is already in the ledger', () => {
  renderPanel([], [
    {id: 61, companyId: 7, projectId: 17, amount: -345.25, date: '2026-12-30',
      note: 'Оплата расхода', expenseId: 41},
  ], {}, [
    {id: 41, companyId: 7, projectId: 17, amount: 345.25, date: '2026-12-30',
      note: 'Доставка', source: 'manual'},
  ]);
  expect(screen.getByText('Расход: Доставка')).toBeInTheDocument();
  expect(screen.queryByText('Оплата расхода')).toBeNull();
});
