import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import MyExpensesPage from './MyExpensesPage';

jest.mock('./AccountableReceipts', () => () => null);

const payment = {
  id: 3, companyId: 6, givenToId: 93, projectName: 'Школа', amount: 800.05,
  spentAmount: 300.03, returnedAmount: 0, paymentKind: 'expense',
};

test('employee sees own 800.05 issue in the selected company', () => {
  render(<MyExpensesPage C={{}} EXPENSE_CATEGORIES={[]}
    user={{id: 9, role: 'мастер'}}
    companyContext={{selectedCompanyId: 6, selectedCompany: {role: 'мастер', staffId: 93}}}
    ownExpenses={[]}
    accountablePayments={[payment, {...payment, id: 4, companyId: 5, givenToId: 93}]}
    setReportingPayment={jest.fn()}
  />);
  expect(screen.getByText(/Выдано: 800,05/)).toBeInTheDocument();
  expect(screen.getByText(/Остаток отчитаться: 500,02/)).toBeInTheDocument();
});

test('reviewer sees own receipts first and staff expenses of the selected company only', () => {
  render(<MyExpensesPage C={{}} EXPENSE_CATEGORIES={[{id: 'other', label: 'Прочее'}]}
    user={{id: 1, role: 'директор'}}
    companyContext={{selectedCompanyId: 6, selectedCompany: {role: 'директор', staffId: 10}}}
    ownExpenses={[
      {id: 1, companyId: 6, employeeId: 10, employeeName: 'Директор', description: 'Мой чек', status: 'Ожидает', amount: 2000},
      {id: 2, companyId: 6, employeeId: 93, employeeName: 'Мастер', description: 'Чек мастера', status: 'Ожидает', amount: 150},
      {id: 3, companyId: 5, employeeId: 77, employeeName: 'Чужая компания', description: 'Чужой чек', status: 'Ожидает', amount: 99},
    ]}
  />);
  expect(screen.getByText('Сначала ваши чеки, рядом — траты сотрудников выбранной компании.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: /Директор/}));
  expect(screen.getByText('Мой чек')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: /Мастер/}));
  expect(screen.getByText('Чек мастера')).toBeInTheDocument();
  expect(screen.queryByText('Чужой чек')).toBeNull();
});
