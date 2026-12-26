import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import AccountingSummaryPanel from './AccountingSummaryPanel';
import { projectPaymentIncomingAmount } from '../utils/projectPaymentUtils';

test.each([false, true])('ledger supplier classification and net reversal %s', reversed => {
  const payment = { sourceKind: 'supplier_payment_ledger', operationKind: 'payment', amount: 100, note: 'Оплата бригаде' };
  render(<AccountingSummaryPanel C={{}} card={{}} projects={[]} invoices={[]}
    projectPaymentInAmount={projectPaymentIncomingAmount}
    projectPayments={[payment, ...(reversed ? [{ ...payment, operationKind: 'reversal', amount: -100 }] : [])]} />);
  expect(screen.getByText('Поступило от заказчиков').parentElement.querySelector('b')).toHaveTextContent(/^0,00 ₽$/);
  expect(screen.getByText('Оплачено поставщикам').parentElement.querySelector('b')).toHaveTextContent(reversed ? /^0,00 ₽$/ : /^100,00 ₽$/);
  expect(screen.getByText('Оплачено бригадам').parentElement.querySelector('b')).toHaveTextContent(/^0,00 ₽$/);
  expect(screen.getByText('Платежи по журналу').parentElement.querySelector('b')).toHaveTextContent(reversed ? /^0,00 ₽$/ : /^100,00 ₽$/);
});

test('legacy brigade and act expenses retain their category', () => {
  render(<AccountingSummaryPanel C={{}} card={{}} projects={[]} invoices={[]}
    projectPaymentInAmount={projectPaymentIncomingAmount} projectPayments={[
      { amount: 20, note: 'Оплата бригаде' }, { amount: 30, note: 'Выплата исполнителю по акту' },
    ]} />);
  expect(screen.getByText('Оплачено бригадам').parentElement.querySelector('b')).toHaveTextContent(/^50,00 ₽$/);
});


test('linked wagon reimbursement is not added again to company expense totals', () => {
  render(<AccountingSummaryPanel C={{}} card={{}} projects={[]} invoices={[]} isLeadership
    projectPaymentInAmount={projectPaymentIncomingAmount}
    ownExpenses={[{ amount: 15000, status: 'Возмещено' }]}
    manualExpenses={[
      { id: 15, companyId: 2, amount: 15000, source: 'manual' },
      { id: 16, amount: 15000, source: 'own_expense', ownExpenseId: 4 },
    ]}
    projectPayments={[{
      companyId: 2, amount: -15000, expenseId: 15, ownExpenseId: 4,
      note: 'Возмещение «Доставка вагона.» — Директор',
    }]} />);
  const value = label => screen.getByText(label).parentElement.querySelector('b');
  expect(value('Платежи по журналу')).toHaveTextContent(/^0,00 ₽$/);
  expect(value('Прямые расходы объектов')).toHaveTextContent(/^15 000,00 ₽$/);
  expect(value('Возмещено сотрудникам')).toHaveTextContent(/^15 000,00 ₽$/);
  expect(value('Всего расходов')).toHaveTextContent(/^15 000,00 ₽$/);
  expect(value('Чистая прибыль')).toHaveTextContent(/^-15 000,00 ₽$/);
});

test('partial receipt chain shows net supplier cash once after an allocated refund', () => {
  render(<AccountingSummaryPanel C={{}} card={{}} projects={[]} invoices={[]} isLeadership
    supplierInvoices={[{ id: 1, paidAmount: 95 }]}
    projectPaymentInAmount={projectPaymentIncomingAmount}
    projectPayments={[
      { sourceKind: 'supplier_payment_ledger', operationKind: 'payment', amount: 120, note: 'Аванс' },
      { sourceKind: 'supplier_payment_ledger', operationKind: 'refund', amount: -25, note: 'Возврат поставщиком' },
    ]} />);
  const value = label => screen.getByText(label).parentElement.querySelector('b');
  expect(value('Поступило от заказчиков')).toHaveTextContent(/^0,00 ₽$/);
  expect(value('Оплачено поставщикам')).toHaveTextContent(/^95,00 ₽$/);
  expect(value('Платежи по журналу')).toHaveTextContent(/^95,00 ₽$/);
  expect(value('Всего расходов')).toHaveTextContent(/^95,00 ₽$/);
  expect(value('Чистая прибыль')).toHaveTextContent(/^-95,00 ₽$/);
});

