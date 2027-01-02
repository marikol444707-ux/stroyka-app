import React, { useState } from 'react';
import { act, render, screen, renderHook, waitFor } from '@testing-library/react';
import { useAppDataLoaders } from './useAppDataLoaders';
import { beginQualityJournalMutation, finishQualityJournalMutation, getQualityJournalMutationState, notifyQualityJournalMutation } from '../../utils/qualityJournalEvents';
import { qualityJournalLoadIssue, qualityJournalScopeKey } from '../../utils/qualityJournalScope';
import { createMaterialRuntime } from '../material-control/materialRuntime';
import { createProjectDashboardRuntime } from '../dashboard/projectDashboardRuntime';
import DashboardPage from '../dashboard/DashboardPage';
import AccountingSummaryPanel from '../../components/AccountingSummaryPanel';
import AccountingDocumentsPanel from '../../components/AccountingDocumentsPanel';

const setter = () => jest.fn();
const snapshotHeaders = { get: name => name === 'X-Quality-Journal-Snapshot' ? 'owned-v1' : null };

const company = id => ({ mode: 'company', selectedCompanyId: id, companies: [{ companyId: id, role: 'директор' }] });
const journalRow = { id: 1, companyId: 2, projectId: 11, projectName: 'Школа', materialName: 'Кабель', cableBrand: 'ВВГ', quantity: 10, lengthReceived: 10 };
function useCustomerHarness() {
  const [docs, setProjectDocuments] = useState([]);
  const [payments, setProjectPayments] = useState([]);
  const [stages, setProjectStages] = useState([]);
  const [recordsState, setCustomerRecordsLoadState] = useState({});
  const runtime = useJournalHarness(company(2), {
    user: { id: 7, role: 'заказчик', projectId: 11, companyId: 2 },
    customerProjects: [{ id: 11, companyId: 2, name: 'Школа' }],
    setProjectDocuments, setCustomerRecordsLoadState, setProjectPayments, setProjectStages,
    roleFlagsForUser: () => ({ role: 'заказчик', canSeeProjectDocs: true }),
  });
  return { ...runtime, docs, payments, stages, recordsState };
}

test('technical supervision loads issued prescriptions when the cabinet refreshes', async () => {
  const setPrescriptionsList = jest.fn();
  const row = { id: 4, projectId: 11, projectName: 'Школа', violation: 'Шов' };
  global.fetch = jest.fn(async url => ({ ok: true, headers: snapshotHeaders,
    json: async () => String(url).includes('/prescriptions') ? [row] : [] }));
  const { result } = renderHook(() => useJournalHarness(company(2), {
    user: { id: 8, role: 'технадзор', companyId: 2 },
    activePage: 'dashboard',
    setPrescriptionsList,
    roleFlagsForUser: () => ({ role: 'технадзор', canSeeProjectDocs: true }),
  }));
  await act(async () => { await result.current.refreshData('dashboard'); });
  expect(fetch.mock.calls.some(([url]) => String(url).includes('/prescriptions'))).toBe(true);
  expect(setPrescriptionsList).toHaveBeenCalledWith([row]);
});
test.each(['зам_директора', 'стройконтроль', 'заказчик', 'менеджер_crm'])('%s startup reads only the journals and materials used by the cabinet', async (role) => {
  global.fetch = jest.fn(async () => ({ ok: true, headers: snapshotHeaders, json: async () => [] }));
  const { result } = renderHook(() => useJournalHarness(company(2), {
    user: { id: 4, role },
    roleFlagsForUser: () => ({
      role,
      isInternalRole: role !== 'заказчик',
      isFinanceRole: role === 'зам_директора',
      canSeeProjectDocs: role !== 'менеджер_crm',
    }),
  }));
  await act(async () => { await result.current.loadMobileInitial(); });
  const urls = global.fetch.mock.calls.map(([url]) => String(url));
  expect(urls.some((url) => url.includes('/material-inspection'))).toBe(['зам_директора', 'стройконтроль'].includes(role));
  expect(urls.some((url) => url.includes('/cable-journal'))).toBe(['зам_директора', 'стройконтроль'].includes(role));
  expect(urls.some((url) => url.includes('/materials'))).toBe(role === 'зам_директора');
});

test('customer startup and refresh keep work records without requesting internal quality journals', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, headers: snapshotHeaders, json: async () => [] }));
  const { result } = renderHook(() => useCustomerHarness());
  await act(async () => { await result.current.loadMobileInitial(); });
  await act(async () => { await result.current.refreshData('client_view'); });
  await act(async () => { await result.current.reloadQualityJournals(); });
  const urls = global.fetch.mock.calls.map(([url]) => String(url));
  expect(urls.some(url => url.includes('/work-journal'))).toBe(true);
  expect(urls.some(url => url.endsWith('/hidden-works-acts/customer-visible'))).toBe(true);
  expect(urls.filter(url => /material-inspection|cable-journal/.test(url))).toEqual([]);
  expect(result.current.inspections).toEqual([]);
  expect(result.current.cables).toEqual([]);
});

test('on switching to the customer cabinet previous project journal rows are cleared', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, headers: snapshotHeaders, json: async () => [journalRow] }));
  const { result, rerender } = renderHook(role => useJournalHarness({
    ...company(2), companies: [{ companyId: 2, role }],
  }), { initialProps: 'директор' });
  await waitFor(() => expect(result.current.qualityJournalLoadState.cables?.complete).toBe(true));
  await waitFor(() => expect(result.current.cables).toEqual([journalRow]));
  await waitFor(() => expect(result.current.inspections).toEqual([journalRow]));
  global.fetch.mockClear();
  rerender('заказчик');
  await waitFor(() => expect(result.current.cables).toEqual([]));
  expect(result.current.inspections).toEqual([]);
  expect(global.fetch.mock.calls.filter(([url]) => /material-inspection|cable-journal/.test(url))).toEqual([]);
});

test('a brigadier without a staff id on the session still loads own acts', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, headers: snapshotHeaders, json: async () => [] }));
  const { result } = renderHook(() => useJournalHarness(company(2), {
    user: { id: 8, role: 'бригадир', companyId: 2 },
    activePage: 'dashboard',
    roleFlagsForUser: () => ({ role: 'бригадир', canSeeProjectDocs: true }),
  }));
  await act(async () => { await result.current.refreshData('dashboard'); });
  const urls = fetch.mock.calls.map(([url]) => String(url));
  expect(urls.some(url => url.includes('/cable-journal'))).toBe(true);
  expect(urls.some(url => url.includes('/interim-acts'))).toBe(true);
});
test('generic customer loading neither duplicates document reads nor clears the owned snapshot', async () => {
  const document = { id: 1, companyId: 2, projectId: 11, side: 'customer', docType: 'Visible' };
  const payment = { id: 9, companyId: 2, projectId: 11, amount: 150.12 };
  const stage = { id: 8, companyId: 2, projectId: 11, name: 'Фасад' };
  global.fetch = jest.fn(async url => ({ ok: true, headers: snapshotHeaders,
    json: async () => url.endsWith('/project-documents') ? [document] : url.endsWith('/project-payments/customer-visible') ? [payment] : url.endsWith('/project-stages') ? [stage] : [] }));
  const { result } = renderHook(() => useCustomerHarness());
  await waitFor(() => expect(result.current.recordsState.documents?.status).toBe('ready'));
  expect(result.current.docs).toEqual([document]);
  expect(result.current.payments).toEqual([payment]);
  expect(result.current.stages).toEqual([stage]);
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/project-documents'))).toHaveLength(1);
  await act(async () => { await result.current.refreshData('projects'); });
  expect(result.current.docs).toEqual([document]);
  expect(result.current.payments).toEqual([payment]);
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/project-documents'))).toHaveLength(2);
  expect(result.current.stages).toEqual([stage]);
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/project-stages'))).toHaveLength(2);
});

function useJournalHarness(companyContext, overrides = {}) {
  const [inspections, setMaterialInspections] = useState([journalRow]);
  const [cables, setCableJournal] = useState([journalRow]);
  const [qualityJournalLoadState, setQualityJournalLoadState] = useState({});
  const ctx = new Proxy({
    companyContext, API: '/api', user: { id: 1, role: 'директор' },
    setMaterialInspections, setCableJournal, setQualityJournalLoadState,
    activePage: 'warehouse', initialDataLoaded: false, materialNormSearch: '',
    buildPagedPath: path => path, canAccessRole: () => false,
    createMaterialsPageState: value => value, createMaterialNormsPageState: value => value,
    createWorkJournalPageState: value => value,
    mobileApiRequestsRef: { current: new Map() }, mobileLoadedScopesRef: { current: new Set() },
    mobileScopeForPage: page => `mobile:${page}`, normalizeEstimateList: rows => rows,
    roleFlagsForUser: () => ({ role: 'директор', canSeeProjectDocs: true, isWarehouseRole: true }),
    ...overrides,
  }, { get: (target, name) => name in target ? target[name] : String(name).startsWith('set') ? jest.fn() : undefined });
  return { ...useAppDataLoaders(ctx), inspections, cables, qualityJournalLoadState };
}

test.each([undefined, { get: () => null }, { get: () => 'legacy' }])('missing or unsupported snapshot proof blocks even an empty journal: %j', async headers => {
  global.fetch = jest.fn(async () => ({ ok: true, headers, json: async () => [] }));
  const { result } = renderHook(() => useJournalHarness(company(2)));
  await waitFor(() => expect(result.current.qualityJournalLoadState.inspections?.status).toBe('error'));
  for (const kind of ['inspections', 'cables']) {
    expect(result.current.qualityJournalLoadState[kind]).toMatchObject({ complete: false, error: expect.stringContaining('миграция') });
  }
  expect(result.current.inspections).toEqual([]);
  expect(result.current.cables).toEqual([]);
});

test('owned-v1 confirms an empty authorized subset without claiming all company rows', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, headers: snapshotHeaders, json: async () => [] }));
  const { result } = renderHook(() => useJournalHarness(company(2)));
  await waitFor(() => expect(result.current.qualityJournalLoadState.cables?.complete).toBe(true));
  expect(result.current.qualityJournalLoadState.inspections).toMatchObject({ status: 'ready', complete: true });
});

test('journal 409 after success clears stale rows and surfaces incomplete error on desktop', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, headers: snapshotHeaders, json: async () => [journalRow] }));
  const { result } = renderHook(() => useJournalHarness(company(2)));
  await waitFor(() => expect(result.current.qualityJournalLoadState.inspections?.status).toBe('ready'));
  global.fetch = jest.fn(async url => url.endsWith('/material-inspection')
    ? { ok: false, status: 409, json: async () => ({ detail: 'Уточните объект: журнал содержит более 5000 записей' }) }
    : { ok: true, headers: snapshotHeaders, json: async () => [] });
  await act(async () => { await result.current.refreshData('warehouse'); });
  expect(result.current.inspections).toEqual([]);
  expect(result.current.qualityJournalLoadState.inspections).toMatchObject({ status: 'error', complete: false, error: expect.stringContaining('5000') });
});

test('mobile failure and malformed success are not empty ready snapshots', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, headers: snapshotHeaders, json: async () => [] }));
  const { result } = renderHook(() => useJournalHarness(company(2)));
  await waitFor(() => expect(result.current.qualityJournalLoadState.cables?.complete).toBe(true));
  global.fetch = jest.fn(async url => {
    if (url.endsWith('/material-inspection')) throw new Error('offline');
    return { ok: true, headers: snapshotHeaders, json: async () => url.endsWith('/cable-journal') ? {} : [] };
  });
  await act(async () => { await result.current.refreshData('warehouse'); });
  expect(result.current.qualityJournalLoadState.inspections.status).toBe('error');
  expect(result.current.qualityJournalLoadState.cables.status).toBe('error');
  expect(result.current.inspections).toEqual([]); expect(result.current.cables).toEqual([]);
});

