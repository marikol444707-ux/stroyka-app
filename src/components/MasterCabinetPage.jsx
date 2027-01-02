import { executorChangeNotice } from '../features/master-cabinet/executorChangeNotice';
import { businessDate, useCompanyZone } from '../utils/moscowTime';
import { materialPersonMatches } from '../utils/materialPersonIdentity';
import { askText } from '../utils/actionDialogs';
import SubmitButton from './common/SubmitButton';
import { matchingPipeDiameter, normExtractDiameters } from '../utils/materialNormUtils';
import { commandUuid } from '../utils/commandUuid';
import WorkerProjectChat from '../features/projects/WorkerProjectChat';
import { executorAmounts, ownsJournal, recentExecutorWorks, workStatus } from '../features/master-cabinet/recentExecutorWorks';
import { estimateMutationPayload, readEstimateMutationResponse } from '../features/estimates/estimateSaveClient';
import { pricelistAssignments, workerPriceItems } from '../features/work-material-accounting/pricelistAssignments';
import { matchesAssignedWork } from '../features/work-assignment/matchesAssignedWork';
import ManualWorkAssignmentsPanel from '../features/work-assignment/ManualWorkAssignmentsPanel';
import { isManualOffEstimateWork, manualWorkerAssignments } from '../features/work-assignment/manualWorkerAssignments';
import WorkSubmitButton from '../features/work-journal/WorkSubmitButton';
import { clearSubmittedDrafts } from '../features/work-material-accounting/workDrafts';
import { workMaterialAccountingEnabled, workMaterialChoices } from '../features/work-material-accounting/materialSources';
import { sendWorkBatch, clearWorkBatch, pendingWorkBatch, workBatchScope } from '../features/work-material-accounting/workCommands';
import WorkSubmissionRecovery from '../features/work-material-accounting/WorkSubmissionRecovery';
import { WORK_SUBMIT_NOTICE } from '../features/work-journal/workJournalActions';
import { workOrderLabel } from '../features/work-journal/workOrderLabel';
import WorkAcceptancePanel from '../features/work-acceptance/WorkAcceptancePanel';
import { AccountAccessButton } from '../features/account/AccountProfileModal';
import WorkMaterialAccountingPanel from '../features/work-material-accounting/WorkMaterialAccountingPanel';
import ContractSettlementPanel from '../features/work-material-accounting/ContractSettlementPanel';
import React from 'react';
import ExecutorDay from '../features/master-cabinet/ExecutorDay';
import { useCompanyPdContext } from '../features/pd-consent/useCompanyPdContext';
import {
  Briefcase,
  ClipboardList,
  LogOut,
  MapPin,
  Package,
  Plus,
  ShoppingCart,
} from 'lucide-react';
import CompanyChatPage from './CompanyChatPage';
import AssignmentsPage from './AssignmentsPage';
import ImagePreviewModal from './ImagePreviewModal';
import MasterCablePage from './MasterCablePage';
import MasterDocumentsPage from './MasterDocumentsPage';
import MasterHistoryPage from './MasterHistoryPage';
import MasterMaterialsPage from './MasterMaterialsPage';
import MasterSupplyPage from './MasterSupplyPage';
import MasterWorkJournalPhotoField from './MasterWorkJournalPhotoField';
import MyExpensesPage, { personalExpenses } from './MyExpensesPage';
import NotificationsDropdown from './NotificationsDropdown';
import OwnExpenseFormModal from './OwnExpenseFormModal';
import PhotoAttachmentField from './PhotoAttachmentField';
import PreviewModal from './PreviewModal';
import DocumentRecognitionPanel from './DocumentRecognitionPanel';
import { profileNeedsReveal, revealMasterProfile } from '../utils/personalDataAccess';
import { formatRub } from '../utils/formatMoney';
import { ruCount } from '../utils/ruPlural';
import { formatRuDate } from '../utils/ruDate';

const GENERAL_WORK_ROOM_NAME = 'Без помещения';
const MASTER_WORKS_INITIAL_VISIBLE = 35;
const MASTER_WORKS_VISIBLE_STEP = 35;

const workCount = rows => ruCount(rows.length, 'работа', 'работы', 'работ');

const estimatePackageName = (estimate) => estimate?.workPackage || estimate?.work_package || 'Основная';
const estimateCoordinateKey = (estimate, sectionIndex, itemIndex) => (
  String(estimate?.id || '') + ':' + sectionIndex + ':' + itemIndex
);
const estimateItemKeyForRow = (estimate, sectionIndex, itemIndex, item) => (
  item?.estimateItemKey ||
  item?.estimate_item_key ||
  item?.workKey ||
  item?.work_key ||
  item?.key ||
  item?.id ||
  estimateCoordinateKey(estimate, sectionIndex, itemIndex)
);
// Imported rows get a display workKey. The issued naryad stores the original
// source key. A worker estimate is compacted, so a coordinate rebuilt from
// the visible indexes would point at a neighboring row.
export const estimateRowMatchKeys = (estimate, sectionIndex, itemIndex, item) => {
  const explicit = String(item?.estimateItemKey || item?.estimate_item_key || '').trim();
  const values = explicit
    ? [explicit, item?.id, item?.workKey, item?.work_key, item?.key]
    : [
      estimateCoordinateKey(estimate, sectionIndex, itemIndex),
      item?.id,
      item?.workKey,
      item?.work_key,
      item?.key,
      estimateItemKeyForRow(estimate, sectionIndex, itemIndex, item),
    ];
  return [...new Set(values.map(value => String(value || '').trim()).filter(Boolean))];
};
const estimateIsActive = (estimate) => String(estimate?.status || 'Активная').toLowerCase() === 'активная';
const estimateItemIsMaterial = (item) => {
  const itemType = String(item?.type || item?.itemType || item?._type || '').toLowerCase();
  if (itemType.includes('материал') || itemType === 'material' || itemType === 'materials' || itemType === 'resource') return true;
  return Number(item?.priceMaterial || item?.materialPrice || item?.materialTotal || 0) > 0 &&
    Number(item?.priceWork || item?.workPrice || item?.workTotal || 0) <= 0;
};

export const resolveMasterContractDocument = ({
  user = {},
  selectedProject = null,
  contracts = [],
  brigadeContracts = [],
  brigadeContractItems = [],
} = {}) => {
  const userId = Number(user.id);
  const userNameKey = String(user.name || '').trim().toLowerCase();
  const belongsToUser = (contract, identity) => {
    if (selectedProject) {
      const company = contract.companyId ?? contract.company_id;
      const projectCompany = selectedProject.companyId ?? selectedProject.company_id;
      if (company && projectCompany && Number(company) !== Number(projectCompany)) return false;
      const id = contract.projectId ?? contract.project_id;
      const name = contract.projectName ?? contract.project_name ?? contract.project;
      if (id ? Number(id) !== Number(selectedProject.id) : name !== selectedProject.name) return false;
    }
    if (!Number.isInteger(userId) || userId <= 0) return false;
    const ownerId = Number(
      contract.masterId ?? contract.master_id ?? contract.contractorId ?? contract.contractor_id ?? 0
    );
    if (!Number.isInteger(ownerId) || ownerId < 0) return false;
    if (ownerId > 0) return ownerId === identity;
    return Boolean(
      userNameKey && String(contract.brigadeName || contract.masterName || '').trim().toLowerCase() === userNameKey
    );
  };
  const staffId = Number(user.staffId || user.staff_id || userId);
  const staffContract = (Array.isArray(contracts) ? contracts : []).find(item => belongsToUser(item, staffId)) || null;
  const brigadeContract = (Array.isArray(brigadeContracts) ? brigadeContracts : []).find(item => belongsToUser(item, userId)) || null;
  const contract = staffContract || brigadeContract;
  const items = !staffContract && brigadeContract
    ? (Array.isArray(brigadeContractItems) ? brigadeContractItems : []).filter((item) => (
      Number(item.contractId ?? item.contract_id) === Number(brigadeContract.id)
    ))
    : [];

  return {contract, items};
};

const actWorkIds = (act) => {
  const value = act?.workJournalIds ?? act?.work_journal_ids;
  if (Array.isArray(value)) return value.map(Number).filter(id => id > 0);
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(Number).filter(id => id > 0) : [];
  } catch {
    return [];
  }
};

export const actBelongsToMaster = (act, user = {}, works = []) => {
  const staffCardId = Number(user.staffId || user.staff_id);
  const id = Number(act?.masterId || act?.master_id);
  if (id > 0 && (id === Number(user.id) || (staffCardId > 0 && id === staffCardId))) return true;
  const name = String(act?.masterName || act?.master_name || '').trim().toLowerCase();
  const userName = String(user.name || '').trim().toLowerCase();
  if (name && name === userName) return true;
  const ownWorkIds = new Set((works || []).filter(work => (
    Number(work.masterId || work.master_id) === Number(user.id)
    || (staffCardId > 0 && Number(work.masterId || work.master_id) === staffCardId)
    || String(work.masterName || work.master_name || '').trim().toLowerCase() === userName
  )).map(work => Number(work.id)).filter(workId => workId > 0));
  return actWorkIds(act).some(workId => ownWorkIds.has(workId));
};

export const masterEarnedAmount = (pieceworkTotal, acceptedTotal) => {
  const piecework = Number(pieceworkTotal) || 0;
  return piecework > 0 ? piecework : (Number(acceptedTotal) || 0);
};

const emptyExtraWork = {
  changeType: 'Работа вне сметы', description: '', quantity: '', unit: 'шт',
  workPackage: '', reason: '', notes: '', photoUrl: '', roomId: '',
};

