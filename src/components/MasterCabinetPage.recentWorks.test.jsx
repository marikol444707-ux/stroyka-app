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

  expect(screen.getByText('1 работ')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Последние работы' })).toBeInTheDocument();
  expect(screen.getByText('Кладка перегородки')).toBeInTheDocument();
  expect(screen.getAllByText('257,00 ₽')).toHaveLength(2);
  expect(screen.getAllByText(/На проверке/)).toHaveLength(2);
  expect(screen.queryByText('Работ пока нет')).not.toBeInTheDocument();
});