test('late old company responses cannot overwrite the new company snapshot', async () => {
  const resolveOld = [];
  global.fetch = jest.fn((url, options) => options.headers['X-Company-Id'] === '2'
    ? new Promise(resolve => resolveOld.push(resolve))
    : Promise.resolve({ ok: true, headers: snapshotHeaders, json: async () => [] }));
  const { result, rerender } = renderHook(({ context }) => useJournalHarness(context), { initialProps: { context: company(2) } });
  rerender({ context: company(3) });
  await waitFor(() => expect(result.current.qualityJournalLoadState.inspections?.status).toBe('ready'));
  const scopeKey = result.current.qualityJournalLoadState.inspections.scopeKey;
  await act(async () => { resolveOld.forEach(resolve => resolve({ ok: true, headers: snapshotHeaders, json: async () => [journalRow] })); });
  expect(result.current.inspections).toEqual([]);
  expect(result.current.qualityJournalLoadState.inspections.scopeKey).toBe(scopeKey);
});

test('latest request wins within a company and 403 disables old data', async () => {
  const old = [];
  global.fetch = jest.fn(() => new Promise(resolve => old.push(resolve)));
  const { result } = renderHook(() => useJournalHarness(company(2)));
  global.fetch = jest.fn(async () => ({ ok: false, status: 403, json: async () => ({ detail: 'Доступ отозван' }) }));
  await act(async () => { await result.current.reloadQualityJournals(); });
  await act(async () => { old.forEach(resolve => resolve({ ok: true, headers: snapshotHeaders, json: async () => [journalRow] })); });
  expect(result.current.qualityJournalLoadState.inspections).toMatchObject({ status: 'denied', complete: false });
  expect(result.current.inspections).toEqual([]);
});

test('logout or all-company mode immediately invalidates journal snapshots without fetching', async () => {
global.fetch = jest.fn(async () => ({ ok: true, headers: snapshotHeaders, json: async () => [journalRow] }));
  const { result, rerender } = renderHook(({ context }) => useJournalHarness(context), { initialProps: { context: company(2) } });
  await waitFor(() => expect(result.current.inspections).toHaveLength(1));
  const count = global.fetch.mock.calls.length;
  rerender({ context: { mode: 'all_companies' } });
  await waitFor(() => expect(result.current.qualityJournalLoadState.inspections.status).toBe('denied'));
  expect(result.current.inspections).toEqual([]);
  expect(global.fetch).toHaveBeenCalledTimes(count);
});

test('malformed journal rows cannot be stamped complete', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, headers: snapshotHeaders, json: async () => [{ id: 1 }] }));
  const { result } = renderHook(() => useJournalHarness(company(2)));
  await waitFor(() => expect(result.current.qualityJournalLoadState.inspections?.status).toBe('error'));
  expect(result.current.qualityJournalLoadState.inspections.complete).toBe(false);
});

test.each([
  { companyId: undefined, projectId: undefined },
  { companyId: 2, projectId: null }, { companyId: null, projectId: 11 },
  { companyId: 3, projectId: 11 }, { companyId: 2, projectId: 0 },
  { companyId: 2, projectId: 'invalid' },
])('unowned/partial/foreign response blocks company completeness: %j', ownership => {
  global.fetch = jest.fn(async () => ({ ok: true, headers: snapshotHeaders, json: async () => [{ ...journalRow, ...ownership }] }));
  return (async () => {
    const { result } = renderHook(() => useJournalHarness(company(2)));
    await waitFor(() => expect(result.current.qualityJournalLoadState.inspections?.status).toBe('error'));
    for (const kind of ['inspections', 'cables']) {
      expect(result.current.qualityJournalLoadState[kind]).toMatchObject({ complete: false, error: expect.stringContaining('миграция') });
    }
    expect(result.current.inspections).toEqual([]); expect(result.current.cables).toEqual([]);
  })();
});

test('confirmed mutation invalidates in-flight GET and reloads the current company', async () => {
  const beforeMutation = [];
  global.fetch = jest.fn(() => new Promise(resolve => beforeMutation.push(resolve)));
  const { result } = renderHook(() => useJournalHarness(company(2)));
  const confirmed = { ...journalRow, quantity: 12, lengthReceived: 12 };
  const afterMutation = [];
  global.fetch = jest.fn(() => new Promise(resolve => afterMutation.push(resolve)));
  act(() => { notifyQualityJournalMutation(); });
  expect(global.fetch).toHaveBeenCalledTimes(2);
  expect(result.current.qualityJournalLoadState.inspections.complete).toBe(false);
  await act(async () => { beforeMutation.forEach(resolve => resolve({ ok: true, headers: snapshotHeaders, json: async () => [journalRow] })); });
  expect(result.current.inspections).toEqual([]);
  expect(result.current.qualityJournalLoadState.inspections.status).toBe('loading');
  await act(async () => { afterMutation.forEach(resolve => resolve({ ok: true, headers: snapshotHeaders, json: async () => [confirmed] })); });
  expect(result.current.inspections).toEqual([confirmed]);
  expect(result.current.qualityJournalLoadState.inspections.complete).toBe(true);
});

test('mutation reload preserves rows for onSuccess map while completeness is false', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, headers: snapshotHeaders, json: async () => [journalRow] }));
  const { result } = renderHook(() => useJournalHarness(company(2)));
  await waitFor(() => expect(result.current.qualityJournalLoadState.inspections?.complete).toBe(true));
  const replies = [];
  global.fetch = jest.fn(() => new Promise(resolve => replies.push(resolve)));
  act(() => { notifyQualityJournalMutation(); });
  expect(result.current.inspections).toEqual([journalRow]);
  expect(result.current.qualityJournalLoadState.inspections.complete).toBe(false);
  await act(async () => { replies.forEach(resolve => resolve({ ok: false, status: 409, json: async () => ({ detail: 'Повторите загрузку' }) })); });
  expect(result.current.inspections).toEqual([]);
  expect(result.current.qualityJournalLoadState.inspections.status).toBe('error');
});

test('pending writes invalidate old GETs but defer reload until every write settles', async () => {
  const old = [];
  global.fetch = jest.fn(() => new Promise(resolve => old.push(resolve)));
  const { result } = renderHook(() => useJournalHarness(company(2)));
  let first; let second;
  act(() => { first = beginQualityJournalMutation(); second = beginQualityJournalMutation(); });
  expect(global.fetch).toHaveBeenCalledTimes(2);
  await act(async () => { old.forEach(resolve => resolve({ ok: true, headers: snapshotHeaders, json: async () => [journalRow] })); });
  expect(result.current.qualityJournalLoadState.inspections.complete).toBe(false);
  expect(result.current.inspections).toEqual([]);
  await act(async () => { await result.current.reloadQualityJournals(); });
  expect(global.fetch).toHaveBeenCalledTimes(2);
  act(() => { finishQualityJournalMutation(first, { confirmed: true, uncertain: false }); });
  expect(global.fetch).toHaveBeenCalledTimes(2);
  global.fetch = jest.fn(async () => ({ ok: true, headers: snapshotHeaders, json: async () => [journalRow] }));
  act(() => { finishQualityJournalMutation(second, { confirmed: false, uncertain: false }); });
  await waitFor(() => expect(result.current.qualityJournalLoadState.inspections.complete).toBe(true));
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

test('refreshing the warehouse reloads tools, tool history and inventory', async () => {
  const setEstimatesList = setter();
  const setTools = setter();
  const setToolHistory = setter();
  const setInventory = setter();
  global.fetch = jest.fn(async url => ({ok: true, headers: snapshotHeaders, json: async () => [{id: url}]}));

  const {result} = renderHook(() => useAppDataLoaders({
    activePage: 'warehouse',
    API: '/api',
    AUDIT_LOG_PAGE_LIMIT: 50,
    buildPagedPath: path => path,
    canAccessRole: () => false,
    createMaterialNormsPageState: value => value,
    createMaterialsPageState: value => value,
    createWorkJournalPageState: value => value,
    estimatesTab: 'list',
    initialDataLoaded: false,
    MATERIAL_NORMS_PAGE_LIMIT: 100,
    materialNormSearch: '',
    MATERIALS_PAGE_LIMIT: 100,
    mergeRowsByIdValue: (_current, incoming) => incoming,
    mobileApiRequestsRef: {current: new Map()},
    mobileLoadedScopesRef: {current: new Set()},
    mobileScopeForPage: page => `mobile:${page}`,
    normalizeEstimateList: rows => rows,
    roleFlagsForUser: () => ({
      role: 'директор', isLeadershipRole: true, isFinanceRole: false,
      isWarehouseRole: true, isSupplyRole: true, canSeeSupplierInvoices: true,
      isInternalRole: true, canSeeProjectDocs: true,
    }),
    ROLES: {},
    setMaterials: setter(), setMaterialsPage: setter(), setInvoices: setter(),
    setWarehouseMain: setter(), setWarehouseMovements: setter(), setHistory: setter(),
    setWarehouses: setter(), setMaterialTransfers: setter(), setMaterialInspections: setter(),
    setCableJournal: setter(), setSupplyRequests: setter(), setSupplyHistory: setter(),
    setSupplyDeliveries: setter(), setTools, setToolHistory, setInventory, setEstimatesList,
    setEstimatesPage: setter(), setInitialDataLoaded: setter(), setUser: setter(),
    user: {id: 1, role: 'директор'},
    WORK_JOURNAL_PAGE_LIMIT: 100,
  }));

  await act(async () => {
    await result.current.refreshData('warehouse');
  });

  const paths = global.fetch.mock.calls.map(([url]) => url);
  expect(paths).toEqual(expect.arrayContaining(['/api/tools', '/api/tool-history', '/api/inventory']));
  expect(setEstimatesList).toHaveBeenCalledWith([{id: '/api/estimates?summary=false'}]);
  expect(setTools).toHaveBeenCalledWith([{id: '/api/tools'}]);
  expect(setToolHistory).toHaveBeenCalledWith([{id: '/api/tool-history'}]);
  expect(setInventory).toHaveBeenCalledWith([{id: '/api/inventory'}]);
});

test('the chief engineer loads supply requests, offers and deliveries without invoices', async () => {
  global.fetch = jest.fn(async url => ({ok: true, headers: snapshotHeaders, json: async () => []}));
  const context = new Proxy({
    activePage: 'supply',
    API: '/api',
    buildPagedPath: path => path,
    canAccessRole: () => false,
    initialDataLoaded: true,
    materialNormSearch: '',
    mobileApiRequestsRef: {current: new Map()},
    mobileLoadedScopesRef: {current: new Set()},
    mobileScopeForPage: page => `mobile:${page}`,
    roleFlagsForUser: () => ({
      role: 'главный_инженер',
      isSupplyRole: false,
      canViewSupply: true,
      isWarehouseRole: true,
      isFinanceRole: false,
      canSeeSupplierInvoices: false,
      isInternalRole: true,
      canSeeProjectDocs: true,
    }),
    ROLES: {},
    setInitialDataLoaded: setter(),
    setUser: setter(),
    user: {id: 4, role: 'главный_инженер'},
  }, {get: (target, name) => name in target ? target[name] : String(name).startsWith('set') ? setter() : undefined});

  const {result} = renderHook(() => useAppDataLoaders(context));
  await act(async () => {
    await result.current.refreshData('supply');
  });

  const paths = global.fetch.mock.calls.map(([url]) => String(url));
  expect(paths.some(url => url.includes('/supply-requests'))).toBe(true);
  expect(paths.some(url => url.includes('/supplier-offers'))).toBe(true);
  expect(paths.some(url => url.includes('/supply-deliveries'))).toBe(true);
  expect(paths.some(url => url.includes('/supplier-invoices'))).toBe(false);
  expect(paths.some(url => url.includes('/supplier-catalog'))).toBe(false);
});

test('concurrent supply refreshes share one scoped request batch and leave related pages stale', async () => {
  const loadedScopes = new Set([
    'mobile:supply',
    'mobile:accounting',
    'mobile:warehouse',
    'mobile:dashboard',
    'mobile:projects-docs',
  ]);
  const pending = [];
  global.fetch = jest.fn(url => new Promise(resolve => pending.push({url, resolve})));

  const context = new Proxy({
    activePage: 'supply',
    API: '/api',
    buildPagedPath: path => path,
    canAccessRole: () => false,
    initialDataLoaded: false,
    materialNormSearch: '',
    mobileApiRequestsRef: {current: new Map()},
    mobileLoadedScopesRef: {current: loadedScopes},
    mobileScopeForPage: page => ({
      supply: 'mobile:supply', accounting: 'mobile:accounting',
      warehouse: 'mobile:warehouse', dashboard: 'mobile:dashboard',
    }[page] || ''),
    roleFlagsForUser: () => ({
      role: 'снабженец', isSupplyRole: true, isInternalRole: true,
      canSeeSupplierInvoices: true, canSeeProjectDocs: false,
    }),
    ROLES: {},
    setInitialDataLoaded: setter(),
    setUser: setter(),
    user: {id: 1, role: 'снабженец'},
  }, {get: (target, name) => name in target ? target[name] : String(name).startsWith('set') ? setter() : undefined});

  const {result} = renderHook(() => useAppDataLoaders(context));
  loadedScopes.add('mobile:supply');
  loadedScopes.add('mobile:accounting');
  loadedScopes.add('mobile:warehouse');
  loadedScopes.add('mobile:dashboard');
  loadedScopes.add('mobile:projects-docs');
  let first;
  let second;
  act(() => {
    first = result.current.refreshData('supply');
    second = result.current.refreshData('supply');
  });

  expect(global.fetch).toHaveBeenCalledTimes(8);
  expect(new Set(global.fetch.mock.calls.map(([url]) => url))).toEqual(new Set([
    '/api/suppliers', '/api/supply-requests', '/api/supplier-offers', '/api/supply-history',
    '/api/supply-deliveries', '/api/supply-claims', '/api/supplier-invoices', '/api/supplier-catalog',
  ]));
  expect(loadedScopes.has('mobile:accounting')).toBe(false);
  expect(loadedScopes.has('mobile:warehouse')).toBe(false);
  expect(loadedScopes.has('mobile:dashboard')).toBe(false);
  expect(loadedScopes.has('mobile:projects-docs')).toBe(true);

  const mutation = result.current.refreshData('supply',{afterWrite:true});
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>[]}));
  await act(async () => {
    pending.forEach(({resolve}) => resolve({ok: true, json: async () => []}));
    await Promise.all([first, second, mutation]);
  });
  expect(global.fetch).toHaveBeenCalledWith('/api/supply-requests');
  expect(global.fetch).toHaveBeenCalledWith('/api/supplier-offers');
});

