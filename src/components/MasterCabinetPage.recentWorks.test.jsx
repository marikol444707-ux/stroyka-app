import React from 'react';
import { render, screen } from '@testing-library/react';
import MasterCabinetPage from './MasterCabinetPage';

test('recent works list the executor submission that is still on review', () => {
  render(
    <MasterCabinetPage
      API="/api"
      activePage="works"
      C={{}}
      ROLE_LABELS={{}}
      badge={() => ({})}
      user={{ id: 9, name: 'Бригадир', role: 'бригадир' }}
      projects={[]}
      estimatesList={[]}
      piecework={[]}
      workJournal={[{
        id: 41,
        masterId: 9,
        description: 'Кладка перегородки',
        project: 'Лицей',
        date: '2026-12-12',
        quantity: 1,
        unit: 'м2',
        status: 'На проверке',
        executionTotal: 257,
      }]}
      materialTransfers={[]}
      pricelistItems={[]}
      contracts={[]}
      brigadeContracts={[]}
      interimActs={[]}
      rooms={[]}
      tools={[]}
      notifications={[]}
      selectedWorks={{}}
    />
  );

  expect(screen.getByText('1 работа')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Последние работы' })).toBeInTheDocument();
  expect(screen.getByText('Кладка перегородки')).toBeInTheDocument();
  expect(screen.getAllByText('257,00 ₽')).toHaveLength(2);
  expect(screen.getAllByText(/На проверке/)).toHaveLength(2);
  expect(screen.queryByText('Работ пока нет')).not.toBeInTheDocument();
});

test.each([
  [['Отклонено'], 'есть отклонённые траты', '800,25 ₽'],
  [['Возмещено', 'Отклонено'], 'есть отклонённые траты', '800,25 ₽'],
  [['Ожидает', 'Отклонено'], 'ждут возмещения', '800,25 ₽'],
  [['Возмещено', 'Возмещено'], 'все возмещены', null],
])('expense summary reflects actual decisions for %j', (statuses, heading, rejectedTotal) => {
  render(<MasterCabinetPage
    API="/api" activePage="works" C={{}} ROLE_LABELS={{}} badge={() => ({})}
    user={{id: 9, name: 'Мастер', role: 'мастер', companyId: 2}} companyContext={{selectedCompanyId: 2}}
    projects={[]} estimatesList={[]} piecework={[]} workJournal={[]} materialTransfers={[]}
    pricelistItems={[]} contracts={[]} brigadeContracts={[]} interimActs={[]} rooms={[]}
    tools={[]} notifications={[]} selectedWorks={{}}
    ownExpenses={statuses.map((status, i) => ({
      id: i + 1, companyId: 2, employeeId: 108, employeeName: 'Мастер', personalUserId: 9,
      status, amount: status === 'Отклонено' ? 800.25 : 120,
    }))}
  />);
  expect(screen.getByText(/💸 Мои траты/)).toHaveTextContent(heading);
  if (rejectedTotal) {
    expect(screen.queryByText(/все возмещены/)).not.toBeInTheDocument();
    expect(screen.getByText(/Отклонено/)).toHaveTextContent(rejectedTotal);
  } else {
    expect(screen.queryByText(/Отклонено/)).not.toBeInTheDocument();
  }
  if (statuses.includes('Ожидает')) expect(screen.getByText(/Сумма к возмещению/)).toHaveTextContent('120,00 ₽');
  expect(screen.getByRole('button', {name: /Все траты/})).toBeInTheDocument();
});
