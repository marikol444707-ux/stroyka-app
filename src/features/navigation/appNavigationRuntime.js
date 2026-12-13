import { useEffect } from 'react';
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
    isMobile,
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

  const navigateTo = (page) => {
    if (!canAccess(page)) return;
    setActivePage(page);
    setShowForm(false);
    setExpandedProject(null);
    setExpandedClient(null);
    setEditingItem(null);
    setEditingPlItem(null);
    setShowPiecework(false);
    setSelectedPricelist(null);
    setPricelistItems([]);
    setShowInvites(false);
    setShowOffers(null);
    setShowSearch(false);
    setGlobalSearch('');
    setShowArchive(false);
    setSelectedInventory(null);
    setSidebarVisible(false);
    setSelectedWarehouseProject(null);
    setInlineEditPl(null);
    setShowRoomForm(false);
  };

  const searchTerm = String(globalSearch || '').trim().toLowerCase();
  const company = Number(state.companyContext?.selectedCompanyId || user?.companyId);
  const scoped = (rows) => (rows || []).filter(row => {
    const id = row.companyId ?? row.company_id;
    return id == null || (state.companyContext?.mode === 'all_companies'
      ? state.companyContext.companies?.some(member => member.active !== false && Number(member.companyId) === Number(id))
      : Number(id) === company);
  });
  const extraMatches = (rows, page, icon, name, detail) => {
    if (!canAccess(page)) return [];
    return scoped(rows).filter(row => Number(row.companyId ?? row.company_id) > 0)
      .map(row => ({icon, title:name(row), subtitle:detail(row), page}))
      .filter(row => row.title && [row.title,row.subtitle].some(v => String(v || '').toLowerCase().includes(searchTerm)));
  };
  const searchResults = (!isMobile && searchTerm.length >= 2) ? [
    ...scoped(projects)
      .filter(project => String(project.name || '').toLowerCase().includes(searchTerm))
      .map(project => ({ icon: '📋', title: project.name, subtitle: project.client, page: 'projects' })),
    ...extraMatches(data.brigadeContracts,'projects','📄',r=>r.number || 'БР-'+r.id,r=>[r.brigadeName,r.projectName].filter(Boolean).join(' · ')),
    ...extraMatches(data.contracts,'projects','📄',r=>r.number || r.contractNumber || r.name,r=>r.projectName || r.project),
    ...extraMatches(data.projectDocuments,'projects','📄',r=>r.name || r.title || r.fileName,r=>r.projectName || r.project),
    ...extraMatches(data.interimActs,'accounting','📄',r=>'Акт № '+r.id,r=>r.project),
    ...extraMatches(data.staff,'personnel','👤',r=>r.name || r.fullName,r=>r.position || r.role),
    ...scoped(clients)
      .filter(client => String(client.name || '').toLowerCase().includes(searchTerm))
      .map(client => ({ icon: '👥', title: client.name, subtitle: client.phone, page: 'clients' })),
    ...scoped(materials)
      .filter(material => String(material.name || '').toLowerCase().includes(searchTerm))
      .map(material => ({ icon: '📦', title: material.name, subtitle: `${material.quantity} ${material.unit}`, page: 'warehouse' })),
    ...scoped(tools)
      .filter(tool => String(tool.name || '').toLowerCase().includes(searchTerm))
      .map(tool => ({ icon: '🔧', title: tool.name, subtitle: tool.status, page: 'warehouse' })),
  ].slice(0, 8) : [];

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
