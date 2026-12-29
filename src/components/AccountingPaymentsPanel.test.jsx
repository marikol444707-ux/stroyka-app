import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import AccountingPaymentsPanel from './AccountingPaymentsPanel';
import { projectPaymentIncomingAmount } from '../utils/projectPaymentUtils';

test('daily and cancelled acts are not a second invoice after payment', () => {
  const act = {companyId:2,projectId:10,project:'Жилой комплекс',totalAmount:80,remainingAmount:80};
  render(<CompanyGroups extra={{interimActs:[
    {...act,id:1,sourceType:'daily_work'}, {...act,id:2,status:'Аннулирован'},
    {...act,id:3,paidAmount:80,remainingAmount:0},
  ]}}/>);
  expect(screen.queryByText(/долг мастерам/i)).toBeNull();
  expect(screen.queryByText(/Долг по актам/i)).toBeNull();
});

test('ledger payment and reversal net expenses without customer income', () => {
  render(<CompanyGroups extra={{ projectPaymentInAmount: projectPaymentIncomingAmount,
    projectPayments: ['payment', 'reversal'].map((operationKind, i) => ({ id: i + 1,
      companyId: 2, projectId: 10, projectName: 'Жилой комплекс', sourceKind: 'supplier_payment_ledger',
      operationKind, amount: i ? -100 : 100, note: 'Аванс' })) }} />);
  const group = screen.getByRole('button', { name: /Строй А/ });
  expect(group).toHaveTextContent('Поступило: 0,00 ₽ · Оплачено: 0,00 ₽');
  fireEvent.click(group);
  expect(screen.getByText(/Сторно.*Аванс/)).toBeInTheDocument();
  expect(screen.getByText('-100,00 ₽')).toBeInTheDocument();
});

const deadline = { schemaVersion: 1, invoiceId: 10, asOf: '2026-09-15', status: 'active',
  stages: [{ title: 'Остаток', amount: '100.00', daysAfter: 30, dueDate: '2026-09-22', remainingDays: 7 }] };

function show(value = deadline, changes = {}, setExpandedProject = () => {}) {
  return render(<AccountingPaymentsPanel C={{}} card={{}} inp={{}} btnO={{}} btnG={{}} btnGr={{}}
    matchSearch={() => true} listSearch="" setListSearch={() => {}} projects={[{ id: 10, companyId: 2, name: 'Объект А' }]}
    toNum={Number} user={{}} projectPaymentInAmount={row => row.amount}
    expandedProject={'pay-' + JSON.stringify([2, 'project', 10])} setExpandedProject={setExpandedProject}
    supplierInvoices={[{ id: 10, companyId: 2, projectId: 10, projectName: 'Объект А', supplierName: 'Поставщик',
      invoiceNumber: 'СЧ-10', totalAmount: 200, paidAmount: 100, paymentDeadline: value, ...changes }]} />);
}

function CompanyGroups({ extra = {} }) {
  const [expanded, setExpanded] = React.useState(null);
  const [search, setSearch] = React.useState('');
  return <AccountingPaymentsPanel C={{}} card={{}} inp={{}} btnO={{}} btnG={{}} btnGr={{}}
    matchSearch={(query, value) => value.includes(query)} listSearch={search} setListSearch={setSearch} toNum={Number} user={{}}
    projects={[{ id: 10, companyId: 2, name: 'Жилой комплекс' }, { id: 20, companyId: 3, name: 'Жилой комплекс' }]}
    companyContext={{ companies: [{ companyId: 2, companyName: 'Строй А' }, { companyId: 3, companyName: 'Строй Б' }] }}
    projectPaymentInAmount={row => row.amount} expandedProject={expanded} setExpandedProject={setExpanded}
    supplierInvoices={[
      { id: 1, companyId: 2, projectId: 10, projectName: 'Жилой комплекс', invoiceNumber: 'А-1', totalAmount: 200, paidAmount: 50 },
      { id: 2, companyId: 3, projectId: 20, projectName: 'Жилой комплекс', invoiceNumber: 'Б-1', totalAmount: 500, paidAmount: 200 },
    ]} {...extra} />;
}