test('legacy loadAll callback refreshes only the active page scope', async () => {
  global.fetch = jest.fn(async () => ({ok: true, json: async () => []}));
  const context = new Proxy({
    activePage: 'supply',
    API: '/api',
    buildPagedPath: path => path,
    canAccessRole: () => false,
    initialDataLoaded: true,
    materialNormSearch: '',
    mobileApiRequestsRef: {current: new Map()},
    mobileLoadedScopesRef: {current: new Set()},
    mobileScopeForPage: page => ({supply: 'mobile:supply'}[page] || ''),
    roleFlagsForUser: () => ({
      role: 'снабженец', isSupplyRole: true, isInternalRole: true,
      canSeeSupplierInvoices: true, canSeeProjectDocs: false,
    }),
    ROLES: {},
    setInitialDataLoaded: setter(),
    setUser: setter(),
    user: {id: 1, role: 'снабженец'},
  }, {get: (target, name) => name in target ? target[name] : String(name).startsWith('set') ? setter() : undefined});

  const {result} = renderHook(() => useAppDataLoaders(context));
  await act(async () => { await result.current.loadAll(); });

  expect(new Set(global.fetch.mock.calls.map(([url]) => url))).toEqual(new Set([
    '/api/suppliers', '/api/supply-requests', '/api/supplier-offers', '/api/supply-history',
    '/api/supply-deliveries', '/api/supply-claims', '/api/supplier-invoices', '/api/supplier-catalog',
  ]));
});

test('own-expense refresh updates only its list and invalidates dependent screens', async () => {
  const loadedScopes = new Set([
    'mobile:myexpenses', 'mobile:accounting', 'mobile:dashboard', 'mobile:projects-docs', 'mobile:supply',
  ]);
  global.fetch = jest.fn(async () => ({ok: true, json: async () => [{id: 7}]}));
  const setOwnExpenses = setter();
  const context = new Proxy({
    activePage: 'dashboard', API: '/api', canAccessRole: () => false, initialDataLoaded: true,
    materialNormSearch: '', mobileApiRequestsRef: {current: new Map()}, mobileLoadedScopesRef: {current: loadedScopes},
    mobileScopeForPage: page => ({
      myexpenses: 'mobile:myexpenses', accounting: 'mobile:accounting', dashboard: 'mobile:dashboard',
      projects: 'mobile:projects-docs', supply: 'mobile:supply',
    }[page] || ''),
    roleFlagsForUser: () => ({role: 'прораб', isInternalRole: true, canSeeProjectDocs: true}),
    ROLES: {}, setInitialDataLoaded: setter(), setOwnExpenses, setUser: setter(),
    user: {id: 1, role: 'прораб'},
  }, {get: (target, name) => name in target ? target[name] : String(name).startsWith('set') ? setter() : undefined});

  const {result} = renderHook(() => useAppDataLoaders(context));
  loadedScopes.add('mobile:myexpenses');
  loadedScopes.add('mobile:accounting');
  loadedScopes.add('mobile:dashboard');
  loadedScopes.add('mobile:projects-docs');
  loadedScopes.add('mobile:supply');
  await act(async () => { await result.current.refreshData('myexpenses'); });

  expect(global.fetch.mock.calls.map(([url]) => url)).toEqual(['/api/own-expenses', '/api/accountable-payments/mine']);
  expect(setOwnExpenses).toHaveBeenCalledWith([{id: 7}]);
  expect(loadedScopes.has('mobile:accounting')).toBe(false);
  expect(loadedScopes.has('mobile:dashboard')).toBe(false);
  expect(loadedScopes.has('mobile:projects-docs')).toBe(false);
  expect(loadedScopes.has('mobile:supply')).toBe(true);
});

function renderOwnExpenseLoader(setOwnExpenses, mobileLoadedScopesRef = {current: new Set()}, {role = 'директор', mode = 'company', setStaff = setter()} = {}) {
  const context = new Proxy({
    companyContext: company(2), activePage: 'myexpenses', API: '/api', initialDataLoaded: false, canAccessRole: () => false,
    materialNormSearch: '', mobileApiRequestsRef: {current: new Map()}, mobileLoadedScopesRef,
    mobileScopeForPage: page => 'mobile:' + page, roleFlagsForUser: () => ({role, isFinanceRole: ['директор','зам_директора','бухгалтер'].includes(role)}),
    ROLES: {}, setOwnExpenses, setStaff, user: {id: 1, role},
  }, {get: (target, key) => key in target ? target[key] : String(key).startsWith('set') ? setter() : undefined});
  return renderHook(({id}) => {
    context.companyContext = {...company(id), mode, selectedCompany: {companyId: id, role}};
    return useAppDataLoaders(context);
  }, {initialProps: {id: 2}});
}

test('a saved own expense needs a fresh read even if the previous list is still loading', async () => {
  const loadedScopes = new Set();
  let finishOldRead;
  const setOwnExpenses = setter();
  const list = jest.fn()
    .mockImplementationOnce(() => new Promise(resolve => { finishOldRead = resolve; }))
    .mockResolvedValueOnce({ok: true, json: async () => [{id: 42}]})
    .mockResolvedValueOnce({ok: false, status: 503});
  global.fetch = jest.fn(url => url.endsWith('/own-expenses') ? list() : Promise.resolve({ok: true, json: async () => []}));
  const {result} = renderOwnExpenseLoader(setOwnExpenses, {current: loadedScopes});
  await act(async () => {
    const read = result.current.refreshData('myexpenses');
    const refreshed = result.current.refreshData('myexpenses', {afterWrite: true});
    finishOldRead({ok: true, json: async () => []});
    await Promise.all([read, refreshed]);
  });
  expect(list).toHaveBeenCalledTimes(2);
  expect(setOwnExpenses).toHaveBeenLastCalledWith([{id: 42}]);
  await expect(result.current.refreshData('myexpenses', {afterWrite: true})).rejects.toThrow();
  expect(setOwnExpenses).toHaveBeenLastCalledWith([{id: 42}]);
  expect(loadedScopes.has('mobile:myexpenses')).toBe(false);
});

test('does not apply the post-save list after changing companies', async () => {
  let finish;
  const setOwnExpenses = setter();
  global.fetch = jest.fn(url => url.endsWith('/own-expenses') ? new Promise(resolve => { finish = resolve; })
    : Promise.resolve({ok: true, json: async () => []}));
  const {result, rerender} = renderOwnExpenseLoader(setOwnExpenses);
  const request = result.current.refreshData('myexpenses', {afterWrite: true});
  rerender({id: 3});
  await act(async () => {
    finish({ok: true, json: async () => [{id: 42, companyId: 2}]});
    await request;
  });
  expect(setOwnExpenses).not.toHaveBeenCalledWith([{id: 42, companyId: 2}]);
});

test('project document mutation refreshes only the document registry', async () => {
  const setProjectDocuments = setter();
  global.fetch = jest.fn(async url => ({ok: true, json: async () => [{id: url}]}));
  const context = new Proxy({
    activePage: 'projects', API: '/api', canAccessRole: () => false, initialDataLoaded: false,
    materialNormSearch: '', mobileApiRequestsRef: {current: new Map()}, mobileLoadedScopesRef: {current: new Set()},
    mobileScopeForPage: () => '',
    roleFlagsForUser: () => ({role: 'директор', isInternalRole: true, isFinanceRole: true, canSeeProjectDocs: true}),
    ROLES: {}, setInitialDataLoaded: setter(), setProjectDocuments, setUser: setter(),
    user: {id: 1, role: 'директор'},
  }, {get: (target, name) => name in target ? target[name] : String(name).startsWith('set') ? setter() : undefined});

  const {result} = renderHook(() => useAppDataLoaders(context));
  await act(async () => { await result.current.refreshData('project-documents'); });

  expect(global.fetch.mock.calls.map(([url]) => url)).toEqual(['/api/project-documents']);
  expect(setProjectDocuments).toHaveBeenCalledWith([{id: '/api/project-documents'}]);
});

