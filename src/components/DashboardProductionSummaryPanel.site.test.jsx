import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import DashboardProductionSummaryPanel from './DashboardProductionSummaryPanel';

const workJournal = [1, 2, 2].map(projectId => ({
  project: 'Корпус', projectId, status: 'Подтверждено',
  masterName: projectId === 1 ? 'Высокая ставка' : 'Больше работ', total: projectId === 1 ? 150000 : 1,
}));

test('на площадке одноимённые объекты считаются по ID, мастера упорядочены по работам без сумм', () => {
  const open = jest.fn();
  const today = new Date().toISOString().slice(0,10);
  const {container,rerender} = render(<DashboardProductionSummaryPanel today={today} workJournal={workJournal}
    workDocDate={() => today} setActivePage={open} showMoney={false} canOpenActs={false} />);
  expect(screen.getByText(/3 работ · 2 объектов/)).toBeInTheDocument();
  expect(screen.getAllByText('3 работ')).toHaveLength(1);
  expect(container.textContent).toMatch(/Больше работ.*Высокая ставка/);
  expect(container.textContent).not.toMatch(/₽|150000|Акты/);
  fireEvent.click(screen.getByText(/Производство работ/));
  expect(open).not.toHaveBeenCalled();
  rerender(<DashboardProductionSummaryPanel today={today} workJournal={workJournal} workDocDate={() => today} setActivePage={open}/>);
  expect(container.textContent).toContain('₽');
  fireEvent.click(screen.getByText(/→ Акты/));
  expect(open).toHaveBeenCalledWith('accounting');
});