test('same-name objects from two companies keep independent debt and expansion', () => {
  render(<CompanyGroups />);
  const first = screen.getByRole('button', { name: /Строй А/ });
  const second = screen.getByRole('button', { name: /Строй Б/ });
  expect(first).toHaveTextContent('150,00 ₽');
  expect(second).toHaveTextContent('300,00 ₽');
  expect(screen.getByText('450,00 ₽')).toBeInTheDocument();
  fireEvent.click(first);
  expect(screen.getByText(/А-1/)).toBeInTheDocument();
  expect(screen.queryByText(/Б-1/)).not.toBeInTheDocument();
  fireEvent.click(second);
  expect(screen.queryByText(/А-1/)).not.toBeInTheDocument();
  expect(screen.getByText(/Б-1/)).toBeInTheDocument();
});

test('a record without company ownership remains visibly unassigned', () => {
  show(null, { companyId: null });
  expect(screen.getByText('Компания не определена')).toBeInTheDocument();
  expect(screen.getByText(/Часть платежей записана без объекта/)).toBeInTheDocument();
});

test('wagon delivery reimbursement linked to the direct expense is subtracted once', () => {
  render(<CompanyGroups extra={{
    projectPayments: [{
      id: 7, companyId: 2, projectId: 10, projectName: 'Жилой комплекс', amount: -15000,
      note: 'Возмещение «Доставка вагона.» — Директор', date: '2026-12-07', addedBy: 'Директор',
      expenseId: 15, ownExpenseId: 4,
    }],
    manualExpenses: [
      { id: 15, companyId: 2, projectId: 10, project: 'Жилой комплекс', amount: 15000,
        category: 'delivery', note: 'Доставка лесов и вагона', date: '2026-12-07', addedBy: 'Директор', source: 'manual' },
      { id: 16, companyId: 2, projectId: 10, project: 'Жилой комплекс', amount: 15000,
        source: 'own_expense', ownExpenseId: 4, note: 'Моя трата: Доставка вагона.' },
    ],
    ownExpenses: [{
      id: 4, companyId: 2, projectId: 10, projectName: 'Жилой комплекс', amount: 15000,
      status: 'Возмещено', employeeName: 'Директор', description: 'Доставка вагона.', date: '2026-12-07',
    }],
  }} />);
  const group = screen.getByRole('button', { name: /Строй А/ });
  expect(group).toHaveTextContent('Поступило: 0,00 ₽ · Оплачено: 15 000,00 ₽');
  expect(group).toHaveTextContent('-15 000,00 ₽');
  expect(screen.getByText('Выплаты и прямые расходы').parentElement).toHaveTextContent('15 000,00 ₽');
  fireEvent.click(group);
  expect(screen.getByText(/Доставка лесов и вагона/)).toBeInTheDocument();
  expect(screen.getByText(/погашение долга, уже в расходе объекта/)).toBeInTheDocument();
  expect(screen.getByText(/Директор · Доставка вагона\./)).toBeInTheDocument();
  expect(screen.queryByText(/Моя трата: Доставка вагона/)).not.toBeInTheDocument();
});

test('unlinked reimbursement is still counted until an expense id exists', () => {
  render(<CompanyGroups extra={{
    projectPayments: [{
      companyId: 2, projectId: 10, projectName: 'Жилой комплекс', amount: -15000,
      note: 'Возмещение «Доставка вагона.» — Директор',
    }],
    manualExpenses: [{
      id: 15, companyId: 2, projectId: 10, project: 'Жилой комплекс', amount: 15000, source: 'manual',
    }],
  }} />);
  expect(screen.getByRole('button', { name: /Строй А/ })).toHaveTextContent('Оплачено: 30 000,00 ₽');
});

