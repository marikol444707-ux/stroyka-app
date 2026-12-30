import { contractSearchTarget } from '../projects/projectContractScope';
import { openReportNotice, reportForNotice } from '../work-journal/reportNotice';
import {useCompanyRecords} from './useCompanyRecords';
import { hiddenActNotifications } from '../notifications/hiddenActNotifications';
import { projectDocumentReviewLinks, projectDocumentReworkLinks } from '../documents/projectDocumentReviewLinks';
import { useLeadAlerts } from '../notifications/useLeadAlerts';
import { useMaxAlerts } from '../notifications/useMaxAlerts';
import { supplyTaskNotifications } from '../notifications/supplyTaskNotifications';
import { isSupportWorkspaceUser } from '../participant-support/workspaceMode';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createAiAssistantActions } from '../ai-assistant/aiAssistantActions';
import { createAuthActions } from '../auth/authActions';
import { createChatActions } from '../chat/chatActions';
import { useCompanyChatContextSync } from '../chat/useCompanyChatContextSync';
import { createCrmActions } from '../crm/crmActions';
import { createDataLoadActions } from '../data-loaders/dataLoadActions';
import { useAppDataLoaders } from '../data-loaders/useAppDataLoaders';
import { useOwnedAliasSnapshot } from '../material-control/useOwnedAliasSnapshot';
import { createGeoActions } from '../geolocation/geoActions';
import { createMaterialTransferActions } from '../material-transfer/materialTransferActions';
import { createNotificationActions } from '../notifications/notificationActions';
import { createPaymentActions } from '../payments/paymentActions';
import { createSystemActions } from '../system/systemActions';
import { createUploadActions } from '../uploads/uploadActions';
import { useAppNavigationRuntime } from '../navigation/appNavigationRuntime';
import { canAccessRole, isFinanceUser, roleFlagsForUser } from '../../utils/accessUtils';
import {
  buildPagedPath,
  createMaterialNormsPageState,
  createMaterialsPageState,
  createWorkJournalPageState,
  mergeRowsByIdValue,
  mobileScopeForPage,
  sendPushNotification,
} from '../../utils/appRuntimeUtils';
import { normalizeEstimateList } from '../../utils/estimateUtils';
import { buildHiddenWorkPhotoNotifications } from '../hidden-works/hiddenWorkPhotoNotifications';
import { buildPendingMasterReportNotifications, loadAllPendingMasterReports } from '../work-journal/masterReportNotifications';
import { fmtMeasure, toNum } from '../../utils/measureUtils';
import { unreadCompanyMessagesCount } from './appShellSelectors';
import {
  useAuthenticatedAppBootstrapEffect,
  useInviteCodeCheckEffect,
  useNotificationDismissEffect,
} from './useAppShellState';

