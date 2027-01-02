import { workflowNotifications } from '../notifications/workflowNotifications';
import {actSearchTarget} from '../accounting/accountingTabs';
import { useEffect } from 'react';
import { projectIsClosed } from '../estimates/estimateProjectScope';
import { positiveStoredId, uniqueStoredProjectForName } from '../estimates/projectEstimateOwnership';
import { canOpenManagerHome } from '../crm/managerHome';
import {
  canAccessRole,
  isFinanceUser,
  selectableActiveProjectsForUser,
  visibleEstimatesForUser,
  visibleProjectsForUser,
} from '../../utils/accessUtils';

export function useAppNavigationRuntime({
  ROLES,
  actions = {},
  data = {},
  state = {},
}) {
  const {
    clients,
    materials,
    projects,
    tools,
  } = data;
  const {
    globalSearch,
    masterProjectId,
    user,
  } = state;
  const {
    loadPricelistItems,
    setActivePage,
    setEditingItem,
    setEditingPlItem,
    setExpandedClient,
    setExpandedProject,
    setGlobalSearch,
    setInlineEditPl,
    setMasterProjectId,
    setPricelistItems,
    setSelectedInventory,
    setSelectedPricelist,
    setSelectedWarehouseProject,
    setSelectedWorks,
    setShowArchive,
    setShowForm,
    setShowInvites,
    setShowOffers,
    setShowPiecework,
    setShowRoomForm,
    setShowSearch,
    setSidebarVisible,
  } = actions;

  const canAccess = (page) => canAccessRole(user, page, ROLES);
  const managerHome = canOpenManagerHome(user, state.companyContext, canAccess);
  useEffect(() => {
    // Bootstrap may already have queued a notification or a direct link.
    if (managerHome) setActivePage(page => page === 'dashboard' ? 'crm' : page);
  }, [managerHome, setActivePage, user?.id, state.companyContext?.selectedCompanyId]);

  const isFinanceRole = () => isFinanceUser(user);
  const visibleProjects = (list) => visibleProjectsForUser(list, user);
  const visibleEstimatesForCurrentUser = (list) => visibleEstimatesForUser(list, user);
  const selectableActiveProjects = (list = projects) => selectableActiveProjectsForUser(list || [], user);
  const visibleActiveProjects = (list = projects) => selectableActiveProjects(list || []);

  useEffect(() => {
    if (!user || !['мастер', 'субподрядчик', 'бригадир'].includes(user.role)) return;
    const options = selectableActiveProjects(projects);
    const currentOk = masterProjectId && options.some(project => String(project.id) === String(masterProjectId));
    if (currentOk) return;
    if (masterProjectId && !currentOk) {
      setMasterProjectId('');
      setSelectedWorks({});
      setPricelistItems([]);
    }
    if (options.length === 1) {
      const project = options[0];
      setMasterProjectId(String(project.id));
      setSelectedWorks({});
      if (project.pricelistId) loadPricelistItems(project.pricelistId);
      else setPricelistItems([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.role, user?.assignedProjects, user?.assigned_projects, projects, masterProjectId]);

  const company = Number(state.companyContext?.selectedCompanyId || user?.companyId);
  // The header searches both lists. Select the list from the loaded, visible
  // project, independently of the document's own archive state.
  const opensArchivedProject = target => {
    if (target?.recordType !== 'project' && target?.recordType !== 'document') return false;
    if (state.companyContext?.mode !== 'company' || !company || positiveStoredId(target.companyId) !== company) return false;
    const id = positiveStoredId(target.recordType === 'project' ? target.projectId ?? target.id : target.projectId);
    if (!id) return false;
    const project = visibleProjects(projects || []).find(row =>
      positiveStoredId(row.id) === id && positiveStoredId(row.companyId ?? row.company_id) === company);
    return projectIsClosed(project);
  };

  const navigateTo = (page, target) => {
    if (!canAccess(page)) return;
    const actNotice = page === 'accounting' && target?.type === 'act' && String(target.id).startsWith('act:');
    const actHit = actNotice || (page === 'accounting' && target?.recordType === 'interim_act');
    if (actHit) {
      let hit = target;
      if (actNotice) {
        // The receipt ID includes the decision status. Recheck the live row
        // before changing tabs, without parsing the receipt as a record ID.
        if (target.recipientUserId !== user.id || positiveStoredId(target.companyId) !== company) return;
        const rows = (data.interimActs || []).filter(row => positiveStoredId(row.id) === positiveStoredId(target.actId));
        const current = workflowNotifications({...user, companyId:company}, [], [], rows)
          .find(event => event.id === target.id);
        if (!current) return;
        hit = {recordType:'interim_act', companyId:current.companyId, id:current.actId};
      }
      const focus = actSearchTarget(hit, user, state.companyContext);
      if (!focus) return;
      actions.setAccountingTab('acts');
      actions.setRecordFocus(focus);
    }
    // Searching for the object already being edited should only reveal its row.
    // The form and editingItem are shared by multiple pages.
    const editing = state.editingItem;
    const keepProjectEditor = page === 'projects' && state.activePage === page
      && state.showForm === true && target?.recordType === 'project'
      && editing?.id != null && String(editing.id) === String(target.projectId ?? target.id)
      && company > 0 && state.companyContext?.mode !== 'all_companies'
      && Number(editing.companyId ?? editing.company_id ?? company) === company
      && Number(target.companyId ?? company) === company;
    setActivePage(page);
    const keepActForm = actHit && state.activePage === 'accounting' && state.accountingTab === 'acts' && state.showForm;
    if (!keepProjectEditor && !keepActForm) {
      setShowForm(false);
      setEditingItem(null);
    }
    setExpandedProject(null);
    setExpandedClient(null);
    setEditingPlItem(null);
    setShowPiecework(false);
    setSelectedPricelist(null);
    setPricelistItems([]);
    setShowInvites(false);
    setShowOffers(null);
    setShowSearch(false);
    setGlobalSearch('');
    setShowArchive(page === 'projects' && opensArchivedProject(target));
    setSelectedInventory(null);
    setSidebarVisible(false);
    setSelectedWarehouseProject(null);
    setInlineEditPl(null);
    setShowRoomForm(false);
  };

  const searchTerm = String(globalSearch || '').trim().toLowerCase();
  const scoped = (rows) => (rows || []).filter(row => {
    const id = row.companyId ?? row.company_id;
    return id == null || (state.companyContext?.mode === 'all_companies'
      ? state.companyContext.companies?.some(member => member.active !== false && Number(member.companyId) === Number(id))
      : Number(id) === company);
  });
  const extraMatches = (rows, page, icon, name, detail, recordType) => {
    if (!canAccess(page)) return [];
    return scoped(rows).filter(row => Number(row.companyId ?? row.company_id) > 0)
      .map(row => ({icon, title:name(row), subtitle:detail(row), page, id: row.id, recordType,
        projectId: row.projectId ?? row.project_id, companyId: row.companyId ?? row.company_id,
        version: row.contractVersion || row.contract_version || row.version || '',
        taskId: recordType === 'assignment' ? row.id : undefined}))
      .filter(row => row.title && [row.title,row.subtitle,row.version].some(v => String(v || '').toLowerCase().includes(searchTerm)));
  };
  const stockProjects = searchTerm.length >= 2 && canAccess('warehouse')
    && state.companyContext?.mode === 'company' && positiveStoredId(state.companyContext.selectedCompanyId) === company
    && !state.companyContext.loading && !state.companyContext.error
    ? visibleActiveProjects(projects).filter(project => positiveStoredId(project.companyId) === company) : [];
  const stockDetails = material => {
    const amount = [material.quantity, material.unit].filter(value => value != null && value !== '').join(' ');
    const unlinked = {subtitle:amount, projectHint:''};
    if (positiveStoredId(material.companyId ?? material.company_id) !== company) return unlinked;
    const project = uniqueStoredProjectForName(stockProjects, material.project);
    const projectId = material.projectId ?? material.project_id;
    if (!project || (projectId != null && positiveStoredId(projectId) !== positiveStoredId(project.id))) return unlinked;
    return {subtitle:[project.name, amount].filter(Boolean).join(' · '), projectHint:project.name};
  };
  const searchResults = (searchTerm.length >= 2) ? [
    ...scoped(visibleProjects(projects))
      .filter(project => String(project.name || '').toLowerCase().includes(searchTerm))
      .map(project => ({ icon: '📋', title: project.name, subtitle: project.client, page: 'projects',
        id: project.id, recordType: 'project', projectId: project.id, companyId: project.companyId ?? project.company_id })),
    ...extraMatches(data.brigadeContracts,'projects','📄',r=>r.number || 'БР-'+r.id,r=>[r.brigadeName,r.projectName].filter(Boolean).join(' · '), 'brigade_contract'),
    ...extraMatches(data.contracts,'projects','📄',r=>r.number || r.contractNumber || r.name,r=>r.projectName || r.project, 'contract'),
    ...extraMatches(data.projectDocuments,'projects','📄',r=>r.name || r.title || r.fileName || [r.docType, r.number].filter(Boolean).join(' '),
      r=>[r.projectName || r.project, r.contractVersion || r.contract_version ? 'версия ' + (r.contractVersion || r.contract_version) : ''].filter(Boolean).join(' · '), 'document'),
    ...extraMatches(data.interimActs,'accounting','📄',r=>'Акт № '+r.id,r=>r.project, 'interim_act')
      .filter(row => actSearchTarget(row, user, state.companyContext)),
    ...extraMatches(data.staff,'personnel','👤',r=>r.name || r.fullName,r=>r.position || r.role, 'staff'),
    ...extraMatches(data.aiTasks,'assignments','📌',r=>r.title,r=>[r.assignedTo,r.status,r.dueDate].filter(Boolean).join(' · '), 'assignment'),
    ...scoped(clients)
      .filter(client => String(client.name || '').toLowerCase().includes(searchTerm))
      .map(client => ({ icon: '👥', title: client.name, subtitle: client.phone, page: 'clients',
        id: client.id, recordType: 'client', companyId: client.companyId ?? client.company_id })),
    ...scoped(materials)
      .filter(material => String(material.name || '').toLowerCase().includes(searchTerm))
      .slice(0, 8)
      .map(material => ({ icon: '📦', title: material.name, ...stockDetails(material), page: 'warehouse',
        id: material.id, recordType: 'material', companyId: material.companyId ?? material.company_id })),
    ...scoped(tools)
      .filter(tool => String(tool.name || '').toLowerCase().includes(searchTerm))
      .map(tool => ({ icon: '🔧', title: tool.name, subtitle: tool.status, page: 'warehouse',
        id: tool.id, recordType: 'tool', companyId: tool.companyId ?? tool.company_id })),
  ].filter(row => canAccess(row.page)).slice(0, 8) : [];

  return {
    canAccess,
    isFinanceRole,
    navigateTo,
    searchResults,
    selectableActiveProjects,
    visibleActiveProjects,
    visibleEstimatesForCurrentUser,
    visibleProjects,
  };
}