test('mixed accounting collections preserve company totals and expense exclusions', () => {
  render(<CompanyGroups extra={{
    projectPayments: [{ companyId: 2, projectId: 10, projectName: 'Жилой комплекс', amount: 1000 },
      { companyId: 3, projectId: 20, projectName: 'Жилой комплекс', amount: 500 }],
    manualExpenses: [{ companyId: 2, projectId: 10, project: 'Жилой комплекс', amount: 40 },
      { companyId: 2, projectId: 10, project: 'Жилой комплекс', amount: 100, source: 'own_expense' }],
    ownExpenses: [{ companyId: 2, projectId: 10, projectName: 'Жилой комплекс', amount: 100, status: 'Возмещено' }],
    accountablePayments: [{ companyId: 3, projectId: 20, projectName: 'Жилой комплекс', amount: 30 }],
    interimActs: [{ companyId: 2, projectId: 10, project: 'Жилой комплекс', totalAmount: 100, paidAmount: 60 }],
  }} />);
  expect(screen.getByRole('button', { name: /Строй А/ })).toHaveTextContent('Поступило: 1 000,00 ₽ · Оплачено: 40,00 ₽');
  expect(screen.getByRole('button', { name: /Строй Б/ })).toHaveTextContent('Поступило: 500,00 ₽ · Оплачено: 30,00 ₽');
  expect(screen.getByText('70,00 ₽')).toBeInTheDocument();
});

test('search can distinguish companies with the same object name', () => {
  render(<CompanyGroups />);
  fireEvent.change(screen.getByPlaceholderText('🔍 Поиск по компании или объекту'), { target: { value: 'Строй Б' } });
  expect(screen.queryByRole('button', { name: /Строй А/ })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Строй Б/ })).toBeInTheDocument();
});

