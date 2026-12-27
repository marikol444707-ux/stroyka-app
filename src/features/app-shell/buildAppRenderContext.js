import { buildAppMenuItems } from '../../components/AppMenuItems';
import AppPageFallback from '../../components/AppPageFallback';
import { ESTIMATE_PACKAGES, EXPENSE_CATEGORIES, SURFACES, UNITS } from '../../constants/catalogs';
import { PD_CONSENT_TEXT } from '../../constants/documentTemplates';
import { ROLE_LABELS } from '../../constants/roles';
import { createEstimatePageActions } from '../estimates/estimatePageActions';
import { canActivateEstimateForContext } from '../estimates/estimateAccess';
import { parseAiTaskPayload } from '../../utils/aiControlDescriptionUtils';
import { calcVat, daysInMonth, doPrint, generateQR, readApiResult } from '../../utils/appRuntimeUtils';
import { cableTypeOf, isCableName } from '../../utils/cableUtils';
import { normalizeDocDate, workDocDate } from '../../utils/documentFormatUtils';
import { EMPTY_ESTIMATE_CHANGE, isApprovedEstimateChangeStatus, signedEstimateChangeTotal } from '../../utils/estimateChangeUtils';
import {
  activeEstimateFromList,
  applyEstimateActivationState,
  buildEstimateMaterialSummary,
  buildEstimateWorkSummary,
  enrichEstimateMeasurementBasis,
  estimateDisplayVersion,
  estimateGroupKey,
  estimateImportedPlanMeasure,
  estimateIssueDomId,
  estimateItemDoneTotal,
  estimateItemMaterialSum,
  estimateItemTotal,
  estimateItemTypeMeta,
  estimateItemWorkSum,
  estimateKind,
  estimateMaterialPlanIssue,
  estimateMeasurementBasisMeta,
  estimateMeasurementBasisOf,
  estimatePackage,
  estimateSectionsOf as _sectionsOfEst,
  estimateTotal,
  estimateTypeIcon,
  estimateUpdatedTs,
  estimateVersionChain,
  estimateWorkKey,
  isArchivedEstimate,
  isEstimateMaterialItem,
  isEstimatePricelist,
  isEstimateWorkItem,
  isGlobalEstimateTemplate,
  normalizeEstimateImportSections,
  normalizeEstimateItemType,
  sameEstimateGroup
} from '../../utils/estimateUtils';
import { estimateQualityRows } from '../../utils/estimateReviewUtils';
import { exportToExcelFile } from '../../utils/exportUtils';
import {
  convertUnits,
  materialNormCanCreateSupply,
  materialNormCoverageComment,
  materialNormCoverageDisplayRows,
  materialNormCoverageExportRows,
  materialNormRuleForCalc,
  materialTitleForNormRule
} from '../../utils/materialNormUtils';
import { _normalizeUnit, denormalizeMeasure, fmtMeasure, normalizeMeasure, toNum } from '../../utils/measureUtils';
import { calcDoorArea, calcDoorReveals, calcWindowArea, calcWindowReveals } from '../../utils/roomMeasurementUtils';
import { estimateStatusView, materialControlStatus, materialNormCoverageMeta, materialNormStatus } from '../../utils/statusMetaUtils';
import { isSameSupplyMaterial, parseOfferItems, parseSupplyItems, supplyRequestOrigin, supplyUnitKey } from '../../utils/supplyUtils';
import { buildAppShellProps } from './buildAppShellProps';
import { buildEstimatesPageContext } from './buildEstimatesPageContext';
import { buildProjectsPageContext } from './buildProjectsPageContext';
import { renderAppEarlyRoleRoute } from './renderAppEarlyRoleRoute';