test('project finance mutation refreshes only four shared finance collections', async () => {
  global.fetch = jest.fn(async url => ({ok: true, json: async () => [{id: url}]}));
  const context = new Proxy({
    activePage: 'projects', API: '/api', canAccessRole: () => false, initialDataLoaded: false,
    materialNormSearch: '', mobileApiRequestsRef: {current: new Map()}, mobileLoadedScopesRef: {current: new Set()},
    mobileScopeForPage: () => '',
    roleFlagsForUser: () => ({role: 'директор', isInternalRole: true, isFinanceRole: true, canSeeProjectDocs: true}),
    ROLES: {}, setInitialDataLoaded: setter(), setUser: setter(), user: {id: 1, role: 'директор'},
  }, {get: (target, name) => name in target ? target[name] : String(name).startsWith('set') ? setter() : undefined});

  const {result} = renderHook(() => useAppDataLoaders(context));
  await act(async () => { await result.current.refreshData('project-finance'); });

  expect(new Set(global.fetch.mock.calls.map(([url]) => url))).toEqual(new Set([
    '/api/project-payments', '/api/accountable-payments', '/api/own-expenses', '/api/expenses',
  ]));
});

test('loading settings hydrates both document data and the editable requisites form', async () => {
  const requisites = {
    companyId: 42,
    fullName: 'ООО Клиент',
    inn: '1234567890',
    directorName: 'Иван Петров',
  };
  const setCompanyRequisites = setter();
  const setCompanyReqForm = setter();
  global.fetch = jest.fn(async url => ({
    ok: true,
    json: async () => url.endsWith('/company-requisites') ? requisites : [],
  }));

  const {result} = renderHook(() => useAppDataLoaders({
    activePage: 'settings',
    API: '/api',
    canAccessRole: () => false,
    initialDataLoaded: true,
    mobileApiRequestsRef: {current: new Map()},
    mobileLoadedScopesRef: {current: new Set()},
    mobileScopeForPage: page => `mobile:${page}`,
    roleFlagsForUser: () => ({role: 'директор', isFinanceRole: true}),
    ROLES: {},
    setCompanyDocuments: setter(),
    setCompanyRequisites,
    setCompanyReqForm,
    setInitialDataLoaded: setter(),
    setUser: setter(),
    user: {id: 1, role: 'директор'},
  }));

  await act(async () => {
    await result.current.refreshData('settings');
  });

  expect(setCompanyRequisites).toHaveBeenCalledWith(requisites);
  expect(setCompanyReqForm).toHaveBeenCalledWith(expect.objectContaining({
    fullName: 'ООО Клиент',
    inn: '1234567890',
    directorName: 'Иван Петров',
    basis: 'Устава',
  }));
});

test.each(['1', '0'])('first master works load retains returns with either accounting flag=%s', async flag => {
  const previous = process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED;
  process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED = flag;
  const rowsByPath = {
    '/api/materials': [{ id: 41, project: 'Школа', name: 'Кабель', unit: 'м', quantity: 1, workPackage: 'Основная' }],
    '/api/material-norms': [{ id: 51, workName: 'Монтаж', materialName: 'Кабель', quantity: 2 }],
    '/api/material-norms/overrides': [{ id: 61, project: 'Школа', normId: 51, quantity: 3 }],
    '/api/warehouse-history': [{ id: 71, material: 'Кабель', project: 'Школа', type: 'возврат', quantity: 1 }],
    '/api/material-transfers': [{ id: 81, projectName: 'Школа', toUserId: 7, materialName: 'Кабель', quantity: 1, signed: true }],
  };
  const setters = {
    setMaterials: setter(), setMaterialNorms: setter(), setMaterialNormOverrides: setter(),
    setHistory: setter(), setMaterialTransfers: setter(),
  };
  global.fetch = jest.fn(async url => ({ ok: true, headers: snapshotHeaders,
    json: async () => rowsByPath[String(url).split('?')[0]] || [],
  }));
  const context = { ...company(2), companies: [{ companyId: 2, role: 'мастер' }] };
  let unmount;
  try {
    const hook = renderHook(() => useJournalHarness(context, {
      ...setters, activePage: 'works', initialDataLoaded: false,
      user: { id: 7, role: 'мастер', name: 'Мастер' }, ROLES: {},
      MATERIALS_PAGE_LIMIT: 100, MATERIAL_NORMS_PAGE_LIMIT: 100, WORK_JOURNAL_PAGE_LIMIT: 100,
      roleFlagsForUser: () => ({ role: 'мастер', canSeeProjectDocs: true, isInternalRole: true }),
    }));
    unmount = hook.unmount;
    // This is the first page load, without first visiting warehouse or estimates.
    await act(async () => { await hook.result.current.refreshData('works'); });
    expect(setters.setMaterialTransfers).toHaveBeenCalledWith(rowsByPath['/api/material-transfers']);
    const paths = global.fetch.mock.calls.map(([url]) => String(url).split('?')[0]);
    for (const [setterName, path] of [['setMaterials', '/api/materials'], ['setMaterialNorms', '/api/material-norms'],
      ['setMaterialNormOverrides', '/api/material-norms/overrides'], ['setHistory', '/api/warehouse-history']]) {
      if (flag === '1' || path === '/api/warehouse-history') {
        expect(paths).toContain(path);
        expect(setters[setterName]).toHaveBeenCalledWith(rowsByPath[path]);
      } else {
        expect(paths).not.toContain(path);
        expect(setters[setterName]).not.toHaveBeenCalled();
      }
    }
  } finally {
    unmount?.();
    if (previous === undefined) delete process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED;
    else process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED = previous;
  }
});

test('uncertain write stays blocked through manual reload, remount and another confirmed save', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, headers: snapshotHeaders, json: async () => [journalRow] }));
  const { result, unmount } = renderHook(() => useJournalHarness(company(2)));
  await waitFor(() => expect(result.current.qualityJournalLoadState.inspections.complete).toBe(true));
  let token;
  act(() => { token = beginQualityJournalMutation(); });
  expect(result.current.inspections).toEqual([journalRow]);
  expect(result.current.qualityJournalLoadState.inspections.complete).toBe(false);
  act(() => { finishQualityJournalMutation(token, { confirmed: false, uncertain: true }); });
  const calls = global.fetch.mock.calls.length;
  await act(async () => { await result.current.reloadQualityJournals(); });
  act(() => {
    const other = beginQualityJournalMutation();
    finishQualityJournalMutation(other, { confirmed: true, uncertain: false });
    notifyQualityJournalMutation();
  });
  expect(global.fetch).toHaveBeenCalledTimes(calls);
  expect(getQualityJournalMutationState()).toMatchObject({ pendingCount: 0, uncertain: true });
  expect(result.current.qualityJournalLoadState.inspections).toMatchObject({ complete: false, error: expect.stringMatching(/провер/i) });
  const ready = { scopeKey: qualityJournalScopeKey(company(2), { id: 1 }), revision: getQualityJournalMutationState().revision, complete: true, status: 'ready' };
  expect(qualityJournalLoadIssue({ inspections: ready, cables: ready }, { id: 11, companyId: 2 }, company(2), { id: 1 })).toMatch(/провер/i);
  unmount();
  const { result: remountedResult } = renderHook(() => useJournalHarness(company(2)));
  await waitFor(() => expect(remountedResult.current.qualityJournalLoadState.inspections.complete).toBe(false));
  expect(global.fetch).toHaveBeenCalledTimes(calls);
});

test('a company membership that cannot use personal expenses skips the request', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, headers: snapshotHeaders, json: async () => [] }));
  const { result } = renderHook(() => useJournalHarness({
    ...company(2),
    selectedCompany: { companyId: 2, role: 'заказчик' },
  }, {
    user: { id: 3, role: 'директор' },
    roleFlagsForUser: () => ({ role: 'директор', isInternalRole: true, isFinanceRole: true, canSeeProjectDocs: true }),
  }));
  await act(async () => { await result.current.loadMobileInitial(); });
  expect(global.fetch.mock.calls.map(([url]) => String(url)).some((url) => url.includes('/own-expenses'))).toBe(false);
});

test.each(['стройконтроль', 'заказчик', 'менеджер_crm'])('%s initial load does not request personal expenses', async (role) => {
  global.fetch = jest.fn(async () => ({ ok: true, headers: snapshotHeaders, json: async () => [] }));
  const { result } = renderHook(() => useJournalHarness(company(2), {
    user: { id: 3, role },
    roleFlagsForUser: () => ({
      role,
      isInternalRole: role !== 'заказчик',
      canSeeProjectDocs: role !== 'менеджер_crm',
    }),
  }));
  await act(async () => { await result.current.loadMobileInitial(); });
  const urls = global.fetch.mock.calls.map(([url]) => String(url));
  expect(urls.some((url) => url.includes('/own-expenses'))).toBe(false);
});

test('CRM manager opening Site does not request pricelists', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, headers: snapshotHeaders, json: async () => [] }));
  const { result } = renderHook(() => useJournalHarness(company(2), {
    user: { id: 3, role: 'менеджер_crm' },
    activePage: 'site',
    roleFlagsForUser: () => ({
      role: 'менеджер_crm',
      isInternalRole: true,
      canSeeProjectDocs: false,
    }),
  }));
  await act(async () => { await result.current.refreshData('site'); });
  const urls = global.fetch.mock.calls.map(([url]) => String(url));
  expect(urls.some((url) => url.includes('/pricelists'))).toBe(false);
});

test('supplier initial load populates its linked card, catalog and claims', async () => {
  const card = { id: 5, userId: 8, name: 'Поставщик' };
  const item = { id: 9, supplierId: 5, materialName: 'Цемент' };
  const setSuppliers = jest.fn(), setSupplierCatalog = jest.fn(), setSupplyClaims = jest.fn();
  const claim = {id: 17, supplierId: 5, status: 'Открыта'};
  global.fetch = jest.fn(async url => ({ ok: true, json: async () => url.endsWith('/suppliers') ? [card] : url.endsWith('/supplier-catalog') ? [item] : url.endsWith('/supply-claims') ? [claim] : [] }));
  const { result } = renderHook(() => useJournalHarness({}, {
    user: { id: 8, role: 'поставщик' }, roleFlagsForUser: () => ({ role: 'поставщик' }),
    setSuppliers, setSupplierCatalog, setSupplyClaims,
  }));
  await act(async () => { await result.current.loadMobileInitial(); });
  expect(setSuppliers).toHaveBeenCalledWith([card]);
  expect(setSupplierCatalog).toHaveBeenCalledWith([item]);
  expect(setSupplyClaims).toHaveBeenCalledWith([claim]);
});


test('worker loads their consent on first documents load and subsequent refresh', async () => {
  const consent = {id: 1, userId: 7, scanUrl: '/tenant-files/1/content'};
  const setPdConsents = jest.fn();
  global.fetch = jest.fn(async url => ({ok: true, headers: snapshotHeaders, json: async () => url.endsWith('/pd-consents') ? [consent] : []}));
  const {result} = renderHook(() => useJournalHarness(company(2), {
    user: {id: 7, role: 'мастер'}, activePage: 'documents', setPdConsents,
    roleFlagsForUser: () => ({role: 'мастер', isWorkerRole: true, canSeeProjectDocs: true}),
  }));
  await act(async () => { await result.current.refreshData('documents'); });
  expect(setPdConsents).toHaveBeenCalledWith([consent]);
  setPdConsents.mockClear();
  await act(async () => { await result.current.refreshData('documents'); });
  expect(setPdConsents).toHaveBeenCalledWith([consent]);
});


test('refreshing works after a new expense updates the master expense summary', async () => {
  const expense = {id: 1, employeeId: 42, employeeName: 'Мастер', amount: 125.50, status: 'Ожидает'};
  const setOwnExpenses = jest.fn();
  global.fetch = jest.fn(async url => ({ok: true, headers: snapshotHeaders, json: async () => url.endsWith('/own-expenses') ? [expense] : []}));
  const {result} = renderHook(() => useJournalHarness(company(2), {
    user: {id: 7, role: 'мастер'}, activePage: 'works', setOwnExpenses,
    roleFlagsForUser: () => ({role: 'мастер', isInternalRole: true, canSeeProjectDocs: true}),
  }));
  await act(async () => { await result.current.refreshData('works'); });
  expect(setOwnExpenses).toHaveBeenCalledWith([expense]);
});