export function useAppCoreRuntime({
  API,
  ROLES,
  appMainState,
  authEntryState,
  companyContext,
  setAssignmentLink,
  setRecordFocus,
  shellOverlayState,
  supplyWorkflowState,
  aiAssistantState,
  materialNormsState,
  refs,
  limits,
  layout,
}) {
  const ownedAliasRuntime = useOwnedAliasSnapshot({API, companyContext, projects: appMainState.projects,
    userId: authEntryState.user?.id, setMaterialAliases: appMainState.setMaterialAliases,
    setMaterialAliasesError: appMainState.setMaterialAliasesError});
  const {
    AUDIT_LOG_PAGE_LIMIT,
    MATERIAL_NORMS_PAGE_LIMIT,
    MATERIALS_PAGE_LIMIT,
    WORK_JOURNAL_PAGE_LIMIT,
  } = limits;
  const { chatEndRef, mobileApiRequestsRef, mobileLoadedScopesRef } = refs;
  const { isMobile } = layout;
  const {
    email,
    password,
    regCode,
    regEmail,
    regInviteInfo,
    regName,
    regPassword,
    regSupplierData,
    setEmail,
    setLoginError,
    setPage,
    setRegInviteInfo,
    setRegSupplierData,
    setUser,
    user,
  } = authEntryState;
  const {
    setCompanyChatInput,
    setShowChatPanelRaw,
    setShowSystemStatus,
    setSystemStatus,
    setSystemStatusLoading,
    showChatPanel,
  } = shellOverlayState;
  const {
    aiChat,
    aiMessage,
    directorAgentLoading,
    directorAgentQuestion,
    setAiChat,
    setAiLoading,
    setAiMessage,
    setDirectorAgentAnswer,
    setDirectorAgentError,
    setDirectorAgentLoading,
    setDirectorAgentQuestion,
    setDirectorAgentSteps,
  } = aiAssistantState;
  const {
    materialNormSearch,
    setMaterialNormsPage,
    setMaterialNormSuggestions,
  } = materialNormsState;
  const {
    activePage, activeProjectTab, actPayments, allBrigadeItems, brigadeContracts, companyMessages, consentChecked, estimatesList, estimatesTab,
    expandedProject, globalSearch, initialDataLoaded, interimActs, materials,
    masterProjectId, newBrigadePayment, newPayment, notifications, profileData, projects,
    pushEnabled, selectedBrigadeContract, setAccountablePayments, setActivePage,
    setActivityLog, setActPayments, setAiFindings, setAiTasks, setAllBrigadeItems,
    setAllBrigadePayments, setAuditLog, setBrigadeContractItems, setBrigadeContracts,
    setBrigadePayments, setCableJournal, setChecklists, setChecklistItems, setClients,
    setCompanyDocuments, setCompanyMessages, setCompanyName, setCompanyRequisites,
    setContracts, setEditingItem, setEditingPlItem, setEstimateReconciliations,
    setEstimatesList, setEstimatesPage, setExpenseReports, setExpandedClient,
    setExpandedProject, setGlobalSearch, setHiddenActs, setHistory,
    setInitialDataLoaded, setInlineEditPl, setInspectionOrders, setInterimActs, setInventory, setInviteCodes,
    setInvoices, setLeads, setManualExpenses, setMasterProfile, setMasterProfiles,
    setMasterProjectId, setMaterialAliases, setMaterialInspections, setMaterialNormOverrides,
    setMaterialNorms, setMaterials, setMaterialsPage, setMaterialTransfers,
    setMeasurementRoomDrafts, setNotifications, setOwnExpenses, setPdConsents, setPiecework,
    setPrescriptionsList, setPricelistItems, setPricelists, setProjectChatMessage,
    setProjectChatMessages, setProjectDocuments, setProjectLetters, setProjectMeasurements,
    setProjectPayments, setProjects, setProjectStages, setPushEnabled, setRoomDoors, setRooms,
    setRoomWindows, setRoomWorks, setSalaryPayments, setSelectedBrigadeContract,
    setSelectedInventory, setSelectedPricelist, setSelectedWarehouseProject, setSelectedWorks,
    setShowArchive, setShowBrigadePayModal, setShowForm, setShowInvites, setShowOffers,
    setShowPayActModal, setShowPiecework, setShowProfileForm, setShowRoomForm, setShowSearch,
    setSidebarVisible, setSignedDocs, setStaff, setSupervisorActs, setSupplierCatalog,
    setSupplierInvoices, setSupplierOffers, setSuppliers, setSupplyClaims, setSupplyDeliveries,
    setSupplyHistory, setSupplyRequests, setTbJournal, setTimesheet,
    setToolHistory, setTools, setUnexpectedWorksList, setWarehouseMain, setWarehouseMovements,
    setWarehouses, setWarrantyDefects, setWorkJournal, setWorkJournalPage,
    tools, workJournal,
  } = appMainState;

  const currentUser = user || null;
  const hiddenWorkPhotoNotifications = useMemo(() => buildHiddenWorkPhotoNotifications({
    user: currentUser,
    estimatesList,
    brigadeContracts,
    brigadeContractItems: allBrigadeItems,
    workJournal,
  }), [currentUser, estimatesList, brigadeContracts, allBrigadeItems, workJournal]);
  const [pendingMasterReports, setPendingMasterReports] = useState({ ready: false, rows: [] });
  useEffect(() => {
    const role = currentUser?.role;
    if (!currentUser || !['прораб', 'директор', 'зам_директора', 'главный_инженер'].includes(role)) {
      setPendingMasterReports({ ready: true, rows: [] });
      return undefined;
    }
    let cancelled = false;
    setPendingMasterReports(previous => ({ ready: false, rows: previous.rows }));
    loadAllPendingMasterReports(async ({ status, limit, offset }) => {
      const path = buildPagedPath('/work-journal', { status, limit, offset });
      const response = await fetch(API + path, { credentials: 'include' });
      if (!response.ok) throw new Error('Не удалось загрузить отчёты на проверке');
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error('Не удалось загрузить отчёты на проверке');
      return data;
    }, { pageLimit: WORK_JOURNAL_PAGE_LIMIT }).then(rows => {
      if (!cancelled) setPendingMasterReports({ ready: true, rows });
    }).catch(() => {
      if (!cancelled) setPendingMasterReports({ ready: false, rows: [] });
    });
    return () => { cancelled = true; };
  }, [API, currentUser, companyContext?.mode, companyContext?.selectedCompanyId, initialDataLoaded, workJournal, WORK_JOURNAL_PAGE_LIMIT]);
  const pendingMasterReportNotifications = useMemo(() => buildPendingMasterReportNotifications({
    user: currentUser,
    workJournal: pendingMasterReports.ready ? pendingMasterReports.rows : workJournal,
    companyContext,
  }), [currentUser, pendingMasterReports, workJournal, companyContext]);

  const resolveReportNotice = id => reportForNotice(id, {
    user: currentUser, companyContext, projects, notifications: pendingMasterReportNotifications,
    rows: pendingMasterReports.ready ? pendingMasterReports.rows : workJournal,
  });

  const { askDirectorAgent, sendAiMessage } = createAiAssistantActions({
    API,
    aiChat,
    aiMessage,
    chatEndRef,
    directorAgentLoading,
    directorAgentQuestion,
    setAiChat,
    setAiLoading,
    setAiMessage,
    setDirectorAgentAnswer,
    setDirectorAgentError,
    setDirectorAgentLoading,
    setDirectorAgentQuestion,
    setDirectorAgentSteps,
  });

  const auditRequestRef = useRef(0);
  const reviewAlerts = hiddenActNotifications(appMainState.hiddenActs, projects, currentUser, companyContext);
  const documentReviewAlerts = projectDocumentReviewLinks(appMainState.projectDocuments, projects, currentUser, companyContext);
  const documentReworkAlerts = projectDocumentReworkLinks(appMainState.projectDocuments, projects, currentUser, companyContext);
  const maxAlerts = useMaxAlerts(API, currentUser, companyContext);
  const newLeads = useLeadAlerts(API, currentUser, companyContext, appMainState.showNotifications);
  const { loadAuditLog, openSystemStatus } = createSystemActions({
    API,
    auditRequestRef,
    canReadAudit: isFinanceUser(companyContext?.selectedCompany || currentUser),
    setAuditLog,
    setShowSystemStatus,
    setSystemStatus,
    setSystemStatusLoading,
  });

  const {
    addActivity,
    closeNotifications,
    getNotifPage,
    markMyNotificationsRead,
    myNotifications,
    notify,
    toggleNotifications,
  } = createNotificationActions({
    API,
    activePage,
    hiddenWorkPhotoNotifications,
    pendingMasterReportNotifications,
    reviewAlerts: [...reviewAlerts, ...documentReviewAlerts, ...documentReworkAlerts],
    tasks: appMainState.aiTasks,
    interimActs: appMainState.interimActs,
    leads: activePage === 'crm' ? appMainState.leads : newLeads,
    unexpectedWorksList: appMainState.unexpectedWorksList,
    supplyTasks: [...maxAlerts, ...supplyTaskNotifications(appMainState.supplyRequests, currentUser, companyContext, {
      claims: appMainState.supplyClaims, offers: appMainState.supplierOffers, invoices: appMainState.supplierInvoices, deliveries: appMainState.supplyDeliveries,
    })],
    loadAuditLog,
    notifications,
    prescriptionsList: appMainState.prescriptionsList,
    projects,
    pushEnabled,
    sendPushNotification,
    setActivityLog,
    setNotifications,
    setShowNotifications: appMainState.setShowNotifications,
    user: currentUser && companyContext?.selectedCompanyId ? {...currentUser,
      companyId:companyContext.selectedCompanyId,role:companyContext.selectedCompany?.role || currentUser.role} : currentUser,
  });

  useNotificationDismissEffect(appMainState.setShowNotifications);

  const {
    canUseCompanyChat,
    companyChatContextKey,
    isCompanyChatContextCurrent,
    reloadCompanyMessages,
  } = useCompanyChatContextSync({
    API,
    companyContext,
    notify,
    setCompanyChatInput,
    setCompanyChatMessage: appMainState.setCompanyChatMessage,
    setCompanyMessages,
    user: currentUser,
  });

  useEffect(() => {
    auditRequestRef.current += 1;
    setAuditLog([]);
    if (!currentUser || isSupportWorkspaceUser(currentUser)) return undefined;
    if (activePage !== 'activitylog' && activePage !== 'dashboard') return undefined;
    loadAuditLog();
    return undefined;
    // Company scope is part of the feed. loadAuditLog ignores an older reply.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, currentUser?.role, activePage, companyContext?.mode, companyContext?.selectedCompanyId, companyContext?.selectedCompany?.role]);

  const {
    apiAuthHeaders,
    loadAll,
    loadMaterialNormsPage,
    loadMaterialsPage,
    loadMobileInitial,
    loadWorkJournalPage,
    reloadQualityJournals,
    refreshData,
    warehouseProjectsStatus,
  } = useAppDataLoaders({
    companyContext,
    showNotifications: appMainState.showNotifications,
    setQualityJournalLoadState: appMainState.setQualityJournalLoadState,
    setCustomerRecordsLoadState: appMainState.setCustomerRecordsLoadState,
    customerProjects: appMainState.projects,
    activePage,
    API,
    AUDIT_LOG_PAGE_LIMIT,
    buildPagedPath,
    canAccessRole,
    createMaterialNormsPageState,
    createMaterialsPageState,
    createWorkJournalPageState,
    estimatesTab,
    initialDataLoaded,
    isMobile,
    MATERIAL_NORMS_PAGE_LIMIT,
    materialNormSearch,
    MATERIALS_PAGE_LIMIT,
    mergeRowsByIdValue,
    mobileApiRequestsRef,
    mobileLoadedScopesRef,
    mobileScopeForPage,
    normalizeEstimateList,
    roleFlagsForUser,
    ROLES,
    setAccountablePayments,
    setAiFindings,
    setAiTasks,
    setAllBrigadeItems,
    setAllBrigadePayments,
    setAuditLog,
    setBrigadeContracts,
    setCableJournal,
    setChecklists,
    setClients,
    setCompanyDocuments,
    setCompanyReqForm: appMainState.setCompanyReqForm,
    setCompanyRequisites,
    setContracts,
    setEstimateReconciliations,
    setEstimatesList,
    setEstimatesPage,
    setExpenseReports,
    setHiddenActs,
    setHistory,
    setInitialDataLoaded,
    setInspectionOrders,
    setInterimActs,
    setInventory,
    setInviteCodes,
    setInvoices,
    setLeads,
    setManualExpenses,
    setMasterProfiles,
    setMaterialAliases,
    setMaterialInspections,
    setMaterialNormOverrides,
    setMaterialNorms,
    setMaterialNormsPage,
    setMaterialNormSuggestions,
    setMaterials,
    setMaterialsPage,
    setMaterialTransfers,
    setMeasurementRoomDrafts,
    setOwnExpenses,
    setPdConsents,
    setPiecework,
    setPrescriptionsList,
    setPricelists,
    setProjectDocuments,
    setProjectLetters,
    setProjectMeasurements,
    setProjectPayments,
    setProjects,
    setProjectStages,
    setRoomDoors,
    setRooms,
    setRoomWindows,
    setRoomWorks,
    setSalaryPayments,
    setStaff,
    setSupervisorActs,
    setSupplierCatalog,
    setSupplierInvoices,
    setSupplierOffers,
    setSuppliers,
    setSupplyClaims,
    setSupplyDeliveries,
    setSupplyHistory,
    setSupplyRequests,
    setTbJournal,
    setTimesheet,
    setToolHistory,
    setTools,
    setUnexpectedWorksList,
    setUser,
    setUsers: appMainState.setUsers,
    setWarehouseMain,
    setWarehouseMovements,
    setWarehouses,
    setWarrantyDefects,
    setWorkJournal,
    setWorkJournalPage,
    user: currentUser,
    WORK_JOURNAL_PAGE_LIMIT,
  });

  const unreadMessagesCount = unreadCompanyMessagesCount(companyMessages, currentUser);

  const {
    loadChecklistItems,
    loadMasterProfile,
    loadPricelistItems,
    loadProjectChat,
  } = createDataLoadActions({
    API,
    companyId: companyContext?.selectedCompanyId,
    setChecklistItems,
    setChecklists,
    setMasterProfile,
    setPricelistItems,
    setProjectChatMessages,
    setShowProfileForm,
    user: currentUser,
  });

  useAuthenticatedAppBootstrapEffect({
    API,
    isMobile,
    loadMasterProfile,
    loadMobileInitial,
    mobileApiRequestsRef,
    mobileLoadedScopesRef,
    refreshData,
    setActivePage,
    setCompanyName,
    setInitialDataLoaded,
    setPushEnabled,
    storageScope: {
      userId: currentUser?.id,
      companyId: companyContext?.selectedCompanyId,
      companyMode: companyContext?.mode,
      loading: Boolean(companyContext?.loading),
      contextReady: Boolean(companyContext?.context) || Boolean(companyContext?.error),
    },
    storageSetters: {
      masterRatings: appMainState.setMasterRatings,
      activityLog: setActivityLog,
      notifications: setNotifications,
      tbJournal: setTbJournal,
      signedDocs: setSignedDocs,
      actPayments: setActPayments,
      customRoomTypes: appMainState.setCustomRoomTypes,
    },
    user: currentUser,
  });

  const { appendPhotos, uploadPhoto } = createUploadActions({
    API,
    activePage,
    activeProjectTab,
    expandedProject,
    masterProjectId,
    projects,
  });

  const saveCompanyRecord=useCompanyRecords(API,currentUser,companyContext,appMainState);
  const { checkinGeo } = createGeoActions({
    saveCompanyRecord, masterProjectId,
    user: currentUser,
  });

  const {
    deleteBrigadePayment,
    openBrigadeContract,
    saveActPayment,
    saveBrigadePayment,
  } = createPaymentActions({
    API,
    actPayments,
    interimActs,
    loadPricelistItems,
    newBrigadePayment,
    newPayment,
    refreshData,
    selectedBrigadeContract,
    setActPayments,
    setBrigadeContractItems,
    setBrigadePayments,
    setNewBrigadePayment: appMainState.setNewBrigadePayment,
    setNewPayment: appMainState.setNewPayment,
    setSelectedBrigadeContract,
    setShowBrigadePayModal,
    setShowPayActModal,
    toNum,
    user: currentUser,
  });

  const {
    sendCompanyChatMessage,
    sendProjectChatMessage,
    setShowChatPanel,
  } = createChatActions({
    API,
    canUseCompanyChat,
    companyChatContextKey,
    isCompanyChatContextCurrent,
    loadProjectChat,
    notify,
    reloadCompanyMessages,
    setCompanyChatMessage: appMainState.setCompanyChatMessage,
    setShowChatPanelRaw,
    setProjectChatMessage,
    showChatPanel,
    unreadMessagesCount,
    user: currentUser,
  });

  const {
    saveLead,
    deleteLead,
    createProjectFromLead,
  } = createCrmActions({
    API,
    isCurrent: appMainState.isCrmContextCurrent,
    notify,
    setLeads,
    setProjects,
    user: currentUser,
  });

  const {
    confirmMaterialReceipt,
    returnMaterialToProject,
  } = createMaterialTransferActions({
    API,
    fmtMeasure,
    notify,
    refreshData,
    setMaterialTransfers,
    toNum,
  });

  const {
    handleLogout,
    handleLogin,
    handleTwoFactorLogin,
    handleRegister,
    checkInviteCode,
    saveProfile,
  } = createAuthActions({
    API,
    consentChecked,
    email,
    password,
    profileData,
    refreshData,
    regCode,
    regEmail,
    regInviteInfo,
    regName,
    regPassword,
    regSupplierData,
    setEmail,
    setInitialDataLoaded,
    setLoginError,
    setMasterProfile,
    setPage,
    setRegInviteInfo,
    setRegSupplierData,
    setShowProfileForm,
    setUser,
    user: currentUser,
  });

  useInviteCodeCheckEffect({ checkInviteCode, regCode, setRegInviteInfo });

  const {
    canAccess,
    isFinanceRole,
    navigateTo,
    searchResults,
    selectableActiveProjects,
    visibleActiveProjects,
    visibleEstimatesForCurrentUser,
    visibleProjects,
  } = useAppNavigationRuntime({
    ROLES,
    data: { clients: appMainState.clients, materials, projects, tools, staff:appMainState.staff,
      contracts:appMainState.contracts, brigadeContracts:appMainState.brigadeContracts,
      projectDocuments:appMainState.projectDocuments, interimActs:appMainState.interimActs,
      aiTasks: appMainState.aiTasks },
    state: { globalSearch, isMobile, masterProjectId, user: currentUser, companyContext,
      activePage, accountingTab: appMainState.accountingTab, showForm: appMainState.showForm, editingItem: appMainState.editingItem },
    actions: {
      setAccountingTab: appMainState.setAccountingTab,
      setRecordFocus,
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
    },
  });

  return {
    ...ownedAliasRuntime,
    addActivity,
    apiAuthHeaders,
    appendPhotos,
    askDirectorAgent,
    canAccess,
    checkinGeo,
    saveCompanyRecord,
    closeNotifications,
    confirmMaterialReceipt,
    createProjectFromLead,
    deleteBrigadePayment,
    deleteLead,
    getNotifPage,
    handleLogin,
    handleLogout,
    handleRegister,
    handleTwoFactorLogin,
    isFinanceRole,
    loadAll,
    loadAuditLog,
    loadChecklistItems,
    loadMaterialNormsPage,
    loadMaterialsPage,
    loadMobileInitial,
    loadPricelistItems,
    loadProjectChat,
    loadWorkJournalPage,
    reloadQualityJournals,
    warehouseProjectsStatus,
    markMyNotificationsRead,
    myNotifications,
    resolveReportNotice,
    navigateTo: (page, notification) => {
      // Do not reset the source warehouse under an open transfer form.
      const materialHit = page === 'warehouse' && notification?.recordType === 'material';
      if (materialHit && activePage === 'warehouse' && appMainState.showTransferForm) {
        setRecordFocus?.({recordType:'warehouse_transfer_notice'});
        return;
      }
      navigateTo(page, notification);
      const companyId = Number(companyContext?.selectedCompanyId);
      const sameCompany = !notification?.companyId || !companyId || Number(notification.companyId) === companyId;
      if (!sameCompany) return;
      if (page === 'projects' && canAccess(page)
        && openReportNotice(notification, resolveReportNotice, currentUser, appMainState, setRecordFocus)) return;
      if ((page === 'assignments' || notification?.type === 'assignment' || notification?.recordType === 'assignment')
          && (notification?.taskId || notification?.id) && canAccess('assignments')) {
        const taskId = notification.taskId || notification.id;
        if (typeof setAssignmentLink === 'function' && (!notification.recipientUserId || notification.recipientUserId === currentUser?.id)) {
          setAssignmentLink({id: taskId, companyId: notification.companyId || companyId, userId: currentUser?.id});
        }
        if (typeof setRecordFocus === 'function') {
          setRecordFocus({recordType: 'assignment', id: taskId, companyId: notification.companyId || companyId});
        }
      }
      if (page === 'projects' && canAccess(page) && notification?.hiddenActId) {
        const current = reviewAlerts.find(item => item.id === notification.id
          && item.recipientUserId === notification.recipientUserId);
        if (current) {
          setExpandedProject(current.projectId);
          appMainState.setActiveProjectTab('АОСР');
          appMainState.setActiveTabGroup('journals');
          appMainState.setListSearch('');
          if (typeof setRecordFocus === 'function') {
            setRecordFocus({recordType: 'hidden_act', id: current.hiddenActId, version: notification.version || '',
              projectId: current.projectId, companyId});
          }
        }
      }
      if (page === 'projects' && canAccess(page) && ['brigade_contract', 'contract'].includes(notification?.recordType)) {
        const target = contractSearchTarget(notification, {
          contracts: appMainState.contracts, brigadeContracts,
        }, visibleProjects(projects || []), companyId);
        if (!target) return;
        setShowArchive(target.showArchive);
        setExpandedProject(target.projectId);
        appMainState.setActiveProjectTab('📁 Реестр');
        appMainState.setActiveTabGroup('docs');
        appMainState.setListSearch('');
        if (typeof setRecordFocus === 'function') setRecordFocus(target);
        return;
      }
      if (page === 'projects' && canAccess(page) && (notification?.recordType === 'document' || notification?.documentId)) {
        const projectId = notification.projectId;
        if (projectId) setExpandedProject(projectId);
        appMainState.setActiveProjectTab('📁 Реестр');
        appMainState.setActiveTabGroup('docs');
        appMainState.setListSearch('');
        if (typeof setRecordFocus === 'function') {
          setRecordFocus({recordType: 'document', id: notification.documentId || notification.id,
            version: notification.version || '', projectId, companyId});
        }
      }
      if (page === 'projects' && canAccess(page) && (notification?.recordType === 'prescription' || notification?.prescriptionId)) {
        const projectId = notification.projectId;
        if (projectId) setExpandedProject(projectId);
        appMainState.setActiveProjectTab('Предписания');
        if (typeof setRecordFocus === 'function') {
          setRecordFocus({recordType: 'prescription', id: notification.prescriptionId || notification.id, projectId, companyId});
        }
      }
      if (page === 'projects' && canAccess(page) && notification?.recordType === 'project' && (notification.projectId || notification.id)) {
        setExpandedProject(notification.projectId || notification.id);
        if (typeof setRecordFocus === 'function') {
          setRecordFocus({recordType: 'project', id: notification.projectId || notification.id, companyId});
        }
      }
      if (materialHit && canAccess(page)
          && companyContext?.mode === 'company' && companyId > 0 && Number(notification.companyId) === companyId) {
        appMainState.setWarehouseTab('objects');
        setRecordFocus?.({recordType: 'material', id: notification.id, companyId, userId: currentUser.id,
          title: notification.title, projectHint: notification.projectHint ?? notification.subtitle});
      }
      if (page === 'supply' && canAccess(page) && (notification?.supplyRequestId
          || notification?.supplyInvoiceId || notification?.supplyDeliveryId)) {
        supplyWorkflowState.setShowSupplyForm(false);
        supplyWorkflowState.setSupplyTab(notification.supplyTaskTab);
        supplyWorkflowState.setSupplyExpandedId(notification.supplyRequestId || null);
        supplyWorkflowState.setSupplyCollapsedProjects({});
        if (notification.supplyInvoiceId) setExpandedProject('sup-' + notification.invoiceProject);
        appMainState.setListSearch(notification.invoiceNumber || '');
      }
    },
    notify,
    openBrigadeContract,
    openSystemStatus,
    refreshData,
    returnMaterialToProject,
    saveActPayment,
    saveBrigadePayment,
    saveLead,
    saveProfile,
    searchResults,
    selectableActiveProjects,
    sendAiMessage,
    sendCompanyChatMessage,
    sendProjectChatMessage,
    setShowChatPanel,
    toggleNotifications,
    unreadMessagesCount,
    uploadPhoto,
    visibleActiveProjects,
    visibleEstimatesForCurrentUser,
    visibleProjects,
  };
}
