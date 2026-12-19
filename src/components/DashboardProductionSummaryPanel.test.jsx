import React from 'react';
import { render, screen } from '@testing-library/react';
import DashboardProductionSummaryPanel from './DashboardProductionSummaryPanel';

const today = new Date().toISOString().split('T')[0];

test('chief engineer daily report hides ruble amounts', () => {
  render(
    <DashboardProductionSummaryPanel
      showMoney={false}
      user={{ role: 'главный_инженер' }}
      workJournal={[{ status: 'Подтверждено', date: today, total: 400000, masterName: 'Иван', project: 'Объект' }]}
      workDocDate={work => work.date}
    />,
  );
  expect(screen.getByText(/Отчёт за день/)).toBeInTheDocument();
  expect(screen.queryByText(/₽/)).toBeNull();
  expect(screen.queryByText(/тыс/)).toBeNull();
  expect(screen.getAllByText(/работ/).length).toBeGreaterThan(0);
});

test('director daily report still shows the money', () => {
  render(
    <DashboardProductionSummaryPanel
      user={{ role: 'директор' }}
      workJournal={[{ status: 'Подтверждено', date: today, total: 1500, masterName: 'Иван', project: 'Объект' }]}
      workDocDate={work => work.date}
    />,
  );
  expect(screen.getAllByText(/₽/).length).toBeGreaterThan(0);
});