test.each(['мастер', 'бригадир', 'субподрядчик'])('worker %s keeps own acts and earnings on boot and documents refresh', async role => {
  const actRow = {id: 1, masterId: 11, total: 300};
  const earning = {id: 2, staffId: '11', total: 150, workJournalId: 1};
  const setInterimActs = jest.fn(), setPiecework = jest.fn();
  global.fetch = jest.fn(async url => ({ok: true, headers: snapshotHeaders,
    json: async () => url.endsWith('/interim-acts') ? [actRow] : url.endsWith('/piecework') ? [earning] : []}));
  const {result} = renderHook(() => useJournalHarness(company(2), {
    user: {id: 11, role, staffId: 11}, activePage: 'documents', setInterimActs, setPiecework,
    roleFlagsForUser: () => ({role, isInternalRole: true, canSeeProjectDocs: true}),
  }));
  await act(async () => { await result.current.loadMobileInitial(); });
  expect(setInterimActs).toHaveBeenLastCalledWith([actRow]);
  expect(setPiecework).toHaveBeenLastCalledWith([earning]);
  await act(async () => { await result.current.refreshData('documents'); });
  expect(setInterimActs).toHaveBeenLastCalledWith([actRow]);
  expect(setPiecework).toHaveBeenLastCalledWith([earning]);
});


test('foreman project load includes server stock and returns without visiting warehouse', async () => {
  const stock = {id: 1, companyId: 2, project: 'Объект', name: 'Панели', quantity: 9};
  const returned = {id: 2, project: 'Объект', type: 'возврат от мастера', quantity: 2};
  const setMaterials = jest.fn(), setHistory = jest.fn();
  global.fetch = jest.fn(async url => ({ok: true, headers: snapshotHeaders,
    json: async () => url.startsWith('/api/materials') ? [stock] : url.endsWith('/warehouse-history') ? [returned] : []}));
  const {result} = renderHook(() => useJournalHarness(company(2), {
    user: {id: 6, role: 'прораб'}, activePage: 'projects', setMaterials, setHistory,
    roleFlagsForUser: () => ({role: 'прораб', isWarehouseRole: true, isInternalRole: true, canSeeProjectDocs: true}),
  }));
  await act(async () => { await result.current.refreshData('projects'); });
  expect(setMaterials).toHaveBeenLastCalledWith([stock]);
  expect(setHistory).toHaveBeenLastCalledWith([returned]);
});

test('project overview loads full estimate lines needed for totals instead of treating summaries as empty estimates', async () => {
  const full = {id:7,revision:3,sectionsLoaded:true,sections:[{name:'Основная',items:[{id:'work',name:'Монтаж',quantity:100,priceWork:100,doneQuantity:3}]}]};
  const setEstimatesList=jest.fn();
  global.fetch=jest.fn(async url=>({ok:true,headers:snapshotHeaders,json:async()=>
    url==='/api/estimates?summary=false'?[full]:url.startsWith('/api/estimates?')?[{id:7,revision:3,sectionsLoaded:false,sections:[]}]:[]}));
  const {result}=renderHook(()=>useJournalHarness(company(2),{
    user:{id:6,role:'прораб'},activePage:'projects',setEstimatesList,
    roleFlagsForUser:()=>({role:'прораб',isWarehouseRole:true,isInternalRole:true,canSeeProjectDocs:true}),
  }));
  await act(async()=>{await result.current.refreshData('projects');});
  expect(setEstimatesList).toHaveBeenCalledWith([full]);
});

test('finance project load includes the persisted expense mirror from master spending', async () => {
  const expense={id:17,companyId:2,projectId:1,project:'Объект',amount:77.25,sourceType:'own_expense'};
  const setManualExpenses=jest.fn();
  global.fetch=jest.fn(async url=>({ok:true,headers:snapshotHeaders,json:async()=>url==='/api/expenses'?[expense]:[]}));
  const {result}=renderHook(()=>useJournalHarness(company(2),{activePage:'projects',setManualExpenses,
    roleFlagsForUser:()=>({role:'директор',isLeadershipRole:true,isFinanceRole:true,isWarehouseRole:true,isInternalRole:true,canSeeProjectDocs:true})}));
  await act(async()=>{await result.current.refreshData('projects');});
  expect(setManualExpenses).toHaveBeenLastCalledWith([expense]);
});

test('crm load does not copy a shared browser lead list into the company', async () => {
  localStorage.setItem('leads', JSON.stringify([{ name: 'Чужой лид', phone: '1' }]));
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => [] }));
  const setLeads = jest.fn();
  const { result } = renderHook(() => useJournalHarness(company(2), {
    activePage: 'crm',
    setLeads,
    user: { id: 1, role: 'директор', name: 'Директор' },
    roleFlagsForUser: () => ({ role: 'директор', isLeadershipRole: true }),
  }));
  await act(async () => { await result.current.refreshData('crm'); });
  expect(global.fetch.mock.calls.some(([, init]) => init && init.method === 'POST')).toBe(false);
  expect(setLeads).toHaveBeenCalledWith([]);
  expect(localStorage.getItem('leads')).toContain('Чужой лид');
  localStorage.removeItem('leads');
});

test.each(['dashboard','accounting','projects'])('finance inputs on %s exclude deputy payroll',async page=>{
  global.fetch=jest.fn(async()=>({ok:true,headers:snapshotHeaders,json:async()=>[]}));
  const role='зам_директора';
  const {result}=renderHook(()=>useJournalHarness({...company(2),selectedCompany:{companyId:2,role}},{
    user:{id:3,role},roleFlagsForUser:()=>({role,isInternalRole:true,isLeadershipRole:true,isFinanceRole:true,isSupplyRole:true,isWarehouseRole:true,canSeeProjectDocs:true}),
  }));
  await act(async()=>{await result.current.refreshData(page);});
  const urls=global.fetch.mock.calls.map(([url])=>String(url).split('?')[0]);
  for(const path of ['/warehouse-invoices','/supply-deliveries','/supply-history','/expenses','/accountable-payments']){
    expect(urls.some(url=>url.endsWith(path))).toBe(true);
  }
  expect(urls.some(url=>/\/(piecework|salary-payments|interim-acts|brigade-payments)$/.test(url))).toBe(false);
});

test('refreshing estimates checks the project archive while preserving the original estimate records',async()=>{
  const setProjects=jest.fn(),setEstimatesList=jest.fn();
  const project={id:11,companyId:2,archived:true,status:'Завершён',name:'Лицей'};
  const estimate={id:24,projectId:11,companyId:2,projectName:'Лицей',status:'Активная',sections:[]};
  global.fetch=jest.fn(async url=>({ok:true,headers:snapshotHeaders,json:async()=>
    url==='/api/projects'?[project]:url.startsWith('/api/estimates?')?[estimate]:[]}));
  const {result}=renderHook(()=>useJournalHarness(company(2),{
    user:{id:5,role:'директор'},activePage:'estimates',setEstimatesList,setProjects,
    roleFlagsForUser:()=>({role:'директор',isLeadershipRole:true,isInternalRole:true,canSeeProjectDocs:true}),
  }));
  await act(async()=>{await result.current.refreshData('estimates');});
  expect(setProjects).toHaveBeenCalledWith([project]);
  expect(setEstimatesList).toHaveBeenCalledWith([expect.objectContaining({id:24,status:'Активная'})]);
});

test('opening the bell refreshes assigned supply actions and ignores late results after switching companies', async () => {
  const setSupplyRequests = jest.fn();
  const setSupplyDeliveries = jest.fn();
  let finish;
  global.fetch = jest.fn(async url => ({ok:true,headers:snapshotHeaders,json:async () => {
    if (url.endsWith('/supply-requests')) return [{id:21,companyId:2}];
    if (url.endsWith('/supply-deliveries')) return new Promise(resolve => {finish=resolve;});
    return [];
  }}));
  const {rerender} = renderHook(({id,open}) => useJournalHarness({...company(id),
    selectedCompany:{companyId:id,role:'прораб'}}, {
    user:{id:7,role:'прораб'}, roleFlagsForUser:()=>({role:'прораб',canViewSupply:true}),
    showNotifications:open,setSupplyRequests,setSupplyDeliveries,
  }),{initialProps:{id:2,open:false}});
  expect(fetch.mock.calls.some(([url])=>url.endsWith('/supply-requests'))).toBe(false);
  rerender({id:2,open:true});
  await waitFor(()=>expect(setSupplyRequests).toHaveBeenCalledWith([{id:21,companyId:2}]));
  expect(fetch.mock.calls.some(([url])=>url.includes('/supplier-'))).toBe(false);
  rerender({id:3,open:false});
  await act(async ()=>finish([{id:22,companyId:2}]));
  expect(setSupplyDeliveries).not.toHaveBeenCalled();
});

test.each([
  ['прораб', false],
  ['кладовщик', true],
  ['снабженец', true],
  ['директор', true],
  ['бухгалтер', true],
])('warehouse page requests the company directory only for readers (%s)', async (role, allowed) => {
  global.fetch = jest.fn(async () => ({ok: true, headers: snapshotHeaders, json: async () => []}));
  const {result} = renderHook(() => useJournalHarness(company(2), {
    user: {id: 6, role}, activePage: 'warehouse',
    roleFlagsForUser: () => ({
      role, isWarehouseRole: role !== 'бухгалтер', isFinanceRole: role === 'бухгалтер',
      isInternalRole: true, canSeeProjectDocs: true,
    }),
  }));
  await act(async () => { await result.current.refreshData('warehouse'); });
  const paths = global.fetch.mock.calls.map(([url]) => url.split('?')[0]);
  expect(paths).toContain('/api/materials');
  expect(paths).toContain('/api/warehouse-history');
  expect(paths.includes('/api/warehouses')).toBe(allowed);
});

test.each([false, true])('dashboard requests AI findings only for an enabled company (%s)', async enabled => {
  const setAiFindings = jest.fn();
  global.fetch = jest.fn(async url => ({ ok: true, headers: snapshotHeaders,
    json: async () => url.endsWith('/company/ai-feature') ? { enabled }
      : url.endsWith('/ai-findings') ? [{ id: 8 }] : [] }));
  const { result } = renderHook(() => useJournalHarness(company(2), { activePage: 'dashboard', setAiFindings }));
  await act(async () => { await result.current.refreshData('dashboard'); });
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/ai-findings'))).toBe(enabled);
  expect(setAiFindings).toHaveBeenCalledWith(enabled ? [{id: 8}] : []);
});

