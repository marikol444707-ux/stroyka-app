import { buildDirectorMapContract } from './buildDirectorMapContract';
import { adaptDirectorMapContract } from './directorMapAdapter';

const project = { id: 8, name: 'Школа', companyId: 2 };
const local = { companyId: 2, projectName: 'Школа', workPackage: 'Отопление' };
const stage = { ...local, id: 2, name: 'Монтаж отопления' };
const view = data => adaptDirectorMapContract(buildDirectorMapContract({ project, showFinance:true, stages: [stage], ...data }));

test('customer receipts match finance after partial cancellations and outgoing operations', () => {
  const payments = [
    { amount: 100.05, customerActDocumentId: 21 },
    { amount: -100.05, customerActDocumentId: 21 },
    { amount: 25.10 }, { amount: 0.20 },
    { amount: 44, note: 'Оплата бригаде Тест' },
    { amount: 21, sourceKind: 'supplier_payment_ledger' },
    { amount: -5, sourceKind: 'supplier_payment_ledger' },
    { amount: -7, note: 'Возмещение сотруднику' },
    { amount: 60, note: 'Оплата исполнителю' },
    { amount: -60, reversedBrigadePaymentId: 9 },
  ].map((row, id) => ({...local, id: id+1, ...row}));
  const map = view({projectPayments: payments});
  expect(map.summary.moneyFact).toBe(25.30);
  expect(map.items[0].money.fact).toBe(25.30);
});

test('same names cannot mix projects, companies or their stages on the director map', () => {
  const other = { ...local, companyId: 3, projectId: 8, amount: 100 };
  const sibling = { ...local, projectId: 9, amount: 120 };
  const renamed = { ...local, projectId: 8, projectName: 'Раньше', amount: 50, paidAmount: 20 };
  const list = [other, sibling, renamed];
  const map = view({ stages: list.map((r,i)=>({...r,id:i+1,name:'Этап '+i})),
    supplierInvoices: list, projectPayments: list });
  expect(map.items.map(r=>r.title)).toEqual(['Этап 2']);
  expect(map.summary.moneyFact).toBe(50);
  expect(map.summary.moneyObligations).toBe(30);
  expect(map.items[0].money.obligations).toBe(30);
});

test('payments and invoice balances cannot move between packages by similar descriptions', () => {
  const payment = {...local, workPackage: 'Вода', description: stage.name, amount: 125};
  const map = view({ projectPayments:[payment], supplierInvoices:[payment] });
  expect(map.summary.moneyFact).toBe(125);
  expect(map.items[0].money.fact).toBe(0);
  expect(map.items[0].money.obligations).toBe(0);
});

test('unlinked materials and documents stay with the selected company and object', () => {
  const owned = {company_id:2, project_id:8, location:project.name};
  const records = [owned, {...owned, company_id:3}, {...owned, project_id:9}];
  const map = buildDirectorMapContract({project, materials:records, hiddenActs:records, workJournal:records});
  for (const key of ['materials','documents','workJournal']) expect(map.unlinked[key]).toEqual([owned]);
});

test('effective invoice balance after credit matches accounting and paid invoices stop signalling', () => {
  const invoices = [
    { ...local, totalAmount: 120, paidAmount: 20, effectiveAmount: 90.75 },
    { ...local, amount: 300, accountingRequired: false },
    { ...local, amount: 60, status: 'Аннулирован' },
    { ...local, amount: 200, remainingAmount: 0 },
  ];
  const map = view({ supplierInvoices: invoices });
  expect(map.summary.moneyObligations).toBe(70.75);
  expect(map.items[0].money.obligations).toBe(70.75);
  const closed = view({ supplierInvoices: invoices.slice(1) });
  expect(closed.items[0].signals.some(row => row.type === 'money')).toBe(false);
});

test('operational map omits financial data and actions when finance is unavailable', () => {
  const map = buildDirectorMapContract({project, stages:[{...stage, budget:400}],
    supplierInvoices:[{...local, amount:50}], projectPayments:[{...local,amount:90,workPackage:''}]});
  expect(map.items[0].title).toBe(stage.name);
  expect(map.items[0].supplyChain.find(step => step.step === 'invoice')).toMatchObject({
    status: 'info', value: 'счет есть',
  });
  expect(map.unlinked.payments).toEqual([]);
  expect(map.items[0].money.plan).toBe(0);
  expect(map.summary.moneyFact).toBe(0);
  expect(map.summary.moneyObligations).toBe(0);
  expect(map.items[0].signals.some(row=>row.type==='money')).toBe(false);
});