test('a verified KS-3 reversal is negative income, even after re-posting', () => {
  const ks = {customerActDocumentId:45,companyId:2,projectId:10};
  render(<AccountingSummaryPanel C={{}} card={{}} projects={[]} invoices={[]} isLeadership
    projectPaymentInAmount={projectPaymentIncomingAmount}
    projectPayments={[100,200,-100,100].map((amount,id)=>({...ks,amount,id:id+1}))}/>);
  const value = label => screen.getByText(label).parentElement.querySelector('b');
  expect(value('Поступило от заказчиков')).toHaveTextContent(/^300,00 ₽$/);
  expect(value('Платежи по журналу')).toHaveTextContent(/^0,00 ₽$/);
  expect(value('Всего расходов')).toHaveTextContent(/^0,00 ₽$/);
});

test('the accounting summary names the performer basis separately from customer receipts', () => {
  render(<AccountingSummaryPanel C={{}} card={{}} projects={[{id:1,companyId:2,name:'Секция',
    signedActSummary:{count:1,total:45}}]} expByCategory={()=>({})} isLeadership invoices={[]}
    projectPaymentInAmount={projectPaymentIncomingAmount} projectPayments={[{amount:300.10}]} />);
  expect(screen.getByText('По актам исполнителей').parentElement.querySelector('b')).toHaveTextContent('45,00 ₽');
  expect(screen.getByText('Поступило от заказчиков').parentElement.querySelector('b')).toHaveTextContent('300,10 ₽');
});

test('reversing one of two equal brigade payments reduces expense without customer income', () => {
  const payment = { id: 8, note: 'Оплата бригаде Монтаж', amount: 50.25 };
  const undo = { id: 10, amount: -50.25, note: 'Сторно платежа #8: Оплата бригаде Монтаж', reversedBrigadePaymentId: 8 };
  render(<AccountingSummaryPanel C={{}} card={{}} projects={[]} invoices={[]}
    projectPaymentInAmount={projectPaymentIncomingAmount} projectPayments={[payment, {...payment, id: 9}, undo]} />);
  const value = label => screen.getByText(label).parentElement.querySelector('b');
  expect(value('Поступило от заказчиков')).toHaveTextContent(/^0,00 ₽$/);
  expect(value('Оплачено бригадам')).toHaveTextContent(/^50,25 ₽$/);
  expect(value('Платежи по журналу')).toHaveTextContent(/^50,25 ₽$/);
});

test.each([
  [100000],
  [60000, 40000],
])('FIN-05 counts linked receipts without charging their value again (%i)', (...amounts) => {
  const setAccountingTab = jest.fn();
  const invoices = amounts.map((totalWithVat, index) => ({
    id: index + 1, companyId: 2, settlementInvoiceId: 4, supplierId: 3, totalWithVat,
  }));
  render(<AccountingSummaryPanel C={{}} card={{}} projects={[]} selectedCompanyId={2}
    invoices={[...invoices, { ...invoices[0], id: 10, status: 'Аннулирована' },
      { id: 11, companyId: 2, supplierId: 3, totalWithVat: 100000, paidAmount: 70000 }]}
    projectPaymentInAmount={projectPaymentIncomingAmount} setAccountingTab={setAccountingTab} />);
  const linked = screen.getByRole('button', { name: /Поступления по счетам/ });
  expect(linked.querySelector('b').textContent).toBe(String(amounts.length));
  expect(linked).toHaveTextContent('Без отдельного долга');
  expect(linked).not.toHaveTextContent('₽');
  expect(screen.getByRole('button', { name: /Частично оплачены/ })).toHaveTextContent('30 000,00 ₽');
  fireEvent.click(linked);
  expect(setAccountingTab).toHaveBeenCalledWith('incoming');
});

test('FIN-05 a stored status alone does not prove a settlement link', () => {
  render(<AccountingSummaryPanel C={{}} card={{}} projects={[]}
    invoices={[{ id: 1, supplierId: 3, totalWithVat: 100000, accountingStatus: 'Расчёты по счёту' }]} />);
  expect(screen.getByRole('button', { name: /Поступления по счетам/ })).toHaveTextContent('Проверьте связь со счётом');
  expect(screen.queryByText('Без отдельного долга')).toBeNull();
});
