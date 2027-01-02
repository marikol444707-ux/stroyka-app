import {readFileSync} from 'fs';
import path from 'path';
import React from 'react';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';

import {ESTIMATE_CONFLICT_MESSAGE} from '../features/estimates/estimateSaveClient';
import MasterCabinetPage from './MasterCabinetPage';
import {createMaterialWriteoffActions} from '../features/material-writeoff/materialWriteoffActions';
import {createMaterialRuntime} from '../features/material-control/materialRuntime';
import {buildM29Rows} from '../utils/materialDocumentUtils';
import {normalizeEstimateList} from '../utils/estimateUtils';

const API = '/api';
const PHOTO = '/uploads/daily-report.png';
const CONFLICT = 'Смета изменена другим сотрудником. Обновите данные и повторите отправку.';
const estimate = {
  id: 51, revision: 3, name: 'Смета', projectName: 'Тестовый объект',
  workPackage: 'Основная', status: 'Активная',
  sections: [{name: 'Отделка', items: [{
    estimateItemKey: 'paint-51', name: 'Покраска стен', unit: 'м2',
    quantity: 20, doneQuantity: 2, priceWork: 500,
  }]}],
};
// A supplied contract line is fixture input; this suite does not create assignments.
const contractItem = {
  id: 81, contractId: 71, projectName: estimate.projectName,
  workPackage: 'Основная', estimateItemKey: 'paint-51', name: 'Покраска стен',
  unit: 'м2', quantity: 20, doneQuantity: 2, priceBrigade: 200,
};
const freshEstimate = {
  ...estimate, revision: 17,
  sections: [{...estimate.sections[0], items: [{...estimate.sections[0].items[0], doneQuantity: 4}]}],
};
const response = (body, status = 200) => ({ok: status < 400, status, json: async () => body});

function renderCabinet(estimatesList = [estimate], brigadeContractItems = [contractItem], overrides = {}) {
  const notify = jest.fn();
  const refreshData = jest.fn().mockResolvedValue(undefined);
  const appendPhotos = jest.fn().mockResolvedValue(PHOTO);
  function Harness() {
    const [estimateDoneDrafts, setEstimateDoneDrafts] = React.useState({});
    const [estimateWorkParams, setEstimateWorkParams] = React.useState({});
    const [estimateWorkMaterials, setEstimateWorkMaterials] = React.useState({});
    const actions = createMaterialWriteoffActions({setEstimateWorkMaterials, materialNameKey: String});
    return <MasterCabinetPage
      API={API} activePage="works" C={{}} ROLE_LABELS={{}} SURFACES={['Стены']}
      user={{id: 9, name: 'Мастер', role: 'мастер'}} companyContext={{selectedCompanyId: 3}}
      projects={[{id: 11, name: estimate.projectName}]} masterProjectId="11"
      estimatesList={estimatesList} brigadeContractItems={brigadeContractItems}
      contracts={[]} brigadeContracts={[]} piecework={[]} materialTransfers={[]}
      pricelistItems={[]} interimActs={[]} rooms={[]} tools={[]} workJournal={[]}
      selectedWorks={{}} notifications={[]} unreadNotifications={0}
      estimateWorkKey={(id, section, item) => `${id}:${section}:${item}`}
      estimateDoneDrafts={estimateDoneDrafts} setEstimateDoneDrafts={setEstimateDoneDrafts}
      estimateWorkParams={estimateWorkParams} setEstimateWorkParams={setEstimateWorkParams}
      estimateWorkMaterials={estimateWorkMaterials} setEstimateWorkMaterials={setEstimateWorkMaterials}
      upsertEstimateWorkMaterial={actions.upsertEstimateWorkMaterial}
      updateEstimateWorkMaterialQty={actions.updateEstimateWorkMaterialQty}
      removeEstimateWorkMaterial={actions.removeEstimateWorkMaterial}
      prepareWorkMaterialGroups={(_project, groups) => groups}
      renderMaterialWriteoffStatus={() => null}
      appendPhotos={appendPhotos} fileSrc={value => value}
      notify={notify} refreshData={refreshData} {...overrides}
    />;
  }
  render(<Harness/>);
  return {notify, refreshData, appendPhotos};
}

async function prepareDay() {
  const quantity = screen.getByPlaceholderText('сегодня, м2');
  fireEvent.change(quantity, {target: {value: '3'}});
  fireEvent.blur(quantity);
  fireEvent.click(screen.getByRole('button', {name: 'Сформировать работы в один акт'}));
  expect(await screen.findByRole('heading', {name: 'Работы за день'})).toBeInTheDocument();
  fireEvent.change(screen.getByPlaceholderText('Комментарий прорабу или директору'), {
    target: {value: 'Покрашено сегодня'},
  });
  const photoField = screen.getByText('Общий фотоотчет').parentElement.parentElement;
  fireEvent.change(photoField.querySelector('input[multiple]'), {
    target: {files: [new File(['photo'], 'daily-report.png', {type: 'image/png'})]},
  });
  expect(await screen.findByRole('img', {name: 'Прикрепленное фото'})).toHaveAttribute('src', PHOTO);
}