test.each(['projects', 'dashboard', 'accounting'])('N253 • %s opens with full stock and the same cost and profit', async page => {
  const project = { id: 11, companyId: 2, name: 'QA · Штукатурка', status: 'В работе',
    estimateSummary: { source: 'confirmed', done: 122911.93, budget: 150000 } };
  const stock = { companyId: 2, project: project.name, name: 'Цемент', quantity: 2, unit: 'шт', price: 100 };
  const journal = { project: project.name, projectId: 11, companyId: 2, status: 'Подтверждено', executionTotal: 400.63 };
  const data = {
    '/api/materials': [{ ...stock, companyId: 3 }, stock],
    '/api/work-journal': [journal],
  };
  global.fetch = jest.fn(async url => ({ ok: true, headers: snapshotHeaders, json: async () => data[url] || [] }));
  const setMaterials = jest.fn(), setWorkJournal = jest.fn();
  const { result } = renderHook(() => useJournalHarness(company(2), {
    activePage: page, setMaterials, setWorkJournal, MATERIALS_PAGE_LIMIT: 1,
    buildPagedPath: path => path === '/materials' ? '/materials?limit=1' : path,
    roleFlagsForUser: () => ({ role: 'директор', isFinanceRole: true, isLeadershipRole: true,
      isWarehouseRole: true, canSeeProjectDocs: true, isInternalRole: true }),
  }));
  await act(async () => { await result.current.refreshData(page); });
  const workJournal = setWorkJournal.mock.calls.at(-1)[0];
  const { materialControlSummaryForProject } = createMaterialRuntime({
    projects: [project], materials: setMaterials.mock.calls.at(-1)?.[0] || [], workJournal,
    activeEstimatesForProject: () => [], estimateWorkNormRequirementRows: () => [],
    companyContext: company(2), materialAliasesError: '', parseSupplyItems: () => [],
  });
  const actions = createProjectDashboardRuntime({ materialControlSummaryForProject, workJournal });
  expect(actions.projectBudgetSpent(project)).toMatchObject({ works: 400.63, materials: 200, total: 600.63 });
  expect(actions.projectEconomy(project).marginClosed).toBe(122311.30);
  const props = { projects: [project], estimatesList: [], C: {}, card: {}, expByCategory: actions.expByCategory,
    materialControlSummaryForProject, projectPlanDone: () => ({ done: 122911.93 }), badge: () => null };
  if (page === 'dashboard') {
    render(<React.Suspense fallback={null}><DashboardPage ui={{ C: {} }} actions={actions}
      data={{ ...props, initialDataLoaded: true, user: { role: 'директор' } }} /></React.Suspense>);
    expect(await screen.findByTitle(/Материалы: 200,00 ₽/)).toHaveTextContent('600,63 ₽');
    expect(screen.getByText(/Прибыль.*122 311,30 ₽/)).toBeInTheDocument();
  }
  if (page === 'accounting') {
    render(<AccountingSummaryPanel {...props} isLeadership invoices={[]} />);
    expect(screen.getByText('Всего расходов').parentElement).toHaveTextContent('600,63 ₽');
    expect(screen.getByText('Чистая прибыль').parentElement).toHaveTextContent('122 311,30 ₽');
    render(<AccountingDocumentsPanel {...props} accountingDocProject={project.name} />);
    expect(screen.getByText('Факт расходов').parentElement).toHaveTextContent('600,63 ₽');
    expect(screen.getByText('Прибыль').parentElement).toHaveTextContent('122 311,30 ₽');
  }
});

test.each([
  ['директор', true, true, true],
  ['зам_директора', true, true, true],
  ['бухгалтер', true, true, true],
  ['прораб', false, true, false],
  ['заказчик', false, false, false],
  ['директор', true, false, false],
])('direct project entry loads invoice balances only for finance with invoice access (%s, %s, %s)',
  async (role, isFinanceRole, canSeeSupplierInvoices, allowed) => {
    const invoice = {id: 5, companyId: 2, projectId: 11, effectiveAmount: 220.75, paidAmount: 150};
    const setSupplierInvoices = jest.fn();
    global.fetch = jest.fn(async url => ({ok: true, headers: snapshotHeaders,
      json: async () => url === '/api/supplier-invoices' ? [invoice] : []}));
    const {result} = renderHook(() => useJournalHarness({...company(2), selectedCompany: {companyId: 2, role}}, {
      user: {id: 1, role, projectId: 11, companyId: 2}, activePage: 'projects', setSupplierInvoices,
      customerProjects: [{id: 11, companyId: 2, name: 'Школа'}],
      roleFlagsForUser: () => ({role, isFinanceRole, canSeeSupplierInvoices, canSeeProjectDocs: true}),
    }));
    await act(async () => { await result.current.refreshData('projects'); });
    const calls = global.fetch.mock.calls.filter(([url]) => url === '/api/supplier-invoices');
    expect(calls).toHaveLength(allowed ? 1 : 0);
    if (allowed) expect(setSupplierInvoices).toHaveBeenLastCalledWith([invoice]);
  });

test.each([
  ['прораб', true], ['главный_инженер', true], ['сметчик', false], ['мастер', false],
])('project entry loads permitted delivery and waybill data without a supply page visit (%s)', async (role, allowed) => {
  const setSupplyDeliveries = jest.fn(), setInvoices = jest.fn();
  const rows = [{id: 14, companyId: 2, project: 'Школа'}];
  global.fetch = jest.fn(async url => ({ok: true, headers: snapshotHeaders,
    json: async () => ['/api/supply-deliveries', '/api/warehouse-invoices'].includes(url) ? rows : []}));
  const {result} = renderHook(() => useJournalHarness({...company(2), selectedCompany: {companyId: 2, role}}, {
    user: {id: 2, role}, activePage: 'projects', setSupplyDeliveries, setInvoices,
    roleFlagsForUser: () => ({role, isFinanceRole: false, isWarehouseRole: allowed, canViewSupply: allowed, canSeeProjectDocs: true}),
  }));
  await act(async () => { await result.current.refreshData('projects'); });
  const paths = global.fetch.mock.calls.map(([url]) => url);
  expect(paths.includes('/api/supply-deliveries')).toBe(allowed);
  expect(paths.includes('/api/warehouse-invoices')).toBe(allowed);
  expect(paths.includes('/api/warehouse-movements')).toBe(allowed);
  expect(paths).not.toContain('/api/supplier-invoices');
  expect(paths).not.toContain('/api/project-payments');
  if (allowed) {
    expect(setSupplyDeliveries).toHaveBeenLastCalledWith(rows);
    expect(setInvoices).toHaveBeenLastCalledWith(rows);
  }
});

function renderReviewLoader(role = 'бухгалтер') {
  const effects = {setOwnExpenses: setter(), setManualExpenses: setter(), setProjectPayments: setter(), setStaff: setter()};
  const common = {
    ...effects, setAccountablePayments: setter(), activePage: 'accounting', API: '/api', initialDataLoaded: false,
    canAccessRole: () => false, mobileApiRequestsRef: {current: new Map()},
    mobileLoadedScopesRef: {current: new Set()}, mobileScopeForPage: page => 'mobile:' + page,
    user: {id: 71, role}, roleFlagsForUser: () => ({role, isFinanceRole: role === 'бухгалтер'}),
  };
  const hook = renderHook(({id}) => useAppDataLoaders({...common, companyContext: {
    ...company(id), selectedCompany: {companyId: id, role},
  }}), {initialProps: {id: 2}});
  return {...effects, ...hook};
}

const paidRow = {id: 9, companyId: 2, amount: 900.25, status: 'Возмещено'};
const currentLedger = {
  '/api/staff': [],
  '/api/own-expenses': [paidRow, {id: 7, companyId: 2, amount: 700.25, status: 'Отклонено'}],
  '/api/expenses': [{id: 2, companyId: 2, ownExpenseId: 9, amount: 900.25}],
  '/api/project-payments': [{id: 1, companyId: 2, ownExpenseId: 9, amount: -900.25}],
};

test('rejection removes the old project cost from the already open accounting summary', async () => {
  global.fetch = jest.fn(async url => ({ok: true, json: async () => currentLedger[url]}));
  const {result, setOwnExpenses, setManualExpenses, setProjectPayments} = renderReviewLoader();
  await act(async () => { await result.current.refreshData('reimbursements', {afterWrite: true}); });
  expect(setOwnExpenses).toHaveBeenLastCalledWith(currentLedger['/api/own-expenses']);
  expect(setManualExpenses).toHaveBeenLastCalledWith(currentLedger['/api/expenses']);
  expect(setProjectPayments).toHaveBeenLastCalledWith(currentLedger['/api/project-payments']);
});

test.each(['/api/own-expenses','/api/expenses','/api/project-payments'])(
  'a failed %s after reimbursement cannot replace the previous snapshot with empty totals', async failed => {
    global.fetch = jest.fn(async url => url === failed ? {ok: false, status: 503} : {ok: true, json: async () => currentLedger[url]});
    const {result, setOwnExpenses, setManualExpenses, setProjectPayments} = renderReviewLoader();
    await expect(result.current.refreshData('reimbursements', {afterWrite: true})).rejects.toThrow();
    for (const apply of [setOwnExpenses, setManualExpenses, setProjectPayments]) expect(apply).not.toHaveBeenCalled();
  },
);

test('switching companies discards a late reimbursement response, including payments and project costs', async () => {
  let finish;
  global.fetch = jest.fn(url => url === '/api/own-expenses' ? new Promise(resolve => {finish = resolve;})
    : Promise.resolve({ok: true, json: async () => currentLedger[url]}));
  const {result, rerender, setOwnExpenses, setManualExpenses, setProjectPayments} = renderReviewLoader();
  const refresh = result.current.refreshData('reimbursements', {afterWrite: true});
  rerender({id: 3});
  await act(async () => {
    finish({ok: true, json: async () => currentLedger['/api/own-expenses']});
    await refresh;
  });
  for (const apply of [setOwnExpenses, setManualExpenses, setProjectPayments]) expect(apply).not.toHaveBeenCalled();
});

test('a late cost read started before rejection cannot restore the removed expense', async () => {
  let finish;
  global.fetch = jest.fn().mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}))
    .mockImplementation(async url => ({ok: true, json: async () => currentLedger[url]}));
  const {result, setManualExpenses} = renderReviewLoader();
  const before = result.current.refreshData('manual-expenses');
  const review = result.current.refreshData('reimbursements', {afterWrite: true});
  await act(async () => {
    finish({ok: true, json: async () => [{ownExpenseId: 7, amount: 700.25}]});
    await Promise.all([before, review]);
  });
  expect(setManualExpenses).toHaveBeenLastCalledWith(currentLedger['/api/expenses']);
});

test.each(['прораб','бухгалтер'])('a new receipt updates the project cost only for finance roles (%s)', async role => {
  global.fetch = jest.fn(async url => ({ok: true, json: async () => currentLedger[url]}));
  const {result, setManualExpenses} = renderReviewLoader(role);
  await act(async () => { await result.current.refreshData('myexpenses', {afterWrite: true}); });
  if (role === 'бухгалтер') expect(setManualExpenses).toHaveBeenCalledWith(currentLedger['/api/expenses']);
  else expect(global.fetch.mock.calls.map(([url]) => url)).toEqual(['/api/own-expenses']);
});

test('a project page waiting for unrelated data cannot overwrite the post-decision snapshot', async () => {
  let finish;
  let early = true;
  global.fetch = jest.fn(url => url === '/api/accountable-payments' ?
    new Promise(resolve => {finish = resolve;}) : Promise.resolve({ok: true, json: async () => early ? [] : currentLedger[url]}));
  const {result, setOwnExpenses, setManualExpenses, setProjectPayments} = renderReviewLoader();
  const loading = result.current.refreshData('project-finance');
  await act(async () => { await Promise.resolve(); });
  early = false;
  await act(async () => {
    await result.current.refreshData('reimbursements', {afterWrite: true});
    finish({ok: true, json: async () => []});
    await loading;
  });
  expect(setOwnExpenses).toHaveBeenLastCalledWith(currentLedger['/api/own-expenses']);
  expect(setManualExpenses).toHaveBeenLastCalledWith(currentLedger['/api/expenses']);
  expect(setProjectPayments).toHaveBeenLastCalledWith(currentLedger['/api/project-payments']);
});

const newlyLinkedStaff = [{id: 17, userId: 1, companyId: 2}];
const newlySavedReceipt = [{id: 42, employeeId: 17, companyId: 2}];

