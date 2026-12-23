import React from 'react';
import { render, screen } from '@testing-library/react';
import ProjectStagesTab from './ProjectStagesTab';
import ProjectScheduleSummaryPanel from '../../components/ProjectScheduleSummaryPanel';
import ProjectScheduleTab from './ProjectScheduleTab';

function show(payment) {
  render(<ProjectScheduleTab showFinance C={{}} ProjectScheduleSummaryPanel={() => null} project={{ name: 'Объект' }}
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
  render(<ProjectScheduleTab showFinance C={{}} ProjectScheduleSummaryPanel={() => null} project={{ id: 4, name: 'Школа', companyId: 2 }}
    projectStages={[{ id: 1, projectName: 'Школа', startDate: '2026-09-01', endDate: '2026-09-30' }]}
    projectPayments={[{ id: 1, companyId: 3, projectName: 'Школа', note: 'Чужой платёж', amount: 100 },
      { id: 2, companyId: 2, projectName: 'Школа', note: 'Наш платёж', amount: 20 }]}
    projectPlanDone={() => ({})} projectRealProgress={() => 0} materialControlSummaryForProject={() => ({})} />);
  expect(screen.getByText('Наш платёж')).toBeInTheDocument();
  expect(screen.queryByText('Чужой платёж')).toBeNull();
});

const project = {id: 4, name: 'Школа', companyId: 2};
const base = {projectName: 'Школа', companyId: 2, startDate: '2026-09-01', endDate: '2026-09-30', status:'Завершён'};
const stages = [
  {...base, id: 1, projectId: 4, projectName: 'Старое название', name: 'Наш этап'},
  {...base, id: 2, projectId: 5, name: 'Другой корпус'},
  {...base, id: 3, companyId: 3, name: 'Другая организация'},
];
const schedule = {C:{}, ProjectScheduleSummaryPanel, project, projectStages: stages,
  supplierInvoices: [{...base, companyId:3, status:'Утверждён'}],
  projectPayments:[{...base, id:7, amount: 125, note:'Внутренний платёж'}],
  projectPlanDone:()=>({plan:900, done:350}), projectRealProgress:()=>0, materialControlSummaryForProject:()=>({})};

test('stage list, schedule and summary follow the same project even after a rename', () => {
  render(<ProjectStagesTab project={project} projectStages={stages} C={{}} isProrab={()=>false} badge={()=>({})}/>);
  render(<ProjectScheduleTab {...schedule} showFinance/>);
  expect(screen.getAllByText('Наш этап')).toHaveLength(2);
  expect(screen.queryByText('Другой корпус')).toBeNull();
  expect(screen.queryByText('Другая организация')).toBeNull();
  expect(screen.getByText('1/1 завершено')).toBeInTheDocument();
  expect(screen.getByText('без блокировок')).toBeInTheDocument();
  expect(screen.getByText('Внутренний платёж')).toBeInTheDocument();
});

test('schedule without finance access keeps dates and skips payment history and prices', () => {
  render(<ProjectScheduleTab {...schedule} showFinance={false}
    workJournal={[{projectId:4,companyId:2,executionTotal:135,workPackage:'Сети'}]}/>);
  expect(screen.queryByText('Внутренний платёж')).toBeNull();
  expect(screen.queryByText('Смета / закрыто')).toBeNull();
  expect(screen.queryByText(/135,00/)).toBeNull();
  expect(screen.getByText('Наш этап')).toBeInTheDocument();
});