const putCalls = () => global.fetch.mock.calls.filter(([, options]) => options?.method === 'PUT');

describe.each([['legacy', '0'], ['material accounting v2', '1']])('daily submission: %s', (_label, flag) => {
  const originalFetch = global.fetch;
  const originalFlag = process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED;
  const originalCrypto = Object.getOwnPropertyDescriptor(window, 'crypto');

  beforeEach(() => {
    process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED = flag;
    sessionStorage.clear();
    Object.defineProperty(window, 'crypto', {configurable: true, value: require('crypto').webcrypto});
    global.fetch = jest.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalFlag === undefined) delete process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED;
    else process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED = originalFlag;
    if (originalCrypto) Object.defineProperty(window, 'crypto', originalCrypto);
    else delete window.crypto;
    sessionStorage.clear();
  });

  test('дневная сдача с указанным расходом сохраняет статус материалов без подсказки о пустом списке', async () => {
    renderCabinet([estimate], [contractItem], {
      autoFillNormMaterialsForWork: () => [{name: 'Краска', unit: 'кг', quantity: 2}],
    });
    await prepareDay();
    expect(screen.getByText(/Материалы: 1 поз/)).toBeVisible();
    expect(screen.queryByText(/Расход материалов не указан/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', {name: 'Отправить на проверку'})).toBeEnabled();
    expect(putCalls()).toHaveLength(0);
  });

  test.each([
    ['Гипсокартон', 'лист', 'Раздел 2. Отделочные работы и материалы'],
    ['Клей', 'мешок', 'Раздел 3. Материалы'],
  ])('подтверждённая выдача раздела при сдаче наряда «Основная» — %s', async (materialName, unit, workPackage) => {
    const user = {id: 9, name: 'Мастер', role: 'мастер', assignedPackages: ['Основная']};
    const project = {id: 11, companyId: 3, name: estimate.projectName};
    const companyContext = {mode: 'company', selectedCompanyId: 3,
      selectedCompany: {companyId: 3, role: 'мастер', assignedPackages: ['Основная', workPackage]}};
    const issued = {id: 7, companyId: 3, projectId: 11, projectName: project.name, toUserId: 9,
      signed: true, materialName, unit, quantity: 6, workPackage, transferDate: '2026-12-31'};
    const materialTransfers = [issued, {...issued, id: 8, signed: false, materialName: 'Не подписан'},
      {...issued, id: 9, toUserId: 10, materialName: 'Другой мастер'},
      {...issued, id: 10, status: 'Аннулирована', materialName: 'Отменён'},
      {...issued, id: 11, companyId: 4, materialName: 'Другая компания'},
      {...issued, id: 12, projectId: 12, materialName: 'Другой объект'}];
    const args = {user, companyContext, materialTransfers, projects: [project], materialAliasesError: '',
      materials: [{id: 19, project: project.name, workPackage, name: 'Чужой склад', unit, quantity: 11}]};
    const runtime = createMaterialRuntime(args);
    const actions = createMaterialWriteoffActions({...runtime, fmtMeasure: String});
    global.fetch.mockImplementation(async (url, options) => options?.method === 'PUT'
      ? response({...freshEstimate, revision: 18, ok: true}) : response(freshEstimate));
    const {notify} = renderCabinet([estimate], [contractItem], {
      user, companyContext, materialTransfers, projects: [project],
      isPersonalMaterialRole: runtime.isPersonalMaterialRole, materialNameKey: runtime.materialNameKey,
      materialRowsAvailableForWork: runtime.materialRowsAvailableForWork,
      personalMaterialRowsForProject: runtime.personalMaterialRowsForProject,
      materialAvailabilityMapForWork: runtime.materialAvailabilityMapForWork,
      materialWriteoffBlockMessage: actions.materialWriteoffBlockMessage,
      prepareWorkMaterialGroups: actions.prepareWorkMaterialGroups,
      materialHintForProject: () => null, materialNormForWork: () => null, materialNormStatus: () => null,
    });
    fireEvent.click(screen.getByRole('button', {name: 'Материалы'}));
    const choice = screen.getByLabelText(materialName + ' · ' + workPackage);
    expect(screen.queryByLabelText(/Не подписан|Другой мастер|Отменён|Другая компания|Другой объект|Чужой склад/)).toBeNull();
    fireEvent.click(choice);
    fireEvent.change(screen.getByPlaceholderText('кол-во'), {target: {value: '2'}});
    await prepareDay();
    fireEvent.click(screen.getByRole('button', {name: 'Отправить на проверку'}));
    await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    const payload = JSON.parse(putCalls()[0][1].body);
    const materialsUsed = payload._workJournalMaterials['paint-51'];
    expect(payload._workJournalParams['paint-51'].workPackage).toBe('Основная');
    expect(materialsUsed).toMatchObject([{name: materialName, quantity: 2, workPackage, sourcePreference: 'personal'}]);
    expect(materialsUsed[0]).toMatchObject(flag === '1'
      ? {personalQuantity: 2, warehouseQuantity: 0, warehouseMaterialId: null}
      : {quantity: 2, sourcePreference: 'personal'});
    const workJournal = [{...issued, id: 314, project: project.name, masterId: 9, date: '2026-12-31',
      status: 'Принято', workPackage: 'Основная', materialAccountingVersion: flag === '1' ? 2 : 1, materialsUsed}];
    expect(createMaterialRuntime({...args, workJournal}).personalMaterialRowsForProject(project.name)
      .find(row => row.name === materialName)).toMatchObject({used: 2, quantity: 4});
    expect(buildM29Rows({project, projects: [project], materialTransfers, workJournal})
      .find(row => row.name === materialName)).toMatchObject({issued: 6, accepted: 6, fact: 2});
  });

  test('выбор из двух одноимённых выдач сохраняет пакет источника до PUT', async () => {
    global.fetch.mockImplementation(async (url, options) => options?.method === 'PUT'
      ? response({...freshEstimate, revision: 18, ok: true}) : response(freshEstimate));
    const {notify} = renderCabinet([estimate], [contractItem], {
      user: {id: 9, name: 'Мастер', role: 'мастер', assignedPackages: ['Основная', 'Пакет-3']},
      isPersonalMaterialRole: () => true, materialNameKey: String,
      materialHintForProject: () => null, materialNormForWork: () => null, materialNormStatus: () => null,
      materialRowsAvailableForWork: (_project, workPackage) => [{
        id: workPackage, name: 'ГКЛ', workPackage, unit: 'лист',
        quantity: workPackage === 'Основная' ? 1 : 5,
      }],
    });
    fireEvent.click(screen.getByRole('button', {name: 'Материалы'}));
    const first = screen.getByLabelText('ГКЛ · Основная');
    const second = screen.getByLabelText('ГКЛ · Пакет-3');
    fireEvent.click(first);
    expect(second).not.toBeChecked();
    fireEvent.click(second);
    expect(first).not.toBeChecked();
    expect(second).toBeChecked();
    fireEvent.change(screen.getByPlaceholderText('кол-во'), {target: {value: '2'}});
    await prepareDay();
    fireEvent.click(screen.getByRole('button', {name: 'Отправить на проверку'}));
    await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    const payload = JSON.parse(putCalls()[0][1].body);
    expect(payload._workJournalParams['paint-51'].workPackage).toBe('Основная');
    expect(payload._workJournalMaterials['paint-51']).toMatchObject([
      {name: 'ГКЛ', quantity: 2, workPackage: 'Пакет-3', sourcePreference: 'personal'},
    ]);
  });

  test('sends the exact fresh revision and adds the daily quantity to fresh progress', async () => {
    global.fetch.mockImplementation(async (url, options) => {
      if (url !== API + '/estimates/51') throw new Error('Unexpected request: ' + url);
      return options?.method === 'PUT' ? response({...freshEstimate, revision: 18, ok: true}) : response(freshEstimate);
    });
    const {notify, refreshData} = renderCabinet();
    await prepareDay();
    expect(screen.getByText(/Расход материалов не указан/)).toHaveTextContent(/проверьте оприходование и остаток/i);
    expect(screen.getByLabelText('Дата работ')).toBeVisible();
    expect(screen.getByRole('button', {name: 'Отправить на проверку'})).toBeEnabled();
    fireEvent.click(screen.getByRole('button', {name: 'Отправить на проверку'}));
    await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    expect(putCalls()).toHaveLength(1);
    const payload = JSON.parse(putCalls()[0][1].body);
    expect(payload._workJournalMaterials['paint-51']).toEqual([]);
    expect(payload.sections[0].items[0].doneQuantity).toBe(7);
    expect(payload._workJournalParams['paint-51']).toMatchObject({
      photoUrl: PHOTO, contractItemId: 81, executionTotal: 600,
    });
    expect(refreshData).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('heading', {name: 'Работы за день'})).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('сегодня, м2')).toHaveValue(null);
    expect(payload.expectedRevision).toBe(freshEstimate.revision);
  });

  test('preserves quantity, photo and comment on HTTP 409 and shows detail.message without success effects', async () => {
    global.fetch.mockImplementation(async (url, options) => {
      if (url !== API + '/estimates/51') throw new Error('Unexpected request: ' + url);
      return options?.method === 'PUT'
        ? response({detail: {code: 'estimate_revision_conflict', message: CONFLICT}}, 409)
        : response(freshEstimate);
    });
    const {notify, refreshData} = renderCabinet();
    await prepareDay();
    fireEvent.click(screen.getByRole('button', {name: 'Отправить на проверку'}));
    await waitFor(() => expect(screen.getByRole('button', {name: 'Отправить на проверку'})).toBeEnabled());
    expect(putCalls()).toHaveLength(1);
    expect(await screen.findByRole('heading', {name: 'Работы за день'})).toBeInTheDocument();
    expect(screen.getByPlaceholderText('сегодня, м2')).toHaveValue(3);
    expect(screen.getByRole('img', {name: 'Прикрепленное фото'})).toHaveAttribute('src', PHOTO);
    expect(screen.getByPlaceholderText('Комментарий прорабу или директору')).toHaveValue('Покрашено сегодня');
    expect(notify).not.toHaveBeenCalled();
    expect(refreshData).not.toHaveBeenCalled();
    expect(screen.getAllByText('Не удалось отправить дневной пакет: ' + (flag === '0' ? ESTIMATE_CONFLICT_MESSAGE : CONFLICT)).length).toBeGreaterThan(0);
  });

  test('removes the previous refusal on retry and the previous success on the next failed submission', async () => {
    let fail = true;
    global.fetch.mockImplementation(async (url, options) => {
      if (url !== API + '/estimates/51') throw new Error('Unexpected request: ' + url);
      if (options?.method !== 'PUT') return response(freshEstimate);
      return fail
        ? response({detail: {code: 'estimate_revision_conflict', message: CONFLICT}}, 409)
        : response({...freshEstimate, revision: 18, ok: true});
    });
    const {notify, refreshData} = renderCabinet();
    await prepareDay();
    fireEvent.click(screen.getByRole('button', {name: 'Отправить на проверку'}));
    await waitFor(() => expect(screen.getAllByText(/Не удалось отправить дневной пакет/).length).toBeGreaterThan(0));
    expect(screen.queryByText('Работы отправлены на проверку.')).not.toBeInTheDocument();
    expect(notify).not.toHaveBeenCalled();
    fail = false;
    fireEvent.change(screen.getByLabelText('Дата работ'), {target: {value: '2026-12-27'}});
    fireEvent.click(screen.getByRole('button', {name: 'Отправить на проверку'}));
    await screen.findByText('Работы отправлены на проверку.');
    expect(screen.queryByText(/Не удалось отправить дневной пакет/)).not.toBeInTheDocument();
    expect(putCalls()).toHaveLength(2);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(refreshData).toHaveBeenCalledTimes(1);

    fail = true;
    await prepareDay();
    expect(screen.queryByText('Работы отправлены на проверку.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Отправить на проверку'}));
    await waitFor(() => expect(screen.getAllByText(/Не удалось отправить дневной пакет/).length).toBeGreaterThan(0));
    expect(screen.queryByText('Работы отправлены на проверку.')).not.toBeInTheDocument();
    expect(putCalls()).toHaveLength(3);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('img', {name: 'Прикрепленное фото'})).toHaveAttribute('src', PHOTO);
  });

  test('disables submission while the fresh GET is pending and ignores a second click', async () => {
    let resolveFresh;
    const fresh = new Promise(resolve => { resolveFresh = resolve; });
    global.fetch.mockImplementation((url, options) => {
      if (url !== API + '/estimates/51') throw new Error('Unexpected request: ' + url);
      return options?.method === 'PUT' ? Promise.resolve(response({...freshEstimate, revision: 18, ok: true})) : fresh;
    });
    const {notify} = renderCabinet();
    await prepareDay();
    const submit = screen.getByRole('button', {name: 'Отправить на проверку'});
    fireEvent.click(submit);
    expect(submit).toBeDisabled();
    fireEvent.click(submit);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await act(async () => { resolveFresh(response(freshEstimate)); });
    await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    expect(putCalls()).toHaveLength(1);
  });
});