test.each(['директор','зам_директора','бухгалтер'])('personal expense refresh reads the staff link for %s', async role => {
  const setStaff = setter(), setOwnExpenses = setter();
  let linked = false;
  global.fetch = jest.fn(async url => ({ok: true, json: async () =>
    linked ? url.endsWith('/staff') ? newlyLinkedStaff : url.endsWith('/own-expenses') ? newlySavedReceipt : [] : []}));
  const {result} = renderOwnExpenseLoader(setOwnExpenses, undefined, {role, setStaff});
  await act(async () => { await result.current.refreshData('myexpenses'); });
  expect(setStaff).toHaveBeenLastCalledWith([]);
  linked = true;
  await act(async () => { await result.current.refreshData('myexpenses', {afterWrite: true}); });
  expect(setStaff).toHaveBeenLastCalledWith(newlyLinkedStaff);
  expect(setOwnExpenses).toHaveBeenLastCalledWith(newlySavedReceipt);
  setStaff.mockClear();
  await act(async () => { await result.current.refreshData('myexpenses'); });
  expect(setStaff).toHaveBeenLastCalledWith(newlyLinkedStaff);
});

test.each([['прораб','company'], ['директор','all_companies']])('personal expense refresh does not load staff for %s in %s mode', async (role, mode) => {
  const setStaff = setter();
  global.fetch = jest.fn(async () => ({ok: true, json: async () => []}));
  const {result} = renderOwnExpenseLoader(setter(), undefined, {role, mode, setStaff});
  await act(async () => {
    await result.current.refreshData('myexpenses');
    await result.current.refreshData('myexpenses', {afterWrite: true});
  });
  expect(global.fetch.mock.calls.map(([url]) => url)).not.toContain('/api/staff');
  expect(setStaff).not.toHaveBeenCalled();
});

test('after linking and saving, a pending pre-save staff read cannot be reused', async () => {
  const setStaff = setter(), list = jest.fn();
  let finish;
  list.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValue({ok: true, json: async () => newlyLinkedStaff});
  global.fetch = jest.fn(url => url.endsWith('/staff') ? list() : Promise.resolve({ok: true, json: async () => []}));
  const {result} = renderOwnExpenseLoader(setter(), undefined, {setStaff});
  await act(async () => {
    const before = result.current.refreshData('myexpenses');
    const after = result.current.refreshData('myexpenses', {afterWrite: true});
    expect(finish).toEqual(expect.any(Function));
    finish({ok: true, json: async () => []});
    await Promise.all([before, after]);
  });
  expect(list).toHaveBeenCalledTimes(2);
  expect(setStaff).toHaveBeenLastCalledWith(newlyLinkedStaff);
});

test('a late personal staff refresh is discarded if the company changes', async () => {
  const setStaff = setter(), setOwnExpenses = setter();
  let finish;
  global.fetch = jest.fn(url => url.endsWith('/staff') ? new Promise(resolve => {finish = resolve;})
    : Promise.resolve({ok: true, json: async () => newlySavedReceipt}));
  const {result, rerender} = renderOwnExpenseLoader(setOwnExpenses, undefined, {setStaff});
  const after = result.current.refreshData('myexpenses', {afterWrite: true});
  expect(finish).toEqual(expect.any(Function));
  rerender({id: 3});
  await act(async () => {
    finish({ok: true, json: async () => newlyLinkedStaff});
    await after;
  });
  expect(setStaff).not.toHaveBeenCalled();
  expect(setOwnExpenses).not.toHaveBeenCalledWith(newlySavedReceipt);
});

test('a failed staff refresh after save preserves the old snapshot and allows retry', async () => {
  const setStaff = setter(), setOwnExpenses = setter(), loadedScopes = new Set();
  let fail = true;
  global.fetch = jest.fn(async url => fail && url.endsWith('/staff') ? {ok: false, status: 503}
    : {ok: true, json: async () => url.endsWith('/staff') ? newlyLinkedStaff : newlySavedReceipt});
  const {result} = renderOwnExpenseLoader(setOwnExpenses, {current: loadedScopes}, {setStaff});
  await expect(result.current.refreshData('myexpenses', {afterWrite: true})).rejects.toThrow();
  expect(setStaff).not.toHaveBeenCalled();
  expect(setOwnExpenses).not.toHaveBeenCalled();
  expect(loadedScopes.has('mobile:myexpenses')).toBe(false);
  fail = false;
  await act(async () => { await result.current.refreshData('myexpenses'); });
  expect(setStaff).toHaveBeenLastCalledWith(newlyLinkedStaff);
  expect(setOwnExpenses).toHaveBeenLastCalledWith(newlySavedReceipt);
});

test('a personnel page waiting for other data cannot overwrite the fresh staff link', async () => {
  const setStaff = setter();
  let finish, linked = false;
  global.fetch = jest.fn(url => url.endsWith('/users') ? new Promise(resolve => { finish = resolve; })
    : Promise.resolve({ok: true, json: async () => linked && url.endsWith('/staff') ? newlyLinkedStaff : []}));
  const {result} = renderOwnExpenseLoader(setter(), undefined, {setStaff});
  await act(async () => {
    const before = result.current.refreshData('personnel');
    // The staff GET has completed but the page still waits for the users list.
    await new Promise(resolve => setTimeout(resolve, 0));
    linked = true;
    await result.current.refreshData('myexpenses', {afterWrite: true});
    expect(setStaff).toHaveBeenLastCalledWith(newlyLinkedStaff);
    finish({ok: true, json: async () => []});
    await before;
  });
  expect(setStaff).toHaveBeenLastCalledWith(newlyLinkedStaff);
});

test('an ordinary failed staff refresh never clears the last known staff link', async () => {
  const setStaff = setter(), loadedScopes = new Set();
  let fail = false;
  global.fetch = jest.fn(async url => fail && url.endsWith('/staff') ? {ok: false, status: 503}
    : {ok: true, json: async () => url.endsWith('/staff') ? newlyLinkedStaff : []});
  const {result} = renderOwnExpenseLoader(setter(), {current: loadedScopes}, {setStaff});
  await act(async () => { await result.current.refreshData('myexpenses'); });
  expect(setStaff).toHaveBeenLastCalledWith(newlyLinkedStaff);
  fail = true;
  await act(async () => { await result.current.refreshData('myexpenses'); });
  expect(setStaff).toHaveBeenCalledTimes(1);
  expect(loadedScopes.has('mobile:myexpenses')).toBe(false);
});

test('CRM очищает очередь при смене компании и не применяет устаревшие ответы при возврате', async () => {
  const previous = global.fetch;
  const pending = [];
  const role = 'менеджер_crm';
  const setLeads = jest.fn();
  const options = {
    user:{id:3,role}, activePage:'crm', setLeads,
    mobileApiRequestsRef:{current:new Map()}, mobileLoadedScopesRef:{current:new Set()},
    roleFlagsForUser:() => ({role}),
  };
  global.fetch = jest.fn(url => {
    if (url !== '/api/crm/lead-summaries') throw new Error('Unexpected mock URL');
    return new Promise(resolve => pending.push(id => resolve({ok:true,json:async () => [{id}]})));
  });
  try {
    const {result,rerender} = renderHook(({id}) => {
      const member = {companyId:id,role};
      return useJournalHarness({...company(id),companies:[member],selectedCompany:member},options);
    }, {initialProps:{id:2}});
    const start = () => result.current.refreshData('crm');
    const first = start();
    setLeads.mockClear();
    rerender({id:3});
    expect(setLeads).toHaveBeenLastCalledWith([]);
    const second = start();
    rerender({id:2});
    const latest = start();
    expect(pending).toHaveLength(3);
    setLeads.mockClear();
    await act(async () => {
      pending[2](30);
      await latest;
      pending[1](20);
      pending[0](10);
      await Promise.all([first,second]);
    });
    expect(setLeads).toHaveBeenCalledTimes(1);
    expect(setLeads).toHaveBeenCalledWith([{id:30}]);
    rerender({id:3});
    expect(setLeads).toHaveBeenLastCalledWith([]);
  } finally {
    global.fetch = previous;
  }
});

test.each(['директор', 'зам_директора'])('cold CRM loads the existing client directory for %s', async role => {
  const client = {id: 42, companyId: 2, name: 'Тестовый заказчик'};
  const setClients = jest.fn(), setLeads = jest.fn();
  global.fetch = jest.fn(async url => ({
    ok: true, headers: snapshotHeaders,
    json: async () => url.endsWith('/clients') ? [client] : [],
  }));
  const {result} = renderHook(() => useJournalHarness(company(2), {
    activePage: 'crm', user: {id: 1, role}, setClients, setLeads,
    roleFlagsForUser: () => ({role, isLeadershipRole: true}),
  }));
  await act(async () => { await result.current.refreshData('crm'); });
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/clients'))).toHaveLength(1);
  expect(setClients).toHaveBeenLastCalledWith([client]);
  expect(setLeads).toHaveBeenLastCalledWith([]);
});

test('CRM manager does not load the hidden client directory', async () => {
  const role = 'менеджер_crm';
  global.fetch = jest.fn(async () => ({ok:true, headers:snapshotHeaders, json:async () => []}));
  const {result} = renderHook(() => useJournalHarness(company(2), {
    activePage:'crm', user:{id:3,role}, roleFlagsForUser:() => ({role}),
  }));
  await act(async () => { await result.current.refreshData('crm'); });
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/clients'))).toBe(false);
});

test('CRM directory ignores late A/B responses after returning to company A', async () => {
  const role = 'директор', setClients = jest.fn(), setLeads = jest.fn();
  const pending = [];
  const options = {
    user:{id:1,role}, activePage:'crm', setClients, setLeads,
    mobileApiRequestsRef:{current:new Map()}, mobileLoadedScopesRef:{current:new Set()},
    roleFlagsForUser:() => ({role,isLeadershipRole:true}),
  };
  global.fetch = jest.fn(url => url.endsWith('/clients')
    ? new Promise(resolve => pending.push(row => resolve({ok:true,json:async () => [row]})))
    : Promise.resolve({ok:true,headers:snapshotHeaders,json:async () => []}));
  const {result,rerender} = renderHook(({id}) => {
    const member = {companyId:id,role};
    return useJournalHarness({...company(id),companies:[member],selectedCompany:member},options);
  }, {initialProps:{id:2}});
  const first = result.current.refreshData('crm');
  rerender({id:3});
  expect(setClients).toHaveBeenLastCalledWith([]);
  const second = result.current.refreshData('crm');
  rerender({id:2});
  const latest = result.current.refreshData('crm');
  expect(pending).toHaveLength(3);
  setClients.mockClear();
  const newest = {id:30,companyId:2};
  await act(async () => {
    pending[2](newest);
    await latest;
    pending[1]({id:20,companyId:3});
    pending[0]({id:10,companyId:2});
    await Promise.all([first,second]);
  });
  expect(setClients).toHaveBeenCalledTimes(1);
  expect(setClients).toHaveBeenLastCalledWith([newest]);
});

test('CRM directory failure preserves a successful list and permits retry', async () => {
  const role = 'директор', setClients = jest.fn(), setLeads = jest.fn();
  let payload = [{id:1,companyId:2}];
  const scopes = {current:new Set()};
  global.fetch = jest.fn(async url => url.endsWith('/clients')
    ? {ok:payload!==null,status:503,json:async () => payload}
    : {ok:true,headers:snapshotHeaders,json:async () => []});
  const {result} = renderHook(() => useJournalHarness(company(2), {
    activePage:'crm', user:{id:1,role}, setClients, setLeads,
    mobileLoadedScopesRef:scopes,
    roleFlagsForUser:() => ({role,isLeadershipRole:true}),
  }));
  await act(async () => { await result.current.refreshData('crm'); });
  expect(setClients).toHaveBeenLastCalledWith(payload);
  setClients.mockClear();
  payload = null;
  await act(async () => { await result.current.refreshData('crm'); });
  expect(setClients).not.toHaveBeenCalled();
  expect(scopes.current.has('mobile:crm')).toBe(false);
  payload = [{id:2,companyId:2}];
  await act(async () => { await result.current.refreshData('crm'); });
  expect(setClients).toHaveBeenLastCalledWith(payload);
});


