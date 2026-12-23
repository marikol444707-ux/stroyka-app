import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import DashboardStatsGrid from './DashboardStatsGrid';
import { expenseBasis } from '../utils/projectEconomyUtils';

const props = {
  isMobile: true,
  dashboardProjects: [{ id: 1 }, { id: 2 }],
  avgProg: null,
  progressLabel: 'Не все объекты рассчитаны',
  totalExpenses: 8506189.82,
  budgetTotal: 168960000,
};

test('mobile summary retains exact amounts and compact, actionable cards', () => {
  const navigateTo = jest.fn();
  const setAccountingTab = jest.fn();
  const {container} = render(<DashboardStatsGrid {...props} navigateTo={navigateTo} setAccountingTab={setAccountingTab}/>);
  expect(container.querySelector('.dashboard-stats')).toHaveClass('dashboard-stats--compact');
  expect(screen.getAllByRole('button')).toHaveLength(4);
  const expense = screen.getByRole('button', {name:/Расходы/});
  expect(within(expense).getByText('8 506 189,82 ₽')).toBeInTheDocument();
  expect(within(screen.getByRole('button',{name:/Бюджет/})).getByText('168 960 000,00 ₽')).toBeInTheDocument();
  const details = screen.getByText('Что входит в расходы').closest('details');
  expect(details).not.toHaveAttribute('open');
  expect(within(details).getByText(expenseBasis)).toBeInTheDocument();
  expect(within(expense).queryByText(expenseBasis)).toBeNull();
  fireEvent.click(expense);
  expect(navigateTo).toHaveBeenLastCalledWith('accounting');
  expect(setAccountingTab).toHaveBeenLastCalledWith('payments');
  fireEvent.click(screen.getByRole('button',{name:/Бюджет/}));
  expect(setAccountingTab).toHaveBeenLastCalledWith('summary');
  fireEvent.click(screen.getByRole('button',{name:/Прогресс/}));
  expect(navigateTo).toHaveBeenLastCalledWith('projects');
});

test('mobile role restriction hides both finance cards and expense disclosure', () => {
  render(<DashboardStatsGrid {...props} showMoney={false}/>);
  expect(screen.getAllByRole('button')).toHaveLength(2);
  expect(screen.queryByText('Что входит в расходы')).toBeNull();
  expect(screen.queryByText('168 960 000,00 ₽')).toBeNull();
  expect(screen.queryByText('8 506 189,82 ₽')).toBeNull();
});

test('desktop retains the full expense explanation in its card', () => {
  const {container} = render(<DashboardStatsGrid {...props} isMobile={false}/>);
  expect(container.querySelector('.dashboard-stats')).not.toHaveClass('dashboard-stats--compact');
  expect(within(screen.getByRole('button',{name:/Расходы/})).getByText(expenseBasis)).toBeInTheDocument();
});