test('keeps each issued row on its own naryad after materials are removed from the list', () => {
  const filtered = {
    ...estimate,
    sections: [{name: 'Работы', items: [
      {name: 'Кладка', type: 'work', unit: 'м3', quantity: 1, estimateItemKey: '51:0:1'},
      {name: 'Штукатурка', type: 'work', unit: 'м2', quantity: 1, estimateItemKey: '51:0:2'},
    ]}],
  };
  renderCabinet([filtered], [
    {...contractItem, id: 81, name: 'Кладка', unit: 'м3', quantity: 11, estimateItemKey: '51:0:1'},
    {...contractItem, id: 82, name: 'Штукатурка', unit: 'м2', quantity: 22, estimateItemKey: '51:0:2'},
  ]);
  expect(screen.getByText('Кладка').parentElement).toHaveTextContent('план 11 м3');
  expect(screen.getByText('Штукатурка').parentElement).toHaveTextContent('план 22 м2');
});

test('shows an imported row when the naryad stored the coordinate key', () => {
  const normalized = normalizeEstimateList([{
    ...estimate,
    sections: [{name: 'Отделка', items: [{
      name: 'Покраска стен', unit: 'м2', quantity: 20, priceWork: 500,
      id: 'row-9', sourceCode: 'ФЕР01', isImported: true, type: 'work',
    }]}],
  }]);
  const imported = normalized[0].sections[0].items[0];
  expect(imported.workKey).toBeTruthy();
  expect(imported.workKey).not.toBe('51:0:0');
  expect(imported.id).not.toBe('51:0:0');
  renderCabinet(normalized, [{...contractItem, estimateItemKey: '51:0:0'}]);
  expect(screen.getByPlaceholderText('сегодня, м2')).toBeInTheDocument();
});