export default function MasterCabinetPage(props) {
  const businessZone = useCompanyZone();
  const pdContext = useCompanyPdContext(props.API);
  const [showProjectPicker, setShowProjectPicker] = React.useState(false);
  const [acceptanceJournal, setAcceptanceJournal] = React.useState(null);
  const [materialJournal, setMaterialJournal] = React.useState(null);
  const [settlementContract, setSettlementContract] = React.useState(null);
  const [showEstimateChangeForm, setShowEstimateChangeForm] = React.useState(false);
  const [dailyWorkReview, setDailyWorkReview] = React.useState(null);
  const [dailyWorkError, setDailyWorkError] = React.useState('');
  const [workSubmitNotice, setWorkSubmitNotice] = React.useState('');
  React.useEffect(() => {
    const onNotice = (event) => setWorkSubmitNotice(String(event.detail || ''));
    window.addEventListener(WORK_SUBMIT_NOTICE, onNotice);
    return () => window.removeEventListener(WORK_SUBMIT_NOTICE, onNotice);
  }, []);
  const [dailyWorkSubmitting, setDailyWorkSubmitting] = React.useState(false);
  const [estimateWorkVisibleLimit, setEstimateWorkVisibleLimit] = React.useState(MASTER_WORKS_INITIAL_VISIBLE);
  const [workPhotoUploads, setWorkPhotoUploads] = React.useState(0);
  const onWorkPhotoBusy = React.useCallback(busy => {
    setWorkPhotoUploads(count => Math.max(0, count + (busy ? 1 : -1)));
  }, []);
  const selectedCompanyId = props.companyContext?.selectedCompanyId || '';
  const [dailyWorkActDraft, setDailyWorkActDraft] = React.useState({
    date: businessDate(new Date(), businessZone),
    comment: '',
    photoUrl: '',
  });
  const [activeEstimateMaterialKey, setActiveEstimateMaterialKey] = React.useState('');
  const [estimateChangeDraft, setEstimateChangeDraft] = React.useState(emptyExtraWork);
  const [changePhotoBusy, setChangePhotoBusy] = React.useState(false);
  const [failedChangePhotos, setFailedChangePhotos] = React.useState([]);
  const [changeSending, setChangeSending] = React.useState(false);
  const [changeError, setChangeError] = React.useState('');
  const changeScope = React.useRef({});

  const changeBlocked = changePhotoBusy || failedChangePhotos.length > 0 || changeSending;
  const estimateDraftValueRef = React.useRef({});
  const {
    API,
    C,
    EXPENSE_CATEGORIES,
    PD_CONSENT_TEXT,
    ROLE_LABELS,
    SURFACES,
    UNITS,
    accountablePayments,
    activePage,
    aiTasks = [],
    acceptAiTask,
    addMasterWorks,
    appendPhotos,
    applyMaterialOverNormReason,
    badge,
    brigadeContracts = [],
    brigadeContractItems,
    buildActContent,
    buildCableJournalContent,
    buildContractContent,
    buildHiddenActContent,
    btnB,
    btnG,
    btnGr,
    btnO,
    btnR,
    cableJournal,
    cableTypeOf,
    capMaterialWriteoffQty,
    card,
    checkinGeo,
    closeNotifications,
    companyChatMessage,
    companyMessages,
    confirmMaterialReceipt,
    contracts,
    closeAiTask,
    createAiTask,
    createSupplyReq,
    denormalizeMeasure,
    doPrint,
    estimateDoneDrafts,
    estimateWorkKey,
    estimateWorkMaterials,
    estimateWorkParams,
    estimatesList,
    visibleEstimatesForCurrentUser,
    expandedProject,
    fileSrc,
    fmtMeasure,
    getNotifPage,
    handleLogout,
    hiddenActs,
    inp,
    interimActs,
    isMobile,
    isPersonalMaterialRole = () => false,
    listSearch,
    loadAll,
    loadPricelistItems,
    markMyNotificationsRead,
    masterProfile,
    masterProfiles,
    masterProjectId,
    matchSearch,
    materialAvailabilityMapForWork,
    materialControlStatus,
    materialHintForProject,
    materialNameKey,
    materialNormForWork,
    materialNormOverrunReason,
    materialNormStatus,
    materialRowsAvailableForWork,
    materialSuggestionsForWork,
    materialWriteoffBlockMessage,
    prepareWorkMaterialGroups,
    materialTransfers,
    myNotifications,
    navigateTo,
    newOwnExpense,
    newSupplyReq,
    normalizeMeasure,
    notifications,
    notify,
    openAiTaskAction,
    ownExpenses,
    pdConsents,
    personalMaterialRowsForProject,
    piecework,
    priceHints,
    pricelistItems: directoryItems,
    projects,
    renderMaterialWriteoffStatus,
    renderSupplyPlanningHint,
    renderSupplyRequestOrigin,
    refreshData,
    returnMaterialToProject,
    roleColor,
    roomMeasurementCheck,
    roomMeasurementMessage,
    rooms,
    saveProfile,
    selectableActiveProjects,
    selectedBrigadeContract,
    selectedWorks,
    setActivePage,
    setCompanyChatMessage,
    setEstimateDoneDrafts,
    setEstimateWorkMaterials,
    setEstimateWorkParams,
    setExpandedProject,
    setListSearch,
    setMasterProjectId,
    setNewOwnExpense,
    setNewSupplyReq,
    setNotifications,
    setProfileData,
    setReportingPayment,
    setSelectedWorks,
    setShowNotifications,
    setShowOwnExpenseForm,
    setShowPhotoModal,
    setShowProfileForm,
    setShowSupplyForm,
    setSupplyCollapsedProjects,
    setUser,
    sendCompanyChatMessage,
    showNotifications,
    showOwnExpenseForm,
    showPhotoModal,
    showPreview,
    showProfileForm,
    showSupplyForm,
    submitAiTaskReport,
    submitEstimateWorkDone,
    supplyCollapsedProjects,
    supplyRequestOrigin,
    supplyRequests,
    toNum,
    toggleNotifications,
    tools,
    unreadNotifications,
    unexpectedWorksList = [],
    updateEstimateWorkMaterialQty,
    updateSelectedWorkMaterialQty,
    uploadPhoto,
    upsertEstimateWorkMaterial,
    upsertSelectedWorkMaterial,
    user,
    users,
    workJournal,
    profileData,
    previewContent,
    previewTitle,
    setPreviewContent,
    parseSupplyItems,
    fetchPriceHint,
    removeEstimateWorkMaterial,
    removeSelectedWorkMaterial,
    setEditingAct,
    setHiddenActs,
  } = props;

  const change = React.useMemo(() => ({company: selectedCompanyId, project: masterProjectId, author: user.id}),
    [masterProjectId, selectedCompanyId, user.id]);
  React.useLayoutEffect(() => {
    changeScope.current = change;
    setEstimateChangeDraft(emptyExtraWork);
    setShowEstimateChangeForm(false);
    setChangePhotoBusy(false);
    setFailedChangePhotos([]);
    setChangeSending(false);
    setChangeError('');
    return () => { changeScope.current = {}; };
  }, [change]);

  React.useEffect(() => {
    setEstimateWorkVisibleLimit(MASTER_WORKS_INITIAL_VISIBLE);
    setDailyWorkError('');
  }, [masterProjectId]);

  const safeToNum = typeof toNum === 'function' ? toNum : (value) => {
    if (value === null || value === undefined || value === '') return 0;
    const parsed = Number(String(value).replace(',', '.').replace(/\s+/g, ''));
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const safeNormalizeMeasure = typeof normalizeMeasure === 'function'
    ? normalizeMeasure
    : (qty, unit) => ({ qty: safeToNum(qty), unit: unit || '', factor: 1 });
  const safeDenormalizeMeasure = typeof denormalizeMeasure === 'function'
    ? denormalizeMeasure
    : (qty) => safeToNum(qty);
  const baseMeasure = typeof fmtMeasure === 'function'
    ? fmtMeasure
    : (qty, unit) => String(safeToNum(qty)) + ' ' + (unit || '');
  const safeFmtMeasure = (qty,unit) => baseMeasure(qty,unit).replace(/(\d[\s ]+(?:м[²³23]?|кг|шт))(?=трубопровод)/gi,'$1 ');
  const needsThicknessParam = typeof props.workNeedsThicknessParam === 'function'
    ? props.workNeedsThicknessParam
    : () => false;
  const fillNormMaterialsForWork = typeof props.autoFillNormMaterialsForWork === 'function'
    ? props.autoFillNormMaterialsForWork
    : (_projectName, _workName, _sectionName, _workQty, _workUnit, currentMaterials = []) => currentMaterials;
  const syncEstimateNormMaterials = (workKey, project, item, displayQty, doneQty, paramsOverride = null) => {
    if (!project) return;
    const nextDelta = Math.max(0, safeDenormalizeMeasure(displayQty, item.unit) - safeToNum(doneQty));
    const currentParams = paramsOverride || estimateWorkParams[workKey] || {};
    setEstimateWorkMaterials(prev => ({
      ...prev,
      [workKey]: fillNormMaterialsForWork(project.name, item.name, item.section, nextDelta, item.unit, prev[workKey] || [], { ...currentParams, workPackage: item.workPackage, estimateId: item.estId }),
    }));
  };
  const workMaterialRowsCache = new Map();
  const workMaterialAvailabilityCache = new Map();
  const workMaterialSuggestionsCache = new Map();
  const workMaterialCacheKey = (...parts) => parts.map(part => String(part || '').trim().toLowerCase()).join('\n');
  const getWorkMaterialRows = (projectName, workPackage) => {
    const key = workMaterialCacheKey(projectName, workPackage);
    if (!workMaterialRowsCache.has(key)) {
      workMaterialRowsCache.set(
        key,
        typeof materialRowsAvailableForWork === 'function'
          ? materialRowsAvailableForWork(projectName, workPackage)
          : [],
      );
    }
    return workMaterialRowsCache.get(key);
  };
  const getWorkMaterialAvailability = (projectName, workPackage) => {
    const key = workMaterialCacheKey(projectName, workPackage);
    if (!workMaterialAvailabilityCache.has(key)) {
      workMaterialAvailabilityCache.set(
        key,
        typeof materialAvailabilityMapForWork === 'function'
          ? materialAvailabilityMapForWork(projectName, workPackage)
          : {},
      );
    }
    return workMaterialAvailabilityCache.get(key);
  };
  const getWorkMaterialSuggestions = (project, workName, sectionName, workPackage) => {
    const key = workMaterialCacheKey(project?.companyId, project?.id, workName, sectionName, workPackage);
    if (!workMaterialSuggestionsCache.has(key)) {
      workMaterialSuggestionsCache.set(
        key,
        typeof materialSuggestionsForWork === 'function'
          ? materialSuggestionsForWork(project, workName, sectionName, workPackage)
          : [],
      );
    }
    return workMaterialSuggestionsCache.get(key);
  };
  const commitEstimateDoneDraft = (workKey, value) => {
    estimateDraftValueRef.current[workKey] = value;
    setEstimateDoneDrafts(prev => {
      if (prev[workKey] === value) return prev;
      return { ...prev, [workKey]: value };
    });
  };
  const userAssignedPackages = React.useMemo(() => (
    Array.isArray(user?.assignedPackages)
      ? user.assignedPackages.filter(Boolean)
      : (Array.isArray(user?.assigned_packages) ? user.assigned_packages.filter(Boolean) : [])
  ), [user?.assignedPackages, user?.assigned_packages]);
  const getMaterialChoices = (projectName, target) => {
    // The sign-in profile can still describe the default company. The API
    // authorizes issues against the membership of the selected company.
    const membership = props.companyContext?.selectedCompany;
    const assigned = membership
      ? (Number(membership.companyId) === Number(selectedCompanyId) && Array.isArray(membership.assignedPackages)
        ? membership.assignedPackages : [])
      : userAssignedPackages;
    return workMaterialChoices(target, isPersonalMaterialRole() ? assigned : [],
      source => getWorkMaterialRows(projectName, source));
  };
  const visibleEstimatesList = React.useMemo(() => (
    typeof visibleEstimatesForCurrentUser === 'function'
      ? visibleEstimatesForCurrentUser(estimatesList || [])
      : (estimatesList || [])
  ), [visibleEstimatesForCurrentUser, estimatesList]);
  const masterEstimateWorkState = React.useMemo(() => {
    if (!masterProjectId) {
      return { projectName: '', myItems: [], hasActiveEstimate: false };
    }
    const projectName = projects.find(project => project.id === Number(masterProjectId))?.name || '';
    const projectEstimates = visibleEstimatesList.filter(estimate => (estimate.projectName || estimate.project_name) === projectName);
    const assignedContractItems = Array.isArray(brigadeContractItems) ? brigadeContractItems : [];
    const contractItemsByPackageAndKey = new Map();
    const contractItemsByPackageAndName = new Map();
    const addContractIndex = (map, key, contractItem) => {
      if (!key) return;
      const list = map.get(key) || [];
      list.push(contractItem);
      map.set(key, list);
    };
    assignedContractItems.forEach(contractItem => {
      if (isManualOffEstimateWork(contractItem)) return;
      const contractPackage = String(contractItem.workPackage || contractItem.work_package || '').trim();
      if (!contractPackage) return;
      const contractKey = String(contractItem.estimateItemKey || contractItem.estimate_item_key || '').trim();
      const contractName = String(contractItem.name || contractItem.description || '').trim().toLowerCase();
      addContractIndex(contractItemsByPackageAndKey, contractPackage + '\n' + contractKey, contractItem);
      addContractIndex(contractItemsByPackageAndName, contractPackage + '\n' + contractName, contractItem);
    });
    const myItems = [];
    projectEstimates.forEach(estimate => (estimate.sections || []).forEach((section, sectionIndex) => (section.items || []).forEach((item, itemIndex) => {
      if (!estimateIsActive(estimate) || estimateItemIsMaterial(item)) return;
      const itemPackage = estimatePackageName(estimate);
      const packageAllowed = userAssignedPackages.length > 0 && userAssignedPackages.includes(itemPackage);
      const namedToMe = item.brigadeName && (item.brigadeName === user?.name || (user?.brigade && item.brigadeName === user.brigade));
      const itemKeys = estimateRowMatchKeys(estimate, sectionIndex, itemIndex, item);
      const itemKey = itemKeys[0] || '';
      const itemName = String(item.name || '').trim().toLowerCase();
      const sectionName = String(section.name || '').trim().toLowerCase();
      const itemUnit = String(item.unit || '').trim().toLowerCase();
      const contractCandidates = [
        ...itemKeys.flatMap(key => contractItemsByPackageAndKey.get(itemPackage + '\n' + key) || []),
        ...(itemName ? (contractItemsByPackageAndName.get(itemPackage + '\n' + itemName) || []) : []),
      ];
      const seenContractCandidates = new Set();
      const assignedContractItem = contractCandidates.find(contractItem => {
        if (seenContractCandidates.has(contractItem)) return false;
        seenContractCandidates.add(contractItem);
        return itemKeys.some(key => matchesAssignedWork(contractItem, {projectName, itemKey: key, itemName, sectionName, itemUnit}));
      });
      if ((assignedContractItems.length > 0 && assignedContractItem) || (assignedContractItems.length === 0 && (packageAllowed || namedToMe))) {
        myItems.push({
          ...item,
          estId: estimate.id,
          estName: estimate.name,
          workPackage: itemPackage,
          sectionIdx: sectionIndex,
          itemIdx: itemIndex,
          section: section.name,
          quantity: assignedContractItem?.quantity ?? item.quantity,
          doneQuantity: assignedContractItem?.doneQuantity ?? assignedContractItem?.done_quantity ?? item.doneQuantity,
          estimateItemKey: assignedContractItem?.estimateItemKey || assignedContractItem?.estimate_item_key || itemKey,
          contractItemId: assignedContractItem?.id || null,
          orderLabel: workOrderLabel(assignedContractItem),
          executionPricePerUnit: assignedContractItem?.priceBrigade || item.executionPricePerUnit,
        });
      }
    })));
    return {
      projectName,
      myItems,
      hasActiveEstimate: projectEstimates.some(estimate => estimateIsActive(estimate)),
    };
  }, [
    brigadeContractItems,
    masterProjectId,
    projects,
    user?.brigade,
    user?.name,
    userAssignedPackages,
    visibleEstimatesList,
  ]);

  const profilePatchFromRecognition = (result) => {
    const extracted = result?.extracted || {};
    const legalText = String(extracted.legalForm || extracted.docType || '').toLowerCase();
    const patch = {
      fullName: extracted.counterpartyName || '',
      passport: extracted.passportData || '',
      inn: extracted.inn || '',
      bankAccount: extracted.bankAccount || '',
      bankName: extracted.bank || '',
      bankBik: extracted.bik || '',
      bankCorr: extracted.corrAccount || '',
      ogrnip: extracted.ogrn || '',
      ogrn: extracted.ogrn || '',
      kpp: extracted.kpp || '',
      legalAddress: extracted.legalAddress || '',
      signatoryName: extracted.signatoryName || '',
      signatoryPosition: extracted.signatoryPosition || '',
      signatoryBasis: extracted.signatoryBasis || '',
      specialization: extracted.workType || '',
    };
    if (legalText.includes('ип')) patch.contractType = 'ИП';
    if (legalText.includes('самозан')) patch.contractType = 'Самозанятый';
    if (legalText.includes('физ')) patch.contractType = 'ГПХ';
    return Object.fromEntries(Object.entries(patch).filter(([, value]) => value));
  };

  if (showProfileForm) {
    return (
      <div className="safe-page" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh', backgroundColor: C.bg, '--safe-pad-top': '20px', '--safe-pad-x': '20px', '--safe-pad-bottom': '20px' }}>
        <div style={{ ...card, padding: '40px', width: '500px', maxHeight: '90vh', overflowY: 'auto' }}>
          <h2 style={{ textAlign: 'center', color: C.text, marginBottom: '25px', fontSize: '22px', fontWeight: '800' }}>
            {user.role === 'субподрядчик' ? '🔩 Заполните профиль субподрядчика' : '👷 Заполните профиль'}
          </h2>
          <input placeholder="ФИО *" value={profileData.fullName} onChange={e => setProfileData({ ...profileData, fullName: e.target.value })} style={inp} />
          <input placeholder="Телефон *" value={profileData.phone} onChange={e => setProfileData({ ...profileData, phone: e.target.value })} style={inp} />
          <p style={{ color: C.textSec, fontSize: '13px', lineHeight: 1.45, margin: '0 0 12px' }}>Оператор персональных данных — {pdContext.company?.fullName || pdContext.company?.name || props.companyContext?.selectedCompany?.companyName || 'пригласившая вас компания'}. Данные нужны для связи, учёта работ и оформления договора. Сейчас достаточно ФИО и телефона. Остальное можно заполнить позже в разделе «Документы».</p>
          <input placeholder="Паспорт серия и номер" value={profileData.passport} onChange={e => setProfileData({ ...profileData, passport: e.target.value })} style={inp} />
          {profileNeedsReveal(profileData) && <button type="button" onClick={async () => {
            const reason = (await askText('Зачем нужно показать персональные данные?'));
            const text = String(reason || '').trim();
            if (text.length < 3) return;
            revealMasterProfile(API, user.id, {reason: text}).then((full) => setProfileData((prev) => ({...prev, ...full}))).catch((error) => alert(error.message || 'Не удалось показать данные'));
          }} style={btnB}>Показать</button>}
          <input placeholder="ИНН" value={profileData.inn} onChange={e => setProfileData({ ...profileData, inn: e.target.value })} style={inp} />
          <select value={profileData.contractType} onChange={e => setProfileData({ ...profileData, contractType: e.target.value })} style={inp}>
            <option>ГПХ</option>
            <option>ИП</option>
            <option>Самозанятый</option>
            <option>ООО</option>
          </select>
          {profileData.contractType === 'ИП' && (
            <input placeholder="ОГРНИП" value={profileData.ogrnip} onChange={e => setProfileData({ ...profileData, ogrnip: e.target.value })} style={inp} />
          )}
          {profileData.contractType === 'ООО' && <>
            <input placeholder="КПП" value={profileData.kpp} onChange={e => setProfileData({ ...profileData, kpp: e.target.value })} style={inp} />
            <input placeholder="ОГРН" value={profileData.ogrn} onChange={e => setProfileData({ ...profileData, ogrn: e.target.value })} style={inp} />
            <input placeholder="Юридический адрес" value={profileData.legalAddress} onChange={e => setProfileData({ ...profileData, legalAddress: e.target.value })} style={inp} />
            <input placeholder="ФИО подписанта" value={profileData.signatoryName} onChange={e => setProfileData({ ...profileData, signatoryName: e.target.value })} style={inp} />
            <input placeholder="Должность подписанта" value={profileData.signatoryPosition} onChange={e => setProfileData({ ...profileData, signatoryPosition: e.target.value })} style={inp} />
            <input placeholder="Основание полномочий" value={profileData.signatoryBasis} onChange={e => setProfileData({ ...profileData, signatoryBasis: e.target.value })} style={inp} />
          </>}
          <input placeholder="Номер счёта" value={profileData.bankAccount} onChange={e => setProfileData({ ...profileData, bankAccount: e.target.value })} style={inp} />
          <input placeholder="Банк" value={profileData.bankName} onChange={e => setProfileData({ ...profileData, bankName: e.target.value })} style={inp} />
          <input placeholder="БИК" value={profileData.bankBik} onChange={e => setProfileData({ ...profileData, bankBik: e.target.value })} style={inp} />
          <input placeholder="Корреспондентский счёт" value={profileData.bankCorr} onChange={e => setProfileData({ ...profileData, bankCorr: e.target.value })} style={inp} />
          <select value={profileData.specialization} onChange={e => setProfileData({ ...profileData, specialization: e.target.value })} style={inp}>
            <option value="">Специализация</option>
            {['Каменщик', 'Электрик', 'Сантехник', 'Отделочник', 'Кровельщик', 'Бетонщик', 'Монтажник', 'Плотник', 'Сварщик', 'Разнорабочий', 'Общестроительные работы', 'Электромонтаж', 'Сантехника', 'Кровельные работы'].map(s => (
              <option key={s}>{s}</option>
            ))}
          </select>
          {pdContext.aiEnabled === false ? (
            <p style={{ color: C.textSec, fontSize: '13px', marginBottom: '12px' }}>
              {pdContext.hint || 'Распознавание документов выключено. Включить ИИ может директор в разделе «Настройки».'}
            </p>
          ) : (
          <DocumentRecognitionPanel
            C={C}
            card={card}
            inp={inp}
            btnG={btnG}
            btnO={btnO}
            btnB={btnB}
            uploadPhoto={uploadPhoto}
            fileSrc={fileSrc}
            projectName={profileData.fullName || user.name || 'Профиль исполнителя'}
            context="worker-profile-documents"
            entityType={user.role}
            currentFields={profileData}
            onApplyExtracted={result => setProfileData(prev => ({ ...prev, ...profilePatchFromRecognition(result) }))}
            applyExtractedLabel="Заполнить профиль"
          />
          )}
          <SubmitButton onClick={saveProfile} style={{ ...btnO, width: '100%', padding: '13px', justifyContent: 'center', fontSize: '15px' }}>
            ✅ Сохранить профиль
          </SubmitButton>
          <button onClick={() => setShowProfileForm(false)} style={{ width: '100%', padding: '10px', marginTop: '10px', backgroundColor: 'transparent', border: '1.5px solid ' + C.border, borderRadius: '8px', cursor: 'pointer', color: C.textSec }}>
            Позже
          </button>
        </div>
      </div>
    );
  }

  const staffCardId = Number(user.staffId || user.staff_id);
  const samePerson = (rowId) => {
    const id = Number(rowId);
    return id > 0 && (id === Number(user.id) || (staffCardId > 0 && id === staffCardId));
  };
  const myWorks = piecework.filter(p => samePerson(p.staffId || p.staff_id));
  const recentWorks = recentExecutorWorks({ user, workJournal, piecework });
  const myTotal = myWorks.reduce((sum, item) => sum + item.total, 0);
  const myJournal = (workJournal || []).filter(work => ownsJournal(work, user));
  const myConfirmed = myJournal.filter(work => workStatus(work) === 'Подтверждено');
  const myPending = myJournal.filter(work => workStatus(work) === 'На проверке');
  const myRejected = myJournal.filter(work => workStatus(work) === 'Отклонено');
  const workExecutionTotal = (work) => executorAmounts(work).total ?? 0;
  const sumConfirmed = myConfirmed.reduce((sum, work) => sum + workExecutionTotal(work), 0);
  const sumPending = myPending.reduce((sum, work) => sum + workExecutionTotal(work), 0);
  const sumRejected = myRejected.reduce((sum, work) => sum + workExecutionTotal(work), 0);
  const today = businessDate(new Date(), businessZone);
  const monthAgo = businessDate(new Date(Date.now() - 30 * 24 * 3600 * 1000), businessZone);
  const myToday = myConfirmed.filter(work => (work.confirmedAt || work.date || '').split('T')[0] === today);
  const myMonth = myConfirmed.filter(work => (work.confirmedAt || work.date || '') >= monthAgo);
  const sumToday = myToday.reduce((sum, work) => sum + workExecutionTotal(work), 0);
  const sumMonth = myMonth.reduce((sum, work) => sum + workExecutionTotal(work), 0);
  const myTransfers = materialTransfers.filter(transfer => {
    const companyId = transfer.companyId ?? transfer.company_id;
    return transfer.status !== 'Аннулирована' &&
      (!selectedCompanyId || companyId == null || Number(companyId) === Number(selectedCompanyId)) &&
      materialPersonMatches(transfer.toUserId ?? transfer.to_user_id, transfer.toPerson, user.id, user.name);
  });
  const myMaterialProjectNames = [...new Set(myTransfers.map(transfer => transfer.projectName).filter(Boolean))];
  const openMaterialRequest = () => {
    setActivePage('supply');
    setShowSupplyForm(true);
  };
  const myMaterialBalances = myMaterialProjectNames.flatMap(projectName => personalMaterialRowsForProject(projectName, user.name, user.id));
  const myPendingMaterialTransfers = myTransfers.filter(transfer => !transfer.signed);
  const myOpenAssignmentsCount = (aiTasks || []).filter(task => {
    if (['Закрыто', 'Отклонено', 'Отменено'].includes(task.status || '')) return false;
    const assignedRole = String(task.assignedRole || '').trim().toLowerCase();
    const assignedTo = String(task.assignedTo || '').trim().toLowerCase();
    const identityMatch = [user.name, user.email, user.id].some(value => String(value || '').trim().toLowerCase() === assignedTo);
    if (assignedTo) return identityMatch;
    return assignedRole && assignedRole === String(user.role || '').trim().toLowerCase();
  }).length;

  const myActs = interimActs.filter(act => actBelongsToMaster(act, user, workJournal));
  const userAssignedProjectNames = [
    ...(Array.isArray(user?.assignedProjects) ? user.assignedProjects : []),
    ...(Array.isArray(user?.assigned_projects) ? user.assigned_projects : []),
    user?.projectName,
    user?.project_name,
  ].map(name => String(name || '').trim()).filter(Boolean);
  const activeProjectRows = (projects || []).filter(project => !project.archived && project.status !== 'Завершён');
  const parentProjectOptions = typeof selectableActiveProjects === 'function' ? selectableActiveProjects(projects) : activeProjectRows;
  const directAssignedProjectOptions = userAssignedProjectNames.length
    ? activeProjectRows.filter(project => userAssignedProjectNames.includes(project.name))
    : [];
  const masterProjectOptions = directAssignedProjectOptions.length ? directAssignedProjectOptions : parentProjectOptions;
  const selectedMasterProject = masterProjectOptions.find(project => project.id === Number(masterProjectId)) || projects.find(project => project.id === Number(masterProjectId));
  const manualAssignments = manualWorkerAssignments({user, context: props.companyContext,
    project: masterProjectOptions.find(project => Number(project.id) === Number(masterProjectId)) || selectedMasterProject,
    items: brigadeContractItems || [], contracts: brigadeContracts || []});
  const pricelistItems = workerPriceItems(directoryItems, brigadeContractItems, selectedMasterProject, props.companyContext?.selectedCompanyId, workMaterialAccountingEnabled());
  const categories = [...new Set(pricelistItems.map(item => item.category))];
  const documentProject = selectedMasterProject || (masterProjectOptions.length === 1 ? masterProjectOptions[0] : null);
  const {contract: myContract, items: myContractItems} = !documentProject && masterProjectOptions.length > 1
    ? {contract: null, items: []}
    : resolveMasterContractDocument({user, contracts, brigadeContracts, brigadeContractItems, selectedProject: documentProject});
  const projectRooms = masterProjectId ? rooms.filter(room => {
    const roomProjectId = Number(room.projectId || room.project_id || 0);
    const selectedProjectId = Number(selectedMasterProject?.id || 0);
    if (roomProjectId > 0 && selectedProjectId > 0) return roomProjectId === selectedProjectId;
    return room.project === (selectedMasterProject?.name || '');
  }) : [];
  const selectedProjectHasActiveCustomerEstimate = !!selectedMasterProject && visibleEstimatesList.some(estimate =>
    (estimate.projectName || estimate.project_name) === selectedMasterProject.name &&
    String(estimate.status || 'Активная').toLowerCase() === 'активная' &&
    String(estimate.smetaType || estimate.smeta_type || 'Заказчик') === 'Заказчик'
  );
  const selectMasterProject = async (projectId) => {
    setShowProjectPicker(false);
    setMasterProjectId(projectId);
    setSelectedWorks({});
    const project = masterProjectOptions.find(item => item.id === Number(projectId)) || projects.find(item => item.id === Number(projectId));
    if (project?.pricelistId && typeof loadPricelistItems === 'function') await loadPricelistItems(project.pricelistId);
    else if (typeof loadPricelistItems === 'function') loadPricelistItems(null);
  };
  const estimateChangePackage = estimateChangeDraft.workPackage || (userAssignedPackages.length === 1 ? userAssignedPackages[0] : 'Основная');
  const authJsonHeaders = () => {
    return { 'Content-Type': 'application/json' };
  };
  const submitEstimateChangeDraft = async () => {
    if (changeBlocked || change.sending || changeScope.current !== change) return;
    if (!selectedMasterProject?.name) {
      alert('Сначала выберите объект');
      return;
    }
    const description = String(estimateChangeDraft.description || '').trim();
    if (!description) {
      alert('Опишите работу или изменение к смете');
      return;
    }
    const room=projectRooms.find(item=>String(item.id)===estimateChangeDraft.roomId);
    if (estimateChangeDraft.roomId && !room) return alert('Выберите помещение текущего объекта');
    const quantity = safeToNum(estimateChangeDraft.quantity);
    if (quantity <= 0) {
      alert('Укажите количество больше нуля');
      return;
    }
    const payload = {
      projectName: selectedMasterProject.name,
      projectId: selectedMasterProject.id,
      description,
      unit: estimateChangeDraft.unit || 'шт',
      quantity,
      changeType: estimateChangeDraft.changeType || 'Работа вне сметы',
      addedBy: user.name || '',
      addedByRole: user.role || '',
      status: 'Ожидает согласования',
      workPackage: estimateChangePackage,
      sectionName: estimateChangePackage,
      reason: estimateChangeDraft.reason || '',
      notes: [room && 'Помещение — '+room.name, estimateChangeDraft.notes || estimateChangeDraft.reason].filter(Boolean).join('\n'),
      photoUrl: estimateChangeDraft.photoUrl || '',
    };
    const fingerprint = JSON.stringify(payload);
    change.sending = true;
    setChangeSending(true);
    setChangeError('');
    try {
      if (change.pending?.fingerprint !== fingerprint) {
        change.pending = {fingerprint, body: JSON.stringify({...payload, requestId: commandUuid()})};
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 45000);
      try {
        const res = await fetch(API + '/unexpected-works', {
          method: 'POST', headers: authJsonHeaders(), body: change.pending.body, signal: controller.signal,
        });
        if (changeScope.current !== change) return;
        if (!res.ok && res.status < 500) {
          const error = await res.json().catch(() => ({}));
          if (changeScope.current === change) setChangeError('Не удалось отправить изменение. ' + (typeof error.detail === 'string' ? error.detail : res.status));
          return;
        }
        if (!res.ok || !(await res.json()).id) throw new Error('No receipt');
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      if (changeScope.current === change) setChangeError(change.pending
        ? 'Нет подтверждения. Повторите отправку без изменений, чтобы не создать дубль.'
        : error.message);
      return;
    } finally {
      change.sending = false;
      if (changeScope.current === change) setChangeSending(false);
    }
    if (changeScope.current !== change) return;
    change.pending = null;
    setEstimateChangeDraft(emptyExtraWork);
    setShowEstimateChangeForm(false);
    notify('Изменение к смете отправлено на согласование: ' + description, 'unexpected');
    try {
      if (typeof refreshData === 'function') await refreshData();
    } catch {
      if (changeScope.current === change) setChangeError('Допработа отправлена. Обновите список.');
    }
  };
  const buildDailyEstimateWorkRows = async (items = []) => {
    const project = selectedMasterProject || projects.find(projectRow => projectRow.id === Number(masterProjectId));
    const rows = [];
    const errors = [];
    if (!project) {
      return { project: null, rows, total: 0, errors: ['Сначала выберите объект'] };
    }
    for (const item of items) {
      const quantity = safeToNum(item.quantity);
      const done = safeToNum(item.doneQuantity);
      const workKey = estimateWorkKey(item.estId, item.sectionIdx, item.itemIdx);
      const draftDisplay = estimateDraftValueRef.current[workKey] !== undefined
        ? estimateDraftValueRef.current[workKey]
        : (estimateDoneDrafts[workKey] !== undefined ? estimateDoneDrafts[workKey] : '');
      if (draftDisplay === '' || draftDisplay === null || draftDisplay === undefined) continue;
      const delta = safeDenormalizeMeasure(draftDisplay, item.unit);
      const target = done + delta;
      if (delta <= 0) continue;
      if (quantity > 0 && target > quantity) {
        errors.push('По работе "' + item.name + '" план ' + safeFmtMeasure(quantity, item.unit) + '. Нельзя закрыть больше.');
        continue;
      }
      const params = { ...(estimateWorkParams[workKey] || {}) };
      if (!params.roomId && !String(params.roomName || '').trim()) {
        if (projectRooms.length > 0 && typeof isPersonalMaterialRole === 'function' && isPersonalMaterialRole()) {
          errors.push('Выберите помещение для работы "' + item.name + '".');
          continue;
        }
        params.roomName = GENERAL_WORK_ROOM_NAME;
      }
      const roomCheck = params.roomId && !/труб/i.test(item.name) ? roomMeasurementCheck(project.name, params.roomId, params.surface || 'Стены', delta, item.unit, item.name) : null;
      if (roomCheck?.over > 0) {
        errors.push(roomMeasurementMessage(roomCheck));
        continue;
      }
      const customerPricePerUnit = safeToNum(item.pricePerUnit || item.price || 0) || (safeToNum(item.priceWork || 0) + safeToNum(item.priceMaterial || 0));
      const executionPricePerUnit = safeToNum(item.executionPricePerUnit || item.internalPricePerUnit || item.masterPricePerUnit || item.contractorPricePerUnit || item.executorPricePerUnit);
      if (executionPricePerUnit <= 0) {
        errors.push('По работе "' + item.name + '" не назначена цена исполнителя.');
        continue;
      }
      const currentMaterials = fillNormMaterialsForWork(
        project.name,
        item.name,
        item.section,
        delta,
        item.unit,
        estimateWorkMaterials[workKey] || [],
        { ...params, workPackage: item.workPackage },
      );
      let usedMaterials = currentMaterials
        .filter(material => material.name)
        .map(material => {
          const normQuantity = safeToNum(material.normQuantity);
          const materialQuantity = safeToNum(material.quantity);
          return {
            sourcePreference: material.sourcePreference,
            personalOnly: !!material.personalOnly,
            name: material.name,
            quantity: materialQuantity,
            unit: material.unit || 'шт',
            workPackage: material.workPackage || item.workPackage || '',
            normQuantity,
            normSource: material.normSource || '',
            normRuleId: material.normRuleId || material.ruleId || '',
            normThicknessMm: material.normThicknessMm || material.thicknessMm || '',
            autoNorm: !!material.autoNorm,
            overNorm: normQuantity > 0 && materialQuantity > normQuantity * 1.1,
          };
        });
      for (const material of usedMaterials) {
        if (safeToNum(material.quantity) <= 0) {
          errors.push('Укажите количество материала "' + material.name + '" для работы "' + item.name + '" или снимите материал.');
        }
      }
      const blockMessage = typeof materialWriteoffBlockMessage === 'function'
        ? materialWriteoffBlockMessage(project.name, usedMaterials)
        : '';
      if (blockMessage) {
        errors.push(blockMessage);
        continue;
      }
      if (usedMaterials.some(material => material.overNorm) && typeof materialNormOverrunReason === 'function') {
        const overReason = (await materialNormOverrunReason(project.name, item.name, usedMaterials));
        if (overReason === null) return { project, rows, total: 0, errors: ['Укажите причину перерасхода материала или снимите перерасход.'] };
        if (overReason && typeof applyMaterialOverNormReason === 'function') {
          usedMaterials = applyMaterialOverNormReason(project.name, usedMaterials, overReason);
        }
      }
      rows.push({
        workKey,
        estId: item.estId,
        sectionIdx: item.sectionIdx,
        itemIdx: item.itemIdx,
        name: item.name,
        section: item.section,
        unit: item.unit,
        done,
        target,
        delta,
        plan: quantity,
        workPackage: item.workPackage,
        estimateItemKey: item.estimateItemKey || workKey,
        hiddenWork: Boolean(item.hiddenWork || item.hidden_work),
        contractItemId: item.contractItemId || null,
        customerPricePerUnit,
        customerTotal: delta * customerPricePerUnit,
        executionPricePerUnit,
        executionTotal: delta * executionPricePerUnit,
        executionPriceMode: 'fixed',
        params: {
          ...params,
          roomId: params.roomId ? Number(params.roomId) : null,
          roomName: params.roomName || '',
          surface: /труб/i.test(item.name) ? '' : params.surface || 'Стены',
          workPackage: item.workPackage || '',
          estimateItemName: item.name,
          estimateItemKey: item.estimateItemKey || workKey,
          contractItemId: item.contractItemId || null,
          customerPricePerUnit,
          customerTotal: delta * customerPricePerUnit,
          executionPricePerUnit,
          executionTotal: delta * executionPricePerUnit,
          executionPriceMode: 'fixed',
          photoUrl: params.photoUrl || '',
        },
        materialsUsed: usedMaterials,
      });
    }
    if (workMaterialAccountingEnabled() && !errors.length) {
      try {
        const prepared = prepareWorkMaterialGroups(project.name, rows.map(row => row.materialsUsed));
        rows.forEach((row, index) => { row.materialsUsed = prepared[index]; });
      } catch (error) { errors.push(error.message); }
    }
    const total = rows.reduce((sum, row) => sum + safeToNum(row.executionTotal), 0);
    return { project, rows, total, errors };
  };
  const openDailyEstimateWorkReview = async (items = []) => {
    setWorkSubmitNotice('');
    const itemsWithDraft = items.filter(item => {
      const workKey = estimateWorkKey(item.estId, item.sectionIdx, item.itemIdx);
      const draftDisplay = estimateDraftValueRef.current[workKey] !== undefined
        ? estimateDraftValueRef.current[workKey]
        : (estimateDoneDrafts[workKey] !== undefined ? estimateDoneDrafts[workKey] : '');
      return draftDisplay !== '' && draftDisplay !== null && draftDisplay !== undefined && safeDenormalizeMeasure(draftDisplay, item.unit) > 0;
    });
    const result = await buildDailyEstimateWorkRows(itemsWithDraft);
    if (result.errors.length) {
      setDailyWorkError(result.errors[0]);
      return;
    }
    if (!result.rows.length) {
      setDailyWorkError('Введите выполненный объём хотя бы по одной позиции сметы.');
      return;
    }
    setDailyWorkError('');
    setDailyWorkActDraft(prev => ({
      ...prev,
      date: prev.date || businessDate(new Date(), businessZone),
      comment: prev.comment || '',
      photoUrl: prev.photoUrl || '',
    }));
    setDailyWorkReview({
      projectName: result.project.name,
      rows: result.rows,
      total: result.total,
      count: result.rows.length,
    });
  };
  const submitDailyEstimateWorkReview = async () => {
    if (!dailyWorkReview?.rows?.length) return;
    setDailyWorkError('');
    setWorkSubmitNotice('');
    const workDate = dailyWorkActDraft.date || businessDate(new Date(), businessZone);
    const groupComment = String(dailyWorkActDraft.comment || '').trim();
    const groupPhotoUrl = dailyWorkActDraft.photoUrl || '';
    const hiddenWorkWithoutPhoto = dailyWorkReview.rows.find(row => (
      row.hiddenWork
      && !String(row.params.photoUrl || groupPhotoUrl || '').trim()
    ));
    if (hiddenWorkWithoutPhoto) {
      setDailyWorkError('Скрытую работу «' + hiddenWorkWithoutPhoto.name + '» нельзя отправить без фотоотчёта. Приложите общее фото или фото по строке.');
      return;
    }
    setDailyWorkSubmitting(true);
    try {
      if (workMaterialAccountingEnabled() && pendingWorkBatch(workBatchScope(props.companyContext, user))) {
        throw new Error('Сначала повторите сохранённую отправку работ.');
      }
      const commands = [];
      const rowsByEstimate = dailyWorkReview.rows.reduce((map, row) => {
        const key = String(row.estId);
        map[key] = map[key] || [];
        map[key].push(row);
        return map;
      }, {});
      for (const [estimateId, rows] of Object.entries(rowsByEstimate)) {
        const listEstimate = estimatesList.find(estimate => Number(estimate.id) === Number(estimateId));
        if (!listEstimate) throw new Error('Смета не найдена: ' + estimateId);
        const freshRes = await fetch(API + '/estimates/' + encodeURIComponent(estimateId), {
          headers: authJsonHeaders(),
        });
        if (!freshRes.ok) {
          const error = await freshRes.json().catch(() => ({}));
          throw new Error(error.detail || ('Не удалось обновить смету перед отправкой: HTTP ' + freshRes.status));
        }
        const freshEstimate = await freshRes.json();
        const est = { ...listEstimate, ...freshEstimate };
        const rowByKey = new Map();
        const rowByName = new Map();
        rows.forEach(row => {
          const rowKey = String(row.estimateItemKey || '').trim();
          if (rowKey) rowByKey.set(rowKey, row);
          rowByName.set(
            [String(row.section || '').trim().toLowerCase(), String(row.name || '').trim().toLowerCase()].join('|'),
            row,
          );
        });
        const matchedRows = new Set();
        const submittedQuantities = {};
        const workJournalMaterials = {};
        const workJournalParams = {};
        const newSections = (est.sections || []).map((section, sectionIdx) => ({
          ...section,
          items: (section.items || []).map((item, itemIdx) => {
            const itemKeys = estimateRowMatchKeys(est, sectionIdx, itemIdx, item);
            const nameKey = [
              String(section.name || '').trim().toLowerCase(),
              String(item.name || '').trim().toLowerCase(),
            ].join('|');
            const row = itemKeys.map(key => rowByKey.get(key)).find(Boolean) || rowByName.get(nameKey) || null;
            if (!row) return item;
            if (matchedRows.has(row.workKey)) throw new Error('Неоднозначная строка. Обновите наряд.');
            matchedRows.add(row.workKey);
            const sourceKey = item.estimateItemKey || item.estimate_item_key || estimateCoordinateKey(est,sectionIdx,itemIdx);
            submittedQuantities[sourceKey] = safeToNum(row.delta);
            const freshDone = safeToNum(item.doneQuantity);
            const freshPlan = safeToNum(item.quantity);
            const nextDone = freshDone + safeToNum(row.delta);
            if (freshPlan > 0 && nextDone > freshPlan + 0.000001) {
              throw new Error(
                'По работе "' + row.name + '" уже закрыто ' + safeFmtMeasure(freshDone, row.unit) +
                ', осталось ' + safeFmtMeasure(Math.max(0, freshPlan - freshDone), row.unit) + '.',
              );
            }
            const freshWorkKey = estimateWorkKey(est.id, sectionIdx, itemIdx);
            const nameParamKey = [String(section.name || ''), String(item.name || '')].join('|');
            const comment = groupComment
              ? 'Дневной акт за ' + workDate + '. ' + groupComment
              : 'Дневной акт за ' + workDate;
            const journalPayload = {
              ...row.params,
              estimateItemKey: row.estimateItemKey || freshWorkKey,
              date: workDate,
              comment,
              photoUrl: row.params.photoUrl || groupPhotoUrl || '',
            };
            const materialPayload = row.materialsUsed;
            [freshWorkKey, row.estimateItemKey, nameParamKey, ...itemKeys].filter(Boolean).forEach(key => {
              workJournalMaterials[key] = materialPayload;
              workJournalParams[key] = journalPayload;
            });
            return { ...item, doneQuantity: nextDone };
          }),
        }));
        const missingRows = rows.filter(row => !matchedRows.has(row.workKey));
        if (missingRows.length) {
          throw new Error('Не удалось найти в свежей смете строку: ' + missingRows[0].name);
        }
        const payload = estimateMutationPayload(est, {
          ...est, sections: newSections, _submittedQuantities:submittedQuantities,
          _workJournalMaterials: workJournalMaterials, _workJournalParams: workJournalParams,
        });
        if (workMaterialAccountingEnabled()) {
          commands.push({ path: '/estimates/' + est.id, method: 'PUT', payload,
            drafts: rows.map(row => ({ kind: 'estimate', key: row.workKey,
              done: estimateDraftValueRef.current[row.workKey] ?? estimateDoneDrafts[row.workKey],
              materials: estimateWorkMaterials[row.workKey], params: estimateWorkParams[row.workKey] })) });
          continue;
        }
        const res = await fetch(API + '/estimates/' + est.id, {
          method: 'PUT',
          headers: authJsonHeaders(),
          body: JSON.stringify(payload),
        });
        await readEstimateMutationResponse(res);
      }
      if (workMaterialAccountingEnabled()) {
        const completed = await sendWorkBatch({ API, scope: workBatchScope(props.companyContext, user), commands });
        clearSubmittedDrafts(completed, {setEstimateDoneDrafts,setEstimateWorkMaterials,setEstimateWorkParams,estimateDraftValueRef});
      } else {
      const submittedKeys = dailyWorkReview.rows.map(row => row.workKey);
      setEstimateDoneDrafts(prev => {
        const next = { ...prev };
        submittedKeys.forEach(key => { delete next[key]; delete estimateDraftValueRef.current[key]; });
        return next;
      });
      setEstimateWorkMaterials(prev => {
        const next = { ...prev };
        submittedKeys.forEach(key => { delete next[key]; });
        return next;
      });
      setEstimateWorkParams(prev => {
        const next = { ...prev };
        submittedKeys.forEach(key => { delete next[key]; });
        return next;
      });
      setActiveEstimateMaterialKey(prev => submittedKeys.includes(prev) ? '' : prev);
      }
      setDailyWorkReview(null);
      setDailyWorkActDraft({ date: businessDate(new Date(), businessZone), comment: '', photoUrl: '' });
      if (typeof refreshData === 'function') await refreshData();
      if (workMaterialAccountingEnabled()) clearWorkBatch(workBatchScope(props.companyContext, user));
      const sent = 'Работы отправлены на проверку.';
      setWorkSubmitNotice(sent);
      notify('Дневной пакет работ отправлен на проверку: ' + dailyWorkReview.count + ' поз.', 'work');
    } catch (error) {
      setDailyWorkError('Не удалось отправить дневной пакет: ' + (error?.message || error));
    } finally {
      setDailyWorkSubmitting(false);
    }
  };
  const myTools = tools.filter(tool => Number(tool.masterId) === Number(user.id) || tool.status === 'Происшествие');
  const recoverWorkDrafts = batch => {
    setDailyWorkReview(null);
    clearSubmittedDrafts(batch, {setEstimateDoneDrafts,setEstimateWorkMaterials,setEstimateWorkParams,setSelectedWorks,estimateDraftValueRef});
  };

  return (
    <div className="worker-cabinet executor-day" data-tone={props.darkMode ? 'dark' : 'light'} style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh', backgroundColor: C.bg }}>
      <WorkSubmissionRecovery API={API} companyContext={props.companyContext} user={user} C={C}
        onRecovered={async batch => {
          await refreshData();
          recoverWorkDrafts(batch);
        }} />
      <ImagePreviewModal src={showPhotoModal} onClose={() => setShowPhotoModal(null)} />
      {previewContent && <PreviewModal content={previewContent} title={previewTitle} onClose={() => setPreviewContent(null)} onPrint={doPrint} />}
      <OwnExpenseFormModal
        showOwnExpenseForm={showOwnExpenseForm}
        setShowOwnExpenseForm={setShowOwnExpenseForm}
        C={C}
        card={card}
        inp={inp}
        btnO={btnO}
        btnG={btnG}
        projectOptions={masterProjectOptions}
        expenseCategories={EXPENSE_CATEGORIES}
        newOwnExpense={newOwnExpense}
        setNewOwnExpense={setNewOwnExpense}
        appendPhotos={appendPhotos}
        fileSrc={fileSrc}
        API={API}
        user={user}
        loadAll={loadAll}
        notify={notify}
        showInfo
      />
      {dailyWorkReview && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1200, backgroundColor: 'rgba(15,23,42,.62)', display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing:'border-box',paddingTop:'max(14px, var(--safe-top))',paddingRight:'max(14px, var(--safe-right))',paddingBottom:'max(14px, var(--safe-bottom))',paddingLeft:'max(14px, var(--safe-left))' }}>
          <div role="dialog" aria-labelledby="daily-review-title" style={{
            ...card, width: '720px', maxWidth: '100%', maxHeight: '100%', boxSizing: 'border-box',
            overflowY: 'auto', overflowWrap: 'anywhere', overscrollBehavior: 'contain',
            padding: 'clamp(12px, 4vw, 18px)', backgroundColor: C.bgWhite,
          }}>
	            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', marginBottom: '14px' }}>
	              <div>
	                <h3 id="daily-review-title" style={{ margin: 0, color: C.text, fontSize: '18px', fontWeight: 800 }}>Работы за день</h3>
	                <p style={{ margin: '4px 0 0', color: C.textSec, fontSize: '12px' }}>{dailyWorkReview.projectName + ' · ' + dailyWorkReview.count + ' поз.'}</p>
	              </div>
	              <button onClick={() => setDailyWorkReview(null)} disabled={dailyWorkSubmitting} style={{ ...btnG, padding: '6px 10px' }}>Закрыть</button>
	            </div>
	            {dailyWorkError && (
	              <div style={{ padding: '10px 12px', borderRadius: '10px', backgroundColor: C.dangerLight, border: '1.5px solid ' + C.dangerBorder, color: C.danger, fontSize: '12px', fontWeight: 700, marginBottom: '12px' }}>
	                {dailyWorkError}
	              </div>
	            )}
	            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))', gap: '10px', alignItems: 'start', marginBottom: '12px' }}>
              <div style={{ padding: '12px', borderRadius: '10px', backgroundColor: 'var(--ex-tint)', border: '1px solid var(--ex-line)' }}>
                <b style={{ display: 'block', color: 'var(--ex-green)', fontSize: '12px', marginBottom: '4px' }}>Сумма к проверке</b>
                <span style={{ color: C.text, fontSize: '24px', fontWeight: 800 }}>{formatRub(dailyWorkReview.total)}</span>
              </div>
              <input
                type="date"
                aria-label="Дата работ"
                value={dailyWorkActDraft.date}
                onChange={e => setDailyWorkActDraft(prev => ({ ...prev, date: e.target.value }))}
                style={{ ...inp, marginBottom: 0 }}
              />
            </div>
            <div style={{ display: 'grid', gap: '8px', marginBottom: '12px' }}>
              {dailyWorkReview.rows.map(row => (
                <div key={row.workKey} style={{ minWidth: 0, padding: '10px', borderRadius: '10px', backgroundColor: C.bg, border: '1px solid ' + C.border }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', alignItems: 'flex-start' }}>
                    <div style={{ minWidth: 0 }}>
                      <b style={{ color: C.text, fontSize: '13px' }}>{row.name}</b>
                      <p style={{ margin: '3px 0 0', color: C.textSec, fontSize: '11px' }}>{row.section + ' · ' + row.workPackage}</p>
                    </div>
                    <b style={{ color: 'var(--ex-green)', fontSize: '13px', flexShrink: 0 }}>{formatRub(row.executionTotal)}</b>
                  </div>
                  <p style={{ margin: '6px 0 0', color: C.textSec, fontSize: '12px' }}>
                    {'Было ' + safeFmtMeasure(row.done, row.unit) + ' · стало ' + safeFmtMeasure(row.target, row.unit) + ' · за день +' + safeFmtMeasure(row.delta, row.unit)}
                  </p>
                  {row.hiddenWork && (
                    <p style={{ margin: '5px 0 0', color: C.warning, fontSize: '11px', fontWeight: 700 }}>
                      🔒 Скрытая работа — фотоотчёт обязателен до отправки.
                    </p>
                  )}
                  {row.materialsUsed.length === 0 && (
                    <p style={{ margin: '8px 0 0', padding: '9px 10px', borderRadius: '8px', fontSize: '13px',
                      lineHeight: 1.45, backgroundColor: C.warningLight, border: '1px solid ' + C.warningBorder, color: C.text }}>
                      Расход материалов не указан. Если материалы использовали, проверьте оприходование и остаток на объекте.
                    </p>
                  )}
                  {renderMaterialWriteoffStatus(dailyWorkReview.projectName, row.materialsUsed)}
                  {(row.params.roomName || row.params.roomId || row.params.photoUrl || row.materialsUsed.length > 0) && (
                    <p style={{ margin: '4px 0 0', color: C.textMuted, fontSize: '11px' }}>
                      {(row.params.roomName ? 'Помещение: ' + row.params.roomName + '. ' : '') +
                        (row.materialsUsed.length > 0 ? 'Материалы: ' + row.materialsUsed.length + ' поз. ' : '') +
                        (row.params.photoUrl ? 'Есть фото по строке.' : '')}
                    </p>
                  )}
                </div>
              ))}
            </div>
            <PhotoAttachmentField
              C={C}
              btnG={btnG}
              value={dailyWorkActDraft.photoUrl}
              onChange={photoUrl => setDailyWorkActDraft(prev => ({ ...prev, photoUrl }))}
              appendPhotos={appendPhotos}
              fileSrc={fileSrc}
              setShowPhotoModal={setShowPhotoModal}
              projectName={dailyWorkReview.projectName || ''}
              context="daily-work-act"
              title="Общий фотоотчет"
              protectedPreview
              companyId={selectedCompanyId}
              onBusyChange={onWorkPhotoBusy}
            />
            <textarea
              aria-label="Комментарий прорабу или директору"
              placeholder="Комментарий прорабу или директору"
              value={dailyWorkActDraft.comment}
              onChange={e => setDailyWorkActDraft(prev => ({ ...prev, comment: e.target.value }))}
              style={{ ...inp, minHeight: '82px', marginTop: '10px' }}
            />
            <div style={{alignItems:'center', display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
              <button onClick={() => setDailyWorkReview(null)} disabled={dailyWorkSubmitting} style={btnG}>Отмена</button>
              <button onClick={submitDailyEstimateWorkReview} disabled={dailyWorkSubmitting || workPhotoUploads > 0} style={{ ...btnO, background: '#006b51', minHeight:44, opacity: dailyWorkSubmitting || workPhotoUploads > 0 ? 0.7 : 1 }}>
                {dailyWorkSubmitting ? 'Отправляем...' : (workPhotoUploads > 0 ? 'Ждём фото…' : 'Отправить на проверку')}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="executor-scroll" style={{ flex: 1, overflowY: 'auto', minWidth: 0, paddingBottom: 'calc(144px + var(--safe-bottom))' }}>
        <div className="safe-sticky-header" style={{ '--safe-pad-top': '15px', '--safe-pad-x': '15px', '--safe-sticky-bg': 'var(--ex-card)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', gap: '8px' }}>
          <div>
            <h2 style={{ margin: 0 }}><img src="/site-assets/brand/logo-c2.svg" alt="СтройКа" width="130" height="36" style={{ display: 'block', height: '36px', width: 'auto' }} /></h2>
            <p style={{ margin: 0, color: C.textSec, fontSize: '12px' }}>{user.name + ' — ' + (ROLE_LABELS[user.role] || user.role)}</p>
          </div>
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
            <details className="executor-profile" onKeyDown={event => {
              if (event.key !== 'Escape' || !event.currentTarget.open || event.target.closest('[role="dialog"]')) return;
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary').focus();
            }}>
              <summary style={{cursor:'pointer',padding:'10px 4px'}}>Профиль</summary>
              <div className="executor-profile-actions" style={{...card,overflowY:'auto'}}>
                {[['history','История'],['documents','Документы'],['companychat','Чат']].map(([id,label])=>
                  <button type="button" style={btnG} key={id} onClick={e=>{
                    e.currentTarget.closest('details').open=false;
                    setActivePage(id);
                  }}>{label}</button>)}
                <AccountAccessButton restoreFocusOnClose API={API} user={user} onDeleted={handleLogout} C={C} btnG={btnG} />
                <button type="button" onClick={() => handleLogout()} style={btnG}>
                  <LogOut size={17} aria-hidden="true" /> Выйти
                </button>
              </div>
            </details>
            <NotificationsDropdown
              getDetail={notice => executorChangeNotice({
                notice, user, context: props.companyContext, projects: masterProjectOptions,
                changes: unexpectedWorksList, format: safeFmtMeasure,
              })}
              showNotifications={showNotifications}
              toggleNotifications={toggleNotifications}
              unreadNotifications={unreadNotifications}
              C={C}
              btnG={btnG}
              btnO={btnO}
              myNotifications={myNotifications}
              notifications={notifications}
              markMyNotificationsRead={markMyNotificationsRead}
              closeNotifications={closeNotifications}
              navigateTo={navigateTo}
              getNotifPage={getNotifPage}
              setShowNotifications={setShowNotifications}
              setNotifications={setNotifications}
              user={user}
              setUser={setUser}
              API={API}
              isMobile={isMobile}
              dropdownWidth="300px"
              buttonStyle={{backgroundColor: 'var(--ex-tint)', color: 'var(--ex-green)', minWidth: 44, minHeight: 44}}
              bellSize={18}
              markAllText="Все прочитано"
              emptyStyle={{ fontSize: '12px' }}
            />
            <SubmitButton pendingLabel="Определяем координаты…" onClick={checkinGeo} style={{ ...btnGr, padding: '8px 14px', fontSize: '12px', minHeight: 44 }}>
              <MapPin size={14} />
              Отметиться
            </SubmitButton>
          </div>
        </div>
        <div className="executor-content" style={{ paddingTop: 0, paddingRight: 'calc(15px + var(--safe-right))', paddingBottom: 0, paddingLeft: 'calc(15px + var(--safe-left))' }}>

        {activePage === 'works' && (
          <div className="executor-work">
            <ExecutorDay role={user.role} onOpen={setActivePage}>
              {masterEarnedAmount(myTotal, sumConfirmed) > 0 ? (
                <div title="Сумма по принятым сдельным работам за всё время">
                  Заработано: {formatRub(masterEarnedAmount(myTotal, sumConfirmed))}
                </div>
              ) : (
                <div>
                  {(brigadeContracts || []).some(contract => contract.settlementVersion === 2 && Number(contract.contractorId) === Number(user.id))
                    ? 'Расчёты по договорам — в разделе «История»' : 'Сдельных начислений пока нет'}
                </div>
              )}
            </ExecutorDay>

            <section className="executor-entry" aria-labelledby="executor-work-entry-title">
              <h4 id="executor-work-entry-title">Добавить работы</h4>
              {props.initialDataLoaded !== false && masterProjectOptions.length === 0 && <div style={{ padding: '12px', backgroundColor: C.warningLight, border: '1.5px solid ' + C.warningBorder, borderRadius: '10px', color: C.text, fontSize: '12px', marginBottom: '10px' }}>Нет доступных объектов. Назначьте мастера на объект или привяжите его к договору бригады.</div>}
              <div style={{ marginBottom: '10px' }}>
                <button
                  type="button"
                  className="executor-picker"
                  aria-expanded={showProjectPicker && masterProjectOptions.length > 0}
                  onClick={() => masterProjectOptions.length > 0 && setShowProjectPicker(value => !value)}
                  disabled={masterProjectOptions.length === 0}
                  style={{
                    ...inp,
                    marginBottom: 0,
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    textAlign: 'left',
                    cursor: masterProjectOptions.length ? 'pointer' : 'not-allowed',
                    opacity: masterProjectOptions.length ? 1 : 0.65,
                  }}
                >
                  <span>{selectedMasterProject?.name || (masterProjectOptions.length ? 'Выберите объект' : props.initialDataLoaded === false ? 'Загружаем объекты…' : 'Нет доступных объектов')}</span>
                  <span style={{ color: C.textSec, fontSize: '18px', lineHeight: 1 }}>{showProjectPicker ? '⌃' : '⌄'}</span>
                </button>
                {showProjectPicker && masterProjectOptions.length > 0 && (
                  <div style={{ marginTop: '8px', display: 'grid', gap: '8px' }}>
                    {masterProjectOptions.map(project => {
                      const selected = String(project.id) === String(masterProjectId);
                      return (
                        <button
                          key={project.id}
                          type="button"
                          onClick={() => selectMasterProject(String(project.id))}
                          style={{
                            width: '100%',
                            padding: '12px 14px',
                            borderRadius: '10px',
                            border: '1.5px solid ' + (selected ? C.accent : C.border),
                            backgroundColor: selected ? C.accentLight : C.bgWhite,
                            color: selected ? C.accent : C.text,
                            fontSize: '14px',
                            fontWeight: selected ? 700 : 600,
                            textAlign: 'left',
                            cursor: 'pointer',
                          }}
                        >
                          {project.name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              {masterProjectId && (
                <>
                  {pricelistItems.length === 0 && !selectedProjectHasActiveCustomerEstimate && <p style={{ color: C.textMuted, textAlign: 'center', padding: '20px' }}>Прайс-лист не привязан к проекту</p>}
                  {activePage === 'works' && null}
                  {/* Содержимое списка работ оставлено в компоненте, но в отдельном файле — это и есть текущий шаг рефакторинга. */}
                </>
              )}
              {masterProjectId && (() => {
                const { projectName, myItems, hasActiveEstimate } = masterEstimateWorkState;
                if (myItems.length === 0) {
                  if (!hasActiveEstimate) return null;
                  return (
                    <div style={{ ...card, padding: '14px', marginBottom: '15px', backgroundColor: C.warningLight, border: '1.5px solid ' + C.warningBorder }}>
                      <b style={{ color: C.warning, fontSize: '13px' }}>Работы по смете еще не назначены</b>
                      <p style={{ color: C.textSec, margin: '5px 0 0', fontSize: '12px' }}>После выдачи работ мастеру здесь появятся объемы, цены исполнителя и кнопка отправки в ЖПР.</p>
                    </div>
                  );
	                }
	                const currentProject = projects.find(projectRow => projectRow.id === Number(masterProjectId));
	                const visibleLimit = Math.min(estimateWorkVisibleLimit, myItems.length);
	                const visibleMyItems = myItems.slice(0, visibleLimit);
	                const hiddenMyItemsCount = Math.max(0, myItems.length - visibleMyItems.length);
	                return (
	                  <div className="executor-estimate">
	                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
	                      <div>
	                        <b style={{ color: 'var(--ex-green)', fontSize: '13px', display: 'block' }}>Мои работы по смете ({myItems.length})</b>
	                        {myItems.length > visibleMyItems.length && (
	                          <span style={{ color: C.textSec, fontSize: '11px' }}>Показано {visibleMyItems.length} из {myItems.length}. Остальные строки не рисуются, чтобы ввод не подвисал.</span>
	                        )}
	                      </div>
	                      <button onClick={() => openDailyEstimateWorkReview(myItems)} style={{ ...btnO, padding: '7px 11px', fontSize: '12px' }}>
	                        Рассчитать день
	                      </button>
	                    </div>
	                    {workSubmitNotice && (
	                      <div role="status" style={{ padding: '9px 10px', borderRadius: '9px', backgroundColor: C.successLight, border: '1px solid ' + C.success, color: C.success, fontSize: '12px', fontWeight: 700, marginBottom: '8px' }}>
	                        {workSubmitNotice}
	                      </div>
	                    )}
	                    {dailyWorkError && (
	                      <div style={{ padding: '9px 10px', borderRadius: '9px', backgroundColor: C.dangerLight, border: '1px solid ' + C.dangerBorder, color: C.danger, fontSize: '12px', fontWeight: 700, marginBottom: '8px' }}>
	                        {dailyWorkError}
	                      </div>
	                    )}
	                    {visibleMyItems.map((item, index) => {
	                      const quantity = Number(item.quantity) || 0;
	                      const done = Number(item.doneQuantity) || 0;
	                      const remain = Math.max(0, quantity - done);
                      const doneNorm = safeNormalizeMeasure(done, item.unit);
                      const workKey = estimateWorkKey(item.estId, item.sectionIdx, item.itemIdx);
                      const params = estimateWorkParams[workKey] || {};
	                      const draft = estimateDoneDrafts[workKey] !== undefined
	                        ? estimateDoneDrafts[workKey]
	                        : (estimateDraftValueRef.current[workKey] !== undefined ? estimateDraftValueRef.current[workKey] : '');
	                      const delta = Math.max(0, safeDenormalizeMeasure(draft, item.unit));
	                      const project = currentProject;
                      const materialWorkPackage = item.workPackage || 'Основная';
                      const roomCheck = project && params.roomId && !/труб/i.test(item.name) ? roomMeasurementCheck(project.name, params.roomId, params.surface || 'Стены', delta, item.unit, item.name) : null;
                      const usedMaterials = estimateWorkMaterials[workKey] || [];
                      const materialPanelOpen = activeEstimateMaterialKey === workKey;
                      const projectMaterials = materialPanelOpen && project ? getMaterialChoices(project.name, materialWorkPackage) : [];
                      const availableMap = materialPanelOpen && project ? getWorkMaterialAvailability(project.name, materialWorkPackage) : {};
                      const usedMap = {};
                      if (materialPanelOpen) {
                        usedMaterials.forEach(material => { usedMap[materialNameKey(material.name)] = material; });
                      }
                      const pipeDiameter = materialPanelOpen && /труб/i.test(item.name) && normExtractDiameters(item.name)[0];
                      const hasPipe = pipeDiameter && projectMaterials.some(m => /труб/i.test(m.name)
                        && normExtractDiameters(m.name).includes(pipeDiameter) && safeToNum(m.quantity) > 0);
                      const suggestions = materialPanelOpen && project ? getWorkMaterialSuggestions(project, item.name, item.section, materialWorkPackage) : [];
                      const executionUnitPrice = Number(item.executionPricePerUnit || item.internalPricePerUnit || item.masterPricePerUnit || item.contractorPricePerUnit || item.executorPricePerUnit || 0);
                      const deltaEarning = Math.round(delta * executionUnitPrice * 100) / 100;
                      const missingExecutionPrice = executionUnitPrice <= 0;
                      return (
                        <div className="executor-row" key={workKey}>
                          {Boolean(item.hiddenWork || item.hidden_work) && (
                            <div style={{ marginBottom: '8px', padding: '8px 10px', borderRadius: '8px', border: '1px solid ' + C.warningBorder, backgroundColor: C.warningLight, color: C.warning, fontSize: '11px', fontWeight: 700 }}>
                              🔒 Скрытая работа: перед отправкой обязательно приложите фото. Без фото работа не будет подтверждена.
                            </div>
                          )}
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                              <b style={{ fontSize: '12px', color: C.text }}>{item.name}</b>
                              {item.orderLabel ? <span style={{ display: 'block', color: C.accent, fontSize: '11px', fontWeight: 700 }}>{item.orderLabel}</span> : null}
                              <p style={{ color: C.textSec, margin: '2px 0', fontSize: '11px' }}>{item.section + ' · план ' + safeFmtMeasure(quantity, item.unit) + ' · сделано ' + safeFmtMeasure(done, item.unit) + ' · осталось ' + safeFmtMeasure(remain, item.unit)}</p>
                            </div>
                            {projectRooms.length > 0 ? (
                              <select value={params.roomId || ''} onChange={e => { const room = projectRooms.find(roomItem => Number(roomItem.id) === Number(e.target.value)); setEstimateWorkParams(prev => ({ ...prev, [workKey]: { ...(prev[workKey] || {}), roomId: e.target.value, roomName: room?.name || '' } })); }} style={{ ...inp, marginBottom: 0, width: '180px', maxWidth: '100%', fontSize: '11px', padding: '5px 8px' }}>
                                <option value="">Помещение</option>
                                {projectRooms.map(room => <option key={room.id} value={room.id}>{room.name}</option>)}
                              </select>
                            ) : project ? (
                              <span style={{ padding: '6px 9px', borderRadius: '8px', border: '1px solid ' + C.warningBorder, backgroundColor: C.warningLight, color: C.warning, fontSize: '11px', fontWeight: '700', whiteSpace: 'nowrap' }}>
                                {GENERAL_WORK_ROOM_NAME}
                              </span>
                            ) : null}
                            <label style={{ display: 'grid', gap: 4, fontSize: '12px' }}>
                              Выполнено сегодня, {doneNorm.unit || item.unit}
                            <input
                              key={workKey + ':' + done}
                              type="number"
                              step="any"
                              inputMode="decimal"
                              placeholder={'сегодня, ' + (doneNorm.unit || item.unit)}
	                              value={draft}
	                              onChange={e => {
	                                commitEstimateDoneDraft(workKey, e.target.value);
	                                if (dailyWorkError) setDailyWorkError('');
	                              }}
                              onBlur={e => {
                                const nextValue = e.target.value;
                                commitEstimateDoneDraft(workKey, nextValue);
                                if (safeDenormalizeMeasure(nextValue, item.unit) > 0) {
                                  syncEstimateNormMaterials(workKey, project, item, nextValue, 0);
                                }
                              }}
                              style={{ ...inp, marginBottom: 0, width: '120px', fontSize: '16px', padding: '6px' }}
                            />
                            </label>
                            {!/труб/i.test(item.name) && <select value={params.surface || 'Стены'} onChange={e => setEstimateWorkParams(prev => ({ ...prev, [workKey]: { ...(prev[workKey] || {}), surface: e.target.value } }))} style={{ ...inp, marginBottom: 0, width: '118px', fontSize: '11px', padding: '5px 8px' }}>
                              {SURFACES.map(surface => <option key={surface}>{surface}</option>)}
                            </select>}
                            {needsThicknessParam(item.name, item.section) && (
                              <input
                                type="number"
                                step="any"
                                inputMode="decimal"
                                placeholder="слой, мм"
                                value={estimateWorkParams[workKey]?.thicknessMm || ''}
                                onChange={e => {
                                  const value = e.target.value;
                                  const nextParams = { ...(estimateWorkParams[workKey] || {}), thicknessMm: value };
                                  setEstimateWorkParams(prev => ({ ...prev, [workKey]: nextParams }));
                                }}
                                onBlur={e => syncEstimateNormMaterials(
                                  workKey,
                                  project,
                                  item,
                                  draft,
                                  0,
                                  { ...(estimateWorkParams[workKey] || {}), thicknessMm: e.target.value },
                                )}
                                style={{ ...inp, marginBottom: 0, width: '78px', fontSize: '12px', padding: '4px 6px' }}
                              />
                            )}
                            <span style={{ fontSize: '11px', color: missingExecutionPrice ? C.warning : C.success, fontWeight: '600', whiteSpace: 'normal' }}>{missingExecutionPrice ? 'Цена не назначена. Попросите директора оформить наряд и указать расценку.' : formatRub(executionUnitPrice) + '/' + item.unit + ' · ' + formatRub(deltaEarning)}</span>
                            <WorkSubmitButton
                              onSubmit={() => {
                                const liveDraft = estimateDraftValueRef.current[workKey] !== undefined ? estimateDraftValueRef.current[workKey] : draft;
                                commitEstimateDoneDraft(workKey, liveDraft);
                                const targetDisplay = safeNormalizeMeasure(done + safeDenormalizeMeasure(liveDraft, item.unit), item.unit).qty;
                                return submitEstimateWorkDone(item, targetDisplay, estimateDraftValueRef);
                              }}
                              disabled={missingExecutionPrice || workPhotoUploads > 0}
                              style={{ ...(!missingExecutionPrice ? btnO : btnG), padding: '5px 9px', fontSize: '11px', opacity: !missingExecutionPrice ? 1 : 0.65 }}
                            />
                          </div>
                          {roomCheck && <div style={{ marginTop: '6px', padding: '7px 9px', borderRadius: '8px', border: '1px solid ' + (roomCheck.over > 0 ? C.dangerBorder : C.successBorder), backgroundColor: roomCheck.over > 0 ? C.dangerLight : C.successLight, color: roomCheck.over > 0 ? C.danger : C.success, fontSize: '11px', fontWeight: '600' }}>{roomMeasurementMessage(roomCheck)}</div>}
                          <div style={{ marginTop: '8px' }}>
                            <MasterWorkJournalPhotoField
                              C={C}
                              btnG={btnG}
                              value={params.photoUrl || ''}
                              onChange={photoUrl => setEstimateWorkParams(prev => ({ ...prev, [workKey]: { ...(prev[workKey] || {}), photoUrl } }))}
                              appendPhotos={appendPhotos}
                              fileSrc={fileSrc}
                              setShowPhotoModal={setShowPhotoModal}
                              projectName={project?.name || projectName}
                              title={Boolean(item.hiddenWork || item.hidden_work) ? 'Фото скрытой работы — обязательно' : 'Фото работы / помещения'}
                              compact
                              companyId={selectedCompanyId}
                              onBusyChange={onWorkPhotoBusy}
                            />
                          </div>
                          {project && (
                            <div style={{ marginTop: '8px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                <button
                                  type="button"
                                  onClick={() => setActiveEstimateMaterialKey(prev => prev === workKey ? '' : workKey)}
                                  style={{ ...btnG, padding: '5px 9px', fontSize: '11px' }}
                                >
                                  {materialPanelOpen ? 'Скрыть материалы' : (usedMaterials.length ? 'Материалы: ' + usedMaterials.length : 'Материалы')}
                                </button>
                                {!materialPanelOpen && usedMaterials.length > 0 && (
                                  <span style={{ color: C.textSec, fontSize: '11px' }}>Выбрано материалов: {usedMaterials.length}</span>
                                )}
                              </div>
                              {materialPanelOpen && (
                                <div style={{ marginTop: '6px', padding: '8px', backgroundColor: C.bg, borderRadius: '8px', border: '1px solid ' + C.border }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'center', marginBottom: '6px' }}>
                                <b style={{ fontSize: '11px', color: C.text }}>📦 Материалы к списанию</b>
                                <span style={{ fontSize: '10px', color: C.textSec }}>{delta > 0 ? 'новый объём: ' + safeFmtMeasure(delta, item.unit) : 'сначала укажите новый объём'}</span>
                              </div>
                              {pipeDiameter && !hasPipe && <p role="status">Нет доступной трубы Ø{pipeDiameter} мм. Запросите выдачу у прораба или согласуйте замену.
                                <button type="button" style={btnG} onClick={()=>{
                                  const projectName=projects.find(row=>row.id===Number(masterProjectId))?.name;
                                  if(!projectName){alert('Сначала выберите объект');return;}
                                  if(newSupplyReq.project && newSupplyReq.project!==projectName){
                                    alert('Сначала завершите заявку по другому объекту в разделе «Снабжение».');return;
                                  }
                                  const materialName='Труба Ø'+pipeDiameter+' мм';
                                  setNewSupplyReq(prev=>{
                                    const lines=(prev.items||[]).filter(line=>line.materialName || line.quantity);
                                    return {...prev,project:projectName,items:lines.some(line=>line.materialName===materialName)?
                                      lines:[...lines,{materialName,quantity:'',unit:'м',workPackage:''}]};
                                  });
                                  setActivePage('supply');setShowSupplyForm(true);
                                }}>Запросить у прораба</button>
                              </p>}
                              {suggestions.length > 0 && (
                                <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginBottom: '6px' }}>
                                  {suggestions.slice(0, 6).map(suggestion => {
                                    const key = materialNameKey(suggestion.name);
                                    const checked = !!usedMap[key];
                                    const available = availableMap[key];
                                    const unit = available?.unit || suggestion.unit || 'шт';
                                    const hasStock = safeToNum(available?.quantity) > 0;
                                    const status = materialControlStatus(suggestion);
                                    const norm = materialNormForWork(project.name, item.name, item.section, delta, item.unit, { name: suggestion.name, unit }, {...params, estimateId: item.estId, workPackage: item.workPackage});
                                    const writeQty = norm ? capMaterialWriteoffQty(project.name, suggestion.name, norm.quantity, materialWorkPackage) : '';
                                    return (
                                      <button
                                        type="button"
                                        key={key}
                                        disabled={!hasStock}
                                        onClick={() => checked ? removeEstimateWorkMaterial(workKey, suggestion.name) : upsertEstimateWorkMaterial(workKey, { name: suggestion.name, unit, workPackage: available?.workPackage || materialWorkPackage || '', autoNorm: !!norm, normQuantity: norm?.normQuantity || '', normSource: norm?.normSource || '', normRuleId: norm?.ruleId || '', normThicknessMm: estimateWorkParams[workKey]?.thicknessMm || '' }, writeQty)}
                                        style={{ padding: '4px 7px', borderRadius: '7px', border: '1px solid ' + (checked ? C.accentBorder : status.border), backgroundColor: checked ? C.accentLight : status.bg, color: hasStock ? (checked ? C.accent : status.color) : C.textMuted, cursor: hasStock ? 'pointer' : 'not-allowed', fontSize: '10px', fontWeight: '600' }}
                                      >
                                        {(checked ? '✓ ' : '') + suggestion.name + (norm ? ' · норма ' + safeFmtMeasure(norm.quantity, unit) + (writeQty && safeToNum(writeQty) < safeToNum(norm.quantity) ? ' · доступно ' + safeFmtMeasure(writeQty, unit) : '') : (hasStock ? ' · ' + safeFmtMeasure(available.quantity, available.unit) : ''))}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                              {renderMaterialWriteoffStatus(project.name, usedMaterials, (name, sourcePreference) => setEstimateWorkMaterials(prev => ({...prev, [workKey]: (prev[workKey] || []).map(material => material.name === name ? {...material, sourcePreference} : material)})))}
                              {projectMaterials.length > 0 ? (
                                <div style={{ maxHeight: '155px', overflowY: 'auto', display: 'grid', gap: '5px' }}>
                                  {projectMaterials.map(material => {
                                    const key = materialNameKey(material.name);
                                    const checked = !!usedMap[key] && (usedMap[key].workPackage || materialWorkPackage) === (material.workPackage || materialWorkPackage);
                                    const differentDiameter = !matchingPipeDiameter(item.name, material.name);
                                    const selected = usedMap[key] || {};
                                    const hint = materialHintForProject(project, material.name, material.workPackage || materialWorkPackage);
                                    const stock = safeToNum(material.quantity);
                                    const norm = materialNormForWork(project.name, item.name, item.section, delta, item.unit, material, {...params, estimateId: item.estId, workPackage: item.workPackage});
                                    const normStatus = checked ? materialNormStatus(selected) : null;
                                    const over = checked && safeToNum(selected.quantity) > stock;
                                    return (
                                      <div key={material.id} style={{ display: 'grid', gridTemplateColumns: '18px minmax(0,1fr) auto', gap: '6px', alignItems: 'center', fontSize: '11px', padding: '5px 6px', border: '1px solid ' + (over ? C.dangerBorder : checked ? C.accentBorder : C.border), borderRadius: '7px' }}>
                                        <input type="checkbox" aria-label={material.name + ' · ' + (material.workPackage || materialWorkPackage)} disabled={!checked && differentDiameter} checked={checked} onChange={e => e.target.checked ? upsertEstimateWorkMaterial(workKey, { name: material.name, unit: material.unit || 'шт', workPackage: material.workPackage || materialWorkPackage, sourcePreference: material.sourcePreference, personalOnly: material.personalOnly, autoNorm: !!norm, normQuantity: norm?.normQuantity || '', normSource: norm?.normSource || '', normRuleId: norm?.ruleId || '', normThicknessMm: estimateWorkParams[workKey]?.thicknessMm || '' }, norm ? capMaterialWriteoffQty(project.name, material.name, norm.quantity, material.workPackage || materialWorkPackage) : '') : removeEstimateWorkMaterial(workKey, material.name)} style={{ width: '14px', height: '14px', accentColor: C.accent }} />
                                        <span style={{ color: C.text, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                          {material.name}{material.personalOnly && ' · ' + material.workPackage}
                                          {differentDiameter && <strong> · другой диаметр</strong>}
                                          <span style={{ color: over ? C.danger : C.textSec }}>
                                            {' · доступно ' + safeFmtMeasure(stock, material.unit)}
                                            {hint?.used > 0 ? ' · списано ' + safeFmtMeasure(hint.used, hint.unit) : ''}
                                            {norm ? ' · норма ' + safeFmtMeasure(norm.quantity, norm.unit) : ''}
                                          </span>
                                          {normStatus && <span style={{ marginLeft: '5px', padding: '1px 5px', borderRadius: '7px', fontSize: '9px', fontWeight: '700', backgroundColor: normStatus.bg, color: normStatus.color, border: '1px solid ' + normStatus.border }}>{normStatus.label}</span>}
                                        </span>
                                        {checked && <input type="number" step="any" inputMode="decimal" placeholder="кол-во" value={selected.quantity || ''} onChange={e => updateEstimateWorkMaterialQty(workKey, material.name, e.target.value)} style={{ width: '76px', padding: '4px 6px', border: '1.5px solid ' + (over ? C.danger : C.border), borderRadius: '6px', fontSize: '11px', backgroundColor: C.bgWhite, color: C.text }} />}
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : (
                                <p style={{ margin: 0, color: C.textMuted, fontSize: '11px' }}>{isPersonalMaterialRole() ? 'Нет подтверждённых материалов, выданных вам для списания.' : 'На складе объекта нет остатков для списания.'}</p>
                              )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
	                      );
	                    })}
	                    {hiddenMyItemsCount > 0 && (
	                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', marginTop: '10px' }}>
	                        <button
	                          type="button"
	                          onClick={() => setEstimateWorkVisibleLimit(prev => Math.min(myItems.length, prev + MASTER_WORKS_VISIBLE_STEP))}
	                          style={{ ...btnG, padding: '8px 12px', fontSize: '12px' }}
	                        >
	                          Показать ещё {Math.min(MASTER_WORKS_VISIBLE_STEP, hiddenMyItemsCount)}
	                        </button>
	                        <button
	                          type="button"
	                          onClick={() => setEstimateWorkVisibleLimit(myItems.length)}
	                          style={{ ...btnG, padding: '8px 12px', fontSize: '12px' }}
	                        >
	                          Показать все
	                        </button>
	                        <span style={{ color: C.textSec, fontSize: '11px' }}>Скрыто: {hiddenMyItemsCount}</span>
	                      </div>
	                    )}
	                    <button className="executor-primary" onClick={() => openDailyEstimateWorkReview(myItems)} style={{ ...btnO, width: '100%', padding: '12px', justifyContent: 'center', marginTop: '10px' }}>
	                      Сформировать работы в один акт
                    </button>
                  </div>
                );
              })()}

              {manualAssignments.length > 0 && (
                <ManualWorkAssignmentsPanel key={user.id + ':' + props.companyContext?.selectedCompanyId + ':' + masterProjectId}
                  items={manualAssignments} project={selectedMasterProject}
                  rooms={projectRooms} journal={workJournal} user={user} companyContext={props.companyContext}
                  API={API} C={C} today={today} refreshData={refreshData}
                  materialV2={workMaterialAccountingEnabled()}
                  getWorkMaterialRows={getWorkMaterialRows}
                  prepareWorkMaterialGroups={prepareWorkMaterialGroups} />
              )}

              {pricelistItems.length > 0 && !selectedBrigadeContract && selectedProjectHasActiveCustomerEstimate && (
                <div style={{ padding: '12px', border: '1.5px solid ' + C.warningBorder, borderRadius: '10px', backgroundColor: C.warningLight, color: C.text, fontSize: '12px', marginTop: '12px' }}>
                  По объекту есть активная заказная смета. Работы закрываются только по назначенным сметным позициям, прайс-режим скрыт.
                </div>
              )}

              {pricelistItems.length > 0 && !selectedBrigadeContract && !selectedProjectHasActiveCustomerEstimate && (
                <>
                  {categories.map(category => (
                    <div key={category} style={{ marginBottom: '15px' }}>
                      <div style={{ color: C.accent, fontSize: '11px', fontWeight: '700', marginBottom: '8px', borderBottom: '1.5px solid ' + C.border, paddingBottom: '5px', textTransform: 'uppercase' }}>{category}</div>
                      {pricelistItems.filter(item => item.category === category).map(item => {
                        const project = projects.find(projectRow => projectRow.id === Number(masterProjectId));
                        const pricelist = project && props.pricelists.find(price => price.id === project.pricelistId);
                        const assignedLines = pricelistAssignments(brigadeContractItems, project, item, props.companyContext?.selectedCompanyId);
                        const chosenLine = assignedLines.find(line => line.id === Number(selectedWorks[item.id]?.contractItemId));
                        const price = workMaterialAccountingEnabled() ? Number(chosenLine?.priceBrigade || 0) : item.price * (pricelist ? pricelist.coefficient : 1.0);
                        const isSelected = selectedWorks[item.id] !== undefined;
                        return (
                          <div key={item.id} style={{ padding: '12px', marginBottom: '8px', borderRadius: '10px', border: '1.5px solid ' + (isSelected ? C.accent : C.border), backgroundColor: isSelected ? C.accentLight : C.bgWhite }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <label style={{ display: 'flex', alignItems: 'center', gap: '12px', cursor: 'pointer', flex: 1 }}>
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={e => {
                                    if (e.target.checked) setSelectedWorks(prev => ({ ...prev, [item.id]: { quantity: '', comment: '', photoUrl: '', roomId: '', roomName: '', surface: 'Стены', materials: [] } }));
                                    else {
                                      const next = { ...selectedWorks };
                                      delete next[item.id];
                                      setSelectedWorks(next);
                                    }
                                  }}
                                  style={{ width: '18px', height: '18px', accentColor: C.accent }}
                                />
                                <span style={{ fontWeight: isSelected ? '600' : '400', fontSize: '13px', color: C.text }}>{item.name}</span>
                              </label>
                              <span style={{ color: C.accent, fontWeight: '700', fontSize: '12px', whiteSpace: 'nowrap' }}>{workMaterialAccountingEnabled() && !chosenLine ? (assignedLines.length === 1 ? formatRub(assignedLines[0].priceBrigade) + '/' + item.unit : 'По договору') : formatRub(price) + '/' + item.unit}</span>
                            </div>
                            {isSelected && (
                              <div style={{ paddingLeft: '30px', marginTop: '10px' }}>
                                {workMaterialAccountingEnabled() && <label style={{display:'block',color:C.text,fontSize:'12px',marginBottom:'8px'}}>
                                  Договорная позиция
                                  <select aria-label={'Договорная позиция для «'+item.name+'»'} style={inp}
                                    value={selectedWorks[item.id]?.contractItemId || ''}
                                    onChange={event => setSelectedWorks(prev => ({...prev,[item.id]:{...prev[item.id],contractItemId:Number(event.target.value)}}))}>
                                    <option value="">Выберите назначенную работу</option>
                                    {assignedLines.map(line => <option key={line.id} value={line.id}>{'Договор №'+line.contractId+' · '+line.name+' · '+line.priceBrigade+' ₽/'+line.unit}</option>)}
                                  </select>
                                  {!assignedLines.length && <span>Для этой работы нет назначенной позиции в пакете «Прайс». Директор должен назначить её в договоре.</span>}
                                </label>}
                                <input
                                  placeholder={'Количество (' + item.unit + ')'}
                                  type="number"
                                  step="any"
                                  inputMode="decimal"
                                  value={selectedWorks[item.id]?.quantity || ''}
                                  onChange={e => setSelectedWorks(prev => ({ ...prev, [item.id]: { ...(prev[item.id] || { materials: [] }), quantity: e.target.value } }))}
                                  onBlur={e => {
                                    const value = e.target.value;
                                    setSelectedWorks(prev => {
                                      const current = prev[item.id] || { materials: [] };
                                      const base = { ...current, quantity: value };
                                      const materials = project ? fillNormMaterialsForWork(project.name, item.name, category, safeToNum(value), item.unit, base.materials || [], base) : base.materials;
                                      return { ...prev, [item.id]: { ...base, materials } };
                                    });
                                  }}
                                  style={inp}
                                />
                                {needsThicknessParam(item.name, category) && (
                                  <input
                                    placeholder="Толщина слоя, мм"
                                    type="number"
                                    step="any"
                                    inputMode="decimal"
                                    value={selectedWorks[item.id]?.thicknessMm || ''}
                                    onChange={e => setSelectedWorks(prev => ({ ...prev, [item.id]: { ...(prev[item.id] || { materials: [] }), thicknessMm: e.target.value } }))}
                                    onBlur={e => {
                                      const value = e.target.value;
                                      setSelectedWorks(prev => {
                                        const current = prev[item.id] || { materials: [] };
                                        const base = { ...current, thicknessMm: value };
                                        const materials = project ? fillNormMaterialsForWork(project.name, item.name, category, safeToNum(base.quantity), item.unit, base.materials || [], base) : base.materials;
                                        return { ...prev, [item.id]: { ...base, materials } };
                                      });
                                    }}
                                    style={inp}
                                  />
                                )}
                                {projectRooms.length > 0 ? (
                                  <>
                                    <select value={selectedWorks[item.id]?.roomId || ''} onChange={e => { const room = projectRooms.find(roomItem => roomItem.id === Number(e.target.value)); setSelectedWorks(prev => ({ ...prev, [item.id]: { ...prev[item.id], roomId: e.target.value, roomName: room?.name || '' } })); }} style={inp}>
                                      <option value="">Выберите помещение</option>
                                      {projectRooms.map(room => <option key={room.id} value={room.id}>{room.name}</option>)}
                                    </select>
                                    <select value={selectedWorks[item.id]?.surface || 'Стены'} onChange={e => setSelectedWorks(prev => ({ ...prev, [item.id]: { ...prev[item.id], surface: e.target.value } }))} style={inp}>
                                      {SURFACES.map(surface => <option key={surface}>{surface}</option>)}
                                    </select>
                                  </>
                                ) : project ? (
                                  <div style={{ marginBottom: '8px', padding: '8px 10px', borderRadius: '8px', border: '1px solid ' + C.warningBorder, backgroundColor: C.warningLight, color: C.warning, fontSize: '11px', fontWeight: '600' }}>
                                    Помещение: {GENERAL_WORK_ROOM_NAME}
                                  </div>
                                ) : null}
                                {(() => {
                                  const check = project && selectedWorks[item.id]?.roomId ? roomMeasurementCheck(project.name, selectedWorks[item.id]?.roomId, selectedWorks[item.id]?.surface || 'Стены', selectedWorks[item.id]?.quantity, item.unit, item.name) : null;
                                  return check ? <div style={{ marginBottom: '8px', padding: '8px 10px', borderRadius: '8px', border: '1px solid ' + (check.over > 0 ? C.dangerBorder : C.successBorder), backgroundColor: check.over > 0 ? C.dangerLight : C.successLight, color: check.over > 0 ? C.danger : C.success, fontSize: '11px', fontWeight: '600' }}>{roomMeasurementMessage(check)}</div> : null;
                                })()}
                                <input placeholder="Комментарий" value={selectedWorks[item.id]?.comment || ''} onChange={e => setSelectedWorks(prev => ({ ...prev, [item.id]: { ...prev[item.id], comment: e.target.value } }))} style={inp} />
                                <MasterWorkJournalPhotoField
                                  C={C}
                                  btnG={btnG}
                                  value={selectedWorks[item.id]?.photoUrl || ''}
                                  onChange={photoUrl => setSelectedWorks(prev => ({ ...prev, [item.id]: { ...prev[item.id], photoUrl } }))}
                                  appendPhotos={appendPhotos}
                                  fileSrc={fileSrc}
                                  setShowPhotoModal={setShowPhotoModal}
                                  projectName={project?.name || ''}
                                  title="Фото работы / помещения"
                                  companyId={selectedCompanyId}
                                  onBusyChange={onWorkPhotoBusy}
                                />
                                {(() => {
                                  const materialWorkPackage = 'Прайс';
                                  const projectMaterials = project ? getMaterialChoices(project.name, materialWorkPackage) : [];
                                  const availableMap = project ? getWorkMaterialAvailability(project.name, materialWorkPackage) : {};
                                  const usedMaterials = selectedWorks[item.id]?.materials || [];
                                  const usedMap = {};
                                  usedMaterials.forEach(material => { usedMap[materialNameKey(material.name)] = material; });
                                  if (!project) return null;
                                  const suggestions = getWorkMaterialSuggestions(project, item.name, category, materialWorkPackage);
                                  if (!projectMaterials.length && !suggestions.length) {
                                    return (
                                      <div style={{ marginTop: '8px', padding: '10px', backgroundColor: C.warningLight, borderRadius: '8px', border: '1px solid ' + C.warningBorder, fontSize: '11px', color: C.warning }}>
                                        {isPersonalMaterialRole() ? 'У вас пока нет подтверждённых материалов для списания. Подтвердите получение во вкладке «Склад» или попросите прораба/кладовщика выдать материал.' : 'На складе объекта пока нет материалов для списания. Сначала примите поставку или переместите материал на объект.'}
                                      </div>
                                    );
                                  }
                                  return (
                                    <div style={{ marginTop: '8px', padding: '10px', backgroundColor: C.bg, borderRadius: '8px', border: '1px solid ' + C.border }}>
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                                        <b style={{ fontSize: '12px', color: C.text }}>📦 Материалы к списанию</b>
                                        <span style={{ fontSize: '10px', color: C.textSec }}>спишутся при отправке ЖПР</span>
                                      </div>
                                      {suggestions.length > 0 && (
                                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
                                          {suggestions.map(suggestion => {
                                            const key = materialNameKey(suggestion.name);
                                            const checked = !!usedMap[key];
                                            const available = availableMap[key];
                                            const hasStock = safeToNum(available?.quantity) > 0;
                                            const status = materialControlStatus(suggestion);
                                            const unit = available?.unit || suggestion.unit || 'шт';
                                            const norm = materialNormForWork(project.name, item.name, category, safeToNum(selectedWorks[item.id]?.quantity), item.unit, { name: suggestion.name, unit }, selectedWorks[item.id] || {});
                                            const writeQty = norm ? capMaterialWriteoffQty(project.name, suggestion.name, norm.quantity, materialWorkPackage) : '';
                                            return (
                                              <button
                                                type="button"
                                                key={'sug-' + key}
                                                disabled={!hasStock}
                                                onClick={() => checked ? removeSelectedWorkMaterial(item.id, suggestion.name) : upsertSelectedWorkMaterial(item.id, { name: suggestion.name, unit, workPackage: available?.workPackage || materialWorkPackage || '', autoNorm: !!norm, normQuantity: norm?.normQuantity || '', normSource: norm?.normSource || '', normRuleId: norm?.ruleId || '', normThicknessMm: selectedWorks[item.id]?.thicknessMm || '' }, writeQty)}
                                                style={{ padding: '5px 8px', borderRadius: '8px', border: '1px solid ' + (checked ? C.accentBorder : status.border), backgroundColor: checked ? C.accentLight : status.bg, color: hasStock ? (checked ? C.accent : status.color) : C.textMuted, cursor: hasStock ? 'pointer' : 'not-allowed', fontSize: '10px', fontWeight: '600' }}
                                              >
                                                {(checked ? '✓ ' : '') + suggestion.name + ' · ' + (norm ? 'норма ' + safeFmtMeasure(norm.quantity, unit) + (writeQty && safeToNum(writeQty) < safeToNum(norm.quantity) ? ' · доступно ' + safeFmtMeasure(writeQty, unit) : '') : (hasStock ? 'доступно ' + safeFmtMeasure(available.quantity, available.unit) : isPersonalMaterialRole() ? 'не выдано мне' : 'нет на объекте'))}
                                              </button>
                                            );
                                          })}
                                        </div>
                                      )}
                                      {renderMaterialWriteoffStatus(project.name, usedMaterials, (name, sourcePreference) => setSelectedWorks(prev => ({...prev, [item.id]: {...prev[item.id], materials: (prev[item.id]?.materials || []).map(material => material.name === name ? {...material, sourcePreference} : material)}})))}
                                      {projectMaterials.length > 0 && (
                                        <div style={{ maxHeight: '190px', overflowY: 'auto', display: 'grid', gap: '6px' }}>
                                          {projectMaterials.map(material => {
                                            const key = materialNameKey(material.name);
                                            const checked = !!usedMap[key] && (usedMap[key].workPackage || materialWorkPackage) === (material.workPackage || materialWorkPackage);
                                            const selected = usedMap[key] || {};
                                            const hint = materialHintForProject(project, material.name, material.workPackage || materialWorkPackage);
                                            const stock = safeToNum(material.quantity);
                                            const norm = materialNormForWork(project.name, item.name, category, safeToNum(selectedWorks[item.id]?.quantity), item.unit, material, selectedWorks[item.id] || {});
                                            const normStatus = checked ? materialNormStatus(selected) : null;
                                            const over = checked && safeToNum(selected.quantity) > stock;
                                            const status = hint ? materialControlStatus(hint) : null;
                                            return (
                                              <div key={material.id} style={{ display: 'grid', gridTemplateColumns: '18px minmax(0,1fr) auto', alignItems: 'center', gap: '8px', padding: '7px 8px', backgroundColor: checked ? C.bgWhite : 'transparent', border: '1px solid ' + (over ? C.dangerBorder : checked ? C.accentBorder : C.border), borderRadius: '8px', fontSize: '11px' }}>
                                                <input type="checkbox" aria-label={material.name + ' · ' + (material.workPackage || materialWorkPackage)} checked={checked} onChange={e => e.target.checked ? upsertSelectedWorkMaterial(item.id, { name: material.name, unit: material.unit || 'шт', workPackage: material.workPackage || materialWorkPackage, sourcePreference: material.sourcePreference, personalOnly: material.personalOnly, autoNorm: !!norm, normQuantity: norm?.normQuantity || '', normSource: norm?.normSource || '', normRuleId: norm?.ruleId || '', normThicknessMm: selectedWorks[item.id]?.thicknessMm || '' }, norm ? capMaterialWriteoffQty(project.name, material.name, norm.quantity, material.workPackage || materialWorkPackage) : '') : removeSelectedWorkMaterial(item.id, material.name)} style={{ width: '14px', height: '14px', cursor: 'pointer', accentColor: C.accent }} />
                                                <div style={{ minWidth: 0 }}>
                                                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                                                    <b style={{ color: C.text, overflow: 'hidden', textOverflow: 'ellipsis' }}>{material.name}{material.personalOnly && ' · ' + material.workPackage}</b>
                                                    {status && <span style={{ padding: '1px 6px', borderRadius: '8px', fontSize: '9px', fontWeight: '700', backgroundColor: status.bg, color: status.color, border: '1px solid ' + status.border }}>{status.label}</span>}
                                                    {normStatus && <span style={{ padding: '1px 6px', borderRadius: '8px', fontSize: '9px', fontWeight: '700', backgroundColor: normStatus.bg, color: normStatus.color, border: '1px solid ' + normStatus.border }}>{normStatus.label}</span>}
                                                  </div>
                                                  <div style={{ color: over ? C.danger : C.textSec, marginTop: '2px' }}>{'доступно ' + safeFmtMeasure(stock, material.unit)}{norm ? ' · норма ' + safeFmtMeasure(norm.quantity, norm.unit) : ''}{hint?.planQty > 0 ? ' · по смете ' + safeFmtMeasure(hint.planQty, hint.unit) : ''}{hint?.used > 0 ? ' · списано ' + safeFmtMeasure(hint.used, hint.unit) : ''}</div>
                                                </div>
                                                {checked && <input type="number" step="any" inputMode="decimal" placeholder="кол-во" value={selected.quantity || ''} max={stock} onChange={e => updateSelectedWorkMaterialQty(item.id, material.name, e.target.value)} style={{ width: '86px', padding: '5px 7px', border: '1.5px solid ' + (over ? C.danger : C.border), borderRadius: '6px', fontSize: '11px', backgroundColor: C.bgWhite, color: C.text }} />}
                                              </div>
                                            );
                                          })}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                  <button className="executor-primary" onClick={addMasterWorks} disabled={workPhotoUploads > 0} style={{ ...btnO, width: '100%', padding: '12px', justifyContent: 'center', opacity: workPhotoUploads > 0 ? 0.7 : 1 }}>{workPhotoUploads > 0 ? 'Ждём фото…' : 'Отправить работы'}</button>
                </>
              )}
            </section>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: '10px', marginBottom: '14px' }}>
              <div style={{ ...card, padding: '12px', backgroundColor: C.successLight, border: '1.5px solid ' + C.successBorder }}>
                <p style={{ color: C.success, fontSize: '11px', margin: '0 0 4px', fontWeight: '600' }}>✅ Принято</p>
                <b style={{ color: C.success, fontSize: '17px', display: 'block' }}>{formatRub(sumConfirmed)}</b>
                <span style={{ color: C.textSec, fontSize: '10px' }}>{workCount(myConfirmed)}</span>
              </div>
              <div style={{ ...card, padding: '12px', backgroundColor: C.warningLight, border: '1.5px solid ' + C.warningBorder }}>
                <p style={{ color: C.warning, fontSize: '11px', margin: '0 0 4px', fontWeight: '600' }}>⏳ На проверке</p>
                <b style={{ color: C.warning, fontSize: '17px', display: 'block' }}>{formatRub(sumPending)}</b>
                <span style={{ color: C.textSec, fontSize: '10px' }}>{workCount(myPending)}</span>
              </div>
              {myRejected.length > 0 && (
                <div style={{ ...card, padding: '12px', backgroundColor: C.dangerLight, border: '1.5px solid ' + C.dangerBorder }}>
                  <p style={{ color: C.danger, fontSize: '11px', margin: '0 0 4px', fontWeight: '600' }}>❌ Отклонено · не входит в заработок</p>
                  <b style={{ color: C.danger, fontSize: '17px', display: 'block' }}>{formatRub(sumRejected)}</b>
                  <span style={{ color: C.textSec, fontSize: '10px' }}>{workCount(myRejected)}</span>
                </div>
              )}
              <div style={{ ...card, padding: '12px', backgroundColor: C.infoLight, border: '1.5px solid ' + C.infoBorder }}>
                <p style={{ color: C.info, fontSize: '11px', margin: '0 0 4px', fontWeight: '600' }}>📅 Сегодня</p>
                <b style={{ color: C.info, fontSize: '17px', display: 'block' }}>{formatRub(sumToday)}</b>
                <span style={{ color: C.textSec, fontSize: '10px' }}>{workCount(myToday)}</span>
              </div>
              <div style={{ ...card, padding: '12px', backgroundColor: C.bg, border: '1.5px solid ' + C.border }}>
                <p style={{ color: C.textSec, fontSize: '11px', margin: '0 0 4px', fontWeight: '600' }}>📊 За 30 дней</p>
                <b style={{ color: C.text, fontSize: '17px', display: 'block' }}>{formatRub(sumMonth)}</b>
                <span style={{ color: C.textSec, fontSize: '10px' }}>{workCount(myMonth)}</span>
              </div>
            </div>

            {(() => {
              const myExp = personalExpenses(ownExpenses, user, selectedCompanyId || undefined);
              const pending = myExp.filter(expense => expense.status === 'Ожидает');
              const sumPendingExpenses = pending.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
              if (myExp.length === 0) {
                return (
                  <div style={{ ...card, padding: '14px', marginBottom: '14px', backgroundColor: C.infoLight, border: '1.5px solid ' + C.infoBorder, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <div>
                      <b style={{ color: C.info, fontSize: '13px' }}>💸 Свои траты на стройке?</b>
                      <p style={{ color: C.textSec, fontSize: '11px', margin: '2px 0 0' }}>Фиксируйте здесь чтобы бухгалтерия возместила</p>
                    </div>
                    <button onClick={() => setShowOwnExpenseForm(true)} style={btnO}>
                      <Plus size={14} />
                      Новая трата
                    </button>
                  </div>
                );
              }
              const rejected = myExp.filter(expense => expense.status === 'Отклонено');
              const allReimbursed = myExp.every(expense => expense.status === 'Возмещено');
              const heading = pending.length ? 'ждут возмещения' : rejected.length ? 'есть отклонённые траты'
                : allReimbursed ? 'все возмещены ✅' : 'проверьте статус';
              return (
                <div style={{ ...card, padding: '14px', marginBottom: '14px', backgroundColor: allReimbursed ? C.successLight : C.warningLight, border: '1.5px solid ' + (allReimbursed ? C.successBorder : C.warningBorder) }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '8px' }}>
                    <div>
                      <b style={{ color: C.text, fontSize: '13px' }}>💸 Мои траты — {heading}</b>
                      {pending.length > 0 && <p style={{ color: C.warning, margin: '2px 0 0', fontSize: '12px' }}>Сумма к возмещению: <b>{formatRub(sumPendingExpenses)}</b> · {pending.length + ' шт'}</p>}
                      {rejected.length > 0 && (
                        <p style={{ color: C.danger, margin: '4px 0 0', fontSize: '12px' }}>
                          Отклонено {rejected.length} на сумму {formatRub(rejected.reduce((sum, e) => sum + Number(e.amount || 0), 0))}.
                          {' '}Причина в разделе «Все траты».
                        </p>
                      )}
                    </div>
                    <div style={{alignItems:'center',flexWrap:'wrap', display: 'flex', gap: '8px' }}>
                      <button onClick={() => setActivePage('myexpenses')} style={{ ...btnG, padding: '5px 10px', fontSize: '12px' }}>📜 Все траты</button>
                      <button onClick={() => setShowOwnExpenseForm(true)} style={{ ...btnO, padding: '5px 12px', fontSize: '12px' }}>
                        <Plus size={12} />
                        Новая
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}

            {(() => {
              const myReqs = (supplyRequests || []).filter(request => request.createdBy === user.name || request.requestedById === user.id);
              const pendingReqs = myReqs.filter(request => request.status === 'Новая' || request.status === 'Подтверждена прорабом');
              const approvedReqs = myReqs.filter(request => request.status === 'Утверждена');
              const rejectedReqs = myReqs.filter(request => request.status === 'Отклонена');
              if (myReqs.length === 0) {
                return (
                  <div style={{ ...card, padding: '14px', marginBottom: '14px', backgroundColor: C.infoLight, border: '1.5px solid ' + C.infoBorder, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <div>
                      <b style={{ color: C.info, fontSize: '13px' }}>🛒 Не хватает материала?</b>
                      <p style={{ color: C.textSec, fontSize: '11px', margin: '2px 0 0' }}>Создайте заявку — её увидит прораб и директор</p>
                    </div>
                    <button onClick={openMaterialRequest} style={btnO}>
                      <Plus size={14} />
                      Заявка на материал
                    </button>
                  </div>
                );
              }
              return (
                <div style={{ ...card, padding: '14px', marginBottom: '14px', backgroundColor: pendingReqs.length > 0 ? C.warningLight : C.successLight, border: '1.5px solid ' + (pendingReqs.length > 0 ? C.warningBorder : C.successBorder) }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <div>
                      <b style={{ color: C.text, fontSize: '13px' }}>🛒 Мои заявки на материалы</b>
                      <p style={{ color: C.textSec, margin: '2px 0 0', fontSize: '12px' }}>
                        {pendingReqs.length > 0 && '⏳ В работе: ' + pendingReqs.length + ' шт. '}
                        {approvedReqs.length > 0 && '✅ Утверждено: ' + approvedReqs.length + '. '}
                        {rejectedReqs.length > 0 && '❌ Отклонено: ' + rejectedReqs.length + '.'}
                      </p>
                    </div>
                    <div style={{alignItems:'center',flexWrap:'wrap', display: 'flex', gap: '8px' }}>
                      <button onClick={() => setActivePage('supply')} style={{ ...btnG, padding: '5px 10px', fontSize: '12px' }}>📋 Открыть</button>
                      <button onClick={openMaterialRequest} style={{ ...btnO, padding: '5px 12px', fontSize: '12px' }}>
                        <Plus size={12} />
                        Заявка
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}

            {(() => {
              const myEstimateChanges = (unexpectedWorksList || [])
                .filter(item => {
                  const sameAuthor = String(item.addedBy || '').trim().toLowerCase() === String(user.name || '').trim().toLowerCase();
                  const sameProject = !selectedMasterProject?.name || item.projectName === selectedMasterProject.name;
                  return sameAuthor && sameProject && item.status !== 'Аннулировано';
                })
                .slice(0, 4);
              const packageOptions = Array.from(new Set(['Основная', ...userAssignedPackages].filter(Boolean)));
              return (
                <div style={{ ...card, padding: '14px', marginBottom: '14px', backgroundColor: C.bg, border: '1.5px solid ' + C.border }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <div>
                      <b style={{ color: C.text, fontSize: '13px' }}>Изменение к смете / работа вне сметы</b>
                      <p style={{ color: C.textSec, margin: '2px 0 0', fontSize: '11px' }}>Черновик уйдет директору и сметчику на согласование</p>
                    </div>
                    <button aria-expanded={showEstimateChangeForm} disabled={changeSending || changePhotoBusy} onClick={() => setShowEstimateChangeForm(value => !value)} style={{ ...btnB, minHeight: 40, padding: '6px 10px', fontSize: '12px' }}>
                      {showEstimateChangeForm ? 'Скрыть' : '+ Допработа'}
                    </button>
                  </div>
                  {changeError && <p role="alert" style={{color:C.danger}}>{changeError}</p>}
                  {showEstimateChangeForm && (
                    <fieldset disabled={changeSending} style={{ border:0, padding:0, margin:'12px 0 0', minWidth:0, display:'grid', gap:'8px' }}>
                      {!selectedMasterProject?.name && (
                        <div style={{ padding: '10px', borderRadius: '8px', backgroundColor: C.warningLight, border: '1px solid ' + C.warningBorder, color: C.warning, fontSize: '12px', fontWeight: 700 }}>
                          Сначала выберите объект выше
                        </div>
                      )}
                      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.2fr) minmax(0,.8fr)', gap: '8px' }}>
                        <select
                          value={estimateChangeDraft.changeType}
                          onChange={e => setEstimateChangeDraft(prev => ({ ...prev, changeType: e.target.value }))}
                          style={{ ...inp, marginBottom: 0 }}
                        >
                          <option>Работа вне сметы</option>
                          <option>Дополнительный объём к строке сметы</option>
                          <option>Замена решения</option>
                          <option>Исключение объёма</option>
                        </select>
                        <select
                          value={estimateChangePackage}
                          onChange={e => setEstimateChangeDraft(prev => ({ ...prev, workPackage: e.target.value }))}
                          style={{ ...inp, marginBottom: 0 }}
                        >
                          {packageOptions.map(option => <option key={option}>{option}</option>)}
                        </select>
                      </div>
                      <input
                        placeholder="Что нужно выполнить"
                        value={estimateChangeDraft.description}
                        onChange={e => setEstimateChangeDraft(prev => ({ ...prev, description: e.target.value }))}
                        style={{ ...inp, marginBottom: 0 }}
                      />
                      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,.8fr) minmax(0,.6fr) minmax(0,1.6fr)', gap: '8px' }}>
                        <input
                          type="number"
                          step="any"
                          inputMode="decimal"
                          placeholder="Кол-во"
                          value={estimateChangeDraft.quantity}
                          onChange={e => setEstimateChangeDraft(prev => ({ ...prev, quantity: e.target.value }))}
                          style={{ ...inp, marginBottom: 0 }}
                        />
                        <select
                          value={estimateChangeDraft.unit}
                          onChange={e => setEstimateChangeDraft(prev => ({ ...prev, unit: e.target.value }))}
                          style={{ ...inp, marginBottom: 0 }}
                        >
                          {(UNITS || ['шт', 'м2', 'м3', 'м.п.', 'кг']).map(unit => <option key={unit}>{unit}</option>)}
                        </select>
                        <input
                          placeholder="Причина"
                          value={estimateChangeDraft.reason}
                          onChange={e => setEstimateChangeDraft(prev => ({ ...prev, reason: e.target.value }))}
                          style={{ ...inp, marginBottom: 0 }}
                        />
                      </div>
                      <select aria-label="Помещение допработы" value={estimateChangeDraft.roomId || ''}
                        onChange={e=>setEstimateChangeDraft(prev=>({...prev,roomId:e.target.value}))} style={inp}>
                        <option value="">Без помещения</option>
                        {projectRooms.map(room=><option key={room.id} value={room.id}>{room.name}</option>)}
                      </select>
                      <textarea
                        placeholder="Комментарий"
                        value={estimateChangeDraft.notes}
                        onChange={e => setEstimateChangeDraft(prev => ({ ...prev, notes: e.target.value }))}
                        style={{ ...inp, minHeight: '72px', marginBottom: 0 }}
                      />
                      <PhotoAttachmentField
                        C={C}
                        value={estimateChangeDraft.photoUrl}
                        key={JSON.stringify([user.id, selectedCompanyId, masterProjectId])}
                        companyId={selectedCompanyId}
                        projectId={selectedMasterProject?.id}
                        onBusyChange={busy => { if (changeScope.current === change) setChangePhotoBusy(busy); }}
                        failedFiles={failedChangePhotos}
                        onFailedFilesChange={files => { if (changeScope.current === change) setFailedChangePhotos(files); }}
                        onChange={photoUrl => {
                          if (changeScope.current === change) setEstimateChangeDraft(prev => ({ ...prev, photoUrl }));
                        }}
                        appendPhotos={appendPhotos}
                        fileSrc={fileSrc}
                        setShowPhotoModal={setShowPhotoModal}
                        projectName={selectedMasterProject?.name || ''}
                        context="estimate-change"
                        title="Фото основания"
                        protectedPreview
                      />
                      <div style={{alignItems:'center', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <SubmitButton onClick={submitEstimateChangeDraft} disabled={changeBlocked || !selectedMasterProject?.name} style={{ ...btnO, opacity: !changeBlocked && selectedMasterProject?.name ? 1 : 0.65 }}>
                          {changeSending ? 'Отправляем…' : changePhotoBusy ? 'Ждём фото…' : 'Отправить на согласование'}
                        </SubmitButton>
                        <button disabled={changePhotoBusy} onClick={() => setShowEstimateChangeForm(false)} style={btnG}>Отмена</button>
                      </div>
                    </fieldset>
                  )}
                  {myEstimateChanges.length > 0 && (
                    <div style={{ marginTop: '10px', display: 'grid', gap: '6px' }}>
                      {myEstimateChanges.map(item => (
                        <div key={item.id} style={{ padding: '8px 10px', borderRadius: '8px', backgroundColor: C.bgWhite, border: '1px solid ' + C.border }}>
                          <b style={{ color: C.text, fontSize: '12px' }}>{item.description}</b>
                          <p style={{ color: C.textSec, margin: '2px 0 0', fontSize: '11px' }}>
                            {(item.changeType || 'Работа вне сметы') + ' · ' + (item.status || 'Ожидает согласования') + ' · ' + safeFmtMeasure(item.deltaQuantity || item.quantity, item.unit)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            <div style={{ ...card, padding: '20px' }}>
              <h4 style={{ marginBottom: '15px', color: C.text, fontSize: '14px', fontWeight: '600' }}>Последние работы</h4>
              {recentWorks.map(work => {
                const statusColor = work.status === 'Подтверждено' ? C.success : work.status === 'Отклонено' ? C.danger : C.warning;
                const statusBg = work.status === 'Подтверждено' ? C.successLight : work.status === 'Отклонено' ? C.dangerLight : C.warningLight;
                const statusBorder = work.status === 'Подтверждено' ? C.successBorder : work.status === 'Отклонено' ? C.dangerBorder : C.warningBorder;
                return (
                  <div key={work.key} style={{ padding: '12px 0', borderBottom: '1.5px solid ' + C.border, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <b style={{ fontSize: '13px', color: C.text }}>{work.description}{work.issuedSource === 'manual' ? ' · вне сметы' : ''}</b>
                      <p style={{ color: C.textSec, margin: '3px 0', fontSize: '12px' }}>{safeFmtMeasure(work.quantity, work.unit) + ' · ' + work.project + ' · ' + (formatRuDate(work.date) || 'Без даты')}</p>
                      {work.status && <span style={badge(statusColor, statusBg, statusBorder)}>{work.status}</span>}
                    </div>
                    <b style={{ color: C.success, fontSize: '13px', whiteSpace: 'nowrap' }}>{work.total == null ? 'цена не назначена' : <>{work.price != null && <small style={{display:'block'}}>{formatRub(work.price)}/{work.unit}</small>}{formatRub(work.total)}</>}</b>
                  </div>
                );
              })}
              {recentWorks.length === 0 && <p style={{ color: C.textMuted, textAlign: 'center', padding: '20px' }}>Работ пока нет</p>}
            </div>
          </div>
        )}

        {activePage === 'history' && (
          <MasterHistoryPage
            onOpenAcceptance={setAcceptanceJournal}
            onOpenMaterials={setMaterialJournal}
            C={{ ...C, inp }}
            btnG={btnG}
            card={card}
            expandedProject={expandedProject}
            fileSrc={fileSrc}
            fmtMeasure={fmtMeasure}
            listSearch={listSearch}
            matchSearch={matchSearch}
            myJournal={myJournal}
            piecework={piecework}
            setExpandedProject={setExpandedProject}
            setListSearch={setListSearch}
            setShowPhotoModal={setShowPhotoModal}
            sumConfirmed={sumConfirmed}
            user={user}
          />
        )}

        {acceptanceJournal && <WorkAcceptancePanel journal={acceptanceJournal} API={API} companyContext={props.companyContext} user={user} C={C} onChanged={refreshData} materialAvailabilityMapForWork={materialAvailabilityMapForWork} prepareWorkMaterialGroups={prepareWorkMaterialGroups} onClose={() => setAcceptanceJournal(null)} />}
        {materialJournal && <WorkMaterialAccountingPanel journal={materialJournal} API={API} companyContext={props.companyContext} user={user} C={C} onChanged={refreshData} onRecovered={recoverWorkDrafts} onClose={() => setMaterialJournal(null)} />}
        {activePage === 'history' && <div style={{marginTop: 20}}>
          {(brigadeContracts || []).filter(contract => contract.settlementVersion === 2 && Number(contract.contractorId) === Number(user.id)).map(contract => <button key={contract.id} style={{...btnG, margin: 4}} onClick={() => setSettlementContract(contract)}>Акты: {contract.projectName} · договор №{contract.id}</button>)}
          {settlementContract && <ContractSettlementPanel contract={settlementContract} companyContext={props.companyContext} user={user} C={C} showPreview={showPreview} onChanged={refreshData} onRecovered={recoverWorkDrafts} />}
        </div>}

        {activePage === 'materials' && (
          <MasterMaterialsPage
            onRequestMaterial={openMaterialRequest}
            API={API}
            companyContext={props.companyContext}
            user={user}
            onChanged={refreshData}
            C={C}
            badge={badge}
            btnG={btnG}
            btnGr={btnGr}
            card={card}
            confirmMaterialReceipt={confirmMaterialReceipt}
            fmtMeasure={fmtMeasure}
            myMaterialBalances={myMaterialBalances}
            myPendingMaterialTransfers={myPendingMaterialTransfers}
            myTools={myTools}
            returnMaterialToProject={returnMaterialToProject}
            toNum={toNum}
          />
        )}

        {activePage === 'cable' && (
          <MasterCablePage
            API={API}
            C={{ ...C, inp }}
            btnB={btnB}
            btnO={btnO}
            buildCableJournalContent={buildCableJournalContent}
            cableJournal={cableJournal}
            companyContext={props.companyContext}
            qualityJournalLoadState={props.qualityJournalLoadState}
            cableTypeOf={cableTypeOf}
            card={card}
            projects={projects}
            setCableJournal={props.setCableJournal}
            showPreview={showPreview}
            user={user}
          />
        )}

        {activePage === 'myexpenses' && (
          <MyExpensesPage
            API={API}
            companyContext={props.companyContext}
            C={C}
            EXPENSE_CATEGORIES={EXPENSE_CATEGORIES}
            accountablePayments={accountablePayments}
            btnO={btnO}
            card={card}
            fileSrc={fileSrc}
            ownExpenses={ownExpenses}
            projectOptions={projects}
            setReportingPayment={setReportingPayment}
            setShowOwnExpenseForm={setShowOwnExpenseForm}
            setShowPhotoModal={setShowPhotoModal}
            user={user}
          />
        )}

        {activePage === 'documents' && (
          <>
          {masterProjectOptions.length > 1 && <nav aria-label="Объект для документов">
            {masterProjectOptions.map(project => <button key={project.id} type="button"
              aria-pressed={documentProject?.id === project.id} onClick={() => selectMasterProject(project.id)}
              style={documentProject?.id === project.id ? btnO : btnG}>{project.name}</button>)}
          </nav>}
          <MasterDocumentsPage
            API={API}
            C={C}
            btnB={btnB}
            btnG={btnG}
            btnO={btnO}
            buildActContent={buildActContent}
            buildContractContent={buildContractContent}
            buildHiddenActContent={buildHiddenActContent}
            card={card}
            doPrint={doPrint}
            editingHiddenAct={props.editingAct}
            fileSrc={fileSrc}
            hiddenActs={hiddenActs}
            inp={inp}
            masterProfile={masterProfile}
            masterProfiles={masterProfiles}
            myActs={myActs}
            myContract={myContract}
            myContractItems={myContractItems}
            myTools={myTools}
            pdConsents={pdConsents}
            PD_CONSENT_TEXT={PD_CONSENT_TEXT}
            refreshData={props.refreshData}
            setEditingHiddenAct={setEditingAct}
            setHiddenActs={setHiddenActs}
            showPreview={showPreview}
            uploadPhoto={uploadPhoto}
            user={user}
          />
          </>
        )}

        {activePage === 'assignments' && (
          <AssignmentsPage
            C={C}
            acceptAiTask={acceptAiTask}
            aiTasks={aiTasks}
            btnB={btnB}
            btnG={btnG}
            btnO={btnO}
            btnR={btnR}
            card={card}
            closeAiTask={closeAiTask}
            createAiTask={createAiTask}
            inp={inp}
            isMobile={isMobile}
            openAiTaskAction={openAiTaskAction}
            projects={projects}
            refreshData={refreshData}
            submitAiTaskReport={submitAiTaskReport}
            uploadPhoto={uploadPhoto}
            user={user}
            users={users || []}
          />
        )}

        {activePage === 'supply' && (
          <MasterSupplyPage
            API={API} companyContext={props.companyContext} getProjectWorkPackageOptions={props.getProjectWorkPackageOptions}
            C={C}
            card={card}
            inp={inp}
            btnO={btnO}
            btnG={btnG}
            btnR={btnR}
            badge={badge}
            isMobile={isMobile}
            role={user.role}
            user={user}
            showSupplyForm={showSupplyForm}
            setShowSupplyForm={setShowSupplyForm}
            supplyRequests={supplyRequests}
            newSupplyReq={newSupplyReq}
            setNewSupplyReq={setNewSupplyReq}
            priceHints={priceHints}
            fetchPriceHint={fetchPriceHint}
            UNITS={UNITS}
            masterProjectOptions={masterProjectOptions}
            renderSupplyPlanningHint={renderSupplyPlanningHint}
            createSupplyReq={createSupplyReq}
            parseSupplyItems={parseSupplyItems}
            renderSupplyRequestOrigin={renderSupplyRequestOrigin}
            supplyRequestOrigin={supplyRequestOrigin}
            cancelSupply={props.cancelSupply}
            supplyCollapsedProjects={supplyCollapsedProjects}
            setSupplyCollapsedProjects={setSupplyCollapsedProjects}
          />
        )}

        {activePage === 'companychat' && <WorkerProjectChat projects={masterProjectOptions}
          companyId={selectedCompanyId || user.companyId} {...{API,user,card,C,btnG,btnO,inp,fileSrc,roleColor,setShowPhotoModal}}/>}
        {activePage === 'companychat' && (
          <CompanyChatPage
            C={C}
            card={card}
            inp={inp}
            btnO={btnO}
            companyMessages={companyMessages}
            user={user}
            roleColor={roleColor}
            fileSrc={fileSrc}
            setShowPhotoModal={setShowPhotoModal}
            companyChatMessage={companyChatMessage}
            setCompanyChatMessage={setCompanyChatMessage}
            uploadPhoto={uploadPhoto}
            sendCompanyChatMessage={sendCompanyChatMessage}
          />
        )}
        </div>
      </div>

      <nav aria-label="Меню" className="safe-bottom-bar master-cabinet-nav" style={{ '--safe-pad-top': '10px', '--safe-pad-x': '8px', '--safe-pad-bottom': '14px', position: 'fixed', bottom: 0, left: 0, right: 0, backgroundColor: 'var(--ex-card)', borderTop: '1px solid var(--ex-line)', display: 'grid', gridTemplateColumns: 'repeat(4,minmax(0,1fr))', gap: '2px', zIndex: 100, boxShadow: '0 -4px 20px rgba(0,0,0,0.06)', overflowX: 'visible' }}>
        {[
          { id: 'works', icon: <Briefcase size={22} />, label: 'Работы' },
          { id: 'assignments', icon: <ClipboardList size={22} />, label: 'Поруч.', badge: myOpenAssignmentsCount },
          { id: 'materials', icon: <Package size={22} />, label: 'Склад', badge: myPendingMaterialTransfers.length },
          { id: 'supply', icon: <ShoppingCart size={22} />, label: 'Снабжение', badge: (supplyRequests || []).filter(request => (request.createdBy === user.name || request.requestedById === user.id) && request.status === 'Отклонена').length },
        ].map(item => (
          <button type="button" key={item.id} aria-current={activePage === item.id ? 'page' : undefined} onClick={() => setActivePage(item.id)} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', cursor: 'pointer', padding: '5px 7px', borderRadius: '10px', backgroundColor: activePage === item.id ? 'var(--ex-tint)' : 'transparent', position: 'relative', minWidth: 0, minHeight: '44px', border: 'none', font: 'inherit' }}>
            <span style={{ color: activePage === item.id ? 'var(--ex-green)' : 'var(--ex-muted)' }}>{item.icon}</span>
            <span style={{ fontSize: '10px', color: activePage === item.id ? 'var(--ex-green)' : 'var(--ex-muted)', fontWeight: activePage === item.id ? '600' : '400', marginTop: '2px', whiteSpace: 'nowrap' }}>{item.label}</span>
            {item.badge > 0 && <span style={{ position: 'absolute', top: 0, right: 3, backgroundColor: C.danger, color: 'white', borderRadius: '50%', width: '16px', height: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px' }}>{item.badge}</span>}
          </button>
        ))}
      </nav>
    </div>
  );
}
