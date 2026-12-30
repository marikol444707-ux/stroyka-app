import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { CompanyTimeZone } from '../utils/moscowTime';
import MyExpensesPage from './MyExpensesPage';

const expense = {
  id: 12, personalUserId: 3, employeeName: 'Сотрудник', employeeId: 5, companyId: 2,
  projectName: 'Цех', amount: 410, status: 'Ожидает', description: 'Доставка',
};

function openExpenses(rows, role = 'мастер', zone = 'Europe/Moscow') {
  render(
    <CompanyTimeZone.Provider value={zone}>
      <MyExpensesPage C={{}} EXPENSE_CATEGORIES={[]} user={{ id: 3, role, companyId: 2 }}
        companyContext={{ mode: 'company', selectedCompanyId: 2, selectedCompany: { companyId: 2, role } }}
        ownExpenses={rows} />
    </CompanyTimeZone.Provider>
  );
  if (role === 'бухгалтер') fireEvent.click(screen.getByRole('button', { name: 'Траты сотрудников' }));
  fireEvent.click(screen.getByRole('button', { name: /Сотрудник/ }));
}

test.each(['мастер', 'бригадир', 'субподрядчик', 'прораб', 'бухгалтер'])('%s — календарная дата траты важнее даты создания', role => {
  openExpenses([{ ...expense, date: '2026-12-30', createdAt: '2026-12-31T22:38:00Z' }], role);
  expect(screen.getByText(/Цех · 📅 30\.12\.2026$/)).toBeInTheDocument();
  expect(screen.queryByText(/2026-12/)).not.toBeInTheDocument();
});

test.each([
  ['Europe/Moscow', '31.12.2026, 23:15 МСК'],
  ['Asia/Yekaterinburg', '01.01.2027, 01:15 Asia/Yekaterinburg'],
])('без даты траты берёт время создания в зоне компании %s', (zone, expected) => {
  openExpenses([{ ...expense, createdAt: '2026-12-31T20:15:00Z' }], 'мастер', zone);
  expect(screen.getByText('📍 Цех · 📅 ' + expected)).toBeInTheDocument();
});

test('сортирует до форматирования, не показывает чужую трату, не подставляет сегодня', () => {
  openExpenses([
    { ...expense, date: '2026-12-31' },
    { ...expense, id: 13, date: '2027-01-01' },
    { ...expense, id: 14, companyId: 8, date: '2027-02-11' },
    { ...expense, id: 15 },
  ]);
  expect(screen.getAllByText(/📅/).map(row => row.textContent.split('📅 ')[1]))
    .toEqual(['01.01.2027', '31.12.2026', '—']);
});
