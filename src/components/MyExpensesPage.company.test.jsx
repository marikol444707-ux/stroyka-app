import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import MyExpensesPage from './MyExpensesPage';

const row = { id: 1, companyId: '2', employeeId: 34, employeeName: 'Монтажник', projectName: 'Цех',
  amount: 410, description: 'Такси', status: 'Ожидает', personalUserId: 9 };
const expenses = [
  row,
  { ...row, id: 2, companyId: 4, employeeName: 'Маляр', projectName: 'Гараж', description: 'Краска', amount: 800 },
  { ...row, id: 3, companyId: null, employeeName: 'Нет привязки', projectName: 'Парк' },
];
const page = (role, id = 2, mode = 'company') => (
  <MyExpensesPage C={{}} EXPENSE_CATEGORIES={[]} user={{ id: 9, role, companyId: 4 }}
    companyContext={{ mode, selectedCompanyId: id, selectedCompany: id ? { companyId: id, role } : null }}
    projectOptions={[{ name: 'Склад', companyId: 2 }, { name: 'Ангар', company_id: 4 }]}
    ownExpenses={expenses} />
);
const review = () => fireEvent.click(screen.getByRole('button', { name: 'Траты сотрудников' }));

test.each(['бухгалтер', 'директор', 'зам_директора'])('%s — список, сумма и фильтры только выбранной компании', role => {
  render(page(role));
  review();
  expect(screen.getByRole('option', { name: 'Склад' })).toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Цех' })).toBeInTheDocument();
  expect(screen.queryByText(/Гараж|Ангар|Маляр|Нет привязки|Парк/)).toBeNull();
  expect(screen.getByText(/Ожидает \(1\)/)).toBeInTheDocument();
  const group = screen.getByRole('button', { name: /Монтажник/ });
  expect(group).toHaveTextContent(/1 шт · 410/);
  fireEvent.click(group);
  expect(screen.getByText('Такси')).toBeInTheDocument();
  expect(screen.queryByText('Краска')).toBeNull();
});

test('при смене компании сбрасывает открытые группы, режим и фильтр', () => {
  const { rerender } = render(page('бухгалтер'));
  review();
  fireEvent.change(screen.getByLabelText('Фильтр по объекту'), { target: { value: 'Цех' } });
  fireEvent.click(screen.getByRole('button', { name: /Монтажник/ }));
  rerender(page('бухгалтер', '4'));
  expect(screen.getByRole('button', { name: 'Мои чеки' })).toHaveAttribute('aria-pressed', 'true');
  review();
  expect(screen.getByLabelText('Фильтр по объекту')).toHaveValue('');
  expect(screen.queryByText(/Цех|Склад|Монтажник/)).toBeNull();
  expect(screen.getByRole('button', { name: /Маляр/ })).toHaveAttribute('aria-expanded', 'false');
});

test.each(['мастер', 'бухгалтер'])('%s — без выбора компании не показывает старые траты', role => {
  const { rerender } = render(page(role, 4));
  rerender(page(role, null, 'all_companies'));
  expect(screen.getByRole('status')).toHaveTextContent(/выберите компанию/i);
  expect(screen.queryByRole('button', { name: /Новая трата|Траты сотрудников|Маляр/ })).toBeNull();
});