export function buildAppRenderContext({
  API,
  actionGroups = {},
  aiAssistantState = {},
  appBusinessRuntime = {},
  appCoreRuntime = {},
  appMainState = {},
  authEntryState = {},
  companyContext = {},
  estimateWorkflowState = {},
  layout = {},
  materialNormsState = {},
  pageActions = {},
  paymentUiState = {},
  refs = {},
  shellOverlayState = {},
  supplyWorkflowState = {},
  ui = {},
  user
}) {
  const {
    activePage,
    contracts,
    estimatesList,
    materials,
    notifications,
    projects,
    selectedEstimate,
    staff,
    setEstimatesList,
    setEstimatesTab,
    setSelectedEstimate
  } = appMainState;
  const {
    aiMessages,
    setAiInput,
    setAiLoading,
    setAiMessages
  } = aiAssistantState;
  const {
    estimateChatActiveEstimateIdRef,
    estimateChatHistoryLoading,
    estimateChatHistoryLoadingRef,
    estimateChatInput,
    estimateChatLoading,
    estimateChatMessages,
    estimateChatRequestRef,
    estimateVersionRequestRef,
    executionPriceFillPercent,
    newEstimate,
    setEstimateChatHistoryLoading,
    setEstimateChatInput,
    setEstimateChatLoading,
    setEstimateChatMessages,
    setEstimateVersions,
    setExecutionPriceFillPercent,
    setImportValidating,
    setImportValidationWarnings,
    setSelectedVersionsToCompare,
    setShowEstimateChat,
    setShowVersionHistory,
    setShowWorkAssignment
  } = estimateWorkflowState;
  const {
    setShowAiChat
  } = shellOverlayState;
  const {
    myNotifications,
    appendPhotos,
    checkinGeo,
    closeNotifications,
    confirmMaterialReceipt,
    getNotifPage,
    handleLogin,
    handleLogout,
    handleRegister,
    handleTwoFactorLogin,
    loadAll,
    loadPricelistItems,
    markMyNotificationsRead,
    navigateTo,
    notify,
    refreshData,
    returnMaterialToProject,
    saveProfile,
    selectableActiveProjects,
    sendCompanyChatMessage,
    toggleNotifications,
    uploadPhoto,
    visibleEstimatesForCurrentUser
  } = appCoreRuntime;
  const readMyNotifications = typeof myNotifications === 'function' ? myNotifications : () => [];
  const {
    activeEstimatesForProject,
    acceptAiTask,
    autoFillNormMaterialsForWork,
    autoReconcileEstimateChanges,
    buildEstimateDiffContent,
    capMaterialWriteoffQty,
    closeAiTask,
    computeNotifications,
    createAiTask,
    createEstimateReconciliation,
    estimateDiffBaseFor,
    customerActiveEstimateCount,
    estimateItemOptionsForProject,
    estimateListWithUpdatedEstimate,
    formatSignedRub,
    isLeadership,
    isMasterRole,
    isPersonalMaterialRole,
    loadEstimateDetails,
    materialAvailabilityMapForWork,
    applyMaterialOverNormReason,
    materialHintForProject,
    materialNameKey,
    materialNormForWork,
    materialNormOverrunReason,
    materialRowsAvailableForWork,
    materialSuggestionsForWork,
    materialWriteoffBlockMessage,
    prepareWorkMaterialGroups,
    openEstimateDiffPreview,
    openAiTaskAction,
    personalMaterialRowsForProject,
    projectPlanDone,
    projectRealProgress,
    queueEstimateDiffReviewTask,
    queueEstimateNormReviewTask,
    queueEstimateQualityReviewTask,
    removeEstimateWorkMaterial,
    removeSelectedWorkMaterial,
    renderMaterialWriteoffStatus,
    roleColor,
    roomMeasurementCheck,
    roomMeasurementMessage,
    submitAiTaskReport,
    updateEstimateWorkMaterialQty,
    updateSelectedWorkMaterialQty,
    upsertEstimateWorkMaterial,
    upsertSelectedWorkMaterial,
    workNeedsThicknessParam
  } = appBusinessRuntime;
  const {
    documentActions,
    personnelActions,
    pricelistActions,
    projectCrudActions,
    projectOperationActions,
    supplyActions,
    supplyPlanningUi,
    userAccessActions,
    warehouseActions,
    workJournalActions
  } = actionGroups;
  const {
    buildActContent,
    buildCableJournalContent,
    buildContractContent,
    buildHiddenActContent,
    buildPrescriptionContent,
    buildSupervisorMonthlyReport,
    buildSupplementaryAgreementContent,
    showStatement
  } = documentActions;
  const { addMasterWorks, submitEstimateWorkDone } = workJournalActions;
  const {
    createInvoiceFromOffer,
    createShipmentFromOffer,
    createSupplyReq,
    cancelSupply,
    fetchPriceHint,
  } = supplyActions;
  const {
    renderSupplyPlanningHint,
    renderSupplyRequestOrigin
  } = supplyPlanningUi;
  const {
    fileSrc,
    matchSearch,
    nextEstimateVersionFor
  } = pageActions;
  const {
    persistEstimate,
    showPreview
  } = pageActions;
  const {
    chatEndRef,
    sidebarRef
  } = refs;
  const {
    isCompactHeader,
    isMobile
  } = layout;
  const {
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
  } = ui;
  const notificationItems = readMyNotifications(notifications);
  const unreadNotifications = (Array.isArray(notificationItems) ? notificationItems : []).filter((n) => !n.read).length;
  const exportToExcel = exportToExcelFile;
  const allMenuItems = buildAppMenuItems();
  const pageFallback = <AppPageFallback C={C} card={card} isMobile={isMobile} />;

  const estimatePageActions = createEstimatePageActions({
    beginEstimateSave: appMainState.beginEstimateSave,
    hasUnsavedEstimateChanges: appMainState.hasUnsavedEstimateChanges,
    API,
    ROLE_LABELS,
    applyEstimateActivationState,
    aiMessages,
    autoReconcileEstimateChanges,
    buildEstimateDiffContent,
    contracts,
    createEstimateReconciliation,
    enrichEstimateMeasurementBasis,
    estimateDiffBaseFor,
    estimateItemMaterialSum,
    estimateItemTotal,
    estimateItemTypeMeta,
    estimateItemWorkSum,
    estimateChatActiveEstimateIdRef,
    estimateChatHistoryLoading,
    estimateChatHistoryLoadingRef,
    estimateChatInput,
    estimateChatLoading,
    estimateChatMessages,
    estimateChatRequestRef,
    estimateVersionRequestRef,
    estimateListWithUpdatedEstimate,
    estimateMeasurementBasisMeta,
    estimateMeasurementBasisOf,
    estimateQualityRows,
    executionPriceFillPercent,
    exportToExcel,
    estimatesList,
    isGlobalEstimateTemplate,
    isLeadership,
    canActivateEstimate: () => canActivateEstimateForContext(user, companyContext),
    isEstimateWorkItem,
    loadEstimateDetails,
    materials,
    newEstimate,
    nextEstimateVersionFor,
    normalizeEstimateImportSections,
    normalizeEstimateItemType,
    openEstimateDiffPreview,
    projects,
    queueEstimateDiffReviewTask,
    queueEstimateNormReviewTask,
    queueEstimateQualityReviewTask,
    readApiResult,
    sameEstimateGroup,
    selectedEstimate,
    setAiInput,
    setAiLoading,
    setAiMessages,
    setEstimateChatHistoryLoading,
    setEstimateChatInput,
    setEstimateChatLoading,
    setEstimateChatMessages,
    setEstimateVersions,
    setEstimatesList,
    setEstimatesTab,
    setExecutionPriceFillPercent,
    setImportValidating,
    setImportValidationWarnings,
    setSelectedEstimate,
    setSelectedVersionsToCompare,
    setShowAiChat,
    setShowEstimateChat,
    setShowVersionHistory,
    setShowWorkAssignment,
    showPreview,
    staff,
    toNum,
    user,
    companyContext,
  });

  const appShellUi = {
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
    isCompactHeader,
    isMobile,
    tbl,
    tblC,
    tblH
  };

  const appShellSelectors = {
    EMPTY_ESTIMATE_CHANGE,
    ESTIMATE_PACKAGES,
    _normalizeUnit,
    _sectionsOfEst,
    activeEstimateFromList,
    applyEstimateActivationState,
    buildEstimateMaterialSummary,
    buildEstimateWorkSummary,
    cableTypeOf,
    calcDoorArea,
    calcDoorReveals,
    calcVat,
    calcWindowArea,
    calcWindowReveals,
    convertUnits,
    daysInMonth,
    denormalizeMeasure,
    doPrint,
    enrichEstimateMeasurementBasis,
    estimateDisplayVersion,
    estimateGroupKey,
    estimateImportedPlanMeasure,
    estimateIssueDomId,
    estimateItemDoneTotal,
    estimateItemMaterialSum,
    customerActiveEstimateCount,
    estimateItemOptionsForProject,
    estimateItemTotal,
    estimateItemTypeMeta,
    estimateItemWorkSum,
    estimateKind,
    estimateMaterialPlanIssue,
    estimateMeasurementBasisMeta,
    estimateMeasurementBasisOf,
    estimatePackage,
    estimateQualityRows,
    estimateStatusView,
    estimateTotal,
    estimateTypeIcon,
    estimateUpdatedTs,
    estimateVersionChain,
    estimateWorkKey,
    exportToExcel,
    fileSrc,
    fmtMeasure,
    formatSignedRub,
    generateQR,
    isApprovedEstimateChangeStatus,
    isArchivedEstimate,
    isCableName,
    isEstimateMaterialItem,
    isEstimatePricelist,
    isEstimateWorkItem,
    isGlobalEstimateTemplate,
    isSameSupplyMaterial,
    materialControlStatus,
    materialNormCanCreateSupply,
    materialNormCoverageComment,
    materialNormCoverageDisplayRows,
    materialNormCoverageExportRows,
    materialNormCoverageMeta,
    materialNormRuleForCalc,
    materialNormStatus,
    materialTitleForNormRule,
    matchSearch,
    nextEstimateVersionFor,
    normalizeDocDate,
    normalizeEstimateImportSections,
    normalizeEstimateItemType,
    normalizeMeasure,
    parseAiTaskPayload,
    parseOfferItems,
    parseSupplyItems,
    readApiResult,
    sameEstimateGroup,
    signedEstimateChangeTotal,
    supplyRequestOrigin,
    supplyUnitKey,
    toNum,
    workDocDate
  };

  const earlyRoleRoute = renderAppEarlyRoleRoute({
    constants: { EXPENSE_CATEGORIES, PD_CONSENT_TEXT, ROLE_LABELS, SURFACES, UNITS },
    data: {
      companyContext,
      actions: {
        acceptAiTask, addMasterWorks, appendPhotos, applyMaterialOverNormReason, autoFillNormMaterialsForWork,
        checkinGeo, closeAiTask, closeNotifications, confirmMaterialReceipt, createAiTask,
        createInvoiceFromOffer, createShipmentFromOffer, createSupplyReq, cancelSupply, fetchPriceHint,
        getNotifPage, handleLogin, handleLogout, handleRegister, handleTwoFactorLogin,
        loadAll, loadPricelistItems, markMyNotificationsRead, myNotifications: readMyNotifications, navigateTo,
        materialNormOverrunReason, materialWriteoffBlockMessage, prepareWorkMaterialGroups,
        notify, openAiTaskAction, refreshData, removeEstimateWorkMaterial, removeSelectedWorkMaterial,
        renderMaterialWriteoffStatus, renderSupplyPlanningHint, renderSupplyRequestOrigin,
        returnMaterialToProject, roleColor, saveProfile,
        selectableActiveProjects, sendCompanyChatMessage, showPreview, submitEstimateWorkDone,
        submitAiTaskReport,
        toggleNotifications, updateEstimateWorkMaterialQty,
        updateSelectedWorkMaterialQty, uploadPhoto, upsertEstimateWorkMaterial,
        upsertSelectedWorkMaterial, visibleEstimatesForCurrentUser
      },
      appMainState,
      authEntryState,
      builders: {
        buildActContent, buildCableJournalContent, buildContractContent, buildHiddenActContent,
        buildPrescriptionContent, buildSupervisorMonthlyReport,
        buildSupplementaryAgreementContent, showStatement
      },
      materialRuntime: {
        capMaterialWriteoffQty, isPersonalMaterialRole, materialAvailabilityMapForWork, materialHintForProject,
        materialNameKey, materialNormForWork, materialRowsAvailableForWork,
        materialSuggestionsForWork, personalMaterialRowsForProject, workNeedsThicknessParam
      },
      paymentUiState,
      projectRuntime: {
        getProjectWorkPackageOptions: appBusinessRuntime.getProjectWorkPackageOptions,
        activeEstimatesForProject, computeNotifications, projectPlanDone, roomMeasurementCheck,
        roomMeasurementMessage
      },
      supplyWorkflowState,
      user
    },
    pageFallback,
    selectors: {
      cableTypeOf, doPrint, estimateItemDoneTotal, estimateItemMaterialSum, estimateItemTotal,
      estimatePackage, estimateWorkKey, fileSrc, fmtMeasure, isApprovedEstimateChangeStatus,
      isMasterRole, matchSearch, materialControlStatus, materialNormStatus, normalizeMeasure,
      parseSupplyItems, projectRealProgress, sectionsOfEstimate: _sectionsOfEst,
      supplyRequestOrigin, toNum, unreadNotifications
    },
    ui: { API, C, badge, btnB, btnG, btnGr, btnO, btnR, card, darkMode, inp, isMobile, tbl, tblC, tblH }
  });

  if (earlyRoleRoute) {
    return {
      appShellProps: null,
      earlyRoleRoute
    };
  }

  const estimatesPageContext = buildEstimatesPageContext({
    API,
    actions: { exportToExcel, persistEstimate, showPreview },
    appMainState,
    businessRuntime: appBusinessRuntime,
    companyContext,
    coreRuntime: appCoreRuntime,
    estimatePageActions,
    estimateWorkflowState,
    layout: { isMobile },
    materialNormsState,
    selectors: appShellSelectors,
    ui: appShellUi,
    user
  });

  const projectsPageContext = buildProjectsPageContext({
    API,
    actions: { showPreview,
      setEstimateProjectFilter: materialNormsState.setEstimateProjectFilter,
      estimateSearch: materialNormsState.estimateSearch,
      setEstimateSearch: materialNormsState.setEstimateSearch,
      focusEstimatePosition: (id, si, idx) => {
      estimateWorkflowState.setShowEstimateIssuesOnly(false);
      estimateWorkflowState.setEstimateIssueFocusKey(estimateIssueDomId(id,si,idx));
    }},
    appMainState,
    businessRuntime: appBusinessRuntime,
    companyContext,
    coreRuntime: appCoreRuntime,
    documentActions,
    layout: { isMobile },
    paymentUiState,
    projectCrudActions,
    projectOperationActions,
    selectors: appShellSelectors,
    ui: appShellUi,
    user,
    warehouseActions,
    workJournalActions
  });

  const appShellProps = buildAppShellProps({
    API,
    activePage,
    aiAssistantState,
    allMenuItems,
    appMainState,
    authEntryState,
    businessRuntime: appBusinessRuntime,
    companyContext,
    coreRuntime: appCoreRuntime,
    dashboardActions: { showPreview },
    documentActions,
    estimatePageActions,
    estimateWorkflowState,
    estimatesPageContext,
    layout: { isCompactHeader, isMobile },
    materialNormsState,
    pageFallback,
    paymentUiState,
    personnelActions,
    pricelistActions,
    projectCrudActions,
    projectOperationActions,
    projectsPageContext,
    refs: { chatEndRef, sidebarRef },
    selectors: appShellSelectors,
    shellOverlayState,
    supplyActions,
    supplyPlanningUi,
    supplyWorkflowState,
    ui: appShellUi,
    user,
    userAccessActions,
    warehouseActions,
    workJournalActions
  });

  return {
    appShellProps,
    earlyRoleRoute
  };
}
