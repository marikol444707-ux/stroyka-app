import React from 'react';
import { render, screen } from '@testing-library/react';
import { EXPENSE_CATEGORIES } from '../constants/catalogs';
import { createProjectDashboardRuntime } from '../features/dashboard/projectDashboardRuntime';
import DashboardPage from '../features/dashboard/DashboardPage';
import AccountingSummaryPanel from '../components/AccountingSummaryPanel';
import AccountingDocumentsPanel from '../components/AccountingDocumentsPanel';
import ProjectFinancePanel from '../components/ProjectFinancePanel';
import { projectPaymentIncomingAmount } from './projectPaymentUtils';

jest.mock('../components/DashboardTopBar', () => () => <div />);
jest.mock('../app/lazyComponents', () => ({
  DashboardActivityPanel: () => null,
  DashboardDirectorAiPanel: () => null,
  DashboardProductionSummaryPanel: () => null,
  DashboardSupplyPanel: () => null,
}));
jest.mock('../features/dashboard/useLatestDirectorDailyBrief', () => ({
  useLatestDirectorDailyBrief: () => ({}),
}));
jest.mock('../features/dashboard/useDirectorSummary', () => ({
  useDirectorSummary: () => ({
    state: {status: 'idle', data: null, error: ''},
    recordsState: {metric: '', status: 'idle', data: null, error: ''},
    openMetric: () => {},
    closeMetric: () => {},
  }),
}));

const project = {
  id: 128,
  companyId: 2,
  name: 'QA · Штукатурка',
  status: 'В работе',
  client: 'Заказчик',
  budget: 200000,
  estimateSummary: { source: 'confirmed', done: 122911.93, budget: 200000, plan: 200000, percent: 5 },
  signedActSummary: { count: 0, total: 0 },
};
const C = new Proxy({}, { get: () => '#111' });

function runtime() {
  return createProjectDashboardRuntime({
    EXPENSE_CATEGORIES,
    materialControlSummaryForProject: () => ({
      suppliedSum: 200,
      outsideRows: [],
      stockMismatchRows: [],
      toBuyRows: [],
      planRows: [],
    }),
    workJournal: [{
      projectId: 128, companyId: 2, project: project.name, status: 'Подтверждено', executionTotal: 400.63,
    }],
    unexpectedWorksList: [{
      projectId: 128, companyId: 2, project: project.name, total: 4000, status: 'Утверждено',
    }],
    projectPlanDone: () => project.estimateSummary,
    projectPayments: [],
    manualExpenses: [],
    accountablePayments: [],
    allBrigadeItems: [],
  });
}

function money(label) {
  return screen.getByText(label).parentElement.querySelector('b').textContent.replace(/\s/g, ' ');
}

test.each(['директор', 'бухгалтер'])('object expenses include materials on every money view for %s', role => {
  const app = runtime();
  const leadership = role === 'директор';
  let view = render(
    <DashboardPage
      ui={{ C }}
      data={{ initialDataLoaded: true, user: { role }, projects: [project], estimatesList: [] }}
      actions={{
        projectBudgetSpent: app.projectBudgetSpent,
        projectPlanDone: () => project.estimateSummary,
        visibleActiveProjects: rows => rows,
        isLeadership: () => leadership,
      }}
    />,
  );
  expect(screen.getAllByText('Расходы').some(node => node.parentElement.textContent.includes('600,63'))).toBe(true);
  expect(screen.getAllByText('600,63 ₽').length).toBeGreaterThan(0);
  expect(screen.queryByText('400,63 ₽')).toBeNull();
  expect(screen.queryByText('4 000,00 ₽')).toBeNull();
  view.unmount();

  view = render(
    <AccountingSummaryPanel
      C={C}
      card={{}}
      projects={[project]}
      estimatesList={[]}
      expByCategory={app.expByCategory}
      isLeadership={leadership}
      showCompanyResult
      canSeeProfit
      invoices={[]}
      projectPaymentInAmount={projectPaymentIncomingAmount}
      projectPayments={[]}
    />,
  );
  expect(money('Всего расходов')).toBe('600,63 ₽');
  expect(money('Чистая прибыль')).toBe('122 311,30 ₽');
  view.unmount();

  view = render(
    <AccountingDocumentsPanel
      C={C}
      card={{}}
      btnO={{}}
      btnG={{}}
      btnB={{}}
      canSeeProfit
      accountingDocProject={project.name}
      projects={[project]}
      estimatesList={[]}
      expByCategory={app.expByCategory}
      projectPlanDone={() => project.estimateSummary}
      materialControlSummaryForProject={() => ({ outsideRows: [], stockMismatchRows: [], toBuyRows: [], suppliedSum: 200 })}
      badge={() => null}
    />,
  );
  expect(money('Факт расходов')).toBe('600,63 ₽');
  expect(money('Прибыль')).toBe('122 311,30 ₽');
  view.unmount();

  view = render(
    <ProjectFinancePanel
      project={project}
      projectName={project.name}
      projectPayments={[]}
      projectDocuments={[]}
      accountablePayments={[]}
      ownExpenses={[]}
      manualExpenses={[]}
      expenseCategories={EXPENSE_CATEGORIES}
      expByCategory={app.expByCategory}
      projectPaymentInAmount={projectPaymentIncomingAmount}
      projectPaymentSignedAmount={pay => Number(pay.amount || 0)}
      formatSignedRub={value => String(value)}
      user={{ role }}
      C={C}
      card={{}}
      btnO={{}}
      btnB={{}}
      btnG={{}}
      btnR={{}}
      inp={{}}
      showProfit
    />,
  );
  expect(money('Все расходы')).toBe('600,63 ₽');
  expect(money('Прибыль')).toBe('122 311,30 ₽');
});
