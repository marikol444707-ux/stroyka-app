import React from 'react';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import MasterCabinetPage from './MasterCabinetPage';

const context = {mode: 'company', selectedCompanyId: 3, selectedCompany: {companyId: 3, role: 'мастер', active: true}};
const user = {id: 9, name: 'Мастер', role: 'мастер'};
const project = {id: 11, name: 'Тестовый объект', companyId: 3};
const contract = {id: 71, companyId: 3, projectId: 11, contractorId: 9, status: 'Подписан', workPackage: 'Основная'};
const estimateItem = {
  id: 81, contractId: 71, projectName: project.name, workPackage: 'Основная',
  estimateItemKey: 'paint-51', name: 'Покраска стен', unit: 'м2', quantity: 20, doneQuantity: 2, priceBrigade: 200,
};
const manualItem = {
  id: 82, contractId: 71, companyId: 3, projectId: 11, projectName: project.name, workPackage: 'Основная',
  sourceType: 'manual', estimateItemKey: '', name: 'Уборка после монтажа', unit: 'ч', quantity: 4, doneQuantity: 0, priceBrigade: 350,
};
const estimate = {
  id: 51, name: 'Смета', projectName: project.name, workPackage: 'Основная', status: 'Активная',
  sections: [{name: 'Отделка', items: [{estimateItemKey: 'paint-51', name: 'Покраска стен', unit: 'м2', quantity: 20, doneQuantity: 2}]}],
};

function renderCabinet(overrides = {}) {
  return render(<MasterCabinetPage
    API="/api" activePage="works" C={{}} ROLE_LABELS={{}} SURFACES={['Стены']}
    user={user} companyContext={context} projects={[project]} masterProjectId="11"
    estimatesList={[estimate]} brigadeContractItems={[estimateItem, manualItem]}
    contracts={[]} brigadeContracts={[contract]} piecework={[]} materialTransfers={[]}
    pricelistItems={[]} interimActs={[]} rooms={[]} tools={[]} workJournal={[]}
    selectedWorks={{}} notifications={[]} unreadNotifications={0}
    estimateWorkKey={(id, section, item) => `${id}:${section}:${item}`}
    estimateDoneDrafts={{}} setEstimateDoneDrafts={() => {}}
    estimateWorkParams={{}} setEstimateWorkParams={() => {}}
    estimateWorkMaterials={{}} setEstimateWorkMaterials={() => {}}
    prepareWorkMaterialGroups={(_project, groups) => groups}
    renderMaterialWriteoffStatus={() => null}
    materialRowsAvailableForWork={() => []}
    refreshData={jest.fn()} notify={jest.fn()}
    {...overrides}
  />);
}

test('manual assignment is shown separately and estimate work stays on the estimate list', () => {
  renderCabinet();
  expect(screen.getByText('Мои работы по смете (1)')).toBeInTheDocument();
  expect(screen.getByText('Покраска стен')).toBeInTheDocument();
  expect(screen.getByRole('region', {name: 'Работы вне сметы'})).toBeInTheDocument();
  expect(screen.getByText('Уборка после монтажа')).toBeInTheDocument();
  expect(screen.getByText(/вне сметы · договор №71/)).toBeInTheDocument();
});

test('legacy or nameless empty estimate key is not treated as a one-off assignment', () => {
  renderCabinet({brigadeContractItems: [estimateItem, {...manualItem, sourceType: 'legacy'}]});
  expect(screen.queryByRole('region', {name: 'Работы вне сметы'})).not.toBeInTheDocument();
  expect(screen.getByText('Мои работы по смете (1)')).toBeInTheDocument();
});

test('manual done button submits the exact contract line without estimate coordinates', async () => {
  const previous = process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED;
  process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED = '0';
  const fetchMock = jest.fn().mockResolvedValue({ok: true, json: async () => ({id: 501})});
  const originalFetch = global.fetch;
  global.fetch = fetchMock;
  try {
    renderCabinet();
    fireEvent.click(screen.getByRole('button', {name: 'Сделано'}));
    fireEvent.change(screen.getByLabelText('Объём (ч)'), {target: {value: '2'}});
    fireEvent.click(screen.getByRole('button', {name: 'Отправить на проверку'}));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const journalCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/work-journal'));
    expect(journalCall).toBeTruthy();
    expect(JSON.parse(journalCall[1].body)).toMatchObject({
      contractItemId: 82, projectId: 11, estimateId: null, estimateItemKey: '', quantity: 2, materialsUsed: [],
    });
  } finally {
    global.fetch = originalFetch;
    if (previous === undefined) delete process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED;
    else process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED = previous;
  }
});
