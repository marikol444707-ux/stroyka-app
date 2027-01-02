import CompanyTraining from '../demo-data/CompanyTraining';
import React from 'react';
import {accountingProjectScope} from '../../utils/accountingProjectScope';
import { projectProfit, projectProgressReading } from '../../utils/projectEconomyUtils';
import { ruCount } from '../../utils/ruPlural';
import { Bot, Calculator, FileText, Package } from 'lucide-react';
import DeputyDay from './DeputyDay';
import {businessDate, moscowTime, useCompanyZone} from '../../utils/moscowTime';
import {projectIsClosed} from '../estimates/estimateProjectScope';
import DirectorDay, {DayProject} from './DirectorDay';
import DashboardTopBar from '../../components/DashboardTopBar';
import { buildAppMenuItems } from '../../components/AppMenuItems';
import DashboardStatsGrid from '../../components/DashboardStatsGrid';
import DashboardRisksPanel from '../../components/DashboardRisksPanel';
import { projectTabGroupsForRole } from '../../components/ProjectTabsNav';
import SiteDay, {siteScope} from './SiteDay';
import DashboardAssignmentsPanel from './DashboardAssignmentsPanel';
import DashboardDocumentReviewPanel from './DashboardDocumentReviewPanel';
import {
  DashboardActivityPanel,
  DashboardDirectorAiPanel,
  DashboardProductionSummaryPanel,
  DashboardSupplyPanel,
} from '../../app/lazyComponents';
import AccountantDay from './AccountantDay';
import { controlSummary } from '../ai-control/controlSummary';
import {useLatestDirectorDailyBrief} from './useLatestDirectorDailyBrief';
import {useDirectorSummary} from './useDirectorSummary';
import EstimatorDay from './EstimatorDay';
import {openProjectEstimateRegister} from '../estimates/estimateProjectScope';
import DirectorSummaryPanel from './DirectorSummaryPanel';
import SubscriptionExpiryNotice from './SubscriptionExpiryNotice';
import PilotOffer from './PilotOffer';
import LogisticsDay from './LogisticsDay';
import PlacementPortal from '../marketing/PlacementPortal';
import { projectPaymentObjectCost } from '../../utils/projectPaymentUtils';
import { displayedProjectBudget } from '../../utils/projectBudgetDisplay';
import { accountableOutflow, formatRub } from '../../utils/formatMoney';

const DIRECTOR_SECTION_IDS = ['supply', 'warehouse', 'crm', 'site', 'myexpenses'];

const SITE_WORK_ROLES = ['главный_инженер', 'прораб'];
const SITE_PROJECT_LINKS = [
  { label: 'Журнал работ', tab: 'Производство работ' },
  { label: 'Входной контроль', tab: 'Входной контроль' },
];
const ESTIMATOR_PROJECT_LINKS = [
  { label: 'Обмеры', tab: 'Проект / Обмеры' },
  { label: 'Сверки смет', tab: 'Сверки смет' },
  { label: 'Сверка ЖПР', tab: 'Сверка ЖПР' },
];
const workShortcutStyle = {
  flex:'1 1 132px', minWidth:0, minHeight:44, padding:'8px 10px',
  border:'1px solid rgba(148,163,184,.28)', borderRadius:10,
  background:'rgba(30,41,59,.72)', color:'#e2e8f0', fontWeight:700,
  cursor:'pointer', overflowWrap:'anywhere',
};