test('keeps an existing contracted estimate row visible after list normalization generates a workKey', () => {
  const normalized = normalizeEstimateList([{
    ...estimate,
    sections: [{name: 'Отделка', items: [{
      ...estimate.sections[0].items[0], estimateItemKey: undefined, id: 'paint-51',
    }]}],
  }]);
  const normalizedItem = normalized[0].sections[0].items[0];
  expect(normalizedItem.id).toBe(contractItem.estimateItemKey);
  expect(normalizedItem.workKey).toBeTruthy();
  expect(normalizedItem.workKey).not.toBe(contractItem.estimateItemKey);
  renderCabinet(normalized);
  expect(screen.getByPlaceholderText('сегодня, м2')).toBeInTheDocument();
});

test('four main links on a phone, secondary actions and logout in the profile',()=>{
 const width=window.innerWidth;
 try{
  window.innerWidth=390; renderCabinet();
  const nav=screen.getByRole('navigation',{name:'Меню'});
  expect(nav.style.display).toBe('grid');
  expect(nav.style.overflowX).not.toBe('auto');
  expect(nav.querySelectorAll('button')).toHaveLength(4);
  expect(nav.textContent).toMatch(/Работы.*Поруч.*Склад.*Снабжение/);
  expect(nav.textContent).not.toMatch(/Выйти/);
  expect(screen.getByText('Профиль').closest('details').textContent).toMatch(/История.*Документы.*Чат.*Выйти/);
  expect(nav.textContent).not.toMatch(/Кабель/);
 }finally{window.innerWidth=width;}
});

