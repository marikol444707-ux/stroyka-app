import React from 'react';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import MyExpensesPage from './MyExpensesPage';

const staff = [
  {id: 90, companyId: 2, accessUserId: 7, accessActive: true},
  {id: 7, companyId: 2, accessUserId: 8, accessActive: true},
  {id: 92, companyId: 3, accessUserId: 7, accessActive: true},
];
const row = (id, employeeId, companyId, employeeName, description, amount, status = 'Ожидает') =>
  ({id, employeeId, companyId, employeeName, description, amount, status, personalUserId: null, projectName: 'Объект'});
const expenses = [
  row(1, 90, 2, 'Свой сотрудник', 'Мой чек', 1250.50),
  row(2, 90, 2, 'Свой сотрудник', 'Мой закрытый чек', 200, 'Возмещено'),
  row(3, 7, 2, 'Другой сотрудник', 'Чек сотрудника', 300),
];
const context = (role, id = 2) => ({mode: 'company', selectedCompanyId: id, selectedCompany: {role}});
const props = (role = 'директор') => ({
  C: {}, EXPENSE_CATEGORIES: [], user: {id: 7, name: 'Другое имя в аккаунте', role, companyId: 2},
  companyContext: context(role), staff, ownExpenses: expenses, setShowOwnExpenseForm: jest.fn(),
});
const pending = () => within(screen.getByText(/Ожидают возмещения/).parentElement);

test.each(['директор', 'зам_директора', 'бухгалтер'])('%s opens own receipts, then can select employee list', role => {
  const p = props(role);
  render(<MyExpensesPage {...p} />);
  expect(screen.getByRole('button', {name: 'Мои чеки'})).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('Мой чек')).toBeInTheDocument();
  expect(screen.getByText('Мой закрытый чек')).toBeInTheDocument();
  expect(pending().getByText('1 250,50 ₽')).toBeInTheDocument();
  expect(screen.queryByText(/Другой сотрудник/)).not.toBeInTheDocument();
  expect(screen.queryByRole('combobox', {name: 'Фильтр по сотруднику'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: 'Траты сотрудников'}));
  expect(pending().getByText('1 550,50 ₽')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: /Другой сотрудник/}));
  expect(screen.getByText('Чек сотрудника')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox', {name: 'Фильтр по сотруднику'}), {target: {value: 'Другой сотрудник'}});
  expect(pending().getByText('300,00 ₽')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: 'Мои чеки'}));
  expect(screen.getByText('Мой чек')).toBeInTheDocument();
  expect(pending().getByText('1 250,50 ₽')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: 'Новая трата'}));
  expect(p.setShowOwnExpenseForm).toHaveBeenCalledWith(true);
});

test('company and role change resets the view without carrying the employee filter', () => {
  const p = props();
  const {rerender} = render(<MyExpensesPage {...p} />);
  fireEvent.click(screen.getByRole('button', {name: 'Траты сотрудников'}));
  const second = row(4, 92, 3, 'Карточка во второй компании', 'Чек второй компании', 800);
  rerender(<MyExpensesPage {...p} companyContext={context('директор', 3)} ownExpenses={[...expenses, second]} />);
  expect(screen.getByRole('button', {name: 'Мои чеки'})).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('Чек второй компании')).toBeInTheDocument();
  expect(screen.queryByText('Мой чек')).not.toBeInTheDocument();
  expect(pending().getByText('800,00 ₽')).toBeInTheDocument();
  rerender(<MyExpensesPage {...p} companyContext={context('прораб', 3)} ownExpenses={[{...second, personalUserId: 7}]} />);
  expect(screen.queryByRole('button', {name: 'Траты сотрудников'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: /Карточка во второй компании/}));
  expect(screen.getByText('Чек второй компании')).toBeInTheDocument();
});

test.each([[[]], [[staff[0], {...staff[0], id: 99}]], [[{...staff[0], accessActive: false}]]])('unresolved current staff link does not invent a personal balance', links => {
  render(<MyExpensesPage {...props()} staff={links} />);
  expect(screen.getByRole('status')).toHaveTextContent('Не определена ваша карточка');
  expect(screen.queryByText(/Ожидают возмещения/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: 'Траты сотрудников'}));
  expect(pending().getByText('1 550,50 ₽')).toBeInTheDocument();
});

test('the existing accountable review stays available only in the employee view', async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({ok: true, json: async () => []});
  try {
    render(<MyExpensesPage {...props()} API="/api" />);
    expect(global.fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Траты сотрудников'}));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/accountable-payments/receipts'));
    fireEvent.click(screen.getByRole('button', {name: 'Мои чеки'}));
    expect(screen.getByText('Мой чек')).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledTimes(1);
  } finally { global.fetch = originalFetch; }
});

test('own accountable balance and reporting use the same linked staff card, not another employee', () => {
  const report = jest.fn();
  const my = {id: 21, givenToId: 90, companyId: 2, amount: 1000, spentAmount: 100, returnedAmount: 200, paymentKind: 'expense', purpose: 'Мой подотчёт'};
  render(<MyExpensesPage {...props()} setReportingPayment={report} accountablePayments={[
    my, {...my, id: 22, givenToId: 7, purpose: 'Чужой подотчёт'},
    {...my, id: 23, companyId: 3, purpose: 'Другая компания'},
    {...my, id: 24, paymentKind: 'salary_advance', purpose: 'Аванс зарплаты'},
  ]}/>);
  expect(screen.getByText(/Остаток отчитаться: 700,00 ₽/)).toBeInTheDocument();
  expect(screen.queryByText(/Чужой подотчёт|Другая компания|Аванс зарплаты/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: 'Отчитаться'}));
  expect(report).toHaveBeenCalledWith(my);
  fireEvent.click(screen.getByRole('button', {name: 'Траты сотрудников'}));
  expect(screen.queryByRole('button', {name: 'Отчитаться'})).not.toBeInTheDocument();
});
