import React from 'react';
import { render, screen } from '@testing-library/react';
import ProjectScheduleTab from './ProjectScheduleTab';

function show(payment) {
  render(<ProjectScheduleTab C={{}} ProjectScheduleSummaryPanel={() => null} project={{ name: 'Объект' }}
    projectStages={[{ id: 1, projectName: 'Объект', startDate: '2026-09-01', endDate: '2026-09-30' }]}
    projectPayments={[{ id: 1, projectName: 'Объект', note: 'Произвольное основание', ...payment }]}
    projectPlanDone={() => ({})} projectRealProgress={() => 0} materialControlSummaryForProject={() => ({})} />);
}

test.each([['payment', 100, 'Расход поставщику', '-100,00 ₽'],
  ['reversal', -100, 'Сторно расхода поставщику', '+100,00 ₽']])('ledger %s displays financial direction and label',
  (operationKind, amount, label, money) => {
    show({ sourceKind: 'supplier_payment_ledger', operationKind, amount });
    expect(screen.getByText(label + ' · Произвольное основание')).toBeInTheDocument();
    expect(screen.getByText(money)).toBeInTheDocument();
  });

test('legacy incoming display is unchanged', () => {
  show({ amount: 100 });
  expect(screen.getByText('+100,00 ₽')).toBeInTheDocument();
  expect(screen.getByText('Произвольное основание')).toBeInTheDocument();
});

test('brigade payout and reversal follow the same direction as project finance', () => {
  show({ amount: 100, note: 'Оплата бригаде Монтаж' });
  expect(screen.getByText('-100,00 ₽')).toBeInTheDocument();
  show({ amount: -100, reversedBrigadePaymentId: 8, note: 'Сторно платежа #8: Оплата бригаде Монтаж' });
  expect(screen.getByText('+100,00 ₽')).toBeInTheDocument();
});

test('same-name projects do not mix company payments in the schedule', () => {
  render(<ProjectScheduleTab C={{}} ProjectScheduleSummaryPanel={() => null} project={{ id: 4, name: 'Школа', companyId: 2 }}
    projectStages={[{ id: 1, projectName: 'Школа', startDate: '2026-09-01', endDate: '2026-09-30' }]}
    projectPayments={[{ id: 1, companyId: 3, projectName: 'Школа', note: 'Чужой платёж', amount: 100 },
      { id: 2, companyId: 2, projectName: 'Школа', note: 'Наш платёж', amount: 20 }]}
    projectPlanDone={() => ({})} projectRealProgress={() => 0} materialControlSummaryForProject={() => ({})} />);
  expect(screen.getByText('Наш платёж')).toBeInTheDocument();
  expect(screen.queryByText('Чужой платёж')).toBeNull();
});