test('N98 waits for project loading before reporting an empty assignment', () => {
  renderCabinet([], [], {projects:[], masterProjectId:'', initialDataLoaded:false});
  expect(screen.queryByText(/Нет доступных объектов/)).toBeNull();
  expect(screen.getByText('Загружаем объекты…')).toBeInTheDocument();
});

test('master selects a room on the current project and submits evidence without pricing',async()=>{
  const old=global.fetch;
  const descriptor=Object.getOwnPropertyDescriptor(window,'crypto');
  Object.defineProperty(window,'crypto',{configurable:true,value:require('crypto').webcrypto});
  global.fetch=jest.fn(async()=>response({id:47}));
  try {
    renderCabinet([estimate],[contractItem],{rooms:[{id:41,projectId:11,name:'Зал А'},{id:42,projectId:12,name:'Другой зал'}]});
    fireEvent.click(screen.getByRole('button',{name:/Допработа/}));
    const room=screen.getByLabelText('Помещение допработы');
    expect(room.textContent).not.toContain('Другой зал');
    fireEvent.change(room,{target:{value:'41'}});
    fireEvent.change(screen.getByPlaceholderText('Что нужно выполнить'),{target:{value:'Откосы'}});
    fireEvent.change(screen.getByPlaceholderText('Кол-во'),{target:{value:'5'}});
    fireEvent.change(screen.getByPlaceholderText('Причина'),{target:{value:'Изменение проекта'}});
    expect(screen.getByText(/Фото основания/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Отправить на согласование'}));
    await waitFor(()=>expect(global.fetch.mock.calls.some(([url])=>url.endsWith('/unexpected-works'))).toBe(true));
    const body=JSON.parse(global.fetch.mock.calls.find(([url])=>url.endsWith('/unexpected-works'))[1].body);
    expect(body).toMatchObject({reason:'Изменение проекта',notes:expect.stringContaining('Помещение — Зал А'),projectId:11});
    expect(body).not.toHaveProperty('price');
  } finally {
    global.fetch=old;
    if (descriptor) Object.defineProperty(window,'crypto',descriptor);
    else delete window.crypto;
  }
});

describe('master extra work with an unstable connection', () => {
  const originalFetch = global.fetch;
  const cryptoDescriptor = Object.getOwnPropertyDescriptor(window, 'crypto');
  const requests = () => global.fetch.mock.calls.filter(([url]) => url.endsWith('/unexpected-works'));
  beforeEach(() => {
    Object.defineProperty(window, 'crypto', {configurable:true, value:require('crypto').webcrypto});
    global.fetch = jest.fn(async () => response({id:47}));
  });
  afterEach(() => {
    global.fetch = originalFetch;
    if (cryptoDescriptor) Object.defineProperty(window, 'crypto', cryptoDescriptor);
    else delete window.crypto;
  });
  function start() {
    const stubs = renderCabinet();
    fireEvent.click(screen.getByRole('button', {name:/Допработа/}));
    fireEvent.change(screen.getByPlaceholderText('Что нужно выполнить'), {target:{value:'Откосы'}});
    fireEvent.change(screen.getByPlaceholderText('Кол-во'), {target:{value:'2.5'}});
    const send = screen.getByRole('button', {name:'Отправить на согласование'});
    const camera = screen.getByText('Фото основания').parentElement.parentElement.querySelector('input[capture]');
    return {...stubs, send, camera};
  }
  test('waits for the camera and retries the failed upload without requiring another shot', async () => {
    const {appendPhotos,send,camera} = start();
    let fail;
    appendPhotos.mockImplementationOnce(() => new Promise((_,reject) => { fail=reject; }));
    const shot = new File(['jpg'], 'room.jpg', {type:'image/jpeg'});
    fireEvent.change(camera, {target:{files:[shot]}});
    expect(send).toBeDisabled();
    fireEvent.click(send);
    expect(requests()).toHaveLength(0);
    await act(async () => fail(new Error('Нет сети')));
    expect(send).toBeDisabled();
    fireEvent.click(screen.getByText('Повторить загрузку'));
    await waitFor(() => expect(send).toBeEnabled());
    expect(appendPhotos.mock.calls[1][1]).toEqual([shot]);
    fireEvent.click(send);
    await waitFor(() => expect(screen.queryByPlaceholderText('Что нужно выполнить')).toBeNull());
    expect(requests()).toHaveLength(1);
    expect(JSON.parse(requests()[0][1].body).photoUrl).toBe(PHOTO);
  });
  test('double tap and lost response resend the exact command once', async () => {
    const {send,notify} = start();
    let finish;
    global.fetch.mockImplementationOnce(() => new Promise(resolve => { finish=resolve; }));
    fireEvent.click(send);
    fireEvent.click(send);
    expect(requests()).toHaveLength(1);
    expect(send).toBeDisabled();
    await act(async () => finish(response({},504)));
    expect(screen.getByPlaceholderText('Что нужно выполнить')).toHaveValue('Откосы');
    global.fetch.mockRejectedValueOnce(new TypeError('offline'));
    fireEvent.click(send);
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);
    await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    expect(requests()).toHaveLength(3);
    expect(new Set(requests().map(([,opts]) => opts.body)).size).toBe(1);
    expect(JSON.parse(requests()[0][1].body).requestId).toMatch(/^[a-f0-9-]{36}$/);
  });
});

test('с пустого склада мастер открывает форму заявки без отправки', () => {
  const setActivePage = jest.fn();
  const setShowSupplyForm = jest.fn();
  renderCabinet([], [], {activePage: 'materials', setActivePage, setShowSupplyForm});
  fireEvent.click(screen.getByRole('button', {name: 'Запросить у прораба'}));
  expect(setActivePage).toHaveBeenCalledWith('supply');
  expect(setShowSupplyForm).toHaveBeenCalledWith(true);
});

test.each(['мастер','бригадир','субподрядчик'])('the first working screen for %s starts with the existing work entry, not expense or finance summaries', role => {
  const setActivePage = jest.fn();
  const setShowSupplyForm = jest.fn();
  renderCabinet([estimate], [contractItem], {
    user:{id:9,name:'Тестовый исполнитель',role},
    setActivePage, setShowSupplyForm,
  });
  const workEntry = screen.getByRole('region',{name:'Добавить работы'});
  const summaries = [
    screen.getByText('✅ Принято'),
    screen.getByText(/Свои траты на стройке/),
    screen.getByText(/Не хватает материала/),
    screen.getByRole('heading',{name:'Последние работы'}),
  ];
  summaries.forEach(summary => {
    expect(workEntry.contains(summary)).toBe(false);
    expect(workEntry.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  expect(workEntry).toContainElement(screen.getByPlaceholderText('сегодня, м2'));
  expect(screen.getAllByPlaceholderText('сегодня, м2')).toHaveLength(1);
  expect(workEntry).toContainElement(screen.getByRole('button',{name:'Сформировать работы в один акт'}));
  const menu = screen.getByRole('navigation',{name:'Меню'});
  expect(menu.textContent).toMatch(/Работы.*Поруч.*Склад.*Снабжение/);
  fireEvent.click(screen.getByRole('button',{name:'Заявка на материал'}));
  expect(setActivePage).toHaveBeenCalledWith('supply');
  expect(setShowSupplyForm).toHaveBeenCalledWith(true);
});

test('the first working section preserves the existing picker and opens only its selected object', async () => {
  const setMasterProjectId=jest.fn();
  const setSelectedWorks=jest.fn();
  const loadPricelistItems=jest.fn();
  renderCabinet([], [], {
    user:{id:9,name:'Тестовый мастер',role:'мастер',assignedProjects:['Секция А','Секция Б','Архив']},
    projects:[
      {id:11,name:'Секция А',status:'В работе',pricelistId:101},
      {id:12,name:'Секция Б',status:'В работе',pricelistId:102},
      {id:13,name:'Архив',archived:true},
      {id:14,name:'Другой объект',status:'В работе'},
    ],
    masterProjectId:'', setMasterProjectId,setSelectedWorks,loadPricelistItems,
  });
  const entry = screen.getByRole('region',{name:'Добавить работы'});
  fireEvent.click(screen.getByRole('button',{name:/Выберите объект/}));
  expect(entry).toContainElement(screen.getByRole('button',{name:'Секция А'}));
  expect(entry).toContainElement(screen.getByRole('button',{name:'Секция Б'}));
  expect(screen.queryByRole('button',{name:'Архив'})).not.toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Другой объект'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Секция Б'}));
  await waitFor(()=>expect(loadPricelistItems).toHaveBeenCalledWith(102));
  expect(setMasterProjectId.mock.calls).toEqual([['12']]);
  expect(setSelectedWorks.mock.calls).toEqual([[{}]]);
});

test.each([
  ['мастер', 'Мои наряды', 'История работ', 'history', 'Мои материалы', 'materials'],
  ['бригадир', 'Смена бригады', 'Мои поручения', 'assignments', 'Чат объекта', 'companychat'],
  ['субподрядчик', 'Мои договоры', 'Договор и акты', 'documents', 'История работ', 'history'],
])('рабочий экран %s открывает только существующие разделы без сдачи работы', (role, title, a, first, b, second) => {
  const setActivePage = jest.fn();
  const submit = jest.fn();
  renderCabinet([estimate], [contractItem], {
    user: {id: 9, name: 'Исполнитель', role}, setActivePage,
    addMasterWorks: submit, submitEstimateWorkDone: submit, darkMode: true,
  });
  const heading = screen.getByRole('heading', {name: title});
  expect(heading.closest('.worker-cabinet')).toHaveAttribute('data-tone', 'dark');
  expect(screen.getByRole('button', {name: 'Работы'})).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('navigation', {name: 'Быстрые переходы исполнителя'}).querySelectorAll('button')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', {name: a}));
  fireEvent.click(screen.getByRole('button', {name: b}));
  expect(setActivePage.mock.calls).toEqual([[first], [second]]);
  expect(submit).not.toHaveBeenCalled();
});

test('вторичные разделы не дублируют шапку наряда и не меняют выбор объекта', () => {
  const setMasterProjectId = jest.fn();
  renderCabinet([], [], {activePage: 'materials', setMasterProjectId});
  expect(screen.queryByRole('navigation', {name: 'Быстрые переходы исполнителя'})).toBeNull();
  expect(screen.getByRole('button', {name: 'Склад'})).toHaveAttribute('aria-current', 'page');
  expect(setMasterProjectId).not.toHaveBeenCalled();
});

test.each(['мастер','бригадир','субподрядчик'])('профиль %s сохраняет пять действий и закрывается с клавиатуры', role => {
  const setActivePage = jest.fn();
  const handleLogout = jest.fn();
  renderCabinet([estimate], [contractItem], {user:{id:9,name:'Исполнитель',role}, setActivePage, handleLogout});
  const toggle = screen.getByText('Профиль');
  const profile = toggle.closest('details');
  profile.open = true;
  expect(Array.from(profile.querySelectorAll('button'), button => button.textContent.trim()))
    .toEqual(['История','Документы','Чат','Аккаунт','Выйти']);
  const last = screen.getByText('Выйти').closest('button');
  last.focus();
  fireEvent.keyDown(last, {key:'Escape'});
  expect(profile.open).toBe(false);
  expect(toggle).toHaveFocus();
  expect(handleLogout).not.toHaveBeenCalled();
  profile.open = true;
  fireEvent.click(screen.getByText('Документы'));
  expect(profile.open).toBe(false);
  expect(setActivePage).toHaveBeenCalledWith('documents');
});

test('закрытие окна аккаунта возвращает фокус в меню, Escape закрывает меню', () => {
  renderCabinet();
  const toggle = screen.getByText('Профиль');
  const profile = toggle.closest('details');
  profile.open = true;
  const account = screen.getByRole('button', {name:'Аккаунт'});
  fireEvent.click(account);
  const close = screen.getByRole('button', {name:'Закрыть'});
  close.focus();
  fireEvent.keyDown(close, {key:'Escape'});
  expect(profile.open).toBe(true);
  fireEvent.click(close);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(account).toHaveFocus();
  fireEvent.keyDown(account, {key:'Escape'});
  expect(profile.open).toBe(false);
  expect(toggle).toHaveFocus();
});

test('поля наряда сохраняют рамку фокуса и отступ для закреплённого меню', () => {
  renderCabinet();
  const menu = screen.getByRole('navigation', {name: 'Меню'});
  const quantity = screen.getByPlaceholderText('сегодня, м2');
  expect(menu.parentElement).toHaveClass('executor-day');
  expect(menu).toHaveClass('master-cabinet-nav');
  expect(quantity.closest('.executor-scroll')).toBeInTheDocument();

  // JSDOM does not lay out the keyboard viewport. Inspect the real CSS rules
  // without requiring its selector engine to support :has or :focus-visible.
  const style = document.createElement('style');
  style.textContent = readFileSync(path.join(__dirname, '../features/master-cabinet/executorDay.css'), 'utf8');
  document.head.appendChild(style);
  try {
    const rules = Array.from(style.sheet.cssRules);
    const scroll = rules.find(rule => rule.selectorText?.includes('html:has(.executor-day > .master-cabinet-nav)'));
    expect(scroll.selectorText).toContain('.executor-scroll');
    // Tab с даты на комментарий и Shift+Tab обратно на узком экране.
    // При прокрутке к каретке нужен запас для всего поля и рамки фокуса.
    const top = scroll.style.getPropertyValue('scroll-padding-top');
    const bottom = scroll.style.getPropertyValue('scroll-padding-bottom');
    expect(top).toContain('var(--safe-top');
    expect(bottom).toContain('var(--safe-bottom');
    expect(Number(top.match(/(\d+)px/)?.[1])).toBeGreaterThanOrEqual(24);
    expect(Number(bottom.match(/(\d+)px/)?.[1])).toBeGreaterThanOrEqual(112);
    const focus = rules.find(rule => rule.selectorText === '.executor-day :focus-visible');
    expect(focus.style.getPropertyValue('outline')).toContain('solid');
    expect(focus.style.getPropertyPriority('outline')).toBe('important');
  } finally {
    style.remove();
  }
});

const datedWorks = [
  {id: 10, masterId: 9, description: 'Покраска', date: '2026-12-31', project: 'Цех'},
  {id: 11, masterId: 9, description: 'Облицовка', confirmedAt: '2027-01-02T07:00:00Z', project: 'Цех'},
  {id: 12, masterId: 9, description: 'Кладка', project: 'Цех'},
  {id: 13, masterId: 8, description: 'Работа коллеги', date: '2027-01-03', project: 'Цех'},
];
const dayProps = {workJournal: datedWorks, badge: () => ({}), fmtMeasure: () => '1 м²'};

test('последние работы показывают дату работы или подтверждения и помечают строки без даты', () => {
  renderCabinet([], [], dayProps);
  expect(screen.getByText(/Цех · 02\.01\.2027/)).toBeVisible();
  expect(screen.getByText(/Цех · 31\.12\.2026/)).toBeVisible();
  expect(screen.getByText(/Цех · Без даты/)).toBeVisible();
  expect(screen.queryByText('Работа коллеги')).toBeNull();
});

test('дни истории сохраняют хронологию и исходный ключ для раскрытия', () => {
  const setExpandedProject = jest.fn();
  renderCabinet([], [], {...dayProps, activePage: 'history', listSearch: '', matchSearch: () => true,
    expandedProject: '2027-01-02', setExpandedProject});
  const january = screen.getByText(/📅 02\.01\.2027/);
  const december = screen.getByText(/📅 31\.12\.2026/);
  expect(screen.getByRole('button', {name: /02\.01\.2027/})).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', {name: /31\.12\.2026/})).toHaveAttribute('aria-expanded', 'false');
  expect(january.compareDocumentPosition(december) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByText(/📅 Без даты/)).toBeVisible();
  expect(screen.getByText('Облицовка')).toBeVisible();
  expect(screen.queryByText(/03\.01\.2027/)).toBeNull();
  fireEvent.click(january);
  expect(setExpandedProject).toHaveBeenLastCalledWith(null);
  fireEvent.click(december);
  expect(setExpandedProject).toHaveBeenLastCalledWith('2026-12-31');
});

test.each(['мастер', 'бригадир', 'субподрядчик'])('%s видит верное склонение числа своих работ по статусу и периоду', role => {
  jest.useFakeTimers();
  try {
    jest.setSystemTime(new Date('2026-12-15T09:00:00Z'));
    const workJournal = Array.from({length: 36}, (_, i) => ({
      id: i + 1, masterId: 9, project: 'Цех', description: 'Отделка',
      status: i < 21 ? 'Подтверждено' : i < 24 ? 'На проверке' : 'Отклонено',
      date: i === 0 ? '2026-12-15' : i < 4 ? '2026-12-10' : '2026-10-10',
    }));
    workJournal.push({...workJournal[0], id: 37, masterId: 8});
    renderCabinet([], [], {...dayProps, user: {id: 9, name: 'Исполнитель', role}, workJournal});
    const counts = screen.getAllByText(/^\d+ работ(а|ы)?$/);
    expect(counts.map(node => node.textContent)).toEqual([
      '21 работа', '3 работы', '12 работ', '1 работа', '4 работы',
    ]);
  } finally {
    jest.useRealTimers();
  }
});