function useDashboardDay(zone) {
  const [day, setDay] = React.useState(() => businessDate(new Date(), zone));
  React.useEffect(() => {
    const refresh = () => setDay(businessDate(new Date(), zone));
    refresh();
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [zone]);
  return day;
}

function DirectorSectionLinks({ isMobile, role, canAccess, navigateTo, emerald }) {
  if (!['директор', 'зам_директора'].includes(role) || typeof canAccess !== 'function') return null;
  const menuById = new Map(buildAppMenuItems().map(item => [item.id, item]));
  const sections = DIRECTOR_SECTION_IDS.map(id => menuById.get(id)).filter(item => item && canAccess(item.id));
  if (!sections.length) return null;
  if (emerald) {
    return (
      <nav className="day-tools" aria-label="Разделы компании">
        {sections.map(item => (
          <button key={item.id} type="button" onClick={() => navigateTo(item.id)}>
            <span aria-hidden="true" className={'day-tool day-tool--' + item.id}/>
            {item.label}
          </button>
        ))}
      </nav>
    );
  }
  return (
    <nav aria-label="Разделы компании" style={{display:'grid',gridTemplateColumns:isMobile?'repeat(2,minmax(0,1fr))':'repeat(5,minmax(0,1fr))',gap:8,margin:'0 0 16px'}}>
      {sections.map(item => (
        <button key={item.id} type="button" onClick={()=>navigateTo(item.id)} style={{display:'flex',alignItems:'center',justifyContent:'center',gap:8,minWidth:0,minHeight:44,padding:'10px 8px',background:'rgba(30,41,59,.72)',border:'1px solid rgba(148,163,184,.28)',borderRadius:12,color:'#e2e8f0',fontWeight:700,cursor:'pointer'}}>
          <span aria-hidden="true" style={{display:'flex',flexShrink:0}}>{item.icon}</span>
          <span style={{minWidth:0,overflowWrap:'anywhere'}}>{item.label}</span>
        </button>
      ))}
    </nav>
  );
}

export default function DashboardPage({
  actions = {},
  data = {},
  ui = {},
  directorArchivePreference,
} = {}) {
  const {
  API,
  C,
    btnG,
    btnO,
    darkMode,
    isMobile,
    showAiAssistant,
    showNotifications,
    unreadMessagesCount,
    unreadNotifications,
  } = ui;
  const {
  accountablePayments,
  auditLog,
  aiFindings,
  aiTasks,
  canUseDirectorAgent,
  companyContext,
  dailyReportDate: selectedReportDate,
  directorAgentAnswer,
  directorAgentError,
  directorAgentLoading,
  directorAgentQuestion,
  directorAgentSteps,
  estimateControlIssues,
  estimatesList,
  hiddenActs,
  initialDataLoaded,
  inspectionOrders,
  lowMainStock,
  lowStock,
  manualExpenses,
  mobileExpandedRenderLists,
  notifications,
  ownExpenses,
  projectPayments,
  projectDocuments,
  projects,
    supplierInvoices,
    supplierOffers,
    supplyRequests,
    unexpectedWorksList,
    user,
    workJournal,
  } = data;
  const {
    askDirectorAgent,
    buildDailyObjectReportContent,
    buildDirectorBriefReportContent,
    buildSupplyControlReportContent,
    closeNotifications,
    getNotifPage,
    isApprovedEstimateChangeStatus,
    isLeadership,
    markMyNotificationsRead,
    myNotifications,
    navigateTo,
    normalizeDocDate,
    openEstimateControlReport,
    projectBudgetSpent,
    projectPlanDone,
    setAccountingTab,
    setActivePage,
    setDailyReportDate,
    setDirectorAgentQuestion,
    setDarkMode,
    setExpandedProject,
    setActiveProjectTab,
    setActiveTabGroup,
    setMobileExpandedRenderLists,
    setNotifications,
    setShowAiAssistant,
    setShowChatPanel,
    setShowForm,
    setShowNotifications,
    setShowQuickActions,
    setShowReimburseModal,
    setShowSupplyForm,
    setSidebarVisible,
    setSupplyTab,
    setUser,
    setWarehouseTab,
    showPreview,
    supplyControlIssues,
    toggleNotifications,
    visibleActiveProjects,
    workDocDate,
  } = actions;
  const noop = () => {};
  const safeSetActivePage = typeof setActivePage === 'function' ? setActivePage : noop;
  const safeNavigateTo = typeof navigateTo === 'function' ? navigateTo : safeSetActivePage;
  const safeSetAccountingTab = typeof setAccountingTab === 'function' ? setAccountingTab : noop;
  const safeSetDarkMode = typeof setDarkMode === 'function' ? setDarkMode : noop;
  const safeSetDailyReportDate = typeof setDailyReportDate === 'function' ? setDailyReportDate : noop;
  const safeSetDirectorAgentQuestion = typeof setDirectorAgentQuestion === 'function' ? setDirectorAgentQuestion : noop;
  const safeSetExpandedProject = typeof setExpandedProject === 'function' ? setExpandedProject : noop;
  const safeSetMobileExpandedRenderLists = typeof setMobileExpandedRenderLists === 'function' ? setMobileExpandedRenderLists : noop;
  const safeSetNotifications = typeof setNotifications === 'function' ? setNotifications : noop;
  const safeSetShowAiAssistant = typeof setShowAiAssistant === 'function' ? setShowAiAssistant : noop;
  const safeSetShowChatPanel = typeof setShowChatPanel === 'function' ? setShowChatPanel : noop;
  const safeSetShowForm = typeof setShowForm === 'function' ? setShowForm : noop;
  const safeSetShowNotifications = typeof setShowNotifications === 'function' ? setShowNotifications : noop;
  const safeSetShowQuickActions = typeof setShowQuickActions === 'function' ? setShowQuickActions : noop;
  const safeSetShowReimburseModal = typeof setShowReimburseModal === 'function' ? setShowReimburseModal : noop;
  const safeSetShowSupplyForm = typeof setShowSupplyForm === 'function' ? setShowSupplyForm : noop;
  const safeSetSidebarVisible = typeof setSidebarVisible === 'function' ? setSidebarVisible : noop;
  const safeSetSupplyTab = typeof setSupplyTab === 'function' ? setSupplyTab : noop;
  const safeSetUser = typeof setUser === 'function' ? setUser : noop;
  const safeSetWarehouseTab = typeof setWarehouseTab === 'function' ? setWarehouseTab : noop;
  const safeAskDirectorAgent = typeof askDirectorAgent === 'function' ? askDirectorAgent : noop;
  const safeCloseNotifications = typeof closeNotifications === 'function' ? closeNotifications : noop;
  const safeGetNotifPage = typeof getNotifPage === 'function' ? getNotifPage : () => null;
  const safeMarkMyNotificationsRead = typeof markMyNotificationsRead === 'function' ? markMyNotificationsRead : noop;
  const safeToggleNotifications = typeof toggleNotifications === 'function' ? toggleNotifications : noop;
  const lowStockList = Array.isArray(lowStock) ? lowStock : [];
  const lowMainStockList = Array.isArray(lowMainStock) ? lowMainStock : [];
  const auditLogList = Array.isArray(auditLog) ? auditLog : [];
  const hiddenActsList = Array.isArray(hiddenActs) ? hiddenActs : [];
  const inspectionOrdersList = Array.isArray(inspectionOrders) ? inspectionOrders : [];
  const unexpectedWorks = Array.isArray(unexpectedWorksList) ? unexpectedWorksList : [];
  const ownExpensesList = Array.isArray(ownExpenses) ? ownExpenses : [];
  const aiFindingsList = Array.isArray(aiFindings) ? aiFindings : [];
  const projectPaymentsList = Array.isArray(projectPayments) ? projectPayments : [];
  const manualExpensesList = Array.isArray(manualExpenses) ? manualExpenses : [];
  const accountablePaymentsList = Array.isArray(accountablePayments) ? accountablePayments : [];
  const estimatorCompany = Number(companyContext?.selectedCompanyId);
  const scopeEstimates = user?.role === 'сметчик' && companyContext?.mode === 'company'
    && companyContext?.selectedCompany?.role === user.role && estimatorCompany > 0;
  const projectRows = Array.isArray(projects) ? projects : [];
  const projectsList = scopeEstimates ? projectRows.filter(p =>
    Number(p.companyId ?? p.company_id) === estimatorCompany) : projectRows;
  const supplyRequestsList = Array.isArray(supplyRequests) ? supplyRequests : [];
  const supplierOffersList = Array.isArray(supplierOffers) ? supplierOffers : [];
  const supplierInvoicesList = Array.isArray(supplierInvoices) ? supplierInvoices : [];
  const workJournalList = Array.isArray(workJournal) ? workJournal : [];
  const mobileExpandedRenderListsState = mobileExpandedRenderLists && typeof mobileExpandedRenderLists === 'object' ? mobileExpandedRenderLists : {};
  const topBarProps = {
    API,
    C,
    btnG,
    btnO,
    companyContext,
    closeNotifications: safeCloseNotifications,
    darkMode,
    getNotifPage: safeGetNotifPage,
    isMobile,
    markMyNotificationsRead: safeMarkMyNotificationsRead,
    myNotifications,
    navigateTo: safeNavigateTo,
    notifications: Array.isArray(notifications) ? notifications : [],
    setDarkMode: safeSetDarkMode,
    setNotifications: safeSetNotifications,
    setShowAiAssistant: safeSetShowAiAssistant,
    setShowChatPanel: safeSetShowChatPanel,
    setShowNotifications: safeSetShowNotifications,
    setShowQuickActions: safeSetShowQuickActions,
    setSidebarVisible: safeSetSidebarVisible,
    setUser: safeSetUser,
    showAiAssistant,
    showNotifications,
    toggleNotifications: safeToggleNotifications,
    unreadMessagesCount,
    unreadNotifications,
    user,
  };
  const zone = useCompanyZone();
  const today = useDashboardDay(zone);
  const dailyReportDate = selectedReportDate ?? today;
  const summaryRef = React.useRef(null);
  const recordsRef = React.useRef(null);
  const currentUserRole = user?.role || '';
  const subscriptionCompany = companyContext?.selectedCompany
    || (Array.isArray(companyContext?.companies) && companyContext.companies.length === 1
      ? companyContext.companies[0]
      : null);
  const subscriptionRole = subscriptionCompany?.role || currentUserRole;
  const showMoney = ['директор','зам_директора','сметчик','бухгалтер'].includes(subscriptionRole);
  const isLeadershipUser = typeof isLeadership === 'function'
    ? isLeadership
    : () => ['директор', 'зам_директора'].includes(currentUserRole);
  const sabyCompanyId = !companyContext?.loading && companyContext?.mode==='company' && subscriptionRole==='директор'
    ? Number(companyContext.selectedCompanyId || companyContext.selectedCompany?.companyId) || null : null;
  const latestDailyBriefState = useLatestDirectorDailyBrief({
    API,
    enabled: Boolean(initialDataLoaded && isLeadershipUser()),
    companyContext,
    fallbackCompanyId: user?.companyId || user?.company_id,
  });
  const canSeeFinanceSummary = ['директор', 'зам_директора', 'бухгалтер'].includes(subscriptionRole);
  const directorSummary = useDirectorSummary({
    API,
    archivePreference: directorArchivePreference,
    enabled: Boolean(initialDataLoaded && canSeeFinanceSummary),
    companyContext,
    fallbackCompanyId: user?.companyId || user?.company_id,
  });
  const openDirectorSummaryRecord = (record) => {
    const href = record?.href || {};
    if (href.projectId) {
      safeSetExpandedProject(href.projectId);
      if (typeof setActiveProjectTab === 'function' && href.tab) setActiveProjectTab(href.tab);
    }
    if (href.page === 'accounting' && href.tab) safeSetAccountingTab(href.tab);
    if (href.page) safeNavigateTo(href.page === 'activity' ? 'activitylog' : href.page);
  };

  if (!initialDataLoaded) {
    return (
      <div style={{minHeight:'100%',padding:isMobile?'0 16px 16px':'28px',background:'radial-gradient(circle at 15% 0%,rgba(249,115,22,.15),transparent 32%),linear-gradient(135deg,#0b1120 0%,#111827 100%)',color:'#f8fafc'}}>
        <DashboardTopBar {...topBarProps}/>
        <div style={{marginTop:'24px',background:'rgba(17,24,39,.88)',border:'1px solid rgba(148,163,184,.18)',borderRadius:'22px',padding:'24px',boxShadow:'0 18px 60px rgba(0,0,0,.25)'}}>
          <div style={{fontSize:'18px',fontWeight:800,marginBottom:'8px'}}>Загружаю данные объекта</div>
          <div style={{color:'#94a3b8',fontSize:'14px'}}>Сейчас подтягиваются сметы, задачи, склад и журналы. Нули на дашборде не показываются до окончания загрузки.</div>
        </div>
      </div>
    );
  }

  const isApprovedEstimateChange = typeof isApprovedEstimateChangeStatus === 'function'
    ? isApprovedEstimateChangeStatus
    : () => false;
  const getProjectBudgetSpent = typeof projectBudgetSpent === 'function'
    ? projectBudgetSpent
    : () => ({ works: 0, materials: 0, unexpected: 0, total: 0 });
  const formatDocDate = typeof normalizeDocDate === 'function'
    ? normalizeDocDate
    : (value) => String(value || '').split('T')[0] || '';
  const getWorkDocDate = typeof workDocDate === 'function'
    ? workDocDate
    : (work) => formatDocDate(work?.date || work?.createdAt);
  const getEstimateControlIssues = typeof estimateControlIssues === 'function'
    ? estimateControlIssues
    : () => [];
  const previewDocument = typeof showPreview === 'function' ? showPreview : () => {};
  const buildDirectorBriefReport = typeof buildDirectorBriefReportContent === 'function' ? buildDirectorBriefReportContent : () => '';
  const buildDailyObjectReport = typeof buildDailyObjectReportContent === 'function' ? buildDailyObjectReportContent : () => '';
  const buildSupplyControlReport = typeof buildSupplyControlReportContent === 'function' ? buildSupplyControlReportContent : () => '';
  const openEstimateControl = typeof openEstimateControlReport === 'function' ? openEstimateControlReport : () => {};
  const getSupplyControlIssues = typeof supplyControlIssues === 'function' ? supplyControlIssues : () => [];

  const getVisibleActiveProjects = typeof visibleActiveProjects === 'function'
    ? visibleActiveProjects
    : (list = []) => (list || []).filter(project => !project?.archived);
  const visibleProjects = getVisibleActiveProjects(projectsList);
  // Reuse the existing page permission and the same tab registry as the object
  // card. Do not guess a role while the selected company is changing.
  const hasCompanyWorkContext = !companyContext?.loading && companyContext?.mode !== 'all_companies';
  const deputy = hasCompanyWorkContext && !companyContext?.error
    && companyContext?.mode === 'company' && subscriptionRole === 'зам_директора'
    && Number(companyContext.selectedCompanyId) > 0
    && Number(subscriptionCompany?.companyId) === Number(companyContext.selectedCompanyId)
    && subscriptionCompany.active !== false && subscriptionCompany.companyActive !== false
    && typeof actions.canAccess === 'function' && actions.canAccess('projects')
    && typeof setExpandedProject === 'function';
  const emerald = deputy || (hasCompanyWorkContext && subscriptionRole === 'директор');
  const dashboardProjects = deputy ? visibleProjects.filter(p =>
    Number(p.companyId ?? p.company_id) === Number(companyContext.selectedCompanyId)) : visibleProjects;
  const openDayProject = id => {
    if (deputy && !actions.canAccess('projects')) return;
    safeNavigateTo('projects');
    if (id != null) safeSetExpandedProject(id);
  };
  const isSiteWorkRole = hasCompanyWorkContext && SITE_WORK_ROLES.includes(subscriptionRole);
  const isEstimatorWorkRole = hasCompanyWorkContext && subscriptionRole === 'сметчик';
  const workLinks = isSiteWorkRole ? SITE_PROJECT_LINKS : isEstimatorWorkRole ? ESTIMATOR_PROJECT_LINKS : [];
  const canOpenWorkProject = workLinks.length > 0 && typeof actions.canAccess === 'function'
    && actions.canAccess('projects') && typeof setExpandedProject === 'function'
    && typeof setActiveProjectTab === 'function' && typeof setActiveTabGroup === 'function';
  const projectWorkLinks = canOpenWorkProject ? workLinks.flatMap(link => {
    const group = projectTabGroupsForRole(subscriptionRole)
      .find(item => item.tabs.includes(link.tab));
    return group ? [{ ...link, group: group.id }] : [];
  }) : [];
  const openWorkProjectTab = (event, projectId, link) => {
    event.stopPropagation();
    if (!actions.canAccess('projects')) return;
    safeNavigateTo('projects');
    safeSetExpandedProject(projectId);
    setActiveTabGroup(link.group);
    setActiveProjectTab(link.tab);
  };
  const canOpenEstimateRegister = isEstimatorWorkRole && typeof actions.canAccess === 'function'
    && actions.canAccess('estimates') && typeof actions.setEstimatesTab === 'function';
  const openEstimateRegister = () => {
    if (!actions.canAccess('estimates')) return;
    safeNavigateTo('estimates');
    // Keep the selected estimate/draft; only return to its existing main tab.
    actions.setEstimatesTab('list');
  };
  const canOpenSiteSupply = isSiteWorkRole && typeof actions.canAccess === 'function'
    && actions.canAccess('supply') && typeof setSupplyTab === 'function';
  // SupplyPage uses the session role for its tab set. Keep the specialist
  // shortcuts in a confirmed, matching company context; do not override it.
  const hasConfirmedWorkContext = hasCompanyWorkContext && !companyContext?.error
    && (companyContext?.mode !== 'company' || Boolean(companyContext?.selectedCompany));
  const validLogisticsRole = hasConfirmedWorkContext && subscriptionCompany?.active !== false
    && subscriptionCompany?.companyActive !== false && (companyContext?.selectedCompanyId == null
      || Number(subscriptionCompany?.companyId) === Number(companyContext.selectedCompanyId));
  const canOpenSupplyWork = validLogisticsRole
    && currentUserRole === 'снабженец' && subscriptionRole === 'снабженец'
    && typeof actions.canAccess === 'function' && actions.canAccess('supply')
    && typeof setSupplyTab === 'function';
  const isStorekeeperWorkRole = validLogisticsRole
    && currentUserRole === 'кладовщик' && subscriptionRole === 'кладовщик';
  const canOpenStorekeeperWarehouse = isStorekeeperWorkRole && typeof actions.canAccess === 'function'
    && actions.canAccess('warehouse') && typeof setWarehouseTab === 'function';
  const canOpenStorekeeperSupply = isStorekeeperWorkRole && typeof actions.canAccess === 'function'
    && actions.canAccess('supply') && typeof setSupplyTab === 'function';
  // Cash and financial registries work in the selected company, not in the
  // group view. Only offer these navigation shortcuts after that choice resolves.
  const accountantCompanyId = Number(companyContext?.selectedCompanyId);
  const isAccountantWorkRole = hasConfirmedWorkContext && companyContext?.mode === 'company'
    && Number.isSafeInteger(accountantCompanyId) && accountantCompanyId > 0
    && Number(companyContext?.selectedCompany?.companyId) === accountantCompanyId
    && subscriptionCompany?.active !== false && subscriptionCompany?.companyActive !== false
    && currentUserRole === 'бухгалтер' && subscriptionRole === 'бухгалтер';
  const canOpenAccountantWork = isAccountantWorkRole && typeof actions.canAccess === 'function'
    && actions.canAccess('accounting') && typeof setAccountingTab === 'function';
  const canOpenAccountantSupply = isAccountantWorkRole && typeof actions.canAccess === 'function'
    && actions.canAccess('supply') && typeof setSupplyTab === 'function';
  const accountantDay = canOpenAccountantWork || canOpenAccountantSupply;
  const useDayLayout = emerald || accountantDay;
  const openWorkAccountingTab = tab => {
    if (!actions.canAccess('accounting')) return;
    safeNavigateTo('accounting');
    safeSetAccountingTab(tab);
    safeSetShowForm(false);
  };
  const openWorkWarehouseTab = tab => {
    if (!actions.canAccess('warehouse')) return;
    safeNavigateTo('warehouse');
    safeSetWarehouseTab(tab);
    safeSetShowForm(false);
  };
  const openWorkSupplyTab = tab => {
    if (!actions.canAccess('supply')) return;
    safeNavigateTo('supply');
    safeSetSupplyTab(tab);
    if (tab === 'approved' || (canOpenSupplyWork && tab === 'all')) {
      // A dashboard queue link should not inherit a search from another section.
      actions.setListSearch?.('');
      actions.setSupplyCollapsedProjects?.({});
      actions.setSupplyExpandedId?.(null);
    }
    safeSetShowSupplyForm(false);
    safeSetShowForm(false);
  };
  const dashboardBudgetTotal = dashboardProjects.reduce((sum, project) => sum + displayedProjectBudget(project, estimatesList), 0);
  const risks = [];
  lowStockList.slice(0,2).forEach(m=>risks.push({icon:'📦',text:'Мало на объекте: '+m.name,severity:'warn',page:'warehouse'}));
  lowMainStockList.slice(0,2).forEach(m=>risks.push({icon:'🏭',text:'Мало на складе: '+m.name,severity:'warn',page:'warehouse',tab:'main'}));
  const deadlines = dashboardProjects
    .filter(p => p.deadline && !projectIsClosed(p) && (!deputy || p.id != null))
    .map(project => ({project, date: businessDate(project.deadline, zone)}))
    .filter(row => row.date)
    .sort((a,b) => a.date.localeCompare(b.date));
  // The deputy already sees overdue projects at the top of the deadline list.
  if (!deputy) deadlines.filter(row => row.date < today).slice(0,2).forEach(({project}) => {
    risks.push({icon:'⏰',text:'Срок истёк: '+project.name+' (до '+moscowTime(project.deadline,false,zone)+')',
      severity:'danger',page:'projects'});
  });
  const pendingWorkReviews = workJournalList.filter(work => !work.status || work.status === 'На проверке' || work.status === 'Автоматически из сметы');
  if (pendingWorkReviews.length > 0) {
    const counts = new Map();
    pendingWorkReviews.forEach(work => {
      const projectId = Number(work.projectId || work.project_id);
      if (!Number.isSafeInteger(projectId) || projectId <= 0) return;
      counts.set(projectId, (counts.get(projectId) || 0) + 1);
    });
    const projectId = [...counts.entries()].sort((left, right) => right[1] - left[1])[0]?.[0];
    risks.push({icon:'👷',text:'Работы ждут подтверждения: '+pendingWorkReviews.length,severity:'danger',page:'projects',projectId,projectTab:'Производство работ',tabGroup:'journals'});
  }
  const _weekAgo = new Date(Date.now()-7*24*3600*1000).toISOString().split('T')[0];
  hiddenActsList.filter(a=>a.status!=='Подписан'&&a.createdAt&&String(a.createdAt).split('T')[0]<_weekAgo).slice(0,2).forEach(a=>risks.push({icon:'🔒',text:'АОСР долго без подписи: '+a.actNumber,severity:'warn',page:'projects'}));
  const openInsp = inspectionOrdersList.filter(o=>o.status!=='Закрыто').length;
  if (openInsp > 0) risks.push({icon:'🏛',text:'Открытых замечаний ГСН: '+openInsp,severity:'danger',page:'projects'});
  if (showMoney) dashboardProjects.forEach(p=>{
    const budget = displayedProjectBudget(p, estimatesList);
    if (budget <= 0) return;
    const sumUnx = unexpectedWorks
      .filter(u=>u.projectName===p.name&&isApprovedEstimateChange(u.status)&&u.changeType!=='Исключение объёма'&&!u.includedInEstimateId)
      .reduce((s,u)=>s+Number(u.total||0),0);
    const pct = sumUnx/budget*100;
    if (pct > 10) risks.push({icon:'💸',text:p.name+': изменения к смете '+pct.toFixed(1)+'% от бюджета',severity:'danger',page:'projects'});
  });
  const pendingExp = ownExpensesList.filter(e=>e.status==='Ожидает');
  if (showMoney && pendingExp.length > 0) {
    const sum = pendingExp.reduce((s,e)=>s+Number(e.amount||0),0);
    risks.push({icon:'💸',text:'К возмещению сотрудникам: '+formatRub(sum) + ' ('+ruCount(pendingExp.length, 'трата', 'траты', 'трат')+')',severity:'warn',action:'reimburse'});
  }
  const {count:controlCount, importantCount} = controlSummary(aiFindingsList, aiTasks,
    companyContext?.mode === 'all_companies' ? null : companyContext?.selectedCompanyId || user?.companyId);
  if (controlCount > 0) risks.push({icon:'🤖',text:'ИИ-контроль: '+controlCount+' замечаний, из них важных '+importantCount,severity:importantCount?'danger':'warn',page:'projects'});
  const readings = dashboardProjects.map(p => projectProgressReading(p, projectPlanDone));
  const complete = readings.length > 0 && readings.every(row => row.percent !== null);
  const avgProg = complete ? Math.round(readings.reduce((sum, row) => sum + row.percent, 0) / readings.length) : null;
  const progressLabel = !readings.length ? 'Нет активных объектов'
    : !complete ? 'Не все объекты рассчитаны'
      : readings.every(row => row.label === readings[0].label) ? readings[0].label : 'По журналу и ручным оценкам';
  const dashboardBudgetSpent = dashboardProjects.map(p=>({projectId:p.id,projectName:p.name,spent:getProjectBudgetSpent(p)}));
  const dashboardBudgetSpentById = new Map(dashboardBudgetSpent.map(x=>[String(x.projectId),x.spent]));
  const dashboardBudgetSpentByName = new Map(dashboardBudgetSpent.map(x=>[x.projectName,x.spent]));
  const totalDone = dashboardBudgetSpent.reduce((s,x)=>s+Number(x.spent?.total||0),0);
  const dashboardJournalExpenses = projectPaymentsList.reduce((sum, pay) => sum + projectPaymentObjectCost(pay, manualExpensesList), 0);
  const dashboardDirectExpenses = manualExpensesList
    .filter(expense=>!expense.ownExpenseId&&expense.source!=='own_expense')
    .reduce((sum,expense)=>sum+Number(expense.amount||0),0);
  const dashboardAccountableExpenses = accountablePaymentsList.reduce((sum,payment)=>sum+accountableOutflow(payment),0);
  const dashboardAccountingExpenses = dashboardJournalExpenses + dashboardDirectExpenses + dashboardAccountableExpenses;
  const dashboardProjectPreviewLimit = isMobile ? 3 : 5;
  const openSupplyDashboard = (tab) => {
    safeSetActivePage('supply');
    safeSetSupplyTab(tab);
    safeSetShowSupplyForm(false);
    safeSetShowForm(false);
  };
  const dashboardExtraKey = 'dashboard-extra-panels';
  const showDashboardExtra = !isMobile || !!mobileExpandedRenderListsState[dashboardExtraKey];
  const showSupplyDashboard = showDashboardExtra && ['директор','зам_директора','бухгалтер','прораб'].includes(currentUserRole);
  const logisticsCompany = Number(companyContext?.selectedCompanyId);
  const logisticsDay = (canOpenSupplyWork || canOpenStorekeeperWarehouse || canOpenStorekeeperSupply)
    && companyContext?.mode === 'company' && Number.isSafeInteger(logisticsCompany) && logisticsCompany > 0
    && Number(subscriptionCompany?.companyId) === logisticsCompany;
  // Never turn a missing list or an unscoped response into a zero for this company.
  const queueSize = (source, filtered) => {
    if (!Array.isArray(source) || !source.length) return null;
    const scoped = row => Number(row?.companyId ?? row?.company_id) === logisticsCompany;
    return source.some(scoped) ? filtered.filter(scoped).length : null;
  };
  const supplyPendingRequests = showDashboardExtra || logisticsDay ? supplyRequestsList.filter(r=>{
    if (currentUserRole==='прораб') return r.status==='Новая';
    if (currentUserRole==='кладовщик') return r.status==='Утверждена';
    if (isLeadershipUser()) return ['Новая','Подтверждена прорабом','Утверждена','КП запрошены'].includes(r.status || 'Новая');
    return r.status==='Утверждена'||r.status==='КП запрошены';
  }) : [];
  const supplyOffersToReview = showDashboardExtra || (logisticsDay && canOpenSupplyWork) ? supplierOffersList.filter(o=>o.status==='Получено') : [];
  const supplyInvoicesToPay = showDashboardExtra || (logisticsDay && canOpenSupplyWork) ? supplierInvoicesList.filter(i=>i.status==='На утверждении'||i.status==='Утверждён'||i.status==='Частично оплачен'||!i.status) : [];
  const supplyInvoiceDebt = showDashboardExtra ? supplyInvoicesToPay.reduce((s,i)=>s+Math.max(0,Number(i.effectiveAmount ?? i.amount ?? i.totalAmount ?? 0)-Number(i.paidAmount||0)),0) : 0;
  // The accountant's warning list stays visible even when mobile details are collapsed.
  const showSupplyWarnings = subscriptionRole === 'бухгалтер' ? canOpenAccountantSupply : showDashboardExtra;
  const supplyControlIssueRowsRaw = showSupplyWarnings ? getSupplyControlIssues() : [];
  const supplyControlIssueRows = Array.isArray(supplyControlIssueRowsRaw) ? supplyControlIssueRowsRaw : [];
  if (supplyControlIssueRows.length > 0) risks.push({icon:'🛒',text:'Снабжение требует внимания: '+ruCount(supplyControlIssueRows.length, 'замечание', 'замечания', 'замечаний'),severity:'danger',page:'supply'});
  const directorSkillDate = (showDashboardExtra && formatDocDate(dailyReportDate)) || today;
  const directorSkillDailyWorks = showDashboardExtra ? workJournalList.filter(w=>getWorkDocDate(w)===directorSkillDate) : [];
  const directorSkillEstimateIssues = showDashboardExtra && isLeadershipUser() ? getEstimateControlIssues().length : 0;
  const directorSkillSupplyIssues = showDashboardExtra
    ? supplyControlIssueRows.length+supplyPendingRequests.length+supplyOffersToReview.length+supplyInvoicesToPay.length
    : 0;
  const directorSkillCards = showDashboardExtra ? [
    {label:'Сводка директору',sub:'риски, деньги, задачи',icon:<Bot size={18}/>,color:'#fdba74',bg:'rgba(234,88,12,.14)',border:'rgba(234,88,12,.32)',metric:ruCount(risks.length, 'риск', 'риска', 'рисков'),onClick:()=>previewDocument(buildDirectorBriefReport(directorSkillDate),'Сводка директора — '+new Date(directorSkillDate+'T00:00:00').toLocaleDateString('ru-RU'))},
    {label:'ИИ-контроль',sub:'обмеры и поручения',icon:<Bot size={18}/>,color:'#fca5a5',bg:'rgba(239,68,68,.12)',border:'rgba(239,68,68,.28)',metric:ruCount(controlCount, 'замечание', 'замечания', 'замечаний'),onClick:()=>safeNavigateTo('projects')},
    {label:'Ежедневный отчёт',sub:'работы по объектам',icon:<FileText size={18}/>,color:'#86efac',bg:'rgba(34,197,94,.12)',border:'rgba(34,197,94,.28)',metric:ruCount(directorSkillDailyWorks.length, 'работа', 'работы', 'работ'),onClick:()=>previewDocument(buildDailyObjectReport(directorSkillDate),'Ежедневный отчет — '+new Date(directorSkillDate+'T00:00:00').toLocaleDateString('ru-RU'))},
    {label:'Проверка смет',sub:'нули, дубли, бюджет',icon:<Calculator size={18}/>,color:'#93c5fd',bg:'rgba(59,130,246,.12)',border:'rgba(59,130,246,.28)',metric:ruCount(directorSkillEstimateIssues, 'замечание', 'замечания', 'замечаний'),onClick:openEstimateControl},
    {label:'Склад и снабжение',sub:'остатки, заявки, счета',icon:<Package size={18}/>,color:'#c4b5fd',bg:'rgba(139,92,246,.12)',border:'rgba(139,92,246,.28)',metric:directorSkillSupplyIssues+' задач',onClick:()=>previewDocument(buildSupplyControlReport(),'Контроль снабжения и склада')},
  ] : [];

  // Move the already-calculated object widget into the unified summary only
  // when the director's canonical financial data is available. Never repeat it.
  const unifiedDirectorSummary = ['директор','зам_директора'].includes(subscriptionRole)
    && directorSummary.state.status === 'ready';
  const projectStats = <DashboardStatsGrid isMobile={isMobile} showMoney={showMoney}
    accountingProjectLabel={canOpenAccountantWork
      ? accountingProjectScope(projectRows, accountantCompanyId).activeLabel : undefined}
    dashboardProjects={dashboardProjects} budgetTotal={dashboardBudgetTotal} avgProg={avgProg}
    progressLabel={progressLabel} totalDone={totalDone}
    totalExpenses={typeof projectBudgetSpent==='function' ? totalDone : dashboardAccountingExpenses}
    setActivePage={safeSetActivePage} navigateTo={safeNavigateTo} setAccountingTab={safeSetAccountingTab}/>;


  const showDetails = (records) => {
    requestAnimationFrame(() => {
      const target = (records && recordsRef.current) || summaryRef.current;
      target?.focus({preventScroll:true});
      target?.scrollIntoView?.({block:'start'});
    });
  };
  const workInbox = (
    <>
      <DashboardAssignmentsPanel tasks={aiTasks} user={user} companyContext={companyContext}
        role={subscriptionRole} canAccess={actions.canAccess} navigateTo={safeNavigateTo}/>
      <DashboardDocumentReviewPanel documents={projectDocuments} projects={dashboardProjects} user={user}
        companyContext={companyContext} canAccess={actions.canAccess} navigateTo={safeNavigateTo}/>
    </>
  );
  if (isEstimatorWorkRole && currentUserRole === subscriptionRole && canOpenEstimateRegister && canOpenWorkProject
    && hasConfirmedWorkContext && companyContext?.mode === 'company' && estimatorCompany > 0
    && Number(subscriptionCompany?.companyId) === estimatorCompany
    && subscriptionCompany.active !== false && subscriptionCompany.companyActive !== false) {
    const estimatorProjects = dashboardProjects.filter(p => p.id);
    const openObject = id => {
      if (!actions.canAccess('projects')) return;
      safeNavigateTo('projects');
      if (id != null) safeSetExpandedProject(id);
    };
    const openRegisterFor = project => {
      if (!actions.canAccess('estimates') || !actions.canAccess('projects')) return;
      openProjectEstimateRegister(project, {...actions,navigateTo:safeNavigateTo});
    };
    return (
      <div className="director-day" data-tone={darkMode ? 'dark' : 'light'}>
        <DashboardTopBar {...topBarProps} emerald/>
        <EstimatorDay key={JSON.stringify([user.id,estimatorCompany])}
          projects={estimatorProjects} estimates={estimatesList} openRegister={openEstimateRegister}
          openProjectRegister={typeof actions.setEstimateProjectFilter === 'function' ? openRegisterFor : null}
          links={projectWorkLinks} openTab={openWorkProjectTab} limit={dashboardProjectPreviewLimit}
          openAll={() => openObject()} renderProject={(p,label) => {
            const spent = dashboardBudgetSpentById.get(String(p.id));
            return <DayProject project={{...p,name:label}} reading={readings[dashboardProjects.indexOf(p)]}
              onOpen={() => openObject(p.id)} spent={spent} budget={displayedProjectBudget(p, estimatesList)}
              profit={typeof projectBudgetSpent === 'function' ? projectProfit(p, spent.total) : null}/>;
          }}>
          {workInbox}
          <DashboardRisksPanel emerald risks={risks.filter(r => r.action || (r.page && actions.canAccess(r.page)))}
            setShowReimburseModal={safeSetShowReimburseModal} setActivePage={safeSetActivePage}
            setWarehouseTab={safeSetWarehouseTab} openProject={({projectId,tab,tabGroup}) => {
              if (!estimatorProjects.some(p => Number(p.id) === Number(projectId)) || !actions.canAccess('projects')) return;
              safeSetExpandedProject(projectId);
              setActiveTabGroup(tabGroup);
              setActiveProjectTab(tab);
            }}/>
        </EstimatorDay>
        <div className="day-secondary">
          {projectStats}
          {!showDashboardExtra ? <button type="button" style={workShortcutStyle}
            onClick={() => safeSetMobileExpandedRenderLists(prev => ({...prev,[dashboardExtraKey]:true}))}>
            Показать ещё
          </button> : <>
            <DashboardProductionSummaryPanel today={today} workJournal={workJournalList} workDocDate={getWorkDocDate}
              normalizeDocDate={formatDocDate} dailyReportDate={dailyReportDate} setDailyReportDate={safeSetDailyReportDate}
              user={user} setActivePage={safeSetActivePage} setAccountingTab={safeSetAccountingTab}/>
            <DashboardActivityPanel auditLog={auditLogList}/>
          </>}
        </div>
      </div>
    );
  }
  const warnings = <DashboardRisksPanel emerald={emerald} isMobile={isMobile} risks={risks} setShowReimburseModal={safeSetShowReimburseModal} setActivePage={safeSetActivePage} setWarehouseTab={safeSetWarehouseTab} openProject={({projectId, tab, tabGroup}) => { safeSetExpandedProject(projectId); if (typeof setActiveProjectTab === 'function') setActiveProjectTab(tab); if (typeof setActiveTabGroup === 'function') setActiveTabGroup(tabGroup); }}/>;
  const shortcuts = !companyContext?.loading && <DirectorSectionLinks emerald={emerald} isMobile={isMobile} role={subscriptionRole} canAccess={actions.canAccess} navigateTo={safeNavigateTo}/>;
  const summaryPanel = <DirectorSummaryPanel title={subscriptionRole === 'бухгалтер' ? 'Финансовая сводка' : undefined}
    summaryRef={emerald ? summaryRef : undefined} recordsRef={emerald ? recordsRef : undefined} isMobile={isMobile} summaryState={directorSummary.state} recordsState={directorSummary.recordsState} onOpenMetric={directorSummary.openMetric} onCloseMetric={directorSummary.closeMetric} onOpenRecord={openDirectorSummaryRecord} onOpenHistory={()=>directorSummary.openMetric('history')} projectStats={unifiedDirectorSummary ? projectStats : null} includeArchived={directorSummary.includeArchived} onChangeArchive={directorSummary.setIncludeArchived}/>;
  const siteCompanyId = Number(companyContext?.selectedCompanyId);
  if (isSiteWorkRole && canOpenWorkProject && subscriptionRole === currentUserRole
    && hasConfirmedWorkContext && companyContext?.mode === 'company' && siteCompanyId > 0
    && Number(subscriptionCompany?.companyId) === siteCompanyId
    && subscriptionCompany.active !== false && subscriptionCompany.companyActive !== false) {
    const {active, works} = siteScope(dashboardProjects, workJournalList, user, siteCompanyId);
    const byProject = new Map(dashboardProjects.map((p, index) => [p, readings[index]]));
    const siteReadings = active.map(p => byProject.get(p));
    const siteProgress = siteReadings.length && siteReadings.every(r => r.percent !== null)
      ? Math.round(siteReadings.reduce((sum, r) => sum + r.percent, 0) / siteReadings.length) : null;
    const openSiteProject = id => {
      if (!actions.canAccess('projects')) return;
      safeNavigateTo('projects');
      if (id != null) safeSetExpandedProject(id);
    };
    // The cards already show the deadline and pending work per assigned project.
    const siteRisks = risks.filter(r => !r.projectTab && r.icon !== '⏰' && r.page && actions.canAccess(r.page));
    return (
      <div className="director-day" data-tone={darkMode ? 'dark' : 'light'}>
        <DashboardTopBar {...topBarProps} emerald/>
        <SiteDay key={JSON.stringify([user?.id, siteCompanyId, subscriptionRole])}
          role={subscriptionRole} projects={active} readings={siteReadings} works={works}
          limit={dashboardProjectPreviewLimit} links={projectWorkLinks} onProject={openSiteProject}
          onTab={openWorkProjectTab} onSupply={canOpenSiteSupply ? openWorkSupplyTab : null}>
          <DashboardAssignmentsPanel tasks={aiTasks} user={user} companyContext={companyContext}
            role={subscriptionRole} canAccess={actions.canAccess} navigateTo={safeNavigateTo}/>
          <DashboardDocumentReviewPanel documents={projectDocuments} projects={active} user={user}
            companyContext={companyContext} canAccess={actions.canAccess} navigateTo={safeNavigateTo}/>
          <DashboardRisksPanel emerald risks={siteRisks} setActivePage={page => {
            if (actions.canAccess(page)) safeNavigateTo(page);
          }} setWarehouseTab={safeSetWarehouseTab}/>
        </SiteDay>
        <PlacementPortal API={API} user={user} companyContext={companyContext}
          requests={supplyRequestsList} openKp={actions.openRequestKpModal}/>
        <PilotOffer API={API} user={user} companyContext={companyContext}/>
        <div className="day-secondary">
          <DashboardStatsGrid isMobile={isMobile} showMoney={false} dashboardProjects={active}
            avgProg={siteProgress} progressLabel={siteProgress === null ? 'Нет полной оценки' : 'По активным объектам'}
            navigateTo={() => openSiteProject()}/>
          {!showDashboardExtra ? (
            <button type="button" style={workShortcutStyle}
              onClick={() => safeSetMobileExpandedRenderLists(prev => ({...prev,[dashboardExtraKey]:true}))}>
              Показать ещё
            </button>
          ) : (
            <>
              <DashboardProductionSummaryPanel today={today} workJournal={works} workDocDate={getWorkDocDate}
                normalizeDocDate={formatDocDate} dailyReportDate={dailyReportDate} setDailyReportDate={safeSetDailyReportDate}
                user={user} showMoney={false} canOpenActs={actions.canAccess('accounting')}
                setActivePage={page => {if (actions.canAccess(page)) safeNavigateTo(page);}}
                setAccountingTab={tab => {if (actions.canAccess('accounting')) safeSetAccountingTab(tab);}}/>
              <DashboardActivityPanel auditLog={auditLogList}/>
            </>
          )}
        </div>
      </div>
    );
  }
  const projectList = (
        <div className={emerald ? 'day-projects' : undefined} style={emerald ? undefined : {background:'rgba(17,24,39,.88)',border:'1px solid rgba(148,163,184,.18)',borderRadius:isMobile?'14px':'22px',padding:isMobile?'12px':'20px',minWidth:0,backdropFilter:isMobile?'none':'blur(24px)'}}>
          <h2 style={emerald ? undefined : {margin:isMobile?'0 0 10px':'0 0 16px',fontSize:isMobile?'16px':'18px',color:'#f8fafc'}}>{emerald ? 'Проекты в работе' : 'Ключевые объекты'}</h2>
          {emerald && !dashboardProjects.length && <p>Нет активных объектов</p>}
          {dashboardProjects.slice(0,dashboardProjectPreviewLimit).map((p,index)=>{
            const bs = dashboardBudgetSpentById.get(String(p.id)) || dashboardBudgetSpentByName.get(p.name) || {works:0,materials:0,unexpected:0,total:0};
            const profit = typeof projectBudgetSpent === 'function' && ['директор','бухгалтер','сметчик'].includes(subscriptionRole)
              ? projectProfit(p, bs.total) : null;
            const { percent: realProg, label } = readings[index];
            if (emerald) {
              return <DayProject key={p.id} project={p} reading={readings[index]}
                budget={displayedProjectBudget(p, estimatesList)} spent={bs} profit={profit}
                onOpen={() => openDayProject(p.id)}/>;
            }
            return (
              <div key={p.id} onClick={()=>{safeNavigateTo('projects');safeSetExpandedProject(p.id);}} className="dashboard-project-preview" style={{padding:isMobile?'10px':'16px',borderRadius:isMobile?'10px':'18px',minWidth:0,background:'rgba(30,41,59,.62)',border:'1px solid rgba(148,163,184,.18)',marginBottom:isMobile?'8px':'10px',cursor:'pointer'}}>
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:isMobile?'8px':'12px'}}>
                  <div style={{minWidth:0,overflowWrap:'anywhere'}}><div style={{fontWeight:'800',fontSize:isMobile?'14px':'15px',color:'#f8fafc'}}>{p.name}</div><div style={{color:'#94a3b8',fontSize:'12px',marginTop:'3px'}}>{p.client||'Без заказчика'} · {p.status}</div></div>
                  <span style={{display:'inline-flex',borderRadius:'999px',padding:'4px 10px',fontSize:'11px',fontWeight:'700',background:'rgba(234,88,12,.14)',color:'#fdba74',border:'1px solid rgba(234,88,12,.32)',whiteSpace:'nowrap'}}>{realProg === null ? '—' : realProg + '%'}</span>
                </div>
                <div style={{fontSize:12,color:'#cbd5e1',marginTop:6}}>{label}</div>
                {realProg !== null && <div style={{height:'6px',background:'rgba(148,163,184,.16)',borderRadius:'999px',overflow:'hidden',margin:isMobile?'7px 0':'10px 0'}}>
                  <div style={{height:'100%',borderRadius:'999px',background:'linear-gradient(90deg,#f97316,#22c55e)',width:`${realProg}%`}}/>
                </div>}
                <div className="dashboard-project-metrics" style={{display:'grid',gridTemplateColumns:isMobile?(showMoney?'repeat(2,minmax(0,1fr))':'minmax(0,1fr)'):'repeat(3,minmax(0,1fr))',gap:isMobile?'8px 12px':'8px',marginTop:isMobile?'8px':0}}>
                  {showMoney && <><div style={{background:isMobile?'none':'rgba(30,41,59,.6)',border:isMobile?'none':'1px solid rgba(148,163,184,.18)',borderRadius:isMobile?0:'12px',padding:isMobile?0:'10px',minWidth:0,overflowWrap:'anywhere'}}><div style={{color:'#94a3b8',fontSize:'11px'}}>Бюджет</div><div style={{fontWeight:'700',color:'#f8fafc',fontSize:'13px',marginTop:'3px'}}>{formatRub(displayedProjectBudget(p,estimatesList))}</div></div>
                  <div style={{background:isMobile?'none':'rgba(30,41,59,.6)',border:isMobile?'none':'1px solid rgba(148,163,184,.18)',borderRadius:isMobile?0:'12px',padding:isMobile?0:'10px',minWidth:0,overflowWrap:'anywhere'}} title={'Работы: '+formatRub(bs.works) + '\nМатериалы: '+formatRub(bs.materials)+(bs.unexpected>0?'\nДоп.соглашения: '+formatRub(bs.unexpected):'')}><div style={{color:'#94a3b8',fontSize:'11px'}}>Расходы</div><div style={{fontWeight:'700',color:'#86efac',fontSize:'13px',marginTop:'3px'}}>{formatRub(bs.total)}</div></div></>}
                  <div style={{background:isMobile?'none':'rgba(30,41,59,.6)',border:isMobile?'none':'1px solid rgba(148,163,184,.18)',borderRadius:isMobile?0:'12px',padding:isMobile?0:'10px',minWidth:0,overflowWrap:'anywhere'}}><div style={{color:'#94a3b8',fontSize:'11px'}}>Срок</div><div style={{fontWeight:'700',color:'#f8fafc',fontSize:'13px',marginTop:'3px'}}>{p.deadline||'—'}</div></div>
                  {isMobile && profit !== null && <div style={{minWidth:0,overflowWrap:'anywhere'}}><div style={{color:'#94a3b8',fontSize:'11px'}}>Прибыль</div><div style={{fontWeight:'700',color:'#f8fafc',fontSize:'13px',marginTop:'3px'}}>{formatRub(profit)}</div></div>}
                </div>
                {!isMobile && profit !== null && <div style={{marginTop:8,fontSize:13}}>Прибыль · {formatRub(profit)}</div>}
                {projectWorkLinks.length > 0 && (
                  <div role="group" aria-label={(isEstimatorWorkRole ? 'Сметы объекта: ' : 'Работа на объекте: ')+p.name} style={{display:'flex',flexWrap:'wrap',gap:8,marginTop:10}}>
                    {projectWorkLinks.map(link => (
                      <button key={link.tab} type="button" style={workShortcutStyle} onClick={event=>openWorkProjectTab(event,p.id,link)}>{link.label}</button>
                    ))}
                  </div>
                )}
                {realProg !== null && <div style={{marginTop:isMobile?'8px':'10px',padding:isMobile?'5px 8px':'8px 12px',borderRadius:isMobile?'8px':'12px',background:'rgba(234,88,12,.12)',border:'1px solid rgba(234,88,12,.24)',color:'#fed7aa',fontSize:'12px',fontWeight:'700'}}>{realProg<40?'⚠️ AI: низкий темп':realProg>80?'✅ AI: близко к сдаче':'🔵 AI: темп в норме'}</div>}
              </div>
            );
          })}
          {(emerald || isMobile)&&dashboardProjects.length>dashboardProjectPreviewLimit&&(
            <button type="button" onClick={()=>openDayProject()} style={{...btnG,width:'100%',justifyContent:'center',marginTop:'8px',borderColor:'rgba(148,163,184,.28)',background:'rgba(30,41,59,.72)',color:'#e2e8f0'}}>
              Показать все объекты ({dashboardProjects.length})
            </button>
          )}
        </div>
  );

  if (logisticsDay) {
    const allowed = page => actions.canAccess(page);
    return (
      <div className="director-day" data-tone={darkMode ? 'dark' : 'light'}>
        <DashboardTopBar {...topBarProps} emerald/>
        <LogisticsDay buyer={canOpenSupplyWork && openWorkSupplyTab}
          warehouse={canOpenStorekeeperWarehouse && openWorkWarehouseTab}
          supply={canOpenStorekeeperSupply && openWorkSupplyTab}
          requests={queueSize(supplyRequests, supplyPendingRequests)}
          approved={canOpenSupplyWork && !isLeadershipUser()
            ? queueSize(supplyRequests, supplyPendingRequests.filter(r => r.status === 'Утверждена'))
            : undefined}
          offers={canOpenSupplyWork ? queueSize(supplierOffers, supplyOffersToReview) : null}
          invoices={canOpenSupplyWork ? queueSize(supplierInvoices, supplyInvoicesToPay) : null}>
          {workInbox}
          <DashboardRisksPanel emerald risks={risks.filter(r => r.page && allowed(r.page))}
            setActivePage={page => {if (allowed(page)) safeSetActivePage(page);}}
            setWarehouseTab={tab => {if (allowed('warehouse')) safeSetWarehouseTab(tab);}}
            openProject={({projectId, tab, tabGroup}) => {
              if (!allowed('projects')) return;
              safeSetExpandedProject(projectId);
              setActiveProjectTab?.(tab);
              setActiveTabGroup?.(tabGroup);
            }}/>
        </LogisticsDay>
        <PlacementPortal API={API} user={user} companyContext={companyContext}
          requests={supplyRequestsList} openKp={actions.openRequestKpModal}/>
        <PilotOffer API={API} user={user} companyContext={companyContext}/>
        <div className="day-secondary">
          {allowed('projects') && <>{projectStats}{projectList}</>}
          {!showDashboardExtra ? <button type="button" style={workShortcutStyle}
            onClick={() => safeSetMobileExpandedRenderLists(prev => ({...prev,[dashboardExtraKey]:true}))}>
            Показать ещё
          </button> : <>
            {allowed('projects') && <DashboardProductionSummaryPanel today={today} workJournal={workJournalList}
              workDocDate={getWorkDocDate} normalizeDocDate={formatDocDate} dailyReportDate={dailyReportDate}
              user={user} showMoney={false} canOpenActs={allowed('accounting')}
              setActivePage={page => {if (allowed(page)) safeSetActivePage(page);}}
              setAccountingTab={tab => {if (allowed('accounting')) safeSetAccountingTab(tab);}}/>}
            <DashboardActivityPanel auditLog={auditLogList}/>
          </>}
        </div>
      </div>
    );
  }

  return (
    <div className={useDayLayout ? 'director-day' : undefined} data-tone={useDayLayout ? (darkMode ? 'dark' : 'light') : undefined}
      style={useDayLayout ? undefined : {minHeight:'100%',padding:isMobile?'0 16px 16px':'28px',background:'radial-gradient(circle at 15% 0%,rgba(249,115,22,.15),transparent 32%),linear-gradient(135deg,#0b1120 0%,#111827 100%)',color:'#f8fafc'}}>
      <DashboardTopBar {...topBarProps} emerald={useDayLayout} dayTitle={deputy ? 'Кабинет заместителя' : accountantDay ? 'Бухгалтерия' : undefined}/>
      <SubscriptionExpiryNotice
        company={subscriptionCompany}
        role={subscriptionRole}
        onOpenChat={()=>safeSetShowChatPanel(true)}
      />
      <CompanyTraining API={API} user={user} companyContext={companyContext}/>
      {emerald ? (
        <>
          {deputy ? (
            <DeputyDay deadlines={deadlines} today={today} zone={zone} onOpen={openDayProject}>
              {workInbox}
              {warnings}
            </DeputyDay>
          ) : (
            <DirectorDay summary={directorSummary} onDetails={showDetails}>
              {workInbox}
              {warnings}
            </DirectorDay>
          )}
          {shortcuts}
          {projectList}
        </>
      ) : accountantDay ? (
        <AccountantDay isMobile={isMobile} accounting={canOpenAccountantWork && openWorkAccountingTab}
          supply={canOpenAccountantSupply && openWorkSupplyTab}>
          {workInbox}
          {React.cloneElement(warnings, {
            emerald:true,
            risks:risks.filter(r => r.action ? canOpenAccountantWork : r.page && actions.canAccess(r.page)),
          })}
        </AccountantDay>
      ) : workInbox}
      {canOpenEstimateRegister && (
        <nav aria-label="Рабочие разделы сметчика" style={{display:'flex',gap:8,margin:'0 0 16px'}}>
          <button type="button" style={workShortcutStyle} onClick={openEstimateRegister}>Сметы</button>
        </nav>
      )}
      {canOpenSupplyWork && (
        <nav aria-label="Рабочие разделы снабженца" style={{display:'grid',gridTemplateColumns:isMobile?'repeat(2,minmax(0,1fr))':'repeat(4,minmax(0,1fr))',gap:8,margin:'0 0 16px'}}>
          {[
            { label:'Заявки и КП', tab:'all', detail:showDashboardExtra ? 'В работе: '+supplyPendingRequests.length+' · Получено КП: '+supplyOffersToReview.length : '' },
            { label:'Каталоги и цены', tab:'catalog' },
            { label:'Поставки', tab:'deliveries' },
            { label:'Счета', tab:'invoices', detail:showDashboardExtra ? 'Не закрыто: '+supplyInvoicesToPay.length : '' },
          ].map(link => (
            <button key={link.tab} type="button" style={{...workShortcutStyle,display:'flex',flexDirection:'column',justifyContent:'center',alignItems:'center',gap:4}} onClick={()=>openWorkSupplyTab(link.tab)}>
              <span>{link.label}</span>
              {link.detail && <span style={{fontSize:11,fontWeight:500,color:'#cbd5e1'}}>{link.detail}</span>}
            </button>
          ))}
        </nav>
      )}
      {canOpenStorekeeperWarehouse && (
        <nav aria-label="Рабочие разделы кладовщика" style={{display:'grid',gridTemplateColumns:isMobile?'repeat(2,minmax(0,1fr))':'repeat(3,minmax(0,1fr))',gap:8,margin:'0 0 16px'}}>
          {[
            ['Приёмка по накладной','invoices'],
            ['Остатки склада','main'],
            ['Выдача и возврат','move'],
            ['Инструмент','tools'],
            ['Инвентаризация','inventory'],
            ['Склады','warehouses'],
          ].map(([label,tab])=>(
            <button key={tab} type="button" style={workShortcutStyle} onClick={()=>openWorkWarehouseTab(tab)}>{label}</button>
          ))}
        </nav>
      )}
      {canOpenStorekeeperSupply && (
        <nav aria-label="Заявки и поставки кладовщика" style={{display:'flex',flexWrap:'wrap',gap:8,margin:'0 0 16px'}}>
          <button type="button" style={workShortcutStyle} onClick={()=>openWorkSupplyTab('approved')}>
            Утверждённые заявки{showDashboardExtra ? ' · '+supplyPendingRequests.length : ''}
          </button>
          <button type="button" style={workShortcutStyle} onClick={()=>openWorkSupplyTab('deliveries')}>Поставки по заявкам</button>
        </nav>
      )}
      {!unifiedDirectorSummary && (!accountantDay || canOpenAccountantWork) && projectStats}
      {canSeeFinanceSummary && (!accountantDay || canOpenAccountantWork) && summaryPanel}
      {!emerald && shortcuts}
      {canOpenSiteSupply && (
        <nav aria-label="Снабжение по объектам" style={{display:'flex',flexWrap:'wrap',gap:8,margin:'0 0 16px'}}>
          <button type="button" style={workShortcutStyle} onClick={()=>openWorkSupplyTab('all')}>Заявки</button>
          <button type="button" style={workShortcutStyle} onClick={()=>openWorkSupplyTab('deliveries')}>Поставки</button>
        </nav>
      )}
      <PlacementPortal API={API} user={user} companyContext={companyContext}
        requests={supplyRequestsList} openKp={actions.openRequestKpModal}/>
      <PilotOffer API={API} user={user} companyContext={companyContext}/>
      <div className={useDayLayout ? "day-secondary" : undefined} style={useDayLayout ? undefined : {display:"contents"}}>
      {showDashboardExtra&&<DashboardDirectorAiPanel API={API} sabyCompanyId={sabyCompanyId} projects={projectsList} isLeadership={isLeadershipUser} latestDailyBriefState={latestDailyBriefState} directorSkillCards={directorSkillCards} dailyReportDate={dailyReportDate} setDailyReportDate={safeSetDailyReportDate} canUseDirectorAgent={canUseDirectorAgent} directorAgentLoading={directorAgentLoading} askDirectorAgent={safeAskDirectorAgent} directorAgentQuestion={directorAgentQuestion} setDirectorAgentQuestion={safeSetDirectorAgentQuestion} isMobile={isMobile} directorAgentAnswer={directorAgentAnswer} directorAgentError={directorAgentError} directorAgentSteps={directorAgentSteps}/>}
      {showSupplyDashboard&&(!accountantDay || canOpenAccountantSupply)&&<DashboardSupplyPanel showSupplyDashboard={showSupplyDashboard} user={user} openSupplyDashboard={openSupplyDashboard} supplyPendingRequests={supplyPendingRequests} supplyOffersToReview={supplyOffersToReview} supplyInvoicesToPay={supplyInvoicesToPay} supplyInvoiceDebt={supplyInvoiceDebt}/>}
      <div style={{display:'grid',gridTemplateColumns:isMobile || useDayLayout?'minmax(0,1fr)':'1.3fr 0.7fr',gap:isMobile?'10px':'16px'}}>
        {!emerald && (!accountantDay || actions.canAccess('projects')) && projectList}
        <div style={{display:'flex',flexDirection:'column',gap:isMobile?'10px':'16px',minWidth:0}}>
          {!useDayLayout && warnings}
          {!showDashboardExtra&&isMobile&&(
            <button type="button" onClick={()=>safeSetMobileExpandedRenderLists(prev=>({...prev,[dashboardExtraKey]:true}))} style={{...btnO,width:'100%',justifyContent:'center',padding:'12px 14px'}}>
              Показать ещё
            </button>
          )}
          {showDashboardExtra&&(!accountantDay || canOpenAccountantWork)&&<DashboardProductionSummaryPanel today={today} workJournal={workJournalList} workDocDate={getWorkDocDate} normalizeDocDate={formatDocDate} dailyReportDate={dailyReportDate} setDailyReportDate={safeSetDailyReportDate} user={user} showMoney={subscriptionRole !== 'главный_инженер'} showPreview={previewDocument} buildDailyObjectReportContent={buildDailyObjectReport} setActivePage={safeSetActivePage} setAccountingTab={safeSetAccountingTab}/>}
          {showDashboardExtra&&<DashboardActivityPanel auditLog={auditLogList}/>}
        </div>
      </div>
      </div>
      {!isMobile && <div style={{height:'100px'}}/>}
    </div>
  );
}
