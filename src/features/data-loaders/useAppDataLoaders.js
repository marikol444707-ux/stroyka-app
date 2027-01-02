import { canReadMaterials, canReadQualityJournals, canReadWarehouseDirectory, canUseOwnExpenses, isFinanceUser } from '../../utils/accessUtils';
import { clearPrivateBrowserStorage } from '../app-shell/privateBrowserStorage';
import { usesStandaloneCabinet } from '../app-shell/standaloneCabinet';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import useCustomerRecordsLoader from '../customer-cabinet/useCustomerRecordsLoader';
import { createCompanyRequisitesForm } from '../settings/settingsInitialForms';
import { qualityJournalScopeKey, requireQualityJournalOwnership } from '../../utils/qualityJournalScope';
import { getQualityJournalRevision, qualityJournalMutationIssue, QUALITY_JOURNAL_MUTATED } from '../../utils/qualityJournalEvents';
import { ownedAliasesEnabled } from '../material-control/ownedAliases';
import { workMaterialAccountingEnabled } from '../work-material-accounting/materialSources';
import { timesheetMapFromRows } from '../../utils/appRuntimeUtils';

const ESTIMATES_SUMMARY_PATH = '/estimates?summary=true';
const ESTIMATES_FULL_PATH = '/estimates?summary=false';
const PEOPLE_DATA_ROLES = ['директор', 'зам_директора', 'бухгалтер', 'прораб', 'главный_инженер', 'сметчик', 'кладовщик', 'снабженец', 'стройконтроль'];
const USER_DIRECTORY_ROLES = ['директор', 'зам_директора', 'бухгалтер', 'прораб', 'главный_инженер', 'сметчик'];
const ACCOUNTING_DATA_ROLES = ['директор', 'зам_директора', 'бухгалтер', 'прораб', 'главный_инженер'];
const SYSTEM_ASSIGNMENT_ROLES = ['директор', 'зам_директора'];

const EXECUTOR_ROLES = ['мастер', 'субподрядчик', 'бригадир'];
const executorMayReadActs = (user) => ['бригадир','субподрядчик'].includes(user?.role) || Number(user?.staffId || user?.staff_id) > 0;
const canLoadPeopleDataForRole = (role) => PEOPLE_DATA_ROLES.includes(role);
const readsOwnAssignmentMembership = role => ['снабженец', 'кладовщик'].includes(role);
const canLoadUserDirectoryForRole = (role) => USER_DIRECTORY_ROLES.includes(role);
const canLoadAccountingDataForRole = (role) => ACCOUNTING_DATA_ROLES.includes(role);
const assignmentsPathForRole = (role) => SYSTEM_ASSIGNMENT_ROLES.includes(role) ? '/assignments?include_system=true' : '/assignments';
const RELATED_REFRESH_PAGES = {
  supply: ['accounting', 'warehouse', 'dashboard'],
  suppliers: ['accounting', 'warehouse', 'dashboard'],
  warehouse: ['supply', 'accounting', 'dashboard', 'projects'],
  materials: ['supply', 'accounting', 'dashboard', 'projects'],
  accounting: ['supply', 'dashboard'],
  myexpenses: ['accounting', 'dashboard', 'projects'],
  projects: ['assignments', 'estimates', 'accounting', 'dashboard', 'personnel', 'users'],
  site: ['assignments', 'estimates', 'accounting', 'dashboard'],
  works: ['assignments', 'estimates', 'accounting', 'dashboard'],
  documents: ['accounting', 'dashboard'],
  cable: ['warehouse', 'dashboard'],
  estimates: ['projects', 'supply', 'dashboard'],
  personnel: ['users', 'accounting', 'projects'],
  users: ['personnel', 'assignments', 'projects'],
  pricelists: ['estimates', 'projects'],
  'project-list': ['projects', 'estimates', 'assignments', 'dashboard'],
  'project-finance': ['accounting', 'projects', 'dashboard'],
  'project-measurements': ['projects', 'dashboard'],
  'project-prescriptions': ['projects', 'dashboard'],
  'project-documents': ['projects', 'documents', 'dashboard'],
  'project-letters': ['projects', 'documents', 'dashboard'],
  reimbursements: ['myexpenses', 'accounting', 'projects', 'dashboard'],
  'manual-expenses': ['accounting', 'projects', 'dashboard'],
  'accountable-payments': ['accounting', 'projects', 'dashboard'],
  'pricelist-directory': ['pricelists', 'estimates', 'projects'],
};