test('same-name objects allow opening the company-aware payment form', () => {
  render(<CompanyGroups />);
  fireEvent.click(screen.getByRole('button', { name: 'Поступление' }));
  expect(screen.getByLabelText('Компания поступления')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Сохранить поступление' })).toBeDisabled();
});

test('accounting object shows exact invoice deferral without extra requests', () => {
  show();
  expect(screen.getByText('Осталось 7 дн.')).toBeInTheDocument();
  expect(screen.getByText(/Отсрочка по счёту #10/)).toBeInTheDocument();
  expect(screen.getByText(/не отдельный долг каждой отгрузки/)).toBeInTheDocument();
});

test('legacy receipt does not invent payment terms', () => {
  show(null);
  expect(screen.queryByLabelText('Отсрочка оплаты')).not.toBeInTheDocument();
});

test('deadline for another invoice is not displayed as this invoice schedule', () => {
  show({ ...deadline, invoiceId: 99 });
  expect(screen.queryByText('Осталось 7 дн.')).not.toBeInTheDocument();
  expect(screen.getByText('Срок оплаты требует проверки')).toBeInTheDocument();
});

test('cancelled invoice keeps history but no longer contributes debt', () => {
  show({ ...deadline, status: 'cancelled' }, { status: 'Аннулирован' });
  expect(screen.getByText('Счёт аннулирован')).toBeInTheDocument();
  expect(screen.queryByText(/Долг поставщикам/)).not.toBeInTheDocument();
  expect(screen.queryByText(/⚠️ долг 100/)).not.toBeInTheDocument();
});

test('non-accounting stock receipt does not enter supplier payments', () => {
  show(null, { accountingRequired: false });
  expect(screen.getByText('Движений денег пока нет')).toBeInTheDocument();
});

test('project invoice group can be toggled using keyboard', () => {
  const toggle = jest.fn();
  show(deadline, {}, toggle);
  fireEvent.keyDown(screen.getByRole('button', { name: /Объект А/ }), { key: 'Enter' });
  expect(toggle).toHaveBeenCalledWith(null);
});

test('a cancelled KS-3 receipt reduces income, without a new company expense', () => {
  const base = {companyId:2,projectId:10,projectName:'Жилой комплекс',customerActDocumentId:45};
  render(<CompanyGroups extra={{supplierInvoices:[],projectPaymentInAmount:projectPaymentIncomingAmount,
    projectPayments:[{...base,id:5,amount:100.05}, {...base,id:6,amount:199.95},
      {...base,id:7,amount:-100.05,note:'Сторно платежа #5'}]}}/>);
  const group = screen.getByRole('button',{name:/Строй А/});
  expect(group).toHaveTextContent('Поступило: 199,95 ₽ · Оплачено: 0,00 ₽');
  fireEvent.click(group);
  expect(screen.getByText(/Сторно платежа #5/)).toBeTruthy();
  expect(screen.getByText('-100,05 ₽')).toBeTruthy();
});

test('return adjustment changes the debt and keeps the original invoice and actual payments',()=>{
  const invoice={id:8,companyId:2,projectId:10,projectName:'Жилой комплекс',totalAmount:1000,paidAmount:500,
    invoiceNumber:'П-8',invoiceDate:'2026-11-05',creditAmount:200,effectiveAmount:800,remainingAmount:300};
  const {rerender}=render(<CompanyGroups extra={{supplierInvoices:[invoice]}}/>);
  const group=screen.getByRole('button',{name:/Строй А/});
  expect(group).toHaveTextContent('долг постав. 300,00 ₽');
  fireEvent.click(group);
  expect(screen.getByText('1 000,00 ₽')).toBeInTheDocument();
  expect(screen.getByText(/с учётом корректировки 800,00/)).toBeInTheDocument();
  expect(screen.getByText(/опл. 500,00/)).toBeInTheDocument();
  fireEvent.click(screen.getByText(/Счета поставщиков \(1\)/));
  expect(screen.getByText(/П-8 · 05\.11\.2026/)).toBeVisible();
  expect(screen.getByText('⚠️ долг 300,00 ₽')).toBeInTheDocument();
  rerender(<CompanyGroups extra={{supplierInvoices:[{...invoice,paidAmount:1000,remainingAmount:0,overpaidAmount:200}]}}/>);
  expect(screen.queryByText(/Долг поставщикам/)).toBeNull();
  expect(screen.getByText(/переплата 200,00/)).toBeInTheDocument();
});

test('the project payment register nets a cancelled brigade instalment', () => {
  const payment = { id: 30, companyId: 2, projectId: 10, projectName: 'Жилой комплекс',
    note: 'Оплата бригаде Монтаж', amount: 50.25, workPackage: 'Электрика' };
  render(<CompanyGroups extra={{ supplierInvoices: [], projectPaymentInAmount: () => 0,
    projectPayments: [payment, {...payment, id: 31}, {...payment, id: 32, amount: -50.25,
      note: 'Сторно платежа #30: Оплата бригаде Монтаж', reversedBrigadePaymentId: 30}] }} />);
  const group = screen.getByRole('button', { name: /Строй А/ });
  expect(group).toHaveTextContent('Поступило: 0,00 ₽ · Оплачено: 50,25 ₽');
  fireEvent.click(group);
  expect(screen.getByText(/Сторно платежа #30/).parentElement).toHaveTextContent('-50,25 ₽');
  expect(screen.getByText(/Сторно платежа #30/)).toHaveTextContent('Электрика');
});

test('cash returned reduces outgoing once and the report action keeps the exact issue', () => {
  const setReportingPayment = jest.fn();
  const issue = {id: 55, companyId: 2, projectId: 10, projectName: 'Жилой комплекс', paymentKind: 'expense',
    givenTo: 'Иван', amount: 250.50, returnedAmount: 150.25, spentAmount: 20};
  render(<CompanyGroups extra={{
    companyContext: {mode:'company', selectedCompanyId:2, selectedCompany:{role:'бухгалтер'}},
    accountablePayments: [issue, {...issue, id:56, amount:100, returnedAmount:100,spentAmount:0}],
    setReportingPayment,
  }}/>);
  const group = screen.getByRole('button', {name: /Жилой комплекс.*100,25/});
  fireEvent.click(group);
  fireEvent.click(screen.getByText(/Подотчётные/));
  fireEvent.click(screen.getByRole('button',{name:/Внести отчёт/}));
  expect(setReportingPayment).toHaveBeenCalledWith(issue);
  expect(screen.getByText(/Остаток 80,25/)).toBeInTheDocument();
});
