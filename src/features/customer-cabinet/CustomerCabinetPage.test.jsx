import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import CustomerCabinetPage from '../../components/CustomerCabinetPage';
import useProgressData from './useProgressData';

jest.mock('./useProgressData');
const props = {
  user: { id: 1, projectId: 3, companyId: 2, name: 'Customer' },
  projects: [{ id: 3, companyId: 2, name: 'Site', progress: 40 }],
  C: {}, card: {}, workJournal: [], projectStages: [], hiddenActs: [], unexpectedWorksList: [],
  prescriptionsList: [], contracts: [], computeNotifications: () => [],
};
test.each([{ loading: true }, { loading: false, error: 'Load failed' }])('unavailable data is never rendered as an empty project: %j', state => {
  useProgressData.mockReturnValue({ ...state, estimates: [], journal: [] });
  render(<CustomerCabinetPage {...props} />);
  expect(screen.queryByText('Смета подрядчиком ещё не загружена.')).toBeNull();
  expect(screen.queryByText('Подрядчик пока не загружал фото работ.')).toBeNull();
  expect(screen.queryByText('Записей нет')).toBeNull();
  expect(screen.queryByText('40%')).toBeNull();
});

test('budget card keeps kopecks in both the project and contract totals', () => {
  useProgressData.mockReturnValue({
    loading: false,
    estimates: [{
      id: 7, name: 'Договор', version: '1', sectionsLoaded: true,
      sections: [{ name: 'Работы', items: [
        { name: 'Штукатурка', type: 'work', quantity: 1, priceWork: 10.6 },
        { name: 'Окраска', type: 'work', quantity: 1, priceWork: 10.6 },
      ] }],
    }],
    journal: [],
  });
  render(<CustomerCabinetPage {...props} projects={[{ id: 3, companyId: 2, name: 'Site', budget: 21.2 }]}
    estimatePackage={() => 'Основная'} sectionsOfEstimate={estimate => estimate.sections || []}
    estimateItemMaterialSum={() => 0} estimateItemTotal={item => Number(item.quantity) * Number(item.priceWork)} />);
  expect(screen.getAllByText('21,20 ₽').length).toBeGreaterThanOrEqual(2);
  expect(screen.queryByText('22,00 ₽')).not.toBeInTheDocument();
});

test('customer decision sends only the displayed revision, not editable prices or an invented author', async () => {
  useProgressData.mockReturnValue({ loading: true, estimates: [], journal: [] });
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  const refreshData = jest.fn();
  render(<CustomerCabinetPage {...props} refreshData={refreshData} isApprovedEstimateChangeStatus={() => false}
    customerRecordsLoadState={{ extraWorks: { scope: '1:2:3:', status: 'ready' } }}
    unexpectedWorksList={[
      {id:4,companyId:2,projectId:3,projectName:'Site',status:'Ожидает согласования',description:'Без цены',price:0,total:0},
      { id: 5, companyId: 2, projectId: 3, projectName: 'Site',
      status: 'Ожидает согласования', description: 'Extra', price: 150, total: 300, revision: 'revision-1' }]} />);
  expect(screen.queryByText(/Без цены/)).toBeNull();
  expect(screen.getByRole('button',{name:'Не согласен'})).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Согласен' }));
  await waitFor(() => expect(refreshData).toHaveBeenCalledTimes(1));
  expect(fetch.mock.calls[0][0]).toContain('/unexpected-works/5/customer-decision');
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ decision: 'approve', revision: 'revision-1' });
  window.confirm.mockRestore();
});

jest.mock('../../utils/actionDialogs', () => ({
  ...jest.requireActual('../../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));
