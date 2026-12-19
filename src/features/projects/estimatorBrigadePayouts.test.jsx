import React from 'react';
import { render, screen } from '@testing-library/react';
import ProjectFinanceTab from './ProjectFinanceTab';
import ProjectOverviewTab from './ProjectOverviewTab';
import ProjectBrigadeCalculationTable from '../../components/ProjectBrigadeCalculationTable';

const C = new Proxy({}, { get: () => '#111' });
const Icon = () => null;
const project = { id: 128, companyId: 2, name: 'QA · Штукатурка' };
const contract = {
  id: 4, companyId: 2, projectId: 128, projectName: project.name, brigadeName: 'Мастера',
  contractorType: 'Бригада', status: 'Подписан', totalAmount: 0, doneAmount: 400.63, paidAmount: 100,
};

test('estimator finance tab shows accrued and paid brigade amounts without object profit', () => {
  render(
    <ProjectFinanceTab
      C={C}
      card={{}}
      btnR={{}}
      project={project}
      user={{ role: 'сметчик' }}
      isFinanceRole={false}
      brigadeContracts={[contract]}
      openBrigadeContract={() => {}}
      setBrigadeContracts={() => {}}
    />,
  );
  expect(screen.getByRole('region', { name: 'Расчёт с бригадой' })).toBeInTheDocument();
  expect(screen.getByText('Всего к оплате бригадам').parentElement).toHaveTextContent('400,63 ₽');
  expect(screen.getByText('Оплачено').parentElement).toHaveTextContent('100,00 ₽');
  expect(screen.queryByText(/Финансы объекта доступны/)).toBeNull();
  expect(screen.queryByText('Прибыль')).toBeNull();
});

test('estimator overview uses accrued brigade cost instead of an empty contract total', () => {
  render(
    <ProjectOverviewTab
      project={project}
      ctx={{
        C, FileText: Icon, ScrollText: Icon, QrCode: Icon, Plus: Icon, X: Icon,
        ProjectObjectLinksPanel: Icon, projectObjectLinks: () => [], buildJPRContent: () => '',
        showPreview: jest.fn(), brigadeContracts: [contract], estimatesList: [],
        visibleEstimatesForCurrentUser: rows => rows, projectPlanDone: () => ({ plan: 0 }),
        workJournal: [], newTask: '', user: { role: 'сметчик' },
      }}
    />,
  );
  expect(screen.getByText('Подрядчикам').parentElement).toHaveTextContent('400,63 ₽');
  expect(screen.getByText(/Оплачено/)).toHaveTextContent('100,00 ₽');
});

test('estimator calculation shows brigade price and amount due, not customer margin', () => {
  render(
    <ProjectBrigadeCalculationTable
      brigadeContractItems={[{
        id: 9, name: 'Штукатурка', unit: 'м2', quantity: 10, doneQuantity: 4,
        priceBrigade: 100.1575, priceSmeta: 500,
      }]}
      showFinance={false}
      readOnlyPrices
      showLeadership={false}
      C={C}
      tbl={{}}
      tblH={{}}
      tblC={{}}
      inp={{}}
      btnR={{}}
    />,
  );
  expect(screen.getByText('Цена бригаде')).toBeInTheDocument();
  expect(screen.getByText('К оплате')).toBeInTheDocument();
  expect(screen.queryByText('Цена смета')).toBeNull();
  expect(screen.queryByText('Экономия')).toBeNull();
});