export const useAppDataLoaders = (ctx) => {
  const reloadCustomerRecords = useCustomerRecordsLoader(ctx);
  const {
    companyContext = {}, setQualityJournalLoadState, showNotifications,
    activePage, API, AUDIT_LOG_PAGE_LIMIT, buildPagedPath, canAccessRole, createMaterialNormsPageState,
    createMaterialsPageState, createWorkJournalPageState, estimatesTab, initialDataLoaded, MATERIAL_NORMS_PAGE_LIMIT, materialNormSearch,
    MATERIALS_PAGE_LIMIT, mergeRowsByIdValue, mobileApiRequestsRef, mobileLoadedScopesRef, mobileScopeForPage, normalizeEstimateList, roleFlagsForUser,
    ROLES, setAccountablePayments, setAiFindings, setAiTasks, setAllBrigadeItems, setAllBrigadePayments, setAuditLog,
    setBrigadeContracts, setCableJournal, setChecklists, setClients, setCompanyDocuments, setCompanyReqForm, setCompanyRequisites,
    setContracts, setEstimateReconciliations, setEstimatesList, setEstimatesPage, setExpenseReports, setHiddenActs, setHistory,
    setInitialDataLoaded, setInspectionOrders, setInterimActs, setInventory, setInviteCodes, setInvoices, setLeads,
    setManualExpenses, setMasterProfiles, setMaterialAliases, setMaterialInspections, setMaterialNormOverrides, setMaterialNorms, setMaterialNormsPage,
    setMaterialNormSuggestions, setMaterials, setMaterialsPage, setMaterialTransfers, setMeasurementRoomDrafts, setOwnExpenses, setPdConsents,
    setPiecework, setPrescriptionsList, setPricelists, setProjectDocuments, setProjectLetters, setProjectMeasurements, setProjectPayments,
    setProjects, setProjectStages, setRoomDoors, setRooms, setRoomWindows, setRoomWorks, setSalaryPayments,
    setStaff, setSupervisorActs, setSupplierCatalog, setSupplierInvoices, setSupplierOffers, setSuppliers, setSupplyClaims,
    setSupplyDeliveries, setSupplyHistory, setSupplyRequests, setTbJournal, setTimesheet,
    setToolHistory, setTools, setUnexpectedWorksList, setUser, setUsers, setWarehouseMain, setWarehouseMovements,
    setWarehouses, setWarrantyDefects, setWorkJournal, setWorkJournalPage, user, WORK_JOURNAL_PAGE_LIMIT,
  } = ctx;

  const memberRole = companyContext?.selectedCompany?.role || companyContext?.companies?.find(
    item => Number(item.companyId) === Number(companyContext.selectedCompanyId)
  )?.role;
  const customerCabinet = user?.role === 'заказчик' || memberRole === 'заказчик';
  const journalScope = qualityJournalScopeKey(companyContext, user);
  const currentJournalScope = useRef(journalScope);
  currentJournalScope.current = journalScope;
  // A → B → A must not reuse the first company's still-pending request.
  const crmGeneration = useRef(0);
  const warehouseProjectGeneration = useRef(0);
  const [warehouseProjectsStatus, setWarehouseProjectsStatus] = useState('idle');
  useLayoutEffect(() => {
    setWarehouseProjectsStatus('idle');
    return () => { warehouseProjectGeneration.current += 1; };
  }, [journalScope]);
  const wasManager = useRef(false);
  const manager = user?.role === 'менеджер_crm';
  useLayoutEffect(() => {
    if (manager || wasManager.current) setLeads?.([]);
    wasManager.current = manager;
    return () => { crmGeneration.current += 1; };
  }, [journalScope, manager, user?.id, setLeads]);

  // The client directory is shared by CRM and other screens; do not retain
  // its previous-company rows while the next selection is loading.
  useLayoutEffect(() => {
    setClients?.([]);
    // The setter belongs to app state; invalidate only on a scope change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [journalScope]);

  const journalRequests = useRef({ inspections: 0, cables: 0 });
  const journalStatuses = useRef({});
  const journalMounted = useRef(true);
  const refreshRequests = useRef(new Map());
  // Page loaders wait for unrelated requests too. Even a completed GET may
  // still be sitting in an older Promise.all when a reviewer makes a decision.
  const expenseRevision = useRef(0);
  const expenseSnapshot = () => {
    const revision = expenseRevision.current;
    return () => revision === expenseRevision.current && journalScope === currentJournalScope.current;
  };
  // A receipt may have just linked the actor to a staff card. Older page
  // reads (even ones awaiting unrelated data) must not replace that card.
  const staffRevision = useRef(0);
  const staffSnapshot = () => {
    const revision = staffRevision.current;
    return () => revision === staffRevision.current && journalScope === currentJournalScope.current;
  };
  const setJournalRows = (kind, rows) => (kind === 'inspections' ? setMaterialInspections : setCableJournal)?.(rows);
  const setJournalState = (kind, value) => setQualityJournalLoadState?.(previous => ({ ...previous, [kind]: value }));
  const loadQualityJournal = async (kind, enabled = true, preserveRows = false) => {
    const scopeKey = journalScope;
    if (scopeKey !== currentJournalScope.current) return null;
    const generation = ++journalRequests.current[kind];
    const base = { scopeKey, generation, revision: getQualityJournalRevision(), complete: false };
    // The customer cabinet uses the work journal and approved acts, not the two internal registers.
    if (customerCabinet) {
      journalStatuses.current[kind] = 'idle';
      setJournalRows(kind, []);
      setJournalState(kind, { ...base, status: 'idle', error: '' });
      return null;
    }
    if (!preserveRows) setJournalRows(kind, []);
    const mutationIssue = qualityJournalMutationIssue();
    if (mutationIssue) {
      journalStatuses.current[kind] = 'blocked';
      setJournalState(kind, { ...base, status: 'blocked', error: mutationIssue });
      return null;
    }
    journalStatuses.current[kind] = 'loading';
    setJournalState(kind, { ...base, status: enabled && scopeKey ? 'loading' : 'denied', error: '' });
    if (!enabled || !scopeKey) return { kind, ...base, status: 'denied', error: 'Выберите доступную компанию для загрузки журналов.', rows: [] };
    try {
      const path = kind === 'inspections' ? '/material-inspection' : '/cable-journal';
      const response = await fetch(API + path, { credentials: 'include', headers: {
        'X-Company-Id': String(companyContext.selectedCompanyId), 'X-Company-Mode': 'company',
      } });
      let data;
      try { data = await response.json(); } catch (_) { /* HTTP status still decides access denial. */ }
      if (!response.ok) throw Object.assign(new Error(typeof data?.detail === 'string' ? data.detail : 'Не удалось загрузить журнал.'), { status: response.status });
      if (response.headers?.get('X-Quality-Journal-Snapshot') !== 'owned-v1') {
        throw new Error('Требуется миграция журналов: сервер не подтвердил полноту доступной выборки. Печать заблокирована.');
      }
      const nameField = kind === 'inspections' ? 'materialName' : 'cableBrand';
      const quantityField = kind === 'inspections' ? 'quantity' : 'lengthReceived';
      if (!Array.isArray(data) || data.length > 5000 || data.some(row => !row || !Number.isSafeInteger(row.id) || row.id <= 0
          || typeof row.projectName !== 'string' || typeof row[nameField] !== 'string'
          || !['number', 'string'].includes(typeof row[quantityField]) || String(row[quantityField]).trim() === ''
          || !Number.isFinite(Number(row[quantityField])) || Number(row[quantityField]) < 0)) {
        throw new Error('Неизвестный или неполный ответ журнала. Печать заблокирована.');
      }
      requireQualityJournalOwnership(data, companyContext.selectedCompanyId);
      // owned-v1 proves the full authorized subset, not access to every company row.
      // Backend returns 409 (>5000), not a silently truncated page.
      return { kind, ...base, rows: data, status: 'ready', complete: true, error: '' };
    } catch (error) {
      return { kind, ...base, rows: [], status: [401, 403].includes(error.status) ? 'denied' : 'error', error: error.message || 'Ошибка загрузки журнала.' };
    }
  };
  const applyQualityJournal = snapshot => {
    if (!snapshot || !journalMounted.current || snapshot.scopeKey !== currentJournalScope.current
        || qualityJournalMutationIssue()
        || snapshot.revision !== getQualityJournalRevision()
        || snapshot.generation !== journalRequests.current[snapshot.kind]) return;
    const { kind, rows, ...state } = snapshot;
    journalStatuses.current[kind] = state.status;
    if (state.status !== 'ready') {
      ['full', 'mobile:init', 'mobile:projects', 'mobile:warehouse'].forEach(scope => mobileLoadedScopesRef.current.delete(scope));
    }
    setJournalRows(kind, rows); setJournalState(kind, state);
  };
  const reloadQualityJournals = async ({ preserveRows = false } = {}) => {
    const flags = roleFlagsForUser(user);
    const enabled = canReadQualityJournals(flags.role || user?.role);
    const cableEnabled = enabled;
    const results = await Promise.all([
      loadQualityJournal('inspections', enabled, preserveRows),
      loadQualityJournal('cables', cableEnabled, preserveRows),
    ]);
    results.forEach(applyQualityJournal);
  };
  useEffect(() => {
    const requests = journalRequests.current;
    journalMounted.current = true;
    if (typeof setTbJournal === 'function') setTbJournal([]);
    mobileLoadedScopesRef.current.clear();
    reloadQualityJournals();
    const onMutation = () => {
      if (!journalMounted.current || journalScope !== currentJournalScope.current) return;
      requests.inspections += 1; requests.cables += 1;
      ['full', 'mobile:init', 'mobile:projects', 'mobile:warehouse'].forEach(scope => mobileLoadedScopesRef.current.delete(scope));
      // Keep rows for the editor's synchronous onSuccess map; they are not
      // exportable until the post-write GET confirms this new revision.
      reloadQualityJournals({ preserveRows: true });
    };
    window.addEventListener(QUALITY_JOURNAL_MUTATED, onMutation);
    return () => {
      window.removeEventListener(QUALITY_JOURNAL_MUTATED, onMutation);
      journalMounted.current = false;
      requests.inspections += 1; requests.cables += 1;
    };
    // Scope includes user, company and membership role; old completions are ignored.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [journalScope, customerCabinet]);

  const roleFlags = () => roleFlagsForUser(user);
  const canLoadEstimatesForUser = (targetUser = user) => {
    const flags = roleFlagsForUser(targetUser);
    return flags.canSeeProjectDocs || canAccessRole(targetUser, 'estimates', ROLES);
  };
  const markEstimatesLoading = (enabled) => {
    setEstimatesPage(prev => ({...prev, loading:enabled, error:enabled ? '' : prev.error}));
  };
  const applyLoadedEstimates = (payload, expectLoad = true) => {
    if (Array.isArray(payload)) {
      setEstimatesList(normalizeEstimateList(payload));
      setEstimatesPage({loading:false, error:''});
      return;
    }
    if (expectLoad) {
      setEstimatesPage({
        loading:false,
        error:'Не удалось загрузить сметы. Проверьте соединение или повторите загрузку.',
      });
    }
  };
  const handleApiUnauthorized = () => {
    try {
      clearPrivateBrowserStorage();
      localStorage.removeItem('authToken');
      localStorage.removeItem('user');
    } catch (e) {}
    mobileLoadedScopesRef.current.clear();
    mobileApiRequestsRef.current.clear();
    setInitialDataLoaded(false);
    setUser(null);
  };

  const getApi = (path, fallback = [], requestKey = path) => {
    if (mobileApiRequestsRef.current.has(requestKey)) return mobileApiRequestsRef.current.get(requestKey);
    const request = fetch(API + path)
      .then(r => {
        if (r.ok) return r.json();
        if (r.status === 401) handleApiUnauthorized();
        return fallback;
      })
      .catch(() => fallback)
      .finally(() => mobileApiRequestsRef.current.delete(requestKey));
    mobileApiRequestsRef.current.set(requestKey, request);
    return request;
  };
  // A different employee can change the next action while this tab stays open.
  // Refresh the bell independently of the page's one-time bootstrap cache.
  const bellCompany = companyContext.selectedCompany;
  const bellId = Number(companyContext.selectedCompanyId);
  const canRefreshBell = Boolean(showNotifications && user?.id && !user.supportDataSession
    && !companyContext.loading && companyContext.mode === 'company'
    && bellId > 0 && Number(bellCompany?.companyId) === bellId && !bellCompany.readOnly
    && bellCompany.active !== false && bellCompany.companyActive !== false && bellCompany.role === user.role);
  useEffect(() => {
    if (!canRefreshBell) return undefined;
    const {role, isSupplyRole, canViewSupply, canSeeSupplierInvoices, canSeeProjectDocs} = roleFlagsForUser(user);
    const controller = new AbortController();
    const {signal} = controller;
    const refresh = async (path, setter) => {
      try {
        const response = await fetch(API + path, {signal, credentials:'include', cache:'no-store',
          headers:{'X-Company-Mode':'company','X-Company-Id':String(bellId)}});
        if (!response.ok) return;
        const rows = await response.json();
        if (!signal.aborted && Array.isArray(rows)) setter(rows);
      } catch {
        // A failed background read must not erase the user's current list.
      }
    };
    if (canSeeProjectDocs) {
      refresh(assignmentsPathForRole(role), setAiTasks);
      refresh('/prescriptions', setPrescriptionsList);
    }
    if (isSupplyRole || canViewSupply) {
      if (['директор','зам_директора','снабженец','прораб',...EXECUTOR_ROLES].includes(role))
        refresh('/supply-requests', setSupplyRequests);
      if (['директор','зам_директора','снабженец'].includes(role)) refresh('/supplier-offers', setSupplierOffers);
      if (isSupplyRole && ['директор','зам_директора','снабженец','кладовщик','прораб'].includes(role))
        refresh('/supply-claims', setSupplyClaims);
      if (['кладовщик','прораб'].includes(role)) refresh('/supply-deliveries', setSupplyDeliveries);
    }
    if (role === 'бухгалтер' && canSeeSupplierInvoices) refresh('/supplier-invoices', setSupplierInvoices);
    return () => controller.abort();
    // Setters are stable. Avoid starting new GETs on every list update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [API, canRefreshBell, bellId, user?.id, user?.role]);

  const interimActsAllowed = (companyContext?.selectedCompany?.role || user?.role) !== 'главный_инженер';
  const payrollAllowed = (companyContext?.selectedCompany?.role || user?.role) !== 'зам_директора';
  // Every financial view needs the same receipts even when opened first on mobile.
  const applyFullStock = rows => {
    setMaterials(rows);
    setMaterialsPage({ ...createMaterialsPageState({ rows }), hasMore: false });
  };
  const loadCostSources = async (enabled, page) => {
    if (!enabled) return;
    const canLoadMaterials = canReadMaterials(roleFlags().role);
    // Costs include priced project stock without a receipt. The warehouse
    // search page is only a slice and must never replace the financial snapshot.
    const expensesCurrent = expenseSnapshot();
    const reads = [
      ...(canLoadMaterials ? [['/materials', applyFullStock]] : []),
      ['/supply-deliveries',setSupplyDeliveries], ['/supply-history',setSupplyHistory],
      ['/warehouse-movements',setWarehouseMovements],
      ...(page === 'accounting' ? [] : [
        ['/warehouse-invoices',setInvoices], ['/accountable-payments',setAccountablePayments],
      ]),
      ...(page === 'dashboard' ? [['/expenses',setManualExpenses]] : []),
      ...(page === 'projects' ? [['/project-payments',setProjectPayments]] : []),
      // A direct visit to Projects must not depend on first opening Accounting.
      ...(page === 'projects' && roleFlags().canSeeSupplierInvoices
        ? [['/supplier-invoices', setSupplierInvoices]] : []),
      ...(page === 'accounting' ? [
        ['/brigade-contract-items-all',setAllBrigadeItems],
        [pagedPath('/work-journal',{limit:WORK_JOURNAL_PAGE_LIMIT}),rows=>{
          setWorkJournal(rows);
          resetWorkJournalPage(rows);
        }],
      ] : []),
    ];
    await Promise.all(reads.map(async ([path,apply])=>{
      const rows=await getApi(path);
      if ((path === '/expenses' || path === '/project-payments') && !expensesCurrent()) return;
      apply(Array.isArray(rows) ? rows : []);
    }));
  };
  const canRefreshPersonalStaff = (role) => companyContext.mode === 'company'
    && canLoadPeopleDataForRole(role)
    && isFinanceUser({role: companyContext.selectedCompany?.role || role});
  const ownExpensesRequest = (role, enabled = true, fallback = []) => {
    const membershipRole = companyContext?.selectedCompany?.role;
    const actorRole = membershipRole || role || user?.role || '';
    return enabled && canUseOwnExpenses(actorRole) ? getApi('/own-expenses', fallback) : Promise.resolve([]);
  };
  const apiAuthHeaders = (headers={}) => {
    return headers;
  };

  const pagedPath = (path, params = {}) => buildPagedPath(path, params);

  const mergeRowsById = (current = [], incoming = []) => mergeRowsByIdValue(current, incoming);

  const applyCompanyRequisites = (payload) => {
    const requisites = payload && typeof payload === 'object' ? payload : {};
    setCompanyRequisites(requisites);
    if (typeof setCompanyReqForm === 'function') {
      const {id: _id, companyId: _companyId, ...editable} = requisites;
      setCompanyReqForm(createCompanyRequisitesForm(editable));
    }
  };

  const loadMaterialsPage = useCallback(async ({projectName = '', search = '', offset = 0} = {}) => {
    setMaterialsPage(prev => ({...prev, projectName, search, loading:true, error:''}));
    try {
      const data = await getApi(pagedPath('/materials', {
        project_name: projectName,
        search,
        limit: MATERIALS_PAGE_LIMIT,
        offset,
      }), []);
      const rows = Array.isArray(data) ? data : [];
      setMaterials(prev => mergeRowsById(prev, rows));
      setMaterialsPage({
        projectName,
        search,
        hasMore: rows.length === MATERIALS_PAGE_LIMIT,
        loading:false,
        error:'',
      });
      return rows;
    } catch (e) {
      setMaterialsPage(prev => ({...prev, loading:false, error:'Не удалось загрузить материалы'}));
      return [];
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadMaterialNormsPage = useCallback(async ({search = '', offset = 0} = {}) => {
    setMaterialNormsPage(prev => ({...prev, search, loading:true, error:''}));
    try {
      const data = await getApi(pagedPath('/material-norms', {
        search,
        limit: MATERIAL_NORMS_PAGE_LIMIT,
        offset,
      }), []);
      const rows = Array.isArray(data) ? data : [];
      setMaterialNorms(prev => mergeRowsById(prev, rows));
      setMaterialNormsPage({
        search,
        hasMore: rows.length === MATERIAL_NORMS_PAGE_LIMIT,
        loading:false,
        error:'',
      });
      return rows;
    } catch (e) {
      setMaterialNormsPage(prev => ({...prev, loading:false, error:'Не удалось загрузить нормы'}));
      return [];
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const workJournalPageState = (params = {}) => createWorkJournalPageState(params, WORK_JOURNAL_PAGE_LIMIT);

  const loadWorkJournalPage = useCallback(async ({projectId = '', projectName = '', search = '', dateFrom = '', dateTo = '', offset = 0} = {}) => {
    setWorkJournalPage(prev => ({...prev, projectId, projectName, search, dateFrom, dateTo, loading:true, error:''}));
    try {
      const data = await getApi(pagedPath('/work-journal', {
        project_id: projectId,
        project_name: projectId ? '' : projectName,
        search,
        date_from: dateFrom,
        date_to: dateTo,
        limit: WORK_JOURNAL_PAGE_LIMIT,
        offset,
      }), []);
      const rows = Array.isArray(data) ? data : [];
      setWorkJournal(prev => mergeRowsById(prev, rows));
      setWorkJournalPage(workJournalPageState({
        projectId,
        projectName,
        search,
        dateFrom,
        dateTo,
        rows,
        loading:false,
        error:'',
      }));
      return rows;
    } catch (e) {
      setWorkJournalPage(prev => ({...prev, loading:false, error:'Не удалось загрузить ЖПР'}));
      return [];
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const resetWorkJournalPage = (rows = []) => {
    setWorkJournalPage(workJournalPageState({
      rows,
      loading:false,
      error:'',
    }));
  };

  const resetMaterialNormsPage = (rows = []) => {
    setMaterialNormsPage(createMaterialNormsPageState({rows, loading:false, error:''}, MATERIAL_NORMS_PAGE_LIMIT));
  };

  const resetMaterialsPage = (rows = []) => {
    setMaterialsPage(createMaterialsPageState({rows, loading:false, error:''}, MATERIALS_PAGE_LIMIT));
  };

  useEffect(() => {
    if (!user || usesStandaloneCabinet(user) || activePage !== 'estimates' || estimatesTab !== 'norms') return undefined;
    const search = materialNormSearch.trim();
    const timer = setTimeout(() => {
      loadMaterialNormsPage({search, offset: 0});
    }, search ? 300 : 0);
    return () => clearTimeout(timer);
  }, [user, activePage, estimatesTab, materialNormSearch, loadMaterialNormsPage]);

  const loadMobileScopeOnce = async (scope, loader) => {
    if (mobileLoadedScopesRef.current.has('full') || mobileLoadedScopesRef.current.has(scope)) return;
    mobileLoadedScopesRef.current.add(scope);
    try { await loader(); }
    catch(e) {
      console.error(`loadMobileScopeOnce failed: ${scope}`, e);
      mobileLoadedScopesRef.current.delete(scope);
    }
  };

  const loadMobileInitial = async () => {
    try {
      await loadMobileScopeOnce('mobile:init', async () => {
        const expensesCurrent = expenseSnapshot();
        const staffCurrent = staffSnapshot();
        const {role,isLeadershipRole,isFinanceRole,isSupplyRole,canViewSupply,isInternalRole,canSeeProjectDocs} = roleFlags();
        const supplyReader = isSupplyRole || canViewSupply;
        const isWorkerRole = ['мастер','субподрядчик','бригадир'].includes(role);
        const canLoadEstimates = canLoadEstimatesForUser();
        const estimatesLoadPath = isWorkerRole ? ESTIMATES_FULL_PATH : ESTIMATES_SUMMARY_PATH;
        const shouldLoadPeopleAtBoot = canLoadPeopleDataForRole(role);
        // The dashboard never reads these memberships. Invalidate before awaiting
        // its data so a slow refresh cannot erase a newer Assignments response.
        const selfOnly = readsOwnAssignmentMembership(role);
        if (selfOnly) {
          mobileLoadedScopesRef.current.delete('mobile:assignments');
          setUsers([]);
        }
        const shouldLoadUsersAtBoot = canLoadUserDirectoryForRole(role) || isLeadershipRole;
        const shouldLoadAccountingAtBoot = canLoadAccountingDataForRole(role) || isFinanceRole;
        const shouldLoadBrigadeAtBoot = shouldLoadPeopleAtBoot || shouldLoadAccountingAtBoot || isWorkerRole;
        const [
          p,u,sr,ait,oe,pp,wm,wj,s,pw,ct,ia,mp,bc,abi,est,er,hwa,mij,cbj,sva,pdocs,pmeas,supplierCards,supplierItems,pres,supplierClaims
        ] = await Promise.all([
          role === 'поставщик' ? Promise.resolve([]) : getApi('/projects'),
          shouldLoadUsersAtBoot ? getApi('/users') : Promise.resolve([]),
          supplyReader ? getApi('/supply-requests') : Promise.resolve([]),
          canSeeProjectDocs ? getApi(assignmentsPathForRole(role)) : Promise.resolve([]),
          ownExpensesRequest(role),
          isFinanceRole ? getApi('/project-payments') : Promise.resolve([]),
          role === 'кладовщик' ? getApi('/warehouse-main') : Promise.resolve([]),
          role === 'поставщик' ? Promise.resolve([]) : getApi(pagedPath('/work-journal', {limit: WORK_JOURNAL_PAGE_LIMIT})),
          shouldLoadPeopleAtBoot ? getApi('/staff') : Promise.resolve([]),
          (shouldLoadPeopleAtBoot || isWorkerRole) && payrollAllowed ? getApi('/piecework') : Promise.resolve([]),
          shouldLoadAccountingAtBoot ? getApi('/contracts') : Promise.resolve([]),
          (shouldLoadAccountingAtBoot || (isWorkerRole && executorMayReadActs(user))) && payrollAllowed && interimActsAllowed ? getApi('/interim-acts') : Promise.resolve([]),
          shouldLoadPeopleAtBoot ? getApi('/master-profiles') : Promise.resolve([]),
          shouldLoadBrigadeAtBoot ? getApi('/brigade-contracts') : Promise.resolve([]),
          shouldLoadBrigadeAtBoot ? getApi('/brigade-contract-items-all') : Promise.resolve([]),
          canLoadEstimates ? getApi(estimatesLoadPath, null) : Promise.resolve(null),
          canLoadEstimates ? getApi('/estimate-reconciliations') : Promise.resolve([]),
          canSeeProjectDocs && role !== 'заказчик' ? getApi('/hidden-works-acts') : Promise.resolve([]),
          loadQualityJournal('inspections', canReadQualityJournals(role)),
          loadQualityJournal('cables', canReadQualityJournals(role)),
          canSeeProjectDocs ? getApi('/supervisor-acts') : Promise.resolve([]),
          role !== 'заказчик' && (isInternalRole || isFinanceRole) ? getApi('/project-documents') : Promise.resolve([]),
          canSeeProjectDocs ? getApi('/project-measurements') : Promise.resolve([]),
          role === 'поставщик' ? getApi('/suppliers') : Promise.resolve([]),
          role === 'поставщик' ? getApi('/supplier-catalog') : Promise.resolve([]),
          canSeeProjectDocs ? getApi('/prescriptions') : Promise.resolve([]),
          role === 'поставщик' ? getApi('/supply-claims') : null,
          loadCostSources(isFinanceRole, 'dashboard'),
        ]);
        if (role === 'поставщик') {
          setSupplyClaims(Array.isArray(supplierClaims) ? supplierClaims : []);
          setSuppliers(Array.isArray(supplierCards) ? supplierCards : []);
          setSupplierCatalog(Array.isArray(supplierItems) ? supplierItems : []);
        }
        const safeWorkJournal = Array.isArray(wj) ? wj : [];
        setProjects(Array.isArray(p)?p:[]);
        if (!selfOnly && journalScope === currentJournalScope.current) setUsers(Array.isArray(u)?u:[]);
        setSupplyRequests(Array.isArray(sr)?sr:[]);
        setAiTasks(Array.isArray(ait)?ait:[]);
        if (expensesCurrent()) setOwnExpenses(Array.isArray(oe)?oe:[]);
        if (expensesCurrent() && role !== 'заказчик') setProjectPayments(Array.isArray(pp)?pp:[]);
        setWarehouseMain(Array.isArray(wm)?wm:[]);
        setWorkJournal(safeWorkJournal);
        resetWorkJournalPage(safeWorkJournal);
        if (staffCurrent()) setStaff(Array.isArray(s)?s:[]);
        setPiecework(Array.isArray(pw)?pw:[]);
        setContracts(Array.isArray(ct)?ct:[]);
        setInterimActs(Array.isArray(ia)?ia:[]);
        setMasterProfiles(Array.isArray(mp)?mp:[]);
        setBrigadeContracts(Array.isArray(bc)?bc:[]);
        setAllBrigadeItems(Array.isArray(abi)?abi:[]);
        applyLoadedEstimates(est, canLoadEstimates);
        setEstimateReconciliations(Array.isArray(er)?er:[]);
        if (role !== 'заказчик') setHiddenActs(Array.isArray(hwa)?hwa:[]);
        applyQualityJournal(mij);
        applyQualityJournal(cbj);
        setSupervisorActs(Array.isArray(sva)?sva:[]);
        if (role !== 'заказчик') setProjectDocuments(Array.isArray(pdocs)?pdocs:[]);
        setProjectMeasurements(Array.isArray(pmeas)?pmeas:[]);
        setPrescriptionsList(Array.isArray(pres)?pres:[]);
      });
    } finally {
      setInitialDataLoaded(true);
    }
  };

  const loadMobilePageData = async (page = activePage) => {
    if (!user) return;
    const expensesCurrent = expenseSnapshot();
    const staffCurrent = staffSnapshot();
    const {role,isLeadershipRole,isFinanceRole,isWarehouseRole,isSupplyRole,canViewSupply,canSeeSupplierInvoices,isInternalRole,canSeeProjectDocs} = roleFlags();
    const supplyReader = isSupplyRole || canViewSupply;
    const isWorkerRole = ['мастер','субподрядчик','бригадир'].includes(role);
    const canLoadPeopleData = canLoadPeopleDataForRole(role);
    const canLoadUserDirectory = canLoadUserDirectoryForRole(role) || isLeadershipRole;
    const canLoadAccountingData = canLoadAccountingDataForRole(role) || isFinanceRole;
    const canLoadBrigadeData = canLoadPeopleData || canLoadAccountingData || isWorkerRole;
    const canLoadBrigadePayments = isFinanceRole || isWorkerRole;
    const canLoadEstimates = canLoadEstimatesForUser();
    const estimatesLoadPath = (isWorkerRole || ['projects', 'site'].includes(page)) ? ESTIMATES_FULL_PATH : ESTIMATES_SUMMARY_PATH;
    if (page === 'project-list') {
      const rows = role === 'поставщик' ? [] : await getApi('/projects',null);
      if (Array.isArray(rows)) setProjects(rows);
      return;
    }
    if (page === 'project-finance') {
      const [payments, accountable, own, manual] = await Promise.all([
        isFinanceRole ? getApi('/project-payments') : Promise.resolve([]),
        isFinanceRole ? getApi('/accountable-payments') : Promise.resolve([]),
        ownExpensesRequest(role),
        isFinanceRole ? getApi('/expenses') : Promise.resolve([]),
      ]);
      if (expensesCurrent() && role !== 'заказчик') setProjectPayments(Array.isArray(payments) ? payments : []);
      setAccountablePayments(Array.isArray(accountable) ? accountable : []);
      if (expensesCurrent()) setOwnExpenses(Array.isArray(own) ? own : []);
      if (expensesCurrent()) setManualExpenses(Array.isArray(manual) ? manual : []);
      return;
    }
    if (page === 'project-measurements') {
      const rows = canSeeProjectDocs ? await getApi('/project-measurements') : [];
      if (Array.isArray(rows)) setProjectMeasurements(rows);
      return;
    }
    if (page === 'project-prescriptions') {
      const rows = canSeeProjectDocs ? await getApi('/prescriptions') : [];
      setPrescriptionsList(Array.isArray(rows) ? rows : []);
      return;
    }
    if (page === 'project-documents') {
      const rows = role !== 'заказчик' && (isInternalRole || isFinanceRole) ? await getApi('/project-documents') : [];
      if (role !== 'заказчик') setProjectDocuments(Array.isArray(rows) ? rows : []);
      return;
    }
    if (page === 'project-letters') {
      const rows = role !== 'заказчик' && (isInternalRole || isFinanceRole) ? await getApi('/project-letters') : [];
      if (role !== 'заказчик') setProjectLetters(Array.isArray(rows) ? rows : []);
      return;
    }
    if (page === 'manual-expenses') {
      const rows = isFinanceRole ? await getApi('/expenses') : [];
      if (expensesCurrent()) setManualExpenses(Array.isArray(rows) ? rows : []);
      return;
    }
    if (page === 'accountable-payments') {
      const rows = isFinanceRole ? await getApi('/accountable-payments') : [];
      setAccountablePayments(Array.isArray(rows) ? rows : []);
      return;
    }
    if (page === 'pricelist-directory') {
      const rows = ((isInternalRole && !isWorkerRole && role !== 'менеджер_crm') || role === 'технадзор') ? await getApi('/pricelists') : [];
      setPricelists(Array.isArray(rows) ? rows : []);
      return;
    }
    if (page === 'dashboard') return loadMobileScopeOnce('mobile:dashboard', async () => {
      const compareOffers = supplyReader && ['директор','зам_директора','снабженец'].includes(role);
      const reviewInvoices = role === 'бухгалтер' && canSeeSupplierInvoices;
      const reviewClaims = isSupplyRole && ['директор','зам_директора','снабженец','кладовщик','прораб'].includes(role);
      const [aif,ait,sh,sd,scat,offers,invoices,claims] = await Promise.all([
        canSeeProjectDocs && companyContext?.mode === 'company' ? getApi('/company/ai-feature', null)
          .then(feature => feature?.enabled === true ? getApi('/ai-findings') : []) : Promise.resolve([]),
        canSeeProjectDocs ? getApi(assignmentsPathForRole(role)) : Promise.resolve([]),
        (isSupplyRole || isWarehouseRole || isFinanceRole) ? getApi('/supply-history') : Promise.resolve([]),
        supplyReader ? getApi('/supply-deliveries') : Promise.resolve([]),
        role !== 'главный_инженер' && (isSupplyRole || isWarehouseRole || isFinanceRole || role === 'поставщик') ? getApi('/supplier-catalog') : Promise.resolve([]),
        compareOffers ? getApi('/supplier-offers') : null,
        reviewInvoices ? getApi('/supplier-invoices') : null,
        reviewClaims ? getApi('/supply-claims') : null,
      ]);
      if (reviewClaims) setSupplyClaims(Array.isArray(claims) ? claims : []);
      if (compareOffers) setSupplierOffers(Array.isArray(offers) ? offers : []);
      if (reviewInvoices) setSupplierInvoices(Array.isArray(invoices) ? invoices : []);
      setAiFindings(Array.isArray(aif)?aif:[]);
      setAiTasks(Array.isArray(ait)?ait:[]);
      setSupplyHistory(Array.isArray(sh)?sh:[]);
      setSupplyDeliveries(Array.isArray(sd)?sd:[]);
      setSupplierCatalog(Array.isArray(scat)?scat:[]);
    });
    if (page === 'assignments') return loadMobileScopeOnce('mobile:assignments', async () => {
      // These roles can create assignments. /users returns only their own membership.
      const selfOnly = readsOwnAssignmentMembership(role);
      const readOwn = selfOnly && journalScope && memberRole === role;
      const [p, ait, u] = await Promise.all([
        role === 'поставщик' ? Promise.resolve([]) : getApi('/projects'),
        canSeeProjectDocs ? getApi(assignmentsPathForRole(role)) : Promise.resolve([]),
        readOwn ? getApi('/users', null, 'assignment-self:' + journalScope)
          : canLoadUserDirectory ? getApi('/users') : Promise.resolve([]),
      ]);
      if (journalScope !== currentJournalScope.current) return;
      setProjects(Array.isArray(p)?p:[]);
      setAiTasks(Array.isArray(ait)?ait:[]);
      const directory = Array.isArray(u) ? u : [];
      if (readOwn && !Array.isArray(u)) mobileLoadedScopesRef.current.delete('mobile:assignments');
      setUsers(selfOnly ? directory.filter(row => readOwn && row?.active !== false && row?.role === role
        && Number(row.id) === Number(user.id) && Number(row.companyId) === Number(companyContext.selectedCompanyId)) : directory);
    });
    if (['projects','site','works','documents','cable'].includes(page)) return loadMobileScopeOnce('mobile:projects-docs', async () => {
      if (canSeeProjectDocs) markEstimatesLoading(true);
      const loadWorkMaterials = isWorkerRole && workMaterialAccountingEnabled();
      // Finance already reads both lists in loadCostSources. Site staff
      // need the same operational records without loading the finance lists.
      const loadReceipts = !isFinanceRole && isWarehouseRole && supplyReader && canSeeProjectDocs;
      const loadProjectStock = !isFinanceRole && (loadWorkMaterials || isWarehouseRole);
      const [p,wj,mt,ro,rw,rwin,rdoor,ps,pcl,pres,uw,est,er,bc,abi,hwa,mij,cbj,sva,inspO,warD,pdocs,plet,pmeas,mdrafts,s,u,ct,ia,pw,mp,m,mn,mno,h,tb,pdc,oe,me,deliveries,bills,movements,,priceRows] = await Promise.all([
        role === 'поставщик' ? Promise.resolve([]) : getApi('/projects'),
        role === 'поставщик' ? Promise.resolve([]) : getApi(pagedPath('/work-journal', {limit: WORK_JOURNAL_PAGE_LIMIT})),
        (isWarehouseRole || ['мастер','субподрядчик','бригадир'].includes(role)) ? getApi('/material-transfers') : Promise.resolve([]),
        canSeeProjectDocs ? getApi('/rooms') : Promise.resolve([]),
        canSeeProjectDocs ? getApi('/room-works') : Promise.resolve([]),
        canSeeProjectDocs ? getApi('/room-windows') : Promise.resolve([]),
        canSeeProjectDocs ? getApi('/room-doors') : Promise.resolve([]),
        role !== 'заказчик' && canSeeProjectDocs ? getApi('/project-stages') : Promise.resolve([]),
        canSeeProjectDocs ? getApi('/project-checklists') : Promise.resolve([]),
        canSeeProjectDocs ? getApi('/prescriptions') : Promise.resolve([]),
        role !== 'заказчик' && canSeeProjectDocs ? getApi('/unexpected-works') : Promise.resolve([]),
        canSeeProjectDocs ? getApi(estimatesLoadPath, null) : Promise.resolve(null),
        canSeeProjectDocs ? getApi('/estimate-reconciliations') : Promise.resolve([]),
        (canLoadPeopleData || isWorkerRole) ? getApi('/brigade-contracts') : Promise.resolve([]),
        (canLoadPeopleData || isWorkerRole) ? getApi('/brigade-contract-items-all') : Promise.resolve([]),
        canSeeProjectDocs && role !== 'заказчик' ? getApi('/hidden-works-acts') : Promise.resolve([]),
        loadQualityJournal('inspections', canReadQualityJournals(role)),
        loadQualityJournal('cables', canReadQualityJournals(role)),
        canSeeProjectDocs ? getApi('/supervisor-acts') : Promise.resolve([]),
        canSeeProjectDocs ? getApi('/inspection-orders') : Promise.resolve([]),
        role !== 'заказчик' && canSeeProjectDocs ? getApi('/warranty-defects') : Promise.resolve([]),
        role !== 'заказчик' && (isInternalRole || isFinanceRole) ? getApi('/project-documents') : Promise.resolve([]),
        role !== 'заказчик' && (isInternalRole || isFinanceRole) ? getApi('/project-letters') : Promise.resolve([]),
        canSeeProjectDocs ? getApi('/project-measurements') : Promise.resolve([]),
        canSeeProjectDocs ? getApi('/measurement-room-drafts') : Promise.resolve([]),
        canLoadPeopleData ? getApi('/staff') : Promise.resolve([]),
        canLoadUserDirectory ? getApi('/users') : Promise.resolve([]),
        canLoadAccountingData ? getApi('/contracts') : Promise.resolve([]),
        (canLoadAccountingData || (isWorkerRole && executorMayReadActs(user))) && payrollAllowed && interimActsAllowed ? getApi('/interim-acts') : Promise.resolve([]),
        (canLoadPeopleData || isWorkerRole) && payrollAllowed ? getApi('/piecework') : Promise.resolve([]),
        canLoadPeopleData ? getApi('/master-profiles') : Promise.resolve([]),
        loadProjectStock ? getApi(pagedPath('/materials', {limit: MATERIALS_PAGE_LIMIT})) : Promise.resolve([]),
        loadWorkMaterials ? getApi(pagedPath('/material-norms', {limit: MATERIAL_NORMS_PAGE_LIMIT})) : Promise.resolve([]),
        loadWorkMaterials ? getApi('/material-norms/overrides') : Promise.resolve([]),
        (isWorkerRole || isWarehouseRole) ? getApi('/warehouse-history') : Promise.resolve([]),
        isInternalRole ? getApi('/tb-journal') : Promise.resolve([]),
        (isLeadershipRole || isFinanceRole || isWorkerRole) ? getApi('/pd-consents') : Promise.resolve([]),
        ownExpensesRequest(role, isWorkerRole),
        isFinanceRole ? getApi('/expenses') : Promise.resolve([]),
        loadReceipts ? getApi('/supply-deliveries') : null,
        loadReceipts ? getApi('/warehouse-invoices') : null,
        (loadReceipts || ((isWarehouseRole || isFinanceRole) && canSeeProjectDocs)) ? getApi('/warehouse-movements') : Promise.resolve([]),
        loadCostSources(isFinanceRole, 'projects'),
        isInternalRole && !isWorkerRole && role !== 'менеджер_crm' ? getApi('/pricelists', null) : null,
      ]);
      if (Array.isArray(priceRows)) setPricelists(priceRows);
      if (loadReceipts) {
        setSupplyDeliveries(Array.isArray(deliveries) ? deliveries : []);
        setInvoices(Array.isArray(bills) ? bills : []);
      }
      if (Array.isArray(movements)) setWarehouseMovements(movements);
      setPdConsents(Array.isArray(pdc)?pdc:[]);
      if (isWorkerRole && expensesCurrent()) setOwnExpenses(Array.isArray(oe)?oe:[]);
      if (isFinanceRole && expensesCurrent()) setManualExpenses(Array.isArray(me)?me:[]);
      const safeWorkJournal = Array.isArray(wj) ? wj : [];
      setProjects(Array.isArray(p)?p:[]);
      setWorkJournal(safeWorkJournal);
      resetWorkJournalPage(safeWorkJournal);
      setMaterialTransfers(Array.isArray(mt)?mt:[]);
      setRooms(Array.isArray(ro)?ro:[]); setRoomWorks(Array.isArray(rw)?rw:[]);
      setRoomWindows(Array.isArray(rwin)?rwin:[]); setRoomDoors(Array.isArray(rdoor)?rdoor:[]);
      if (role !== 'заказчик') setProjectStages(Array.isArray(ps)?ps:[]);
      setChecklists(Array.isArray(pcl)?pcl:[]);
      setPrescriptionsList(Array.isArray(pres)?pres:[]);
      if (role !== 'заказчик') setUnexpectedWorksList(Array.isArray(uw)?uw:[]);
      applyLoadedEstimates(est, canSeeProjectDocs);
      if (canSeeProjectDocs && est === null) mobileLoadedScopesRef.current.delete('mobile:projects-docs');
      setEstimateReconciliations(Array.isArray(er)?er:[]); setBrigadeContracts(Array.isArray(bc)?bc:[]); setAllBrigadeItems(Array.isArray(abi)?abi:[]);
      if (role !== 'заказчик') setHiddenActs(Array.isArray(hwa)?hwa:[]); applyQualityJournal(mij);
      applyQualityJournal(cbj); setSupervisorActs(Array.isArray(sva)?sva:[]);
      setInspectionOrders(Array.isArray(inspO)?inspO:[]);
      if (role !== 'заказчик') {
        setWarrantyDefects(Array.isArray(warD)?warD:[]);
        setProjectDocuments(Array.isArray(pdocs)?pdocs:[]); setProjectLetters(Array.isArray(plet)?plet:[]);
      }
      setProjectMeasurements(Array.isArray(pmeas)?pmeas:[]); setMeasurementRoomDrafts(Array.isArray(mdrafts)?mdrafts:[]);
      if (staffCurrent()) setStaff(Array.isArray(s)?s:[]);
      setUsers(Array.isArray(u)?u:[]);
      setContracts(Array.isArray(ct)?ct:[]);
      setInterimActs(Array.isArray(ia)?ia:[]);
      setPiecework(Array.isArray(pw)?pw:[]);
      setMasterProfiles(Array.isArray(mp)?mp:[]);
      if (loadProjectStock) {
        setMaterials(Array.isArray(m)?m:[]); resetMaterialsPage(m);
      }
      if (loadWorkMaterials) {
        setMaterialNorms(Array.isArray(mn)?mn:[]); resetMaterialNormsPage(mn);
        setMaterialNormOverrides(Array.isArray(mno)?mno:[]);
      }
      if (isWorkerRole || isWarehouseRole) setHistory(Array.isArray(h)?h:[]);
      if (isInternalRole) {
        const normalized = (Array.isArray(tb) ? tb : []).map(item => ({
          ...item, project: item.projectName, type: item.instructionType,
        }));
        setTbJournal(normalized);
      }
    });
    if (page === 'estimates') return loadMobileScopeOnce('mobile:estimates', async () => {
      if (canLoadEstimates) markEstimatesLoading(true);
      const [projectRows,est,er,pl,mn,ma,mno,mns,bc,abi,abp] = await Promise.all([
        canLoadEstimates && role!=='поставщик' ? getApi('/projects',null) : Promise.resolve(null),
        canLoadEstimates ? getApi(estimatesLoadPath, null) : Promise.resolve(null),
        canLoadEstimates ? getApi('/estimate-reconciliations') : Promise.resolve([]),
        ((isInternalRole && !['мастер','субподрядчик','бригадир','менеджер_crm'].includes(role)) || role === 'технадзор') ? getApi('/pricelists') : Promise.resolve([]),
        canSeeProjectDocs ? getApi(pagedPath('/material-norms', {limit: MATERIAL_NORMS_PAGE_LIMIT})) : Promise.resolve([]),
        canSeeProjectDocs && !ownedAliasesEnabled() ? getApi('/material-aliases') : Promise.resolve([]),
        canSeeProjectDocs ? getApi('/material-norms/overrides') : Promise.resolve([]),
        canSeeProjectDocs ? getApi('/material-norm-suggestions') : Promise.resolve([]),
        canLoadBrigadeData ? getApi('/brigade-contracts') : Promise.resolve([]),
        canLoadBrigadeData ? getApi('/brigade-contract-items-all') : Promise.resolve([]),
        canLoadBrigadePayments && payrollAllowed ? getApi('/brigade-payments') : Promise.resolve([]),
      ]);
      if (Array.isArray(projectRows)) setProjects(projectRows);
      applyLoadedEstimates(est, canLoadEstimates);
      if (canLoadEstimates && (est === null || projectRows === null)) mobileLoadedScopesRef.current.delete('mobile:estimates');
      setEstimateReconciliations(Array.isArray(er)?er:[]); setPricelists(Array.isArray(pl)?pl:[]);
      setMaterialNorms(Array.isArray(mn)?mn:[]); resetMaterialNormsPage(mn);
      if (!ownedAliasesEnabled()) setMaterialAliases(Array.isArray(ma)?ma:[]);
      setMaterialNormOverrides(Array.isArray(mno)?mno:[]); setMaterialNormSuggestions(Array.isArray(mns)?mns:[]);
      setBrigadeContracts(Array.isArray(bc)?bc:[]); setAllBrigadeItems(Array.isArray(abi)?abi:[]);
      setAllBrigadePayments(Array.isArray(abp)?abp:[]);
    });
    if (['warehouse','materials'].includes(page)) return loadMobileScopeOnce('mobile:warehouse', async () => {
      if (isWarehouseRole) markEstimatesLoading(true);
      const projectGeneration = warehouseProjectGeneration.current;
      const loadWarehouseProjects = Boolean(isWarehouseRole && journalScope);
      // Keep directory retries independent of stock/receipt loading.
      if (loadWarehouseProjects) setWarehouseProjectsStatus('loading');
      const projectLoad = loadWarehouseProjects
        ? getApi('/projects', null, 'warehouse-projects:' + projectGeneration).then(projectRows => {
          if (projectGeneration !== warehouseProjectGeneration.current || journalScope !== currentJournalScope.current) return;
          if (Array.isArray(projectRows)) {
            setProjects(projectRows);
            setWarehouseProjectsStatus('ready');
          } else {
            mobileLoadedScopesRef.current.delete('mobile:warehouse');
            setWarehouseProjectsStatus('error');
          }
        })
        : Promise.resolve();
      const [m,winv,wm,wmov,h,wh,mt,mij,cbj,sr,sh,sd,tl,th,inv,sup,clientRows,warehouseEstimates] = await Promise.all([
        !canReadMaterials(role) ? Promise.resolve([]) : getApi(isFinanceRole ? '/materials' : pagedPath('/materials', {limit: MATERIALS_PAGE_LIMIT})),
        (isWarehouseRole || isFinanceRole) ? getApi('/warehouse-invoices') : Promise.resolve([]),
        (isWarehouseRole || isFinanceRole) ? getApi('/warehouse-main') : Promise.resolve([]),
        (isWarehouseRole || isFinanceRole) ? getApi('/warehouse-movements') : Promise.resolve([]),
	        (isWarehouseRole || isFinanceRole || ['мастер','субподрядчик','бригадир'].includes(role)) ? getApi('/warehouse-history', null) : Promise.resolve([]),
        canReadWarehouseDirectory(companyContext?.selectedCompany?.role || role) ? getApi('/warehouses') : Promise.resolve([]),
	        (isWarehouseRole || ['мастер','субподрядчик','бригадир'].includes(role)) ? getApi('/material-transfers') : Promise.resolve([]),
        loadQualityJournal('inspections', canReadQualityJournals(role)),
        loadQualityJournal('cables', canReadQualityJournals(role)),
        supplyReader ? getApi('/supply-requests') : Promise.resolve([]),
        (isSupplyRole || isWarehouseRole || isFinanceRole) ? getApi('/supply-history') : Promise.resolve([]),
        supplyReader ? getApi('/supply-deliveries') : Promise.resolve([]),
        isInternalRole ? getApi('/tools') : Promise.resolve([]),
        isInternalRole ? getApi('/tool-history') : Promise.resolve([]),
        (isWarehouseRole || isFinanceRole) ? getApi('/inventory') : Promise.resolve([]),
        (isWarehouseRole || isFinanceRole || isSupplyRole) ? getApi('/suppliers') : Promise.resolve([]),
        (isLeadershipRole || isFinanceRole) ? getApi('/clients') : Promise.resolve([]),
        isWarehouseRole ? getApi(ESTIMATES_FULL_PATH, null) : Promise.resolve(null),
      ]);
      if (isWarehouseRole) {
        applyLoadedEstimates(warehouseEstimates);
        if (!Array.isArray(h)) setEstimatesPage({loading:false, error:'Не удалось загрузить историю склада. Обновите страницу.'});
        if (!Array.isArray(warehouseEstimates) || !Array.isArray(h)) mobileLoadedScopesRef.current.delete('mobile:warehouse');
      }
      if (isFinanceRole) applyFullStock(Array.isArray(m) ? m : []);
      else { setMaterials(Array.isArray(m)?m:[]); resetMaterialsPage(m); }
      setInvoices(Array.isArray(winv)?winv:[]);
      setWarehouseMain(Array.isArray(wm)?wm:[]); setWarehouseMovements(Array.isArray(wmov)?wmov:[]);
      setHistory(Array.isArray(h)?h:[]); setWarehouses(Array.isArray(wh)?wh:[]);
      setMaterialTransfers(Array.isArray(mt)?mt:[]); applyQualityJournal(mij);
      applyQualityJournal(cbj);
      setSupplyRequests(Array.isArray(sr)?sr:[]);
      setSupplyHistory(Array.isArray(sh)?sh:[]);
      setSupplyDeliveries(Array.isArray(sd)?sd:[]);
      setTools(Array.isArray(tl)?tl:[]);
      setToolHistory(Array.isArray(th)?th:[]);
      setInventory(Array.isArray(inv)?inv:[]);
      if (typeof setSuppliers === 'function') setSuppliers(Array.isArray(sup)?sup:[]);
      if (typeof setClients === 'function') setClients(Array.isArray(clientRows)?clientRows:[]);
      await projectLoad;
    });
    if (['supply','suppliers'].includes(page)) return loadMobileScopeOnce('mobile:supply', async () => {
      const [sup,sr,so,sh,sd,sc,supI,scat,winv] = await Promise.all([
        (isSupplyRole || isWarehouseRole || isFinanceRole) ? getApi('/suppliers') : Promise.resolve([]),
        supplyReader ? getApi('/supply-requests') : Promise.resolve([]),
        supplyReader ? getApi('/supplier-offers') : Promise.resolve([]),
        (isSupplyRole || isWarehouseRole || isFinanceRole) ? getApi('/supply-history') : Promise.resolve([]),
        supplyReader ? getApi('/supply-deliveries') : Promise.resolve([]),
        isSupplyRole ? getApi('/supply-claims') : Promise.resolve([]),
        canSeeSupplierInvoices ? getApi('/supplier-invoices') : Promise.resolve([]),
        role !== 'главный_инженер' && (isSupplyRole || isWarehouseRole || isFinanceRole || role === 'поставщик') ? getApi('/supplier-catalog') : Promise.resolve([]),
        (isWarehouseRole || isFinanceRole) ? getApi('/warehouse-invoices') : Promise.resolve([]),
      ]);
      setSuppliers(Array.isArray(sup)?sup:[]); setSupplyRequests(Array.isArray(sr)?sr:[]);
      setSupplierOffers(Array.isArray(so)?so:[]); setSupplyHistory(Array.isArray(sh)?sh:[]);
      setSupplyDeliveries(Array.isArray(sd)?sd:[]); setSupplyClaims(Array.isArray(sc)?sc:[]);
      setSupplierInvoices(Array.isArray(supI)?supI:[]); setSupplierCatalog(Array.isArray(scat)?scat:[]);
      setInvoices(Array.isArray(winv)?winv:[]);
    });
    if (['personnel','users'].includes(page)) return loadMobileScopeOnce('mobile:people', async () => {
      const [s,pw,u,mp,ts,pdc,ic] = await Promise.all([
        canLoadPeopleData ? getApi('/staff') : Promise.resolve([]),
        (canLoadPeopleData || isWorkerRole) && payrollAllowed ? getApi('/piecework') : Promise.resolve([]),
        canLoadUserDirectory ? getApi('/users') : Promise.resolve([]),
        canLoadPeopleData ? getApi('/master-profiles') : Promise.resolve([]),
        canLoadPeopleData ? getApi('/timesheet') : Promise.resolve([]),
        (isLeadershipRole || isFinanceRole || isWorkerRole) ? getApi('/pd-consents') : Promise.resolve([]),
        isLeadershipRole ? getApi('/invite-codes') : Promise.resolve([]),
      ]);
      if (staffCurrent()) setStaff(Array.isArray(s)?s:[]);
      setPiecework(Array.isArray(pw)?pw:[]);
      setUsers(Array.isArray(u)?u:[]); setMasterProfiles(Array.isArray(mp)?mp:[]);
      if (Array.isArray(ts)) setTimesheet(timesheetMapFromRows(ts));
      setPdConsents(Array.isArray(pdc)?pdc:[]);
      setInviteCodes(Array.isArray(ic)?ic:[]);
    });
    if (page === 'accounting') return loadMobileScopeOnce('mobile:accounting', async () => {
      const [pp,acp,oe,me,ct,ia,expR,supI,winv,sup,cd,sp,s,pw,u,bc,ts] = await Promise.all([
        isFinanceRole ? getApi('/project-payments') : Promise.resolve([]),
        isFinanceRole ? getApi('/accountable-payments') : Promise.resolve([]),
        ownExpensesRequest(role),
        isFinanceRole ? getApi('/expenses') : Promise.resolve([]),
        canLoadAccountingData ? getApi('/contracts') : Promise.resolve([]),
        (canLoadAccountingData || (isWorkerRole && executorMayReadActs(user))) && payrollAllowed && interimActsAllowed ? getApi('/interim-acts') : Promise.resolve([]),
        isFinanceRole ? getApi('/expense-reports') : Promise.resolve([]),
        canSeeSupplierInvoices ? getApi('/supplier-invoices') : Promise.resolve([]),
        (isWarehouseRole || isFinanceRole) ? getApi('/warehouse-invoices') : Promise.resolve([]),
        (isSupplyRole || isWarehouseRole || isFinanceRole) ? getApi('/suppliers') : Promise.resolve([]),
        isFinanceRole ? getApi('/company-documents') : Promise.resolve([]),
        isFinanceRole && payrollAllowed ? getApi('/salary-payments') : Promise.resolve([]),
        canLoadPeopleData ? getApi('/staff') : Promise.resolve([]),
        (canLoadPeopleData || isWorkerRole) && payrollAllowed ? getApi('/piecework') : Promise.resolve([]),
        canLoadPeopleData ? getApi('/users') : Promise.resolve([]),
        canLoadBrigadeData ? getApi('/brigade-contracts') : Promise.resolve([]),
        canLoadPeopleData && payrollAllowed ? getApi('/timesheet') : Promise.resolve([]),
        loadCostSources(isFinanceRole, 'accounting'),
      ]);
      if (expensesCurrent() && role !== 'заказчик') setProjectPayments(Array.isArray(pp)?pp:[]);
      setAccountablePayments(Array.isArray(acp)?acp:[]);
      if (expensesCurrent()) setOwnExpenses(Array.isArray(oe)?oe:[]);
      if (expensesCurrent()) setManualExpenses(Array.isArray(me)?me:[]);
      setContracts(Array.isArray(ct)?ct:[]); setInterimActs(Array.isArray(ia)?ia:[]);
      setExpenseReports(Array.isArray(expR)?expR:[]); setSupplierInvoices(Array.isArray(supI)?supI:[]);
      setInvoices(Array.isArray(winv)?winv:[]); setSuppliers(Array.isArray(sup)?sup:[]);
      setCompanyDocuments(Array.isArray(cd)?cd:[]); setSalaryPayments(Array.isArray(sp)?sp:[]);
      if (staffCurrent()) setStaff(Array.isArray(s)?s:[]);
      setPiecework(Array.isArray(pw)?pw:[]); setUsers(Array.isArray(u)?u:[]);
      setBrigadeContracts(Array.isArray(bc)?bc:[]);
      if (Array.isArray(ts)) setTimesheet(timesheetMapFromRows(ts));
    });
    if (page === 'history') return loadMobileScopeOnce('mobile:history', async () => {
      const loadWorkMaterials = isWorkerRole && workMaterialAccountingEnabled();
      const [wj,h,mt,m] = await Promise.all([
        role === 'поставщик' ? Promise.resolve([]) : getApi(pagedPath('/work-journal', {limit: WORK_JOURNAL_PAGE_LIMIT})),
	        (isWarehouseRole || isFinanceRole || ['мастер','субподрядчик','бригадир'].includes(role)) ? getApi('/warehouse-history') : Promise.resolve([]),
	        (isWarehouseRole || ['мастер','субподрядчик','бригадир'].includes(role)) ? getApi('/material-transfers') : Promise.resolve([]),
        loadWorkMaterials ? getApi(pagedPath('/materials', {limit: MATERIALS_PAGE_LIMIT})) : Promise.resolve([]),
      ]);
      const safeWorkJournal = Array.isArray(wj) ? wj : [];
      setWorkJournal(safeWorkJournal);
      resetWorkJournalPage(safeWorkJournal);
      setHistory(Array.isArray(h)?h:[]);
      setMaterialTransfers(Array.isArray(mt)?mt:[]);
      if (loadWorkMaterials) { setMaterials(Array.isArray(m)?m:[]); resetMaterialsPage(m); }
    });
    if (page === 'myexpenses') return loadMobileScopeOnce('mobile:myexpenses', async () => {
      const loadStaffLink = canRefreshPersonalStaff(role);
      if (loadStaffLink) staffRevision.current += 1;
      const personalStaffCurrent = staffSnapshot();
      const [oe, accountable, staffRows] = await Promise.all([
        ownExpensesRequest(role),
        isFinanceRole ? getApi('/accountable-payments') : getApi('/accountable-payments/mine', []),
        loadStaffLink ? getApi('/staff', null) : null,
      ]);
      if (expensesCurrent()) setOwnExpenses(Array.isArray(oe)?oe:[]);
      if (journalScope === currentJournalScope.current) setAccountablePayments(Array.isArray(accountable) ? accountable : []);
      if (loadStaffLink && personalStaffCurrent()) {
        if (Array.isArray(staffRows)) setStaff(staffRows);
        else mobileLoadedScopesRef.current.delete('mobile:myexpenses');
      }
    });
    if (page === 'clients') return loadMobileScopeOnce('mobile:clients', async () => {
      const c = (isLeadershipRole || role === 'менеджер_crm') ? await getApi('/clients') : [];
      setClients(Array.isArray(c)?c:[]);
    });
    if (page === 'pricelists') return loadMobileScopeOnce('mobile:pricelists', async () => {
      const pl = ((isInternalRole && !['мастер','субподрядчик','бригадир','менеджер_crm'].includes(role)) || role === 'технадзор') ? await getApi('/pricelists') : [];
      setPricelists(Array.isArray(pl)?pl:[]);
    });
    if (page === 'crm') return loadMobileScopeOnce('mobile:crm', async () => {
      const generation = crmGeneration.current;
      // The CRM embeds the client directory for leadership. Load it even if
      // the separate Clients or Warehouse page has never been opened.
      const [leads, clientRows] = await Promise.all([
        (isLeadershipRole || role === 'менеджер_crm')
          ? getApi('/crm/lead-summaries', [], 'crm:' + generation) : [],
        isLeadershipRole ? getApi('/clients', null, 'crm-clients:' + generation) : null,
      ]);
      if (generation !== crmGeneration.current) return;
      setLeads(Array.isArray(leads) ? leads : []);
      if (isLeadershipRole) {
        if (Array.isArray(clientRows)) setClients(clientRows);
        // Keep a successful current-company list and permit retry on re-entry
        // rather than caching a failed request as an empty directory.
        else mobileLoadedScopesRef.current.delete('mobile:crm');
      }
    });
    if (page === 'analytics') return loadMobileScopeOnce('mobile:analytics', async () => {
      if (canLoadEstimates) markEstimatesLoading(true);
      const [pp,me,wj,est] = await Promise.all([
        isFinanceRole ? getApi('/project-payments') : Promise.resolve([]),
        isFinanceRole ? getApi('/expenses') : Promise.resolve([]),
        role === 'поставщик' ? Promise.resolve([]) : getApi(pagedPath('/work-journal', {limit: WORK_JOURNAL_PAGE_LIMIT})),
        canLoadEstimates ? getApi(estimatesLoadPath, null) : Promise.resolve(null),
      ]);
      if (expensesCurrent() && role !== 'заказчик') setProjectPayments(Array.isArray(pp)?pp:[]);
      if (expensesCurrent()) setManualExpenses(Array.isArray(me)?me:[]);
      const safeWorkJournal = Array.isArray(wj) ? wj : [];
      setWorkJournal(safeWorkJournal);
      resetWorkJournalPage(safeWorkJournal);
      applyLoadedEstimates(est, canLoadEstimates);
      if (canLoadEstimates && est === null) mobileLoadedScopesRef.current.delete('mobile:analytics');
    });
    if (page === 'settings') return loadMobileScopeOnce('mobile:settings', async () => {
      const [cr,cd] = await Promise.all([
        role === 'поставщик' ? Promise.resolve({}) : getApi('/company-requisites', {}),
        isFinanceRole ? getApi('/company-documents') : Promise.resolve([]),
      ]);
      applyCompanyRequisites(cr);
      setCompanyDocuments(Array.isArray(cd)?cd:[]);
    });
    if (page === 'activitylog') return loadMobileScopeOnce('mobile:activitylog', async () => {
      const aud = (isLeadershipRole || isFinanceRole) ? await getApi(pagedPath('/audit-log', {limit: AUDIT_LOG_PAGE_LIMIT})) : [];
      setAuditLog(Array.isArray(aud) ? aud : []);
    });
    if (page === 'companychat') return undefined;
  };

  useEffect(() => {
    if (!user || usesStandaloneCabinet(user)) return undefined;
    if (!initialDataLoaded) return undefined;
    const run = () => loadMobilePageData(activePage);
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(run, {timeout: 1200});
      return () => window.cancelIdleCallback?.(id);
    }
    const id = setTimeout(run, 250);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, activePage, initialDataLoaded, journalScope]);

  const refreshData = async (page = activePage, {afterWrite=false}={}) => {
    const decision = page === 'reimbursements';
    const expenseWrite = decision || (page === 'myexpenses' && afterWrite);
    const refreshStaffLink = page === 'myexpenses' && afterWrite && user && canRefreshPersonalStaff(roleFlags().role);
    const refreshKey = page === 'crm' ? 'crm:' + crmGeneration.current
      : ['warehouse','materials'].includes(page) ? `warehouse:${warehouseProjectGeneration.current}:${journalScope}`
      : `${journalScope}:${mobileScopeForPage(page) || page}`;
    // A rejection deletes the associated cost. A reimbursement also writes a
    // payment. Never join reads that started before the decision committed.
    if (page === 'project-measurements' && afterWrite) {
      const reads = [refreshRequests.current.get(refreshKey), mobileApiRequestsRef.current.get('/project-measurements')].filter(Boolean);
      if (reads.length) await Promise.allSettled(reads);
      if (journalScope !== currentJournalScope.current) return;
    }
    if (expenseWrite || (page === 'project-list' && afterWrite)) {
      const paths = expenseWrite ? ['/own-expenses', '/expenses', '/project-payments', ...(refreshStaffLink ? ['/staff'] : [])] : ['/projects'];
      const pendingReads = [refreshRequests.current.get(refreshKey),
        ...paths.map(path => mobileApiRequestsRef.current.get(path))].filter(Boolean);
      if (pendingReads.length) await Promise.allSettled(pendingReads);
      if (journalScope !== currentJournalScope.current) return;
    }
    if (page==='supply' && afterWrite) {
      const key = `${journalScope}:${mobileScopeForPage(page) || page}`;
      const reads=[refreshRequests.current.get(key),...['/supply-requests','/supplier-offers'].map(path=>mobileApiRequestsRef.current.get(path))].filter(Boolean);
      if (reads.length) await Promise.allSettled(reads);
    }
    // Act creation, signature and payment must not reuse a GET that started
    // before the write; otherwise closing totals stay at the previous snapshot.
    if (page === 'accounting' && afterWrite) {
      const pendingReads = [refreshRequests.current.get(refreshKey)];
      for (const [key, request] of mobileApiRequestsRef.current.entries()) {
        if (['/interim-acts', '/project-payments', '/accountable-payments'].includes(key)
            || String(key).startsWith('/work-journal')) {
          pendingReads.push(request);
        }
      }
      const reads = pendingReads.filter(Boolean);
      if (reads.length) await Promise.allSettled(reads);
      if (journalScope !== currentJournalScope.current) return;
    }
    const pending = refreshRequests.current.get(refreshKey);
    if (pending) return pending;
    const request = (async () => {
      if (user?.role === 'заказчик') await reloadCustomerRecords();
      mobileLoadedScopesRef.current.delete('full');
      [page, ...(RELATED_REFRESH_PAGES[page] || [])].forEach(relatedPage => {
        const scope = mobileScopeForPage(relatedPage);
        if (scope) mobileLoadedScopesRef.current.delete(scope);
      });
      if (page === 'dashboard') {
        mobileLoadedScopesRef.current.delete('mobile:init');
        await loadMobileInitial();
      }
      if (expenseWrite) {
        if (!user || journalScope !== currentJournalScope.current) return;
        const {role, isFinanceRole} = roleFlags();
        const finance = isFinanceRole && isFinanceUser(companyContext.selectedCompany || user);
        expenseRevision.current += 1;
        const expensesCurrent = expenseSnapshot();
        if (refreshStaffLink) staffRevision.current += 1;
        const staffCurrent = staffSnapshot();
        const [own, costs, payments, staffRows] = await Promise.all([
          ownExpensesRequest(role, true, null),
          finance ? getApi('/expenses', null) : [],
          finance ? getApi('/project-payments', null) : [],
          refreshStaffLink ? getApi('/staff', null) : [],
        ]);
        if (!expensesCurrent()) return;
        if (![own, costs, payments, staffRows].every(Array.isArray)) {
          throw new Error('Не удалось обновить список трат, расходы объекта или карточку сотрудника');
        }
        if (refreshStaffLink && staffCurrent()) setStaff(staffRows);
        setOwnExpenses(own);
        if (finance) setManualExpenses(costs);
        if (finance) setProjectPayments(payments);
        mobileLoadedScopesRef.current.add('mobile:myexpenses');
        return;
      }
      await loadMobilePageData(page);
    })().finally(() => refreshRequests.current.delete(refreshKey));
    refreshRequests.current.set(refreshKey, request);
    return request;
  };

  return {
    apiAuthHeaders,
    // Legacy leaf components still call this prop after a mutation. Keep the
    // name for compatibility, but refresh only the currently visible scope.
    loadAll: () => refreshData(activePage),
    loadMaterialNormsPage, loadMaterialsPage, loadMobileInitial, loadWorkJournalPage,
    refreshData, reloadQualityJournals,
    warehouseProjectsStatus: !journalScope ? 'unavailable'
      : roleFlagsForUser?.(user)?.isWarehouseRole ? warehouseProjectsStatus : 'noRefresh',
  };
};
