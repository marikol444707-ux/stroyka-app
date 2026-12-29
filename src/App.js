import React, { useEffect, useMemo, useRef } from 'react';
import './App.css';
import {AssignmentLink} from './features/notifications/AssignmentLink';
import {RecordFocus} from './features/navigation/RecordFocus';
import {CompanyTimeZone} from './utils/moscowTime';
import { API, installAuthFetch } from './api';
import { AUDIT_LOG_PAGE_LIMIT, MATERIAL_NORMS_PAGE_LIMIT, MATERIALS_PAGE_LIMIT, WORK_JOURNAL_PAGE_LIMIT } from './constants/appConfig';
import { ESTIMATE_PACKAGES, EXPENSE_CATEGORIES } from './constants/catalogs';
import { CHECKLIST_TEMPLATES } from './constants/documentTemplates';
import { ROLES, ROLE_LABELS } from './constants/roles';
import { C, aiNotice, aiNoticeIcon, aiNoticeText, badge, btnB, btnG, btnGr, btnO, btnR, btnState, card, inp, tbl, tblC, tblH } from './constants/uiTheme';
import AppAuthenticatedShell from './components/AppAuthenticatedShell';
import AppErrorBoundary from './components/AppErrorBoundary';
import { buildAppActionGroups } from './features/app-shell/buildAppActionGroups';
import { createAppUtilityRuntime } from './features/app-shell/appShellSelectors';
import { buildAppRenderContext } from './features/app-shell/buildAppRenderContext';
import { useAppBusinessRuntime } from './features/app-shell/useAppBusinessRuntime';
import { useAppCoreRuntime } from './features/app-shell/useAppCoreRuntime';
import { useAppMainState } from './features/app-shell/useAppMainState';
import usePreviewInvalidation from './hooks/usePreviewInvalidation';
import useDocumentPreview from './hooks/useDocumentPreview';
import { useAuthEntryState, useDarkModeState, useResponsiveLayout, useShellOverlayState } from './features/app-shell/useAppShellState';
import { useAiAssistantState } from './features/ai-assistant/useAiAssistantState';
import { useCompanyContext } from './features/company-context';
import { directorUserForSupportView, readSupportDataView } from './features/platform-admin/supportDataAccess';
import { estimateRoleForContext } from './features/estimates/estimateAccess';
import { persistEstimateAction } from './features/estimates/estimatePersistenceActions';
import { useEstimateExecutionFillPercentSync } from './features/estimates/useEstimateExecutionPricingState';
import { useEstimateWorkflowState } from './features/estimates/useEstimateWorkflowState';
import { useMaterialNormsState } from './features/material-norms/useMaterialNormsState';
import { usePaymentUiState } from './features/payments/usePaymentUiState';
import { useSupplierRequisitesSync } from './features/supply/useSupplierRequisitesSync';
import MaxQuickActionsPage from './features/max/MaxQuickActionsPage';
import { createQuickActionHandlers } from './features/quick-actions/quickActionHandlers';
import { getQuickActionById, isQuickActionAllowed } from './features/quick-actions/quickActionRegistry';
import { useSupplyWorkflowState } from './features/supply/useSupplyWorkflowState';
import { calcVat, generateQR, readApiResult } from './utils/appRuntimeUtils';
import { cableTypeOf } from './utils/cableUtils';
import { EMPTY_ESTIMATE_CHANGE, isApprovedEstimateChangeStatus } from './utils/estimateChangeUtils';
import { estimateExecutionFillPercentOf, estimatePackage, estimateSectionsOf as _sectionsOfEst, estimateWorkKey, nextEstimateVersionFor as nextEstimateVersionForFromList } from './utils/estimateUtils';
import { denormalizeMeasure, fmtMeasure, toNum } from './utils/measureUtils';
import { contractRequisitesWarning } from './utils/performerUtils';
import { calcDoorArea, calcDoorReveals, calcWindowArea, calcWindowReveals } from './utils/roomMeasurementUtils';
import { isSameSupplyMaterial, parseSupplyItems, supplyRequestOrigin, supplyUnitKey } from './utils/supplyUtils';
installAuthFetch();
const GENERAL_WORK_ROOM_NAME = 'Без помещения';
function App() {
  const isMaxAppRoute = typeof window !== 'undefined' && window.location.pathname.startsWith('/max-app');
  const appSearchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search || '') : new URLSearchParams();
  const isMaxHost = typeof navigator !== 'undefined' && /MAX\//i.test(navigator.userAgent || '');
  const isMaxReturnMode = !isMaxAppRoute && (appSearchParams.get('from') === 'max' || isMaxHost);
  const {
    isMobile,
    isCompactHeader
  } = useResponsiveLayout();
  const mobileLoadedScopesRef = useRef(new Set());
  const mobileApiRequestsRef = useRef(new Map());
  const pendingQuickActionRef = useRef('');
  const [darkMode, setDarkMode] = useDarkModeState();
  const storedAuthState = useAuthEntryState();
  const supportView = storedAuthState.user ? readSupportDataView() : null;
  const supportViewStamp = supportView
    ? [storedAuthState.user.id, supportView.id, supportView.companyId, supportView.expiresAt, supportView.accessMode].join(':')
    : '';
  const authEntryState = useMemo(() => {
    const supportDirector = supportViewStamp ? directorUserForSupportView(storedAuthState.user) : null;
    return supportDirector ? {...storedAuthState, user: supportDirector} : storedAuthState;
  }, [storedAuthState, supportViewStamp]);
  const {
    user
  } = authEntryState;
  const companyContext = useCompanyContext({
    API,
    user
  });
  const appMainState = useAppMainState(`${user?.id}:${companyContext.mode}:${companyContext.selectedCompanyId}`, user, companyContext);
  usePreviewInvalidation({
    user,
    companyContext,
    qualityJournalLoadState: appMainState.qualityJournalLoadState,
    setPreviewContent: appMainState.setPreviewContent,
  });
  const {
    allBrigadeItems,
    estimateWorkMaterials,
    estimateWorkParams,
    estimatesList,
    materials,
    selectedEstimate,
    suppliers,
    workJournal,
    setPreviewContent,
    setPreviewTitle,
    setSupplierRequisites
  } = appMainState;
  useSupplierRequisitesSync({
    setSupplierRequisites,
    suppliers,
    user
  });
  const shellOverlayState = useShellOverlayState();
  const paymentUiState = usePaymentUiState();
  const aiAssistantState = useAiAssistantState();
  const estimateNormReviewQueuedRef = useRef(new Set());
  const estimateQualityReviewQueuedRef = useRef(new Set());
  const estimateDiffReviewQueuedRef = useRef(new Set());
  const estimateChangeReconcileQueuedRef = useRef(new Set());
  const materialControlTaskQueuedRef = useRef(new Set());
  const roomControlTaskQueuedRef = useRef(new Set());
  const supplyWorkflowState = useSupplyWorkflowState(`${user?.id}:${companyContext.mode}:${companyContext.selectedCompanyId}`);
  const materialNormsState = useMaterialNormsState();
  const {
    fileSrc,
    lowStockFor,
    matchSearch,
    nextEstimateVersionFor,
    projectFactSpent
  } = createAppUtilityRuntime({
    API,
    allBrigadeItems,
    estimatesList,
    materials,
    nextEstimateVersionForFromList,
    workJournal
  });
  const estimateWorkflowState = useEstimateWorkflowState(
    companyContext.mode + ':' + (companyContext.selectedCompanyId || 'all'),
    selectedEstimate?.id || null
  );
  const {
    setEstimateIssueFocusKey,
    setExecutionPriceFillPercent
  } = estimateWorkflowState;
  const selectedEstimateExecutionFillPercent = estimateExecutionFillPercentOf(selectedEstimate);
  useEstimateExecutionFillPercentSync({
    selectedEstimate,
    selectedEstimateExecutionFillPercent,
    setExecutionPriceFillPercent
  });
  const persistEstimate = async (est, options) => persistEstimateAction({
    options,
    progressOnly: ['прораб', 'главный_инженер'].includes(estimateRoleForContext(user, companyContext)),
    estimateListRef: appMainState.estimateListRef,
    beginEstimateSave: appMainState.beginEstimateSave,
    setEstimatesList: appMainState.setEstimatesList,
    API,
    est,
    estimateListWithUpdatedEstimate,
    estimatesList,
    queueEstimateNormReviewTask,
    queueEstimateQualityReviewTask
  });
  const assignmentLink = React.useState(null);
  const recordFocus = React.useState(null);
  const [, clearAssignmentLink] = assignmentLink;
  const [, clearRecordFocus] = recordFocus;
  useEffect(() => {
    clearAssignmentLink(null);
    clearRecordFocus(null);
  }, [clearAssignmentLink, clearRecordFocus, user?.id, user?.role, companyContext.mode, companyContext.selectedCompanyId]);
  const sidebarRef = useRef(null);
  const chatEndRef = useRef(null);
  const showPreview = useDocumentPreview({API, user, companyContext,
    screenKey: JSON.stringify([appMainState.activePage, appMainState.activeProjectTab,
      appMainState.expandedProject, appMainState.accountingTab, appMainState.accountingDocProject,
      appMainState.editingAct?.id, appMainState.editingJournal?.id, appMainState.showJournalTableModal?.id]),
    setPreviewContent, setPreviewTitle,
  });
  const appCoreRuntime = useAppCoreRuntime({
    API,
    ROLES,
    aiAssistantState,
    appMainState,
    authEntryState,
    companyContext,
    setAssignmentLink: assignmentLink[1],
    setRecordFocus: recordFocus[1],
    layout: {
      isMobile
    },
    limits: {
      AUDIT_LOG_PAGE_LIMIT,
      MATERIAL_NORMS_PAGE_LIMIT,
      MATERIALS_PAGE_LIMIT,
      WORK_JOURNAL_PAGE_LIMIT
    },
    materialNormsState,
    refs: {
      chatEndRef,
      mobileApiRequestsRef,
      mobileLoadedScopesRef
    },
    shellOverlayState,
    supplyWorkflowState
  });
  const {
    apiAuthHeaders,
    isFinanceRole,
    navigateTo,
    notify,
    refreshData,
    visibleActiveProjects,
    visibleEstimatesForCurrentUser
  } = appCoreRuntime;
  const appBusinessRuntime = useAppBusinessRuntime({
    API,
    user,
    companyContext,
    constants: {
      ESTIMATE_PACKAGES,
      EXPENSE_CATEGORIES
    },
    appMainState,
    coreRuntime: {
      apiAuthHeaders,
      isFinanceRole,
      navigateTo,
      notify,
      refreshData,
      visibleActiveProjects
    },
    estimateWorkflowState: {
      setEstimateIssueFocusKey
    },
    materialNormsState,
    refs: {
      estimateChangeReconcileQueuedRef,
      estimateDiffReviewQueuedRef,
      estimateNormReviewQueuedRef,
      estimateQualityReviewQueuedRef,
      materialControlTaskQueuedRef,
      roomControlTaskQueuedRef
    },
    layout: {
      isMobile
    },
    ui: {
      C,
      badge,
      btnB,
      btnG,
      btnO,
      card,
      tbl,
      tblC,
      tblH
    },
    utilities: {
      lowStockFor,
      projectFactSpent
    },
    selectors: {
      isApprovedEstimateChangeStatus,
      parseSupplyItems,
      sectionsOfEstimate: _sectionsOfEst,
      visibleEstimatesForCurrentUser
    },
    showPreview,
    persistEstimate
  });
  const {
    estimateListWithUpdatedEstimate,
    queueEstimateNormReviewTask,
    queueEstimateQualityReviewTask
  } = appBusinessRuntime;
  const appActionGroups = buildAppActionGroups({
    API,
    appMainState,
    businessRuntime: appBusinessRuntime,
    companyContext,
    constants: {
      CHECKLIST_TEMPLATES,
      EMPTY_ESTIMATE_CHANGE,
      GENERAL_WORK_ROOM_NAME,
      ROLE_LABELS
    },
    coreRuntime: appCoreRuntime,
    documentSelectors: {
      estimatePackage,
      estimateWorkKey,
      fmtMeasure,
      isSameSupplyMaterial,
      parseSupplyItems,
      readApiResult,
      supplyRequestOrigin,
      supplyUnitKey,
      toNum
    },
    estimateRuntime: {
      estimateWorkMaterials,
      estimateWorkParams
    },
    shellOverlayState,
    supplyWorkflowState,
    ui: {
      C,
      btnB,
      btnG
    },
    utilities: {
      calcDoorArea,
      calcDoorReveals,
      calcVat,
      calcWindowArea,
      calcWindowReveals,
      cableTypeOf,
      contractRequisitesWarning,
      denormalizeMeasure,
      generateQR,
      showPreview
    },
    user
  });
  useEffect(() => {
    if (!user || typeof window === 'undefined') return undefined;
    const params = new URLSearchParams(window.location.search || '');
    const actionId = params.get('quickAction') || '';
    if (!actionId) return undefined;
    const action = getQuickActionById(actionId);
    if (!action || !isQuickActionAllowed(action, user, 'max')) return undefined;
    const actionKey = window.location.pathname + window.location.search;
    if (pendingQuickActionRef.current === actionKey) return undefined;
    pendingQuickActionRef.current = actionKey;

    const cleanUrl = () => {
      try {
        const next = new URL(window.location.href);
        next.searchParams.delete('quickAction');
        next.searchParams.delete('page');
        const search = next.searchParams.toString();
        window.history.replaceState({}, '', next.pathname + (search ? '?' + search : '') + next.hash);
      } catch (_) {}
    };
    const handlers = createQuickActionHandlers({
      API,
      navigateTo,
      openReceiveInvoice: appActionGroups.warehouseActions?.openReceiveInvoice,
      projects: appMainState.projects,
      setActivePage: appMainState.setActivePage,
      setAddExpenseProject: paymentUiState.setAddExpenseProject,
      setMaterialTransfers: appMainState.setMaterialTransfers,
      setNewManualExpense: paymentUiState.setNewManualExpense,
      setSelectedWarehouseProject: appMainState.setSelectedWarehouseProject,
      setShowAiAssistant: appMainState.setShowAiAssistant,
      setShowChatPanel: appCoreRuntime.setShowChatPanel,
      setShowOwnExpenseForm: paymentUiState.setShowOwnExpenseForm,
      setShowTransferForm: appMainState.setShowTransferForm,
      setNewTransfer: appMainState.setNewTransfer,
      setWarehouseTab: appMainState.setWarehouseTab,
      visibleActiveProjects,
    });
    const handler = handlers[actionId];
    if (typeof handler !== 'function') {
      cleanUrl();
      return undefined;
    }
    Promise.resolve(handler()).finally(cleanUrl);
    return undefined;
  }, [appActionGroups.warehouseActions, appCoreRuntime.setShowChatPanel, appMainState, navigateTo, paymentUiState, user, visibleActiveProjects]);
  const {
    appShellProps,
    earlyRoleRoute
  } = buildAppRenderContext({
    API,
    actionGroups: appActionGroups,
    aiAssistantState,
    appBusinessRuntime,
    appCoreRuntime,
    appMainState,
    authEntryState,
    companyContext,
    estimateWorkflowState,
    layout: {
      isCompactHeader,
      isMobile
    },
    materialNormsState,
    pageActions: {
      fileSrc,
      matchSearch,
      nextEstimateVersionFor,
      persistEstimate,
      showPreview
    },
    paymentUiState,
    refs: {
      chatEndRef,
      sidebarRef
    },
    shellOverlayState,
    supplyWorkflowState,
    ui: {
      C,
      aiNotice,
      aiNoticeIcon,
      aiNoticeText,
      badge,
      btnB,
      btnG,
      btnGr,
      btnO,
      btnR,
      btnState,
      card,
      darkMode,
      setDarkMode,
      inp,
      tbl,
      tblC,
      tblH
    },
    user
  });
  const errorBoundaryKey = `${user?.role || 'guest'}:${authEntryState.page || appMainState.activePage || 'app'}`;
  const maxAppReturnProps = {
    visible: isMaxReturnMode,
    onBack: () => {
      window.location.href = '/max-app?webSession=1';
    },
  };

  if (isMaxAppRoute) {
    return (
      <AppErrorBoundary resetKey="max-app" onLogout={appCoreRuntime.handleLogout}>
        <MaxQuickActionsPage />
      </AppErrorBoundary>
    );
  }

  if (earlyRoleRoute) {
    return (
      <AppErrorBoundary resetKey={errorBoundaryKey} onLogout={appCoreRuntime.handleLogout}>
        <AssignmentLink.Provider value={assignmentLink}>
          <RecordFocus.Provider value={recordFocus}>{earlyRoleRoute}</RecordFocus.Provider>
        </AssignmentLink.Provider>
      </AppErrorBoundary>
    );
  }

  return (
    <AppErrorBoundary resetKey={errorBoundaryKey} onLogout={appCoreRuntime.handleLogout}>
      <CompanyTimeZone.Provider value={companyContext.selectedCompanyId &&
        Number(appMainState.companyRequisites?.companyId)===Number(companyContext.selectedCompanyId)
        ? appMainState.companyRequisites.timeZone || 'Europe/Moscow' : 'Europe/Moscow'}>
        <AssignmentLink.Provider value={assignmentLink}>
          <RecordFocus.Provider value={recordFocus}>
            <AppAuthenticatedShell {...appShellProps} companyRequisites={appMainState.companyRequisites || {}} maxAppReturnProps={maxAppReturnProps} />
          </RecordFocus.Provider>
        </AssignmentLink.Provider>
      </CompanyTimeZone.Provider>
    </AppErrorBoundary>
  );
}
export default App;