test.each(['кладовщик','снабженец'])('warehouse refresh reads existing authorized projects and retries failure for %s', async role => {
  const setProjects=jest.fn(), rows=[{id:11,companyId:2,name:'Объект'}];
  let fail=true;
  const loaded={current:new Set()}, requests={current:new Map()};
  global.fetch=jest.fn(async url=>url==='/api/projects' && fail ? {ok:false,status:503}
    : {ok:true,headers:snapshotHeaders,json:async()=>url==='/api/projects'?rows:[]});
  const context={...company(2),companies:[{companyId:2,role}]};
  const {result}=renderHook(()=>useJournalHarness(context,{user:{id:4,role},setProjects,
    mobileLoadedScopesRef:loaded,mobileApiRequestsRef:requests,roleFlagsForUser:()=>({role,isWarehouseRole:true})}));
  await act(async()=>{await result.current.refreshData('warehouse');});
  expect(setProjects).not.toHaveBeenCalled();
  expect(loaded.current.has('mobile:warehouse')).toBe(false);
  expect(result.current.warehouseProjectsStatus).toBe('error');
  fail=false;
  await act(async()=>{await result.current.refreshData('warehouse');});
  expect(setProjects).toHaveBeenLastCalledWith(rows);
  expect(result.current.warehouseProjectsStatus).toBe('ready');
  expect(fetch.mock.calls.filter(([url])=>url==='/api/projects')).toHaveLength(2);
});

test.each([true, false])('warehouse ignores stale responses after A to B to A (B failed: %s)', async failed=>{
  const setProjects=jest.fn(), pending=[];
  const loaded={current:new Set()}, requests={current:new Map()};
  global.fetch=jest.fn(url=>url==='/api/projects'?new Promise(resolve=>pending.push(resolve))
    : Promise.resolve({ok:true,headers:snapshotHeaders,json:async()=>[]}));
  const overrides={setProjects,mobileLoadedScopesRef:loaded,mobileApiRequestsRef:requests};
  const {result,rerender,unmount}=renderHook(({context})=>useJournalHarness(context,overrides),{initialProps:{context:company(2)}});
  let first,second,third;
  act(()=>{first=result.current.refreshData('warehouse');});
  expect(result.current.warehouseProjectsStatus).toBe('loading');
  rerender({context:company(3)});
  expect(result.current.warehouseProjectsStatus).toBe('idle');
  act(()=>{second=result.current.refreshData('warehouse');});
  rerender({context:company(2)});
  act(()=>{third=result.current.refreshData('warehouse');});
  expect(pending).toHaveLength(3);
  const response=rows=>({ok:true,json:async()=>rows});
  await act(async()=>{pending[2](response([{id:22,name:'Текущий'}]));await third;});
  await act(async()=>{pending[1](failed ? {ok:false,status:503} : response([{id:33,name:'B'}]));pending[0](response([{id:11,name:'Старый A'}]));await Promise.all([first,second]);});
  expect(setProjects.mock.calls).toEqual([[[{id:22,name:'Текущий'}]]]);
  expect(result.current.warehouseProjectsStatus).toBe('ready');
  rerender({context:{...company(2), loading:true}});
  expect(result.current.warehouseProjectsStatus).toBe('unavailable');
  unmount();
});

test('warehouse status does not promise directory refresh for a non-warehouse role', async () => {
  global.fetch = jest.fn(async () => ({ok:true, headers:snapshotHeaders, json:async () => []}));
  const role = 'бухгалтер';
  const context = {...company(2), companies:[{companyId:2, role}]};
  const {result} = renderHook(() => useJournalHarness(context, {
    user:{id:4, role}, roleFlagsForUser:() => ({role, isFinanceRole:true, isWarehouseRole:false}),
  }));
  expect(result.current.warehouseProjectsStatus).toBe('noRefresh');
  await act(async () => { await result.current.refreshData('warehouse'); });
  const paths = global.fetch.mock.calls.map(([url]) => url);
  expect(paths).toContain('/api/warehouse-invoices');
  expect(paths).not.toContain('/api/projects');
  expect(result.current.warehouseProjectsStatus).toBe('noRefresh');
});

test.each(['снабженец','кладовщик'])('assignment picker reads only the current membership for %s', async role => {
  const user = { id: 4, role };
  const own = { ...user, companyId: 2, name: 'Иван', active: true, assignedProjects: ['Корпус'] };
  const setUsers = jest.fn();
  const context = { ...company(2), companies: [{ companyId: 2, role }], selectedCompany: { companyId: 2, role } };
  const rows = [own, { ...own, id: 7 }, { ...own, companyId: 8 }, { ...own, role: 'директор' }, { ...own, active: false }];
  global.fetch = jest.fn(async url => ({ ok: true, json: async () => url === '/api/users' ? rows : [] }));
  const { result } = renderHook(() => useJournalHarness(context, {
    user, setUsers, roleFlagsForUser: () => ({ role, canSeeProjectDocs: true }),
  }));
  await act(async () => { await result.current.refreshData('assignments'); });
  expect(setUsers).toHaveBeenLastCalledWith([own]);
  expect(fetch.mock.calls.filter(([url]) => url === '/api/users')).toHaveLength(1);
  global.fetch = jest.fn(async () => ({ ok: false, status: 503 }));
  await act(async () => { await result.current.refreshData('assignments'); });
  expect(setUsers).toHaveBeenLastCalledWith([]);
});

test.each([
  ['all_companies', 'кладовщик'], ['company', 'стройконтроль'], ['company', 'технадзор'],
])('assignment picker does not fetch a directory for %s / %s', async (mode, role) => {
  const setUsers = jest.fn();
  const context = { ...company(2), mode, companies: [{ companyId: 2, role }], selectedCompany: { companyId: 2, role } };
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => [] }));
  const { result } = renderHook(() => useJournalHarness(context, {
    user: { id: 4, role }, setUsers, roleFlagsForUser: () => ({ role, canSeeProjectDocs: true }),
  }));
  await act(async () => { await result.current.refreshData('assignments'); });
  expect(fetch.mock.calls.some(([url]) => url === '/api/users')).toBe(false);
  expect(setUsers).toHaveBeenLastCalledWith([]);
});

test('a late assignment membership must not replace the recipients of the next company', async () => {
  const role = 'кладовщик';
  const setUsers = jest.fn();
  const own = { id: 4, companyId: 2, role, name: 'Иван' };
  const context = id => ({ ...company(id), companies: [{ companyId: id, role }] });
  let finish;
  global.fetch = jest.fn(url => url === '/api/users' ? new Promise(resolve => { finish = resolve; })
    : Promise.resolve({ ok: true, json: async () => [] }));
  const { result, rerender } = renderHook(({ id }) => useJournalHarness(context(id), {
    user: { id: 4, role }, setUsers, roleFlagsForUser: () => ({ role, canSeeProjectDocs: true }),
  }), { initialProps: { id: 2 } });
  const pending = result.current.refreshData('assignments');
  await waitFor(() => expect(finish).toBeDefined());
  rerender({ id: 5 });
  await act(async () => {
    finish({ ok: true, json: async () => [own] });
    await pending;
  });
  expect(setUsers).not.toHaveBeenCalledWith([own]);
});

test.each(['снабженец', 'кладовщик'])('assignment picker reloads after dashboard refresh for %s', async role => {
  const user = { id: 4, role };
  const own = { ...user, companyId: 2, name: 'Иван', active: true };
  const context = { ...company(2), companies: [{ companyId: 2, role }] };
  const setUsers = jest.fn();
  const mobileLoadedScopesRef = { current: new Set() };
  const reads = () => fetch.mock.calls.filter(([url]) => url === '/api/users').length;
  global.fetch = jest.fn(async url => ({ ok: true, headers: snapshotHeaders, json: async () => url === '/api/users' ? [own] : [] }));
  const { result, rerender } = renderHook(({ activePage }) => useJournalHarness(context, {
    user, setUsers, mobileLoadedScopesRef, activePage, initialDataLoaded: true,
    roleFlagsForUser: () => ({ role, canSeeProjectDocs: true }),
  }), { initialProps: { activePage: 'dashboard' } });
  await act(async () => { await result.current.refreshData('assignments'); });
  expect(setUsers).toHaveBeenLastCalledWith([own]);
  await act(async () => { await result.current.loadAll(); });
  expect(setUsers).toHaveBeenLastCalledWith([]);
  expect(reads()).toBe(1);
  rerender({ activePage: 'assignments' });
  await waitFor(() => expect(setUsers).toHaveBeenLastCalledWith([own]));
  expect(reads()).toBe(2);
});

test.each(['снабженец', 'кладовщик'])('a slow dashboard cannot clear a newer assignment picker for %s', async role => {
  const user = { id: 4, role };
  const own = { ...user, companyId: 2, name: 'Иван', active: true };
  const context = { ...company(2), companies: [{ companyId: 2, role }] };
  const setUsers = jest.fn();
  let finish;
  global.fetch = jest.fn(async url => ({ ok: true, headers: snapshotHeaders, json: async () => {
    if (url === '/api/supply-requests') return new Promise(resolve => { finish = resolve; });
    return url === '/api/users' ? [own] : [];
  } }));
  const { result } = renderHook(() => useJournalHarness(context, {
    user, setUsers, roleFlagsForUser: () => ({ role, isSupplyRole: true, canSeeProjectDocs: true }),
  }));
  let pending;
  await act(async () => { pending = result.current.loadMobileInitial(); });
  expect(finish).toBeDefined();
  await act(async () => { await result.current.refreshData('assignments'); });
  expect(setUsers).toHaveBeenLastCalledWith([own]);
  await act(async () => { finish([]); await pending; });
  expect(setUsers).toHaveBeenLastCalledWith([own]);
});

test('accounting refresh after an act write waits for the in-flight interim-acts read', async () => {
  const pending = [];
  global.fetch = jest.fn(url => new Promise(resolve => pending.push({url, resolve})));
  const setInterimActs = jest.fn();
  const {result} = renderHook(() => useJournalHarness(company(2), {
    activePage: 'accounting',
    setInterimActs,
    roleFlagsForUser: () => ({
      role: 'директор', isFinanceRole: true, isLeadershipRole: true,
      isInternalRole: true, canSeeProjectDocs: true,
    }),
  }));
  let first;
  act(() => { first = result.current.refreshData('accounting'); });
  expect(pending.some(item => String(item.url).includes('/interim-acts'))).toBe(true);
  const stale = pending.slice();
  const mutation = result.current.refreshData('accounting', {afterWrite: true});
  global.fetch = jest.fn(async url => ({
    ok: true, headers: snapshotHeaders,
    json: async () => String(url).includes('/interim-acts') ? [{id: 51, status: 'Подписан', remainingAmount: 200}] : [],
  }));
  await act(async () => {
    stale.forEach(({resolve}) => resolve({ok: true, headers: snapshotHeaders, json: async () => [{id: 1, status: 'Новый'}]}));
    await Promise.all([first, mutation]);
  });
  expect(global.fetch.mock.calls.some(([url]) => String(url).includes('/interim-acts'))).toBe(true);
  expect(setInterimActs).toHaveBeenLastCalledWith([{id: 51, status: 'Подписан', remainingAmount: 200}]);
});
