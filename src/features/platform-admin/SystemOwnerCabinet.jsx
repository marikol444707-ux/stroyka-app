import { businessDate } from '../../utils/moscowTime';
import SubmitButton from '../../components/common/SubmitButton';
import { askText } from '../../utils/actionDialogs';
import { confirmAction } from '../../utils/actionDialogs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildCompanyOnboardingResult,
  describeClientCardConfidence,
  describeClientCardSource,
} from './companyOnboarding';
import ClientContractsPanel from './ClientContractsPanel';
import { CompanyFinder, OwnerNavigation, ServiceHealth } from './OwnerWorkspace';
import AiCompaniesPanel from './AiCompaniesPanel';
import { getPortfolio, isCommercial } from './portfolio';
import CompanyFeaturesPanel from './CompanyFeaturesPanel';
import { formatPaymentLockDate } from '../billing/paymentAccess';
import OrganizationParticipants from './OrganizationParticipants';
import './SystemOwnerCabinet.css';
import PlatformDay from './PlatformDay';
import { pendingPayment, preparePayment, finishPayment } from './paymentCommands';
import { PROJECT_OBJECT_ROLES } from '../../constants/roles';
import { clearPrivateBrowserStorage } from '../app-shell/privateBrowserStorage';
import { AccountAccessButton } from '../account/AccountProfileModal';
import DemoRequestsPanel from './DemoRequestsPanel';
import ReferralPartnersPanel from './ReferralPartnersPanel';
import { moscowTime } from '../../utils/moscowTime';
import SupportDataAccessPanel from './SupportDataAccessPanel';
import MarketingEditor from './MarketingEditor';
import CompanyPlans from './CompanyPlans';
import UsagePanel from './UsagePanel';
import PdIncidentPanel from './PdIncidentPanel';
import CompanyExportButton from './CompanyExportButton';
import { ClientUserAccessButton, ClientUserDeleteButton, ClientUserDeleteModal, ClientUserFactLine, ClientUserSelectBox, canDeleteClientUser, submitClientUserAccess } from './clientUserAccess';
import { ModuleReceipt } from './ModuleSales';
import { formatRub } from '../../utils/formatMoney';

function useFollowupDay() {
  const [day, setDay] = useState(() => businessDate());
  useEffect(() => {
    let timer;
    const refresh = () => {
      clearTimeout(timer);
      setDay(businessDate());
      // Align with minute boundaries, including midnight in Moscow.
      timer = setTimeout(refresh, 60000 - Date.now() % 60000);
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return day;
}

function SystemOwnerCabinet(props) {
  const {user} = props;
  return <PlatformWorkspace key={[user.id, user.companyId, user.role].join(':')} {...props} />;
}

function PlatformWorkspace({user, setUser, C, card, btnO, btnG, btnGr, btnR, inp, badge, API}) {
  const tabStorageKey = ['stroyka.platformTab', user.id, user.companyId, user.role].join(':');
  const [requestedTab, setRequestedTab] = useState(() => {
    try {
      return window.localStorage.getItem(tabStorageKey) || 'dashboard';
    } catch {
      return 'dashboard';
    }
  });
  const setTab = id => {
    setRequestedTab(id);
    try {
      window.localStorage.setItem(tabStorageKey, id);
    } catch {
      // Navigation works even with browser storage disabled.
    }
  };
  const marketingDirty = useRef(false);
  const [selectedId, setSelectedId] = useState(null);
  const [watchAll, setWatchAll] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [demoCompany, setDemoCompany] = useState({company:null, users:[]});
  const [dashboard, setDashboard] = useState(null);
  const [companies, setCompanies] = useState([]);
  const [companiesReady, setCompaniesReady] = useState(false);
  const [jevFeatureData, setJevFeatureData] = useState({ companies: [], enabledCompanies: 0, potentialMonthlyRevenue: '0.00' });
  const [jevReady, setJevReady] = useState(false);
  const [payments, setPayments] = useState([]);
  const [billingDocuments, setBillingDocuments] = useState([]);
  const [billingContractOptions, setBillingContractOptions] = useState([]);
  const [billingContractNotice, setBillingContractNotice] = useState('');
  const [billingContractWorkingId, setBillingContractWorkingId] = useState(null);
  const [paymentContractNotice, setPaymentContractNotice] = useState('');
  const [paymentContractWorkingId, setPaymentContractWorkingId] = useState(null);
  const [paymentProviders, setPaymentProviders] = useState([]);
  const [paymentEvents, setPaymentEvents] = useState([]);
  const [platformFollowups, setPlatformFollowups] = useState([]);
  const [demos, setDemos] = useState([]);
  const [tariffs, setTariffs] = useState([]);
  const [auditLog, setAuditLog] = useState([]);
  const [showNewCompany, setShowNewCompany] = useState(false);
  const emptyCompanyForm = {
    platformAccountId:'', platformAccountName:'', name:'', shortName:'', inn:'', kpp:'', ogrn:'',
    legalAddress:'', actualAddress:'', directorName:'', directorPosition:'', basis:'',
    bankName:'', bik:'', rs:'', ks:'', contactName:'', contactPhone:'', contactEmail:'', website:'',
    plan:'demo', trialDays:tariffs.find(t => t.id === 'demo')?.trialDays || 14, monthlyFee:'', maxProjects:'', maxUsers:'', notes:'',
  };
  const [newCompany, setNewCompany] = useState(emptyCompanyForm);
  const [clientCardScanning, setClientCardScanning] = useState(false);
  const [clientCardRecognition, setClientCardRecognition] = useState(null);
  const [companyPreview, setCompanyPreview] = useState(null);
  const [companyPreviewLoading, setCompanyPreviewLoading] = useState(false);
  const [pricingCompany, setPricingCompany] = useState(null);
  const [contractCompanyId, setContractCompanyId] = useState(null);
  const [participantsCompanyId,setParticipantsCompanyId] = useState(null);
  const [newPayment, setNewPayment] = useState(() => pendingPayment(user.id) || {companyId:'',clientContractId:'',amount:'',paymentDate:new Date().toISOString().split('T')[0],method:'card',invoiceNumber:'',periodStart:'',periodEnd:'',notes:''});
  const [showNewPayment, setShowNewPayment] = useState(() => Boolean(pendingPayment(user.id)));
  const [paymentWorking, setPaymentWorking] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [paymentNotice, setPaymentNotice] = useState('');
  const [paymentPending, setPaymentPending] = useState(() => Boolean(pendingPayment(user.id)));
  const paymentBusy = useRef(false);
  const [newBillingDocument, setNewBillingDocument] = useState({companyId:'',clientContractId:'',documentType:'invoice',status:'draft',amount:'',issueDate:new Date().toISOString().split('T')[0],dueDate:'',periodStart:'',periodEnd:'',paymentProvider:'manual',paymentUrl:'',fileUrl:'',notes:''});
  const [showNewBillingDocument, setShowNewBillingDocument] = useState(false);
  const followupDay = useFollowupDay();
  const emptyFollowupForm = {companyId:'',billingDocumentId:'',source:'payment',channel:'call',title:'',contactName:'',contactValue:'',dueDate:followupDay,status:'open',responsibleName:user.name || '',notes:'',result:''};
  const [followupDraft, setNewFollowup] = useState(null);
  const newFollowup = followupDraft ?? emptyFollowupForm;
  const [showNewFollowup, setShowNewFollowup] = useState(false);
  const [companyOnboarding, setCompanyOnboarding] = useState(null);
  const [clientUsers, setClientUsers] = useState([]);
  const [clientUserMoveDrafts, setClientUserMoveDrafts] = useState({});
  const emptyClientInvite = {platformAccountId:'',companyId:'',role:'account_owner',name:'',email:'',expiresInDays:14,projectIds:[]};
  const [clientInvite, setClientInvite] = useState(emptyClientInvite);
  const [inviteProjects, setInviteProjects] = useState([]);
  const [lastClientInvite, setLastClientInvite] = useState(null);
  const [resetAccessLink, setResetAccessLink] = useState(null);
  const [resetAccessBusyId, setResetAccessBusyId] = useState(null);
  const resetAccessLock = useRef(false);
  const [showClientInvite, setShowClientInvite] = useState(false);
  const [platformUsers, setPlatformUsers] = useState([]);
  const [supportSessions, setSupportSessions] = useState();
  const [platformInvite, setPlatformInvite] = useState({role:'platform_support',name:'',email:'',expiresInDays:7});
  const [lastPlatformInvite, setLastPlatformInvite] = useState(null);
  const [supportForm, setSupportForm] = useState({platformAccountId:'',companyId:'',scope:'read_only',reason:'',expiresInHours:24});
  const emptyAuditFilters = {platformAccountId:'',companyId:'',action:'',search:''};
  const [auditFilters, setAuditFilters] = useState(emptyAuditFilters);
  const [auditDraftFilters, setAuditDraftFilters] = useState(emptyAuditFilters);
  const emptyClientUserFilters = {platformAccountId:'',companyId:'',role:'',active:'',search:''};
  const [clientUserFilters, setClientUserFilters] = useState(emptyClientUserFilters);
  const [clientUserDraftFilters, setClientUserDraftFilters] = useState(emptyClientUserFilters);
  const [deleteTargets, setDeleteTargets] = useState([]);
  const [pickedClientUsers, setPickedClientUsers] = useState([]);
  useEffect(() => { setPickedClientUsers([]); }, [clientUserFilters]);
  const emptyPaymentEventFilters = {platformAccountId:'',companyId:'',provider:'',actionStatus:'',dateFrom:'',dateTo:'',search:''};
  const [paymentEventFilters, setPaymentEventFilters] = useState(emptyPaymentEventFilters);
  const [paymentEventDraftFilters, setPaymentEventDraftFilters] = useState(emptyPaymentEventFilters);
  const platformRoleLabels = {
    system_owner:'Владелец платформы',
    platform_admin:'Администратор платформы',
    platform_support:'Поддержка платформы',
    billing_admin:'Биллинг платформы',
  };
  const clientAccountRoleLabels = {
    account_owner:'Владелец аккаунта',
    account_admin:'Админ аккаунта',
  };
  const clientUserInviteRoleLabels = {
    ...clientAccountRoleLabels,
    директор:'Директор компании',
    зам_директора:'Зам. директора',
    бухгалтер:'Бухгалтер',
    главный_инженер:'Главный инженер',
    прораб:'Прораб',
    сметчик:'Сметчик',
    кладовщик:'Кладовщик',
    снабженец:'Снабженец',
    мастер:'Мастер',
    бригадир:'Бригадир',
    субподрядчик:'Субподрядчик',
    поставщик:'Поставщик',
    менеджер_crm:'Менеджер CRM',
    стройконтроль:'Стройконтроль',
    технадзор:'Технадзор',
  };
  const supportScopeLabels = {
    read_only:'Только просмотр',
    access_help:'Помощь с доступом',
    billing_help:'Биллинг',
    technical_check:'Техническая проверка',
  };
  const billingDocumentTypeLabels = {
    invoice:'Счет',
    act:'Акт',
    offer:'КП',
  };
  const billingDocumentStatusLabels = {
    draft:'Черновик',
    issued:'Выставлен',
    payment_expected:'Ожидает оплату',
    closed:'Закрыт',
    cancelled:'Аннулирован',
  };
  const clientContractStatusLabels = {
    draft:'Черновик',
    issued:'Выдан',
    active:'Действует',
    expired:'Истёк',
    terminated:'Расторгнут',
    cancelled:'Аннулирован',
  };
  const followupSourceLabels = {demo:'Демо',payment:'Оплата',renewal:'Продление',support:'Поддержка',manual:'Вручную'};
  const followupChannelLabels = {call:'Звонок',email:'Email',messenger:'Мессенджер',meeting:'Встреча'};
  const followupStatusLabels = {open:'Открыта',contacted:'Связались',waiting:'Ждем клиента',done:'Закрыта',cancelled:'Отменена'};
  const canManagePlatform = ['system_owner','platform_admin'].includes(user.role);
  const canEditMarketing = canManagePlatform && dashboard?.marketingEditor === true;
  const canManageBilling = ['system_owner','platform_admin','billing_admin'].includes(user.role);
  const canManageTeam = user.role === 'system_owner';
  const canUseSupport = ['system_owner','platform_admin','platform_support'].includes(user.role);
  const canViewClientUsers = canManagePlatform || canUseSupport;
  const canUseFollowups = canManagePlatform || canManageBilling || canUseSupport;
  const TABS = [
    {id:'dashboard', label:'📊 Дашборд'},
    {id:'usage', label:'📈 Использование'},
    {id:'companies', label:'🏢 Аккаунты/компании'},
    canManagePlatform && {id:'features', label:'🧩 Функции'},
    canViewClientUsers && {id:'clientUsers', label:'👤 Пользователи клиентов'},
    {id:'tariffs', label:'💼 Тарифы'},
    canManageBilling && {id:'payments', label:'💰 Платежи'},
    canEditMarketing && {id:'marketing', label:'Маркетинг'},
    canManagePlatform && {id:'referrals', label:'Партнёрская программа'},
    canUseFollowups && {id:'followups', label:'📞 Задачи'},
    canManagePlatform && {id:'demos', label:'🎁 Демо-заявки'},
    canUseSupport && {id:'support', label:'🛟 Поддержка'},
    canUseSupport && {id:'dataSupport', label:'Доступ поддержки'},
    {id:'ai', label:'ИИ компаний'},
    canManageTeam && {id:'team', label:'👥 Команда'},
    {id:'audit', label:'🧾 Журнал'},
    user.role === 'system_owner' && {id:'pdIncident', label:'Инцидент ПДн'},
    {id:'system', label:'🔧 Система'},
  ].filter(Boolean);
  const tab = TABS.some(item => item.id === requestedTab) ? requestedTab : 'dashboard';
  const authHeaders = useCallback((headers={}) => {
    return headers;
  }, []);
  const fetchJson = useCallback(async (path, fallback) => {
    const response = await fetch(API + path, {headers:authHeaders()});
    if (!response.ok) return fallback;
    return response.json();
  }, [API, authHeaders]);
  const sendJson = useCallback(async (path, options={}) => {
    const headers = authHeaders({'Content-Type':'application/json', ...(options.headers || {})});
    return fetch(API + path, {...options, headers});
  }, [API, authHeaders]);
  const auditActionLabels = {
    marketing_pilot_approved: 'Назначен учебный показ баннера',
    marketing_pilot_stopped: 'Остановлен учебный показ',
    marketing_submission: 'Получены материалы рекламодателя',
    marketing_review: 'Рассмотрена заявка на размещение',
    marketing_consent: 'Решение рекламодателя по заказу',
    marketing_partner_trial: 'Операция по учебному размещению партнёра',
    marketing_request_handled: 'Обработана учебная заявка',
    marketing_draft_saved: 'Сохранена версия баннера',
    marketing_ai_reserved: 'Резерв на генерацию баннера',
    marketing_ai_finished: 'Обработка запроса на генерацию баннера',
    platform_account_created: 'Создан аккаунт',
    company_created: 'Создана компания',
    company_soft_suspended: 'Мягкая заморозка',
    company_hard_suspended: 'Жесткая заморозка',
    company_payment_read_only: 'Только просмотр из-за неоплаты',
    company_payment_suspended: 'Вход отключён из-за неоплаты',
    company_payment_access_restored: 'Оплата вернула доступ',
    company_payment_grace_changed: 'Изменён срок до отключения',
    company_payment_auto_suspended: 'Срок просмотра истёк, вход отключён',
    company_resumed: 'Разморозка',
    company_marked_overdue: 'Просрочка',
    company_trial_extended: 'Продлен триал',
    company_tariff_changed: 'Сменен тариф',
    company_updated: 'Компания изменена',
    payment_added: 'Зачислена оплата',
    company_payment_contract_linked: 'Платеж связан с договором',
    company_payment_contract_unlinked: 'Связь платежа с договором убрана',
    referral_partner_created: 'Создан партнёр',
    referral_portal_renewed: 'Обновлена ссылка кабинета партнёра',
    referral_commission_paid: 'Отмечена выплата партнёру',
    demo_request_updated: 'Демо-заявка изменена',
    demo_request_company_created: 'Из демо-заявки создана компания',
    sample_demo_created: 'Создана учебная демо-компания',
    sample_demo_recreated: 'Учебная демо-компания пересоздана',
    platform_billing_document_created: 'Создан платежный документ',
    platform_billing_document_updated: 'Изменен платежный документ',
    platform_billing_document_contract_linked: 'Документ связан с договором',
    platform_billing_document_contract_unlinked: 'Связь документа с договором убрана',
    platform_billing_document_pdf_generated: 'Сформирован PDF документа',
    platform_payment_provider_prepared: 'Подготовлен платежный провайдер',
    platform_payment_webhook_received: 'Получено событие провайдера',
    platform_payment_event_confirmed: 'Оплата зачислена по событию',
    platform_followup_created: 'Создана задача платформы',
    platform_followup_updated: 'Задача платформы изменена',
    platform_followup_closed: 'Задача платформы закрыта',
    client_card_recognized: 'Распознана карта клиента',
    client_user_disabled: 'Доступ клиента отключен',
    client_user_blocked: 'Пользователь клиента заблокирован',
    client_user_unblocked: 'Пользователь клиента разблокирован',
    client_password_reset_link_issued: 'Выпущена ссылка сброса доступа',
    client_user_enabled: 'Доступ клиента включен',
    client_user_invited: 'Приглашен пользователь клиента',
    client_user_transferred: 'Пользователь перенесен',
    client_user_updated: 'Пользователь клиента изменен',
    client_user_deleted: 'Пользователь клиента удалён',
    platform_user_invited: 'Приглашен сотрудник платформы',
    platform_user_updated: 'Сотрудник платформы изменен',
    support_session_opened: 'Открыт режим поддержки',
    support_session_closed: 'Закрыт режим поддержки',
  };

  const loadAll = useCallback(async () => {
    try {
      const auditParams = new URLSearchParams({limit:'80'});
      if (auditFilters.platformAccountId) auditParams.set('platformAccountId', auditFilters.platformAccountId);
      if (auditFilters.companyId) auditParams.set('companyId', auditFilters.companyId);
      if (auditFilters.action) auditParams.set('action', auditFilters.action);
      if (auditFilters.search.trim()) auditParams.set('search', auditFilters.search.trim());
      const clientUserParams = new URLSearchParams({limit:'500'});
      if (clientUserFilters.platformAccountId) clientUserParams.set('platformAccountId', clientUserFilters.platformAccountId);
      if (clientUserFilters.companyId) clientUserParams.set('companyId', clientUserFilters.companyId);
      if (clientUserFilters.role) clientUserParams.set('role', clientUserFilters.role);
      if (clientUserFilters.active) clientUserParams.set('active', clientUserFilters.active);
      if (clientUserFilters.search.trim()) clientUserParams.set('search', clientUserFilters.search.trim());
      const [d, c, p, bd, bc, pp, pf, dr, t, a, cu, u, s, jf, demoCo] = await Promise.all([
        fetchJson('/system/dashboard', null),
        fetchJson('/system/companies', null),
        canManageBilling ? fetchJson('/system/payments', []) : Promise.resolve([]),
        canManageBilling ? fetchJson('/system/billing-documents', []) : Promise.resolve([]),
        canManageBilling ? fetchJson('/system/billing-contract-options', []) : Promise.resolve([]),
        canManageBilling ? fetchJson('/system/payment-providers', []) : Promise.resolve([]),
        canUseFollowups ? fetchJson('/system/followups?status=active&limit=200', []) : Promise.resolve([]),
        canManagePlatform ? fetchJson('/demo-requests', []) : Promise.resolve([]),
        fetchJson('/system/tariffs', []),
        fetchJson('/system/audit-log?'+auditParams.toString(), []),
        canViewClientUsers ? fetchJson('/system/client-users?'+clientUserParams.toString(), []) : Promise.resolve([]),
        canManageTeam ? fetchJson('/system/platform-users', []) : Promise.resolve([]),
        canUseSupport ? fetchJson('/system/support-sessions', null).catch(() => null) : Promise.resolve([]),
        canManagePlatform ? fetchJson('/system/company-features/jev', null) : Promise.resolve(null),
        canManagePlatform ? fetchJson('/system/demo-company', {company:null, users:[]}) : Promise.resolve({company:null, users:[]}),
      ]);
      setDashboard(d);
      setCompanies(Array.isArray(c)?c:[]);
      setCompaniesReady(Array.isArray(c));
      setPayments(Array.isArray(p)?p:[]);
      setBillingDocuments(Array.isArray(bd)?bd:[]);
      setBillingContractOptions(Array.isArray(bc)?bc:[]);
      setPaymentProviders(Array.isArray(pp)?pp:[]);
      setPlatformFollowups(Array.isArray(pf)?pf:[]);
      setDemos(Array.isArray(dr)?dr:[]);
      setTariffs(Array.isArray(t)?t:[]);
      setAuditLog(Array.isArray(a)?a:[]);
      setClientUsers(Array.isArray(cu)?cu:[]);
      setPlatformUsers(Array.isArray(u)?u:[]);
      setSupportSessions(Array.isArray(s) ? s : null);
      setJevFeatureData(jf && Array.isArray(jf.companies) ? {...jf, contracts:Array.isArray(bc) ? bc : []} : { companies: [], enabledCompanies: 0, potentialMonthlyRevenue: '0.00' });
      setJevReady(canManagePlatform && Boolean(jf && Array.isArray(jf.companies)));
      setDemoCompany(demoCo && Object.prototype.hasOwnProperty.call(demoCo, 'company') ? demoCo : {company:null, users:[]});
      setLoadFailed(!d || !Array.isArray(c));
    } catch(_) { setLoadFailed(true); setCompaniesReady(false); setJevReady(false); setSupportSessions(null); }
	  }, [auditFilters, canManageBilling, canManagePlatform, canManageTeam, canUseFollowups, canUseSupport, canViewClientUsers, clientUserFilters, fetchJson]);
	  useEffect(()=>{ loadAll(); }, [loadAll]);

  const loadPaymentEvents = useCallback(async () => {
    if (!canManageBilling) {
      setPaymentEvents([]);
      return;
    }
    const params = new URLSearchParams({limit:'200'});
    if (paymentEventFilters.platformAccountId) params.set('platformAccountId', paymentEventFilters.platformAccountId);
    if (paymentEventFilters.companyId) params.set('companyId', paymentEventFilters.companyId);
    if (paymentEventFilters.provider) params.set('provider', paymentEventFilters.provider);
    if (paymentEventFilters.actionStatus) params.set('actionStatus', paymentEventFilters.actionStatus);
    if (paymentEventFilters.dateFrom) params.set('dateFrom', paymentEventFilters.dateFrom);
    if (paymentEventFilters.dateTo) params.set('dateTo', paymentEventFilters.dateTo);
    if (paymentEventFilters.search.trim()) params.set('search', paymentEventFilters.search.trim());
    const rows = await fetchJson('/system/payment-events?' + params.toString(), []);
    setPaymentEvents(Array.isArray(rows) ? rows : []);
  }, [canManageBilling, fetchJson, paymentEventFilters]);

  useEffect(()=>{
    if (tab === 'payments') loadPaymentEvents();
  }, [tab, loadPaymentEvents]);

  const companyGroups = useMemo(() => {
    const byAccount = new Map();
    companies.forEach(c => {
      const accountId = c.platform_account_id || c.id;
      const accountName = c.platform_account_name || c.name || 'Без аккаунта';
      if (!byAccount.has(accountId)) {
        byAccount.set(accountId, {
          id: accountId,
          name: accountName,
          plan: c.platform_account_plan || c.plan,
          status: c.platform_account_status || c.payment_status || 'active',
          companies: [],
          users: 0,
          usersTotal: 0,
          usersByRole: new Map(),
          projects: 0,
          paid: 0,
        });
      }
      const group = byAccount.get(accountId);
      const activeUsers = Number(c.users_active_count ?? c.users_count ?? 0);
      const totalUsers = Number(c.users_count ?? activeUsers);
      group.companies.push(c);
      group.users += activeUsers;
      if (Number.isInteger(c.account_users_active_count)) group.accountActiveUsers = c.account_users_active_count;
      group.usersTotal += totalUsers;
      (c.users_by_role || []).forEach(roleInfo => {
        const role = roleInfo.role || 'без роли';
        const current = group.usersByRole.get(role) || {role, active:0, total:0};
        current.active += Number(roleInfo.active || 0);
        current.total += Number(roleInfo.total || 0);
        group.usersByRole.set(role, current);
      });
      group.projects += Number(c.projects_count || 0);
      group.paid += Number(c.total_paid || 0);
    });
    return Array.from(byAccount.values()).map(group => ({
      ...group,
      users: group.accountActiveUsers ?? group.users,
      usersByRole: Array.from(group.usersByRole.values()).sort((a,b)=>b.active-a.active || a.role.localeCompare(b.role,'ru')),
    }));
  }, [companies]);

  const tariffOptions = useMemo(() => tariffs.length ? tariffs : [
    {id:'demo', name:'Демо', monthlyFee:0, maxProjects:1, maxUsers:5, includedCompanies:1, trialDays:14, features:[]},
  ], [tariffs]);

  const tariffById = useMemo(() => {
    const result = {};
    tariffOptions.forEach(t => { result[t.id] = t; });
    return result;
  }, [tariffOptions]);

  const buildLimitWarnings = useCallback((group) => {
    const tariff = tariffById[group.plan] || {};
    const checks = [
      {key:'companies', label:'компаний', used:group.companies.length, limit:tariff.includedCompanies},
      {key:'projects', label:'объектов', used:group.projects, limit:tariff.maxProjects},
      {key:'users', label:'пользователей', used:group.users, limit:tariff.maxUsers},
    ];
    return checks
      .filter(item => item.limit !== null && item.limit !== undefined && Number(item.limit) > 0)
      .map(item => {
        const limit = Number(item.limit);
        const used = Number(item.used || 0);
        if (used > limit) return {...item, limit, used, level:'danger', text:`Превышен лимит ${item.label}: ${used}/${limit}`};
        if (used / limit >= 0.8) return {...item, limit, used, level:'warning', text:`Близко к лимиту ${item.label}: ${used}/${limit}`};
        return null;
      })
      .filter(Boolean);
  }, [tariffById]);

  const groupsWithLimitStatus = useMemo(() => companyGroups.map(group => ({
    ...group,
    limitWarnings: buildLimitWarnings(group),
  })), [companyGroups, buildLimitWarnings]);

  const limitWarningAccounts = useMemo(() => groupsWithLimitStatus.filter(group => group.limitWarnings.length > 0), [groupsWithLimitStatus]);
  const auditCompanyOptions = useMemo(() => companies.filter(company => (
    !auditDraftFilters.platformAccountId || String(company.platform_account_id || company.id) === String(auditDraftFilters.platformAccountId)
  )), [companies, auditDraftFilters.platformAccountId]);
  const clientUserCompanyOptions = useMemo(() => companies.filter(company => (
    !clientUserDraftFilters.platformAccountId || String(company.platform_account_id || company.id) === String(clientUserDraftFilters.platformAccountId)
  )), [companies, clientUserDraftFilters.platformAccountId]);
  const clientInviteCompanyOptions = useMemo(() => companies.filter(company => (
    company.id !== 1 &&
    (!clientInvite.platformAccountId || String(company.platform_account_id || company.id) === String(clientInvite.platformAccountId))
  )), [companies, clientInvite.platformAccountId]);
  const clientUserMoveCompanyOptions = useCallback((item) => companies.filter(company => (
    company.id !== 1 &&
    company.active !== false &&
    company.platform_account_id &&
    (!item.platformAccountId || String(company.platform_account_id) === String(item.platformAccountId))
  )), [companies]);
  const clientUserRoleOptions = useMemo(() => {
    const roles = new Set(['account_owner','account_admin','директор','зам_директора','бухгалтер','прораб','главный_инженер','сметчик','кладовщик','снабженец','мастер','бригадир','субподрядчик','поставщик','менеджер_crm','стройконтроль','технадзор']);
    clientUsers.forEach(item => {
      if (item.role) roles.add(item.role);
    });
    return Array.from(roles).sort((a,b)=>a.localeCompare(b,'ru'));
  }, [clientUsers]);
  const paymentEventCompanyOptions = useMemo(() => companies.filter(company => (
    !paymentEventDraftFilters.platformAccountId || String(company.platform_account_id || company.id) === String(paymentEventDraftFilters.platformAccountId)
  )), [companies, paymentEventDraftFilters.platformAccountId]);
  const hasAuditFilters = Boolean(
    auditFilters.platformAccountId || auditFilters.companyId || auditFilters.action || auditFilters.search.trim()
  );
  const hasClientUserFilters = Boolean(
    clientUserFilters.platformAccountId || clientUserFilters.companyId || clientUserFilters.role ||
    clientUserFilters.active || clientUserFilters.search.trim()
  );
  const pickedClientPeople = clientUsers.filter((item) => pickedClientUsers.some((id) => String(id) === String(item.id)) && canDeleteClientUser(item, user));
  const clientUserStats = useMemo(() => ({
    active: clientUsers.filter(item => item.active).length,
    inactive: clientUsers.filter(item => !item.active).length,
  }), [clientUsers]);
  const clientUserRoleStats = useMemo(() => {
    const result = new Map();
    clientUsers.forEach(item => {
      const role = item.role || 'без роли';
      const current = result.get(role) || {role, active:0, total:0};
      current.total += 1;
      if (item.active) current.active += 1;
      result.set(role, current);
    });
    return Array.from(result.values()).sort((a,b)=>b.active-a.active || a.role.localeCompare(b.role,'ru'));
  }, [clientUsers]);
  const clientCardConfidence = useMemo(
    () => describeClientCardConfidence(clientCardRecognition || {}),
    [clientCardRecognition],
  );
  const accessWatchlist = useMemo(() => {
    const priority = {
      trial_expired: 1,
      payment_expired: 1,
      payment_overdue: 1,
      soft_frozen: 2,
      trial_no_date: 2,
      trial_expiring: 3,
      payment_expiring: 3,
    };
    return companies
      .filter(company => company.id !== 1 && !company.is_demo && priority[company.billing_state?.status])
      .map(company => ({...company, watchPriority: priority[company.billing_state?.status] || 9}))
      .sort((a,b)=>a.watchPriority-b.watchPriority || (a.billing_state?.daysLeft ?? 999)-(b.billing_state?.daysLeft ?? 999));
  }, [companies]);
  const followupStats = useMemo(() => {
    return platformFollowups.reduce((acc, item) => {
      const closed = ['done','cancelled'].includes(item.status);
      if (!closed) acc.open += 1;
      if (!closed && item.dueDate && item.dueDate < followupDay) acc.overdue += 1;
      if (!closed && item.dueDate === followupDay) acc.today += 1;
      return acc;
    }, {open:0, overdue:0, today:0});
  }, [platformFollowups, followupDay]);
  const followupDocumentOptions = useMemo(() => billingDocuments.filter(doc => (
    !newFollowup.companyId || String(doc.company_id || doc.companyId) === String(newFollowup.companyId)
  )), [billingDocuments, newFollowup.companyId]);
  const hasPaymentEventFilters = Boolean(
    paymentEventFilters.platformAccountId || paymentEventFilters.companyId || paymentEventFilters.provider ||
    paymentEventFilters.actionStatus || paymentEventFilters.dateFrom || paymentEventFilters.dateTo ||
    paymentEventFilters.search.trim()
  );

  const billingColorSet = (level) => {
    if (level === 'danger') return {color:C.danger, bg:C.dangerLight, border:C.dangerBorder};
    if (level === 'warning') return {color:C.warning, bg:C.warningLight, border:C.warningBorder};
    if (level === 'info') return {color:C.info, bg:C.infoLight, border:C.infoBorder};
    return {color:C.success, bg:C.successLight, border:C.successBorder};
  };

  const billingNeedsAction = (state) => ['trial_expired','payment_expired','payment_overdue','trial_no_date'].includes(state?.status);
  const billingDocumentStatusColor = (status) => {
    if (status === 'closed') return {color:C.success, bg:C.successLight, border:C.successBorder};
    if (status === 'payment_expected') return {color:C.warning, bg:C.warningLight, border:C.warningBorder};
    if (status === 'cancelled') return {color:C.danger, bg:C.dangerLight, border:C.dangerBorder};
    if (status === 'issued') return {color:C.info, bg:C.infoLight, border:C.infoBorder};
    return {color:C.textSec, bg:C.bg, border:C.border};
  };
  const paymentEventStatusColor = (status) => {
    if (status === 'payment_recorded') return {color:C.success, bg:C.successLight, border:C.successBorder};
    if (status === 'needs_review') return {color:C.danger, bg:C.dangerLight, border:C.dangerBorder};
    return {color:C.warning, bg:C.warningLight, border:C.warningBorder};
  };
  const followupStatusColor = (status, dueDate) => {
    if (status === 'done') return {color:C.success, bg:C.successLight, border:C.successBorder};
    if (status === 'cancelled') return {color:C.textMuted, bg:C.bg, border:C.border};
    if (dueDate && dueDate < followupDay) return {color:C.danger, bg:C.dangerLight, border:C.dangerBorder};
    if (status === 'waiting') return {color:C.warning, bg:C.warningLight, border:C.warningBorder};
    if (status === 'contacted') return {color:C.info, bg:C.infoLight, border:C.infoBorder};
    return {color:C.textSec, bg:C.bg, border:C.border};
  };
  const confirmPaymentEvent = async (event) => {
    if (!event?.id) return;
    const amount = formatRub(Number(event.amount || 0));
    const documentNumber = event.billing_document_number || 'документ не найден';
    if (!(await confirmAction('Зачислить оплату по событию провайдера?\n\nДокумент: '+documentNumber+'\nСумма: '+amount+'\nКомпания: '+(event.company_name || '—')))) return;
    const note = (await askText('Комментарий к ручной сверке:', 'Сумма и документ сверены биллингом')) || '';
    const response = await sendJson('/system/payment-events/'+event.id+'/confirm', {
      method:'POST',
      body:JSON.stringify({notes:note}),
    });
    const data = await response.json().catch(()=>({}));
    if (!response.ok) {
      alert(data.detail || 'Не удалось зачислить оплату по событию');
      return;
    }
    alert('Оплата зачислена. Платеж #'+data.paymentId);
    await loadAll();
    await loadPaymentEvents();
  };
  const exportPaymentEvents = async () => {
    const params = new URLSearchParams({limit:'2000', export:'csv'});
    if (paymentEventFilters.platformAccountId) params.set('platformAccountId', paymentEventFilters.platformAccountId);
    if (paymentEventFilters.companyId) params.set('companyId', paymentEventFilters.companyId);
    if (paymentEventFilters.provider) params.set('provider', paymentEventFilters.provider);
    if (paymentEventFilters.actionStatus) params.set('actionStatus', paymentEventFilters.actionStatus);
    if (paymentEventFilters.dateFrom) params.set('dateFrom', paymentEventFilters.dateFrom);
    if (paymentEventFilters.dateTo) params.set('dateTo', paymentEventFilters.dateTo);
    if (paymentEventFilters.search.trim()) params.set('search', paymentEventFilters.search.trim());
    const response = await fetch(API + '/system/payment-events?' + params.toString(), {headers:authHeaders()});
    if (!response.ok) {
      alert('Не удалось выгрузить реестр событий');
      return;
    }
    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'platform-payment-events.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  };
  const updateClientUser = async (clientUser, payload) => {
    if (!clientUser?.id) return;
    const response = await sendJson('/system/client-users/'+clientUser.id, {
      method:'PUT',
      body:JSON.stringify(payload),
    });
    const data = await response.json().catch(()=>({}));
    if (!response.ok) {
      alert(data.detail || 'Не удалось изменить доступ пользователя');
      return;
    }
    await loadAll();
  };
  const changeClientUserAccess = async (clientUser) => {
    const result = await submitClientUserAccess(sendJson, clientUser);
    if (result.ok) await loadAll();
  };
  const transferClientUser = async (clientUser) => {
    const companyId = clientUserMoveDrafts[clientUser.id];
    if (!companyId || String(companyId) === String(clientUser.companyId || '')) return;
    const targetCompany = companies.find(company => String(company.id) === String(companyId));
    const reason = (await askText('Причина переноса пользователя в другую компанию:', 'Перенос доступа между юрлицами клиента'));
    if (!reason) return;
    if (!(await confirmAction('Перенести пользователя '+(clientUser.email || clientUser.name)+' в компанию '+(targetCompany?.name || companyId)+'?\n\nДоступ к объектам будет очищен, чтобы не оставить права от старой компании.'))) return;
    await updateClientUser(clientUser, {companyId, reason});
    setClientUserMoveDrafts(current => ({...current, [clientUser.id]: ''}));
  };
  const copyResetLink = (link) => {
    const write = navigator.clipboard && navigator.clipboard.writeText;
    if (!write) {
      alert('Выделите ссылку и скопируйте её вручную');
      return;
    }
    write.call(navigator.clipboard, link).then(() => alert('Ссылка скопирована')).catch(() => alert('Не удалось скопировать. Выделите ссылку вручную.'));
  };
  const resetClientUserAccess = async (clientUser) => {
    if (!clientUser?.id || resetAccessLock.current) return;
    const who = clientUser.email || clientUser.name || 'этого пользователя';
    if (!(await confirmAction('Выпустить одноразовую ссылку сброса доступа для '+who+'?\n\nСтарая неиспользованная ссылка этого пользователя перестанет работать. Пароль вы не увидите и не задаёте — его придумает сам пользователь.'))) return;
    resetAccessLock.current = true;
    setResetAccessBusyId(clientUser.id);
    try {
      const response = await sendJson('/system/client-users/'+clientUser.id+'/password-reset-link', {
        method:'POST',
        body:JSON.stringify({}),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.resetLink) {
        alert(data.detail || 'Не удалось выпустить ссылку сброса');
        return;
      }
      setResetAccessLink({
        userId: clientUser.id,
        link: data.resetLink,
        expiresAt: data.expiresAt || '',
        emailSent: Boolean(data.emailSent),
      });
    } catch {
      alert('Не удалось выпустить ссылку сброса');
    } finally {
      resetAccessLock.current = false;
      setResetAccessBusyId(null);
    }
  };
  const inviteNeedsObject = PROJECT_OBJECT_ROLES.includes(clientInvite.role);
  useEffect(() => {
    if (!showClientInvite || !inviteNeedsObject || !clientInvite.companyId) {
      setInviteProjects([]);
      return undefined;
    }
    const companyId = clientInvite.companyId;
    let cancelled = false;
    fetchJson('/system/companies/'+companyId+'/projects', []).then(rows => {
      if (!cancelled) setInviteProjects(Array.isArray(rows) ? rows.filter(project => project && project.id) : []);
    });
    return () => { cancelled = true; };
  }, [clientInvite.companyId, clientInvite.role, fetchJson, inviteNeedsObject, showClientInvite]);
  const toggleInviteProject = (projectId) => {
    setClientInvite(current => {
      const selected = current.projectIds || [];
      const next = current.role === 'заказчик'
        ? (selected.length === 1 && selected[0] === projectId ? [] : [projectId])
        : (selected.includes(projectId) ? selected.filter(id => id !== projectId) : [...selected, projectId]);
      return {...current, projectIds: next};
    });
  };
  const createClientInvite = async () => {
    if (!clientInvite.role) {
      alert('Выберите роль приглашения.');
      return;
    }
    if (!clientInvite.platformAccountId && !clientInvite.companyId) {
      alert('Выберите клиентский аккаунт или компанию.');
      return;
    }
    if (!['account_owner','account_admin'].includes(clientInvite.role) && !clientInvite.companyId) {
      alert('Для рабочей роли выберите конкретную компанию.');
      return;
    }
    if (inviteNeedsObject && !(clientInvite.projectIds || []).length) {
      alert('Назначьте хотя бы один объект');
      return;
    }
    const response = await sendJson('/system/client-users/invite', {
      method:'POST',
      body:JSON.stringify(clientInvite),
    });
    const data = await response.json().catch(()=>({}));
    if (!response.ok) {
      alert(data.detail || 'Не удалось создать приглашение');
      return;
    }
    const link = window.location.origin + '/?invite=' + data.code;
    setLastClientInvite({...data, link});
    setClientInvite(emptyClientInvite);
    await loadAll();
  };
  const openClientUsers = (company, inviteDirector=false) => {
    const companyId = company ? String(company.id) : '';
    const filters = {...emptyClientUserFilters, companyId};
    setClientUsers([]);
    setClientUserDraftFilters(filters);
    setClientUserFilters(filters);
    setLastClientInvite(null);
    setInviteProjects([]);
    setClientInvite(company?.platform_account_id && Number(company.id) !== 1 && !company.is_demo
      ? {...emptyClientInvite, platformAccountId:String(company.platform_account_id), companyId, role:inviteDirector ? 'директор' : ''}
      : emptyClientInvite);
    setShowClientInvite(inviteDirector);
    setTab('clientUsers');
  };
  const openCreatedCompanyUsers = () => {
    const id = companyOnboarding?.companyId;
    if (!id) return;
    const company = companies.find(c => String(c.id) === String(id));
    setSelectedId(company?.id ?? null);
    openClientUsers(company || {id});
  };
  const openPricing = company => {
    setPricingCompany(company.id);
    setTab('tariffs');
  };
  const prepareTariffInvoice = (quote, months=1) => {
    const target = quote.after;
    const template = tariffById[target.plan];
    const annual = months === 12 && template?.annualFee > 0 && Number(target.monthlyFee) === template.monthlyFee;
    const today = new Date().toISOString().slice(0,10);
    // Prepare a draft only; select a full year after the current paid period, not a payment.
    const start = new Date((target.paidUntil && target.paidUntil >= today ? target.paidUntil : today)+'T00:00:00Z');
    if (target.paidUntil && target.paidUntil >= today) start.setUTCDate(start.getUTCDate()+1);
    const end = new Date(start);
    end.setUTCFullYear(end.getUTCFullYear()+1);
    end.setUTCDate(end.getUTCDate()-1);
    setNewBillingDocument({
      companyId:target.companyId, clientContractId:'', documentType:'invoice', status:'draft',
      amount:annual ? String(template.annualFee) : target.monthlyFee, issueDate:today, dueDate:'',
      periodStart:annual ? start.toISOString().slice(0,10) : '', periodEnd:annual ? end.toISOString().slice(0,10) : '', paymentProvider:'manual', paymentUrl:'', fileUrl:'',
      notes:'Тариф «'+(template?.name || target.plan)+'» '+(annual ? 'на 12 месяцев, скидка 20% при оплате за год.' : 'за один месяц. Скидка '+quote.discount+'%.'),
    });
    setShowNewBillingDocument(true);
    setTab('payments');
  };
  const markCompanyOverdue = async (company) => {
    if (!(await confirmAction('Пометить компанию "'+(company.name || '—')+'" как просрочку? Доступ не отключится автоматически.'))) return;
    await sendJson('/system/companies/'+company.id, {method:'PUT', body:JSON.stringify({action:'mark_overdue'})});
    await loadAll();
  };
  const softSuspendCompany = async (company) => {
    const reason = (await askText('Причина мягкой заморозки:', company.billing_state?.reason || 'Не оплачен доступ'));
    if (reason === null) return;
    await sendJson('/system/companies/'+company.id, {method:'PUT', body:JSON.stringify({action:'soft_suspend', reason})});
    await loadAll();
  };
  const resumeCompany = async (company) => {
    await sendJson('/system/companies/'+company.id, {method:'PUT', body:JSON.stringify({action:'resume'})});
    await loadAll();
  };
  const [graceDrafts, setGraceDrafts] = useState({});
  const paymentAccessOf = (company) => company.payment_access || company.paymentAccess || {status:'active', label:'Оплачено', graceDays:14};
  const graceValue = (company) => graceDrafts[company.id] ?? String(paymentAccessOf(company).graceDays || 14);
  const changePaymentAccess = async (company, action, extra={}) => {
    const prompts = {
      read_only: 'Перевести компанию «'+(company.name || '—')+'» в режим только просмотр?',
      suspend: 'Отключить вход пользователей компании «'+(company.name || '—')+'» сейчас?',
      restore: 'Вернуть компании «'+(company.name || '—')+'» полный доступ?',
      set_grace_days: 'Сохранить срок до отключения для «'+(company.name || '—')+'»?',
    };
    if (!(await confirmAction(prompts[action] || 'Подтвердите действие'))) return;
    const response = await sendJson('/system/companies/'+company.id+'/payment-access', {
      method:'POST',
      body:JSON.stringify({action, ...extra}),
    });
    const data = await response.json().catch(()=>({}));
    if (!response.ok) {
      alert(typeof data.detail === 'string' ? data.detail : 'Не удалось изменить доступ');
      return;
    }
    await loadAll();
  };
  const openCompanyPayment = (company) => {
    if (!paymentPending) setNewPayment({...newPayment, companyId:company.id, clientContractId:'', amount:company.monthly_fee || ''});
    setShowNewPayment(true);
    setTab('payments');
  };
  const openCompanyBillingDocument = (company) => {
    setNewBillingDocument({companyId:company.id, clientContractId:'', amount:company.monthly_fee || '', documentType:'invoice',
      status:'draft', issueDate:new Date().toISOString().split('T')[0], dueDate:'', periodStart:'', periodEnd:'',
      paymentProvider:'manual', paymentUrl:'', fileUrl:'', notes:''});
    setShowNewBillingDocument(true);
    setTab('payments');
  };
  const linkBillingDocumentContract = async (document, rawContractId) => {
    const clientContractId = rawContractId ? Number(rawContractId) : null;
    setBillingContractNotice('');
    setBillingContractWorkingId(document.id);
    try {
      const response = await sendJson('/system/billing-documents/'+document.id+'/client-contract', {
        method:'PUT',
        body:JSON.stringify({clientContractId}),
      });
      const data = await response.json().catch(()=>({}));
      if (!response.ok) {
        alert(data.detail || 'Не удалось связать документ с договором');
        return;
      }
      setBillingDocuments(current => current.map(item => item.id === document.id ? data.document : item));
      setBillingContractNotice(clientContractId
        ? 'Договор '+(data.document?.client_contract_number || '')+' связан'
        : 'Документ '+(document.number || '')+' оставлен без договора');
    } catch (_error) {
      alert('Не удалось связать документ с договором');
    } finally {
      setBillingContractWorkingId(null);
    }
  };
  const linkPaymentContract = async (payment, rawContractId) => {
    const clientContractId = rawContractId ? Number(rawContractId) : null;
    setPaymentContractNotice('');
    setPaymentContractWorkingId(payment.id);
    try {
      const response = await sendJson('/system/payments/'+payment.id+'/client-contract', {
        method:'PUT',
        body:JSON.stringify({clientContractId}),
      });
      const data = await response.json().catch(()=>({}));
      if (!response.ok) {
        alert(data.detail || 'Не удалось связать платеж с договором');
        return;
      }
      setPayments(current => current.map(item => item.id === payment.id ? data.payment : item));
      setPaymentContractNotice(clientContractId
        ? 'Платеж связан с договором '+(data.payment?.client_contract_number || '')
        : 'Платеж #'+payment.id+' оставлен без договора');
    } catch (_error) {
      alert('Не удалось связать платеж с договором');
    } finally {
      setPaymentContractWorkingId(null);
    }
  };
  const openFollowupForm = (company={}, source='payment', document=null) => {
    const state = company.billing_state || {};
    const channel = company.contact_email ? 'email' : 'call';
    setNewFollowup({
      ...emptyFollowupForm,
      companyId: company.id || '',
      billingDocumentId: document?.id || '',
      source,
      channel,
      title: source === 'demo'
        ? 'Связаться по демо: ' + (company.name || '')
        : 'Связаться по оплате: ' + (company.name || ''),
      contactName: company.contact_name || '',
      contactValue: channel === 'email' ? (company.contact_email || '') : (company.contact_phone || company.contact_email || ''),
      status: 'open',
      responsibleName: user.name || '',
      notes: [state.label, state.reason, document?.number ? 'Документ '+document.number : ''].filter(Boolean).join(' · '),
      result: '',
    });
    setShowNewFollowup(true);
    setTab('followups');
  };
  const createFollowup = async () => {
    if (!newFollowup.companyId || !newFollowup.title.trim()) {
      alert('Укажите компанию и задачу');
      return;
    }
    const response = await sendJson('/system/followups', {method:'POST', body:JSON.stringify(newFollowup)});
    const data = await response.json().catch(()=>({}));
    if (!response.ok) {
      alert(data.detail || 'Не удалось создать задачу');
      return;
    }
    setShowNewFollowup(false);
    setNewFollowup(null);
    await loadAll();
  };
  const updateFollowup = async (item, patch) => {
    const response = await sendJson('/system/followups/'+item.id, {method:'PUT', body:JSON.stringify(patch)});
    const data = await response.json().catch(()=>({}));
    if (!response.ok) {
      alert(data.detail || 'Не удалось обновить задачу');
      return;
    }
    await loadAll();
  };
  const companyCreateErrorText = (data) => {
    const detail = data?.detail;
    if (typeof detail === 'string') return detail;
    if (detail?.message) {
      const reasons = Array.isArray(detail.blockingReasons) ? detail.blockingReasons.join('\n') : '';
      return [detail.message, reasons].filter(Boolean).join('\n');
    }
    return data?.error || 'Не удалось создать компанию';
  };
  const runCompanyPreview = async (form=newCompany, quiet=false) => {
    setCompanyPreviewLoading(true);
    try {
      const response = await sendJson('/system/companies/preview', {method:'POST', body:JSON.stringify(form)});
      const data = await response.json().catch(()=>({}));
      if (!response.ok) {
        if (!quiet) alert(companyCreateErrorText(data));
        return null;
      }
      setCompanyPreview(data);
      return data;
    } finally {
      setCompanyPreviewLoading(false);
    }
  };
  const fileSrc = (url) => {
    if (!url) return '';
    return String(url).startsWith('http') ? url : API + url;
  };

  const withTariff = (form, plan) => {
    const selected = tariffById[plan];
    return {
      ...form,
      plan,
      trialDays: plan === 'demo' ? (selected?.trialDays || 14) : form.trialDays,
      monthlyFee: plan === 'demo' ? '' : (selected?.monthlyFee || ''),
      maxProjects: selected?.maxProjects || '',
      maxUsers: selected?.maxUsers || '',
    };
  };
  const applyTariffToForm = plan => setNewCompany(withTariff(newCompany, plan));
  const startCompany = company => {
    setNewCompany(company
      ? withTariff({...emptyCompanyForm, platformAccountId:String(company.platform_account_id)},
          company.platform_account_plan || company.plan || 'demo')
      : emptyCompanyForm);
    setCompanyOnboarding(null);
    setClientCardRecognition(null);
    setCompanyPreview(null);
    setShowNewCompany(true);
    setTab('companies');
  };

  const applyClientCardFields = useCallback((fields={}) => {
    setNewCompany(prev => {
      return {
        ...prev,
        platformAccountName: prev.platformAccountId ? prev.platformAccountName : (prev.platformAccountName || fields.platformAccountName || ''),
        name: prev.name || fields.companyName || '',
        shortName: prev.shortName || fields.shortName || '',
        inn: prev.inn || fields.inn || '',
        kpp: prev.kpp || fields.kpp || '',
        ogrn: prev.ogrn || fields.ogrn || '',
        legalAddress: prev.legalAddress || fields.legalAddress || '',
        actualAddress: prev.actualAddress || fields.actualAddress || '',
        directorName: prev.directorName || fields.directorName || fields.contactName || '',
        directorPosition: prev.directorPosition || fields.directorPosition || fields.contactPosition || '',
        basis: prev.basis || fields.basis || '',
        bankName: prev.bankName || fields.bankName || '',
        bik: prev.bik || fields.bik || '',
        rs: prev.rs || fields.rs || '',
        ks: prev.ks || fields.ks || '',
        contactName: prev.contactName || fields.contactName || '',
        contactPhone: prev.contactPhone || fields.contactPhone || '',
        contactEmail: prev.contactEmail || fields.contactEmail || '',
        website: prev.website || fields.website || '',
        notes: prev.notes || fields.notes || '',
      };
    });
  }, []);

  const recognizeClientCard = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || clientCardScanning) return;
    setClientCardScanning(true);
    setClientCardRecognition(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const response = await fetch(API + '/system/client-card/recognize', {
        method:'POST',
        headers:authHeaders(),
        body:form,
      });
      const data = await response.json().catch(()=>({}));
      if (!response.ok || !data.ok) {
        alert(data.detail || data.error || 'Не удалось распознать карту клиента');
        return;
      }
      applyClientCardFields(data.fields || {});
      setClientCardRecognition(data);
    } catch (error) {
      alert(error?.message || 'Не удалось распознать карту клиента');
    } finally {
      setClientCardScanning(false);
    }
  };

  const selectTab = async id => {
    if (!TABS.some(item => item.id === id)) return;
    if (id !== tab && marketingDirty.current && !(await confirmAction('Выйти без сохранения баннера?'))) return;
    setSelectedId(null);
    setTab(id);
  };
  const portfolio = getPortfolio(companies);
  const commercialActive = companies.filter(company => isCommercial(company) && company.active === true).length;
  const connectedJev = companiesReady && jevReady ? (jevFeatureData.companies || []).filter(item => {
    const company = companies.find(row => String(row.id) === String(item.companyId));
    return company && isCommercial(company) && Boolean(item.available ?? item.enabled);
  }).length : null;
  const connectionsLabel = connectedJev == null ? 'нет сведений' : String(connectedJev);
  const registryCount = value => companiesReady ? value : 'нет сведений';

  return (
    <div className="system-owner-cabinet" style={{'--owner-text':C.text, '--owner-muted':C.textSec, '--owner-border':C.border, '--owner-card':C.bgWhite, minHeight:'100vh',backgroundColor:C.bg}}>
      <div style={{maxWidth:'1100px',margin:'0 auto'}}>
        {/* Шапка */}
        <header className="system-owner-cabinet__header">
          <div className="system-owner-cabinet__identity">
            <span style={{fontSize:'28px',flexShrink:0}}>⚙️</span>
            <div className="system-owner-cabinet__identity-text">
              <b style={{color:C.text,fontSize:'18px',display:'block'}}>Кабинет платформы</b>
              <p style={{color:C.textSec,margin:0,fontSize:'13px'}}>{user.name} · {platformRoleLabels[user.role] || user.role}</p>
            </div>
          </div>
          <div style={{display:'flex',gap:'8px',alignItems:'center'}}>
            {user.role !== 'system_owner' && (
              <AccountAccessButton
                API={API}
                user={user}
                C={C}
                btnG={btnG}
                onDeleted={()=>{clearPrivateBrowserStorage();localStorage.removeItem('authToken');localStorage.removeItem('user');setUser(null);}}
              />
            )}
            <button className="system-owner-cabinet__logout" onClick={()=>{clearPrivateBrowserStorage();localStorage.removeItem('authToken');localStorage.removeItem('user');setUser(null);}} style={{...btnG,fontSize:'12px'}}>Выйти</button>
          </div>
        </header>

        <PlatformDay role={user.role} tabs={TABS} tab={tab} select={selectTab}
          totals={companiesReady ? portfolio.totals : null} dashboard={loadFailed ? null : dashboard} />
        <OwnerNavigation tabs={TABS} tab={tab} select={selectTab} />
        {loadFailed && <div role="alert" className="owner-finder">Не все данные загрузились. <button onClick={loadAll}>Повторить загрузку</button></div>}
        {tab === 'dashboard' && <CompanyFinder companies={companies} available={companiesReady} selectedId={selectedId}
          choose={setSelectedId} tariffById={tariffById} jev={jevFeatureData.companies} catalog={tariffs}
          actions={{
            directory: () => { setShowNewCompany(false); setTab('companies'); },
            features: canManagePlatform && (() => setTab('features')),
            addCompany: canManagePlatform && startCompany,
            inviteDirector: canManagePlatform && (c => openClientUsers(c, true)),
            invoice: canManageBilling && openCompanyBillingDocument,
            task: canUseFollowups && (c => openFollowupForm(c, c.plan === 'demo' ? 'demo' : 'payment')),
            people: canViewClientUsers && (c => openClientUsers(c)),
            history: c => {
              const filters = {...emptyAuditFilters, companyId:String(c.id)};
              setAuditFilters(filters);
              setAuditDraftFilters(filters);
              setTab('audit');
            },
          }} />}
        {selectedId && ['companies','features','clientUsers'].includes(tab) && <div className="owner-actions owner-finder">
          <b>{companies.find(c => c.id === selectedId)?.name} · ID {selectedId}</b>
          <button onClick={() => setTab('dashboard')}>К сводке клиента</button>
          <button onClick={() => {
            setSelectedId(null);
            if (tab === 'clientUsers') openClientUsers(null);
            if (tab === 'companies') setShowNewCompany(false);
          }}>Показать все компании</button>
        </div>}

        {/* Дашборд */}
        {tab==='pdIncident' && user.role === 'system_owner' && (
          <PdIncidentPanel
            API={API}
            C={C}
            card={card}
            inp={inp}
            btnO={btnO}
            btnG={btnG}
            btnR={btnR}
            companies={companies}
            sendJson={sendJson}
            fetchJson={fetchJson}
          />
        )}
        {tab === 'referrals' && canManagePlatform && <ReferralPartnersPanel sendJson={sendJson} />}
        {tab === 'marketing' && canEditMarketing && (
          <MarketingEditor pilot={dashboard?.marketingPilot===true && user.role==='system_owner'} dirtyRef={marketingDirty} key={[user.id, user.companyId, user.role].join('-')} sendJson={sendJson} />
        )}
        {tab==='features' && canManagePlatform && (
          <CompanyFeaturesPanel
            API={API}
            C={C}
            data={jevFeatureData}
            selectedId={selectedId}
            sendJson={sendJson}
            onReload={loadAll}
          />
        )}
        {tab==='ai' && (
          <AiCompaniesPanel companies={companies} tariffs={tariffOptions} C={C} card={card} />
        )}
        {tab==='usage' && (
          <UsagePanel
            fetchJson={fetchJson}
            sendJson={sendJson}
            C={C}
            card={card}
            btnG={btnG}
            btnO={btnO}
            btnR={btnR}
            badge={badge}
            canManage={canManagePlatform}
            currentUser={user}
            onOpenInDirectory={canViewClientUsers ? (companyId) => {
              openClientUsers(companies.find(c => String(c.id) === String(companyId)) || {id:companyId});
            } : undefined}
          />
        )}
        {tab==='dashboard' && dashboard && (<div>
          {companiesReady
            ? <p className="owner-note">Сводка клиентов совпадает со списком компаний: {portfolio.totals.companies} клиентских компаний, {commercialActive} активных, подключений поиска заказов {connectionsLabel}. Системная и учебные компании в эти итоги не входят. Черновики подключения и приглашения открываются только для выбранного клиента.</p>
            : <p className="owner-note" role="status">Сводка по списку компаний пока недоступна: реестр компаний не загрузился.</p>}
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:'12px',marginBottom:'18px'}}>
	            <div style={{...card,padding:'16px'}}><p style={{color:C.textSec,fontSize:'12px',margin:'0 0 6px'}}>🧭 Клиентские аккаунты</p><b style={{color:C.success,fontSize:'24px'}}>{registryCount(portfolio.totals.clients)}</b></div>
	            <div style={{...card,padding:'16px'}}><p style={{color:C.textSec,fontSize:'12px',margin:'0 0 6px'}}>🚦 Лимиты</p><b style={{color:companiesReady && limitWarningAccounts.length?C.warning:C.success,fontSize:'24px'}}>{registryCount(limitWarningAccounts.length)}</b></div>
	            <div style={{...card,padding:'16px'}}><p style={{color:C.textSec,fontSize:'12px',margin:'0 0 6px'}}>🏢 Активные компании</p><b style={{color:C.success,fontSize:'24px'}}>{companiesReady ? commercialActive : dashboard.activeCompanies}</b></div>
            <div style={{...card,padding:'16px'}}><p style={{color:C.textSec,fontSize:'12px',margin:'0 0 6px'}}>🏢 Компании клиентов</p><b style={{color:C.success,fontSize:'24px'}}>{registryCount(portfolio.totals.companies)}</b></div>
            <div style={{...card,padding:'16px'}}><p style={{color:C.textSec,fontSize:'12px',margin:'0 0 6px'}}>🔌 Подключения</p><b style={{color:C.success,fontSize:'24px'}}>{connectionsLabel}</b></div>
            <div style={{...card,padding:'16px'}}><p style={{color:C.textSec,fontSize:'12px',margin:'0 0 6px'}}>🎁 В демо</p><b style={{color:C.info,fontSize:'24px'}}>{dashboard.inDemo}</b></div>
            <div style={{...card,padding:'16px'}}><p style={{color:C.textSec,fontSize:'12px',margin:'0 0 6px'}}>⏳ Демо 3 дня</p><b style={{color:(dashboard.trialExpiring||0)?C.warning:C.success,fontSize:'24px'}}>{dashboard.trialExpiring || 0}</b></div>
            <div style={{...card,padding:'16px'}}><p style={{color:C.textSec,fontSize:'12px',margin:'0 0 6px'}}>🚨 Демо истекло</p><b style={{color:(dashboard.trialExpired||0)?C.danger:C.success,fontSize:'24px'}}>{dashboard.trialExpired || 0}</b></div>
            <div style={{...card,padding:'16px'}}><p style={{color:C.textSec,fontSize:'12px',margin:'0 0 6px'}}>⏸ Заморожены</p><b style={{color:C.textMuted,fontSize:'24px'}}>{dashboard.suspended}</b></div>
            <div style={{...card,padding:'16px'}}><p style={{color:C.textSec,fontSize:'12px',margin:'0 0 6px'}}>⚠️ Просрочка</p><b style={{color:C.danger,fontSize:'24px'}}>{dashboard.overdue}</b></div>
            <div style={{...card,padding:'16px'}}><p style={{color:C.textSec,fontSize:'12px',margin:'0 0 6px'}}>💳 Оплата 7 дней</p><b style={{color:(dashboard.paymentExpiring||0)?C.warning:C.success,fontSize:'24px'}}>{dashboard.paymentExpiring || 0}</b></div>
            <div style={{...card,padding:'16px'}}><p style={{color:C.textSec,fontSize:'12px',margin:'0 0 6px'}}>💳 Оплата истекла</p><b style={{color:(dashboard.paymentExpired||0)?C.danger:C.success,fontSize:'24px'}}>{dashboard.paymentExpired || 0}</b></div>
            <div style={{...card,padding:'16px'}}><p style={{color:C.textSec,fontSize:'12px',margin:'0 0 6px'}}>📞 Задачи</p><b style={{color:followupStats.open?C.warning:C.success,fontSize:'24px'}}>{dashboard.openFollowups ?? followupStats.open}</b></div>
            <div style={{...card,padding:'16px'}}><p style={{color:C.textSec,fontSize:'12px',margin:'0 0 6px'}}>🔥 Проср. задачи</p><b style={{color:(dashboard.overdueFollowups||followupStats.overdue)?C.danger:C.success,fontSize:'24px'}}>{dashboard.overdueFollowups ?? followupStats.overdue}</b></div>
            <div style={{...card,padding:'16px'}}><p style={{color:C.textSec,fontSize:'12px',margin:'0 0 6px'}}>💰 Выручка платформы за месяц</p><b style={{color:C.success,fontSize:'20px'}}>{formatRub(dashboard.monthRevenue)}</b><small>Оплаты подписки, не деньги клиента</small></div>
            <div style={{...card,padding:'16px'}}><p style={{color:C.textSec,fontSize:'12px',margin:'0 0 6px'}}>💰 Выручка платформы за год</p><b style={{color:C.success,fontSize:'20px'}}>{formatRub(dashboard.yearRevenue)}</b><small>Оплаты подписки, не деньги клиента</small></div>
            <div style={{...card,padding:'16px'}}><p style={{color:C.textSec,fontSize:'12px',margin:'0 0 6px'}}>🎁 Новых заявок</p><b style={{color:C.warning,fontSize:'24px'}}>{dashboard.newDemoRequests}</b></div>
          </div>
          <div style={{...card,padding:'16px',marginBottom:'18px'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'10px',flexWrap:'wrap',marginBottom:'10px'}}>
              <div>
                <b style={{color:C.text,fontSize:'14px',display:'block'}}>🚦 Демо и оплата требуют внимания ({accessWatchlist.length})</b>
                <p style={{color:C.textSec,fontSize:'12px',margin:'4px 0 0'}}>Система показывает риск заранее. Если компанию перевести в просмотр, вход отключится в плановую дату, пока оплату не зачислят.</p>
              </div>
              <button onClick={()=>setTab('companies')} style={{...btnG,padding:'7px 12px',fontSize:'12px'}}>Открыть компании</button>
              {canUseFollowups && <button onClick={()=>setTab('followups')} style={{...btnO,padding:'7px 12px',fontSize:'12px'}}>Открыть задачи</button>}
            </div>
            {accessWatchlist.length===0 && <div style={{padding:'18px',textAlign:'center',color:C.textMuted,fontSize:'12px'}}>По демо и оплатам критичных действий нет</div>}
            {(watchAll ? accessWatchlist : accessWatchlist.slice(0,8)).map(company=>{
              const state = company.billing_state || {};
              const colors = billingColorSet(state.level);
              const isDemoCompany = company.plan === 'demo';
              const isSuspended = Boolean(company.suspended_at || state.status === 'soft_frozen');
              return (
                <div key={company.id} style={{padding:'10px 0',borderTop:'1px solid '+C.border,display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,270px),1fr))',gap:'10px',alignItems:'center'}}>
                  <div style={{minWidth:0}}>
                    <b style={{color:C.text,fontSize:'13px',display:'block',overflowWrap:'anywhere'}}>{company.name}</b>
                    <p style={{color:C.textSec,fontSize:'11px',margin:'3px 0 0',overflowWrap:'anywhere'}}>{company.platform_account_name || 'аккаунт не связан'} · {state.reason || 'проверьте доступ'}</p>
                  </div>
                  <div style={{display:'flex',gap:'6px',alignItems:'center',justifyContent:'flex-end',flexWrap:'wrap'}}>
                    <span style={badge(colors.color,colors.bg,colors.border)}>{state.label || 'проверить'}</span>
                    {canManagePlatform && isDemoCompany && <button onClick={()=>openPricing(company)} style={{...btnG,padding:'5px 10px',fontSize:'11px'}}>Продлить</button>}
                    {canManagePlatform && !isDemoCompany && state.status !== 'payment_overdue' && <button onClick={()=>markCompanyOverdue(company)} style={{...btnG,padding:'5px 10px',fontSize:'11px'}}>Просрочка</button>}
                    {canManageBilling && <button onClick={()=>openCompanyBillingDocument(company)} style={{...btnG,padding:'5px 10px',fontSize:'11px'}}>Счет</button>}
                    {canManageBilling && <button onClick={()=>openCompanyPayment(company)} style={{...btnO,padding:'5px 10px',fontSize:'11px'}}>Оплата</button>}
                    {canUseFollowups && <button onClick={()=>openFollowupForm(company,isDemoCompany?'demo':'payment')} style={{...btnG,padding:'5px 10px',fontSize:'11px'}}>Задача</button>}
                    {canManagePlatform && !isSuspended && <button onClick={()=>softSuspendCompany(company)} style={{...btnR,padding:'5px 10px',fontSize:'11px'}}>Мягко заморозить</button>}
                    {canManagePlatform && isSuspended && <button onClick={()=>resumeCompany(company)} style={{...btnGr,padding:'5px 10px',fontSize:'11px'}}>Разморозить</button>}
                  </div>
                </div>
              );
            })}
            {accessWatchlist.length > 8 && <button style={btnG} onClick={() => setWatchAll(!watchAll)}>
              {watchAll ? 'Свернуть список' : 'Показать все · ' + accessWatchlist.length}
            </button>}
          </div>
        </div>)}

        {/* Компании */}
        {tab==='companies' && (<div>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'14px'}}>
	            <b style={{color:C.text,fontSize:'15px'}}>Клиентские аккаунты ({groupsWithLimitStatus.length}) / компании ({companies.length})</b>
	            {canManagePlatform && <button onClick={()=>startCompany(null)} style={btnO}>+ Подключить аккаунт/компанию</button>}
	          </div>
	          {canManagePlatform && showNewCompany && (<div style={{...card,padding:'16px',marginBottom:'14px'}}>
	            <b style={{color:C.text,fontSize:'14px',display:'block',marginBottom:'10px'}}>Подключить аккаунт или компанию</b>
            {companyOnboarding && (<div role='status' style={{padding:'12px',backgroundColor:C.successLight,border:'1.5px solid '+C.successBorder,borderRadius:'8px',marginBottom:'12px'}}>
              <b style={{color:C.success,fontSize:'13px',display:'block',marginBottom:'6px'}}>✅ Компания «{companyOnboarding.companyName}» создана</b>
              <p style={{margin:'0 0 5px',fontSize:'12px',color:C.text}}>
                Приглашение для роли «{companyOnboarding.roleLabel}» готово
                {companyOnboarding.recipientName ? ': '+companyOnboarding.recipientName : ''}
                {companyOnboarding.recipientEmail ? ' · '+companyOnboarding.recipientEmail : ''}.
              </p>
              <p style={{margin:'0 0 8px',fontSize:'11px',color:C.textSec}}>
                Директор появится в пользователях после регистрации по ссылке
                {companyOnboarding.expiresAt ? ' · ссылка действует до '+companyOnboarding.expiresAt.replace('T',' ') : ''}.
              </p>
              <div style={{padding:'10px',backgroundColor:C.bgWhite,border:'1.5px solid '+C.border,borderRadius:'6px',fontSize:'12px',color:C.text,wordBreak:'break-all',userSelect:'all',marginBottom:'8px'}}>{companyOnboarding.inviteLink}</div>
              <div style={{alignItems:'center',display:'flex',gap:'8px',flexWrap:'wrap'}}>
                <button onClick={()=>navigator.clipboard.writeText(companyOnboarding.inviteLink).then(()=>alert('Ссылка скопирована'))} style={{...btnO,padding:'5px 12px',fontSize:'12px'}}>📋 Скопировать ссылку директору</button>
                <button onClick={openCreatedCompanyUsers} style={{...btnG,padding:'5px 12px',fontSize:'12px'}}>👥 Проверить регистрацию</button>
	              <button onClick={()=>{setShowNewCompany(false);setCompanyOnboarding(null);setNewCompany(emptyCompanyForm);setClientCardRecognition(null);setCompanyPreview(null);}} style={{...btnG,padding:'5px 12px',fontSize:'12px'}}>Закрыть</button>
              </div>
	            </div>)}
	            {!companyOnboarding && (<>
              <div style={{padding:'12px',backgroundColor:C.infoLight,border:'1.5px solid '+C.infoBorder,borderRadius:'10px',marginBottom:'12px'}}>
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px',flexWrap:'wrap'}}>
                  <div>
                    <b style={{color:C.info,fontSize:'13px',display:'block'}}>⚡ Быстрая загрузка карты клиента</b>
                    <p style={{color:C.textSec,fontSize:'11px',margin:'3px 0 0'}}>Фото, PDF, Word, Excel, TXT/CSV/RTF или другой файл с реквизитами. Заполним пустые поля, а введённые данные сохраним. Компания создаётся только после сохранения.</p>
                  </div>
                  <label style={{...btnO,cursor:clientCardScanning?'default':'pointer',opacity:clientCardScanning?0.65:1}}>
                    {clientCardScanning?'⏳ Распознаю...':'📷 Загрузить карту'}
                    <input type='file' accept='*/*' disabled={clientCardScanning} style={{display:'none'}} onChange={recognizeClientCard}/>
                  </label>
                </div>
                {clientCardRecognition && (
                  <div style={{marginTop:'10px',padding:'10px',backgroundColor:C.card,border:'1px solid '+C.border,borderRadius:'8px'}}>
                    <div style={{display:'flex',justifyContent:'space-between',gap:'8px',alignItems:'center',flexWrap:'wrap',marginBottom:'8px'}}>
                      <b style={{color:C.text,fontSize:'12px'}}>{clientCardRecognition.source === 'empty' ? 'Не удалось распознать реквизиты' : `Распознано: ${describeClientCardSource(clientCardRecognition)}`}</b>
                      <span style={clientCardConfidence.level === 'success'
                        ? badge(C.success, C.successLight, C.successBorder)
                        : badge(C.warning, C.warningLight, C.warningBorder)}>
                        {clientCardConfidence.label}
                      </span>
                    </div>
                    <div style={{display:'flex',gap:'6px',flexWrap:'wrap'}}>
                      {Object.entries({
                        companyName:'Компания',
                        inn:'ИНН',
                        kpp:'КПП',
                        contactName:'Контакт',
                        contactPhone:'Телефон',
                        contactEmail:'Email',
                        legalAddress:'Адрес',
                        ogrn:'ОГРН',
                        directorName:'Руководитель',
                        bik:'БИК',
                        website:'Сайт',
                      }).filter(([key])=>clientCardRecognition.fields?.[key]).map(([key,label])=>(
                        <span key={key} style={badge(C.textSec,C.bg,C.border)}>{label}: {String(clientCardRecognition.fields[key]).slice(0,60)}</span>
                      ))}
                    </div>
                    {(clientCardRecognition.warnings || []).length > 0 && (
                      <p style={{color:C.warning,fontSize:'11px',margin:'8px 0 0'}}>⚠️ {clientCardRecognition.warnings.join(' · ')}</p>
                    )}
                    <SubmitButton type='button' onClick={()=>applyClientCardFields(clientCardRecognition.fields || {})} style={{...btnG,padding:'5px 10px',fontSize:'11px',marginTop:'8px'}}>Заполнить пустые поля</SubmitButton>
                  </div>
                )}
              </div>
	              <div className="grid-2-mobile-1" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px'}}>
	                <select aria-label="Аккаунт новой компании" value={newCompany.platformAccountId} onChange={e=>setNewCompany({...newCompany,platformAccountId:e.target.value,platformAccountName:e.target.value?'':newCompany.platformAccountName})} style={{...inp,marginBottom:0,gridColumn:'span 2'}}>
	                  <option value=''>Новый клиентский аккаунт</option>
	                  {groupsWithLimitStatus.map(g=><option key={g.id} value={g.id}>Добавить компанию в: {g.name}</option>)}
	                </select>
	                {!newCompany.platformAccountId && <input placeholder='Клиентский аккаунт / группа (например: Земля Групп)' value={newCompany.platformAccountName} onChange={e=>setNewCompany({...newCompany,platformAccountName:e.target.value})} style={{...inp,marginBottom:0,gridColumn:'span 2'}}/>}
	                <input placeholder='Компания / юрлицо * (например: ООО Земля 1)' value={newCompany.name} onChange={e=>setNewCompany({...newCompany,name:e.target.value})} style={{...inp,marginBottom:0,gridColumn:'span 2'}}/>
                <input placeholder='ИНН' value={newCompany.inn} onChange={e=>setNewCompany({...newCompany,inn:e.target.value})} style={{...inp,marginBottom:0}}/>
                <input placeholder='КПП' value={newCompany.kpp} onChange={e=>setNewCompany({...newCompany,kpp:e.target.value})} style={{...inp,marginBottom:0}}/>
                <div style={{gridColumn:'span 2',color:C.textSec,fontSize:'11px',fontWeight:700,marginTop:'4px'}}>Реквизиты компании — автоматически появятся в настройках и документах</div>
                <input placeholder='ОГРН / ОГРНИП' value={newCompany.ogrn} onChange={e=>setNewCompany({...newCompany,ogrn:e.target.value})} style={{...inp,marginBottom:0}}/>
                <input placeholder='Краткое название' value={newCompany.shortName} onChange={e=>setNewCompany({...newCompany,shortName:e.target.value})} style={{...inp,marginBottom:0}}/>
                <input placeholder='Юридический адрес' value={newCompany.legalAddress} onChange={e=>setNewCompany({...newCompany,legalAddress:e.target.value})} style={{...inp,marginBottom:0,gridColumn:'span 2'}}/>
                <input placeholder='Фактический адрес' value={newCompany.actualAddress} onChange={e=>setNewCompany({...newCompany,actualAddress:e.target.value})} style={{...inp,marginBottom:0,gridColumn:'span 2'}}/>
                <input placeholder='Руководитель' value={newCompany.directorName} onChange={e=>setNewCompany({...newCompany,directorName:e.target.value})} style={{...inp,marginBottom:0}}/>
                <input placeholder='Должность руководителя' value={newCompany.directorPosition} onChange={e=>setNewCompany({...newCompany,directorPosition:e.target.value})} style={{...inp,marginBottom:0}}/>
                <input placeholder='Основание полномочий' value={newCompany.basis} onChange={e=>setNewCompany({...newCompany,basis:e.target.value})} style={{...inp,marginBottom:0,gridColumn:'span 2'}}/>
                <input placeholder='Банк' value={newCompany.bankName} onChange={e=>setNewCompany({...newCompany,bankName:e.target.value})} style={{...inp,marginBottom:0,gridColumn:'span 2'}}/>
                <input placeholder='БИК' value={newCompany.bik} onChange={e=>setNewCompany({...newCompany,bik:e.target.value})} style={{...inp,marginBottom:0}}/>
                <input placeholder='Расчётный счёт' value={newCompany.rs} onChange={e=>setNewCompany({...newCompany,rs:e.target.value})} style={{...inp,marginBottom:0}}/>
                <input placeholder='Корреспондентский счёт' value={newCompany.ks} onChange={e=>setNewCompany({...newCompany,ks:e.target.value})} style={{...inp,marginBottom:0,gridColumn:'span 2'}}/>
                <div style={{gridColumn:'span 2',color:C.textSec,fontSize:'11px',fontWeight:700,marginTop:'4px'}}>Контакт директора для приглашения в систему</div>
                <input placeholder='Контактное лицо' value={newCompany.contactName} onChange={e=>setNewCompany({...newCompany,contactName:e.target.value})} style={{...inp,marginBottom:0}}/>
                <input placeholder='Телефон' value={newCompany.contactPhone} onChange={e=>setNewCompany({...newCompany,contactPhone:e.target.value})} style={{...inp,marginBottom:0}}/>
                <input placeholder='Email' value={newCompany.contactEmail} onChange={e=>setNewCompany({...newCompany,contactEmail:e.target.value})} style={{...inp,marginBottom:0,gridColumn:'span 2'}}/>
	                <select value={newCompany.plan} onChange={e=>applyTariffToForm(e.target.value)} style={{...inp,marginBottom:0}}>
	                  {tariffOptions.filter(t=>!t.retired).map(t=><option key={t.id} value={t.id}>{t.name}{t.monthlyFee ? ' · '+formatRub(Number(t.monthlyFee)) + '/мес' : ' · демо'}</option>)}
	                </select>
	                {newCompany.plan==='demo' ? (
	                  <input type='number' placeholder='Дней триала' value={newCompany.trialDays} onChange={e=>setNewCompany({...newCompany,trialDays:e.target.value})} style={{...inp,marginBottom:0}}/>
	                ) : (
	                  <input type='number' placeholder='₽ в месяц' value={newCompany.monthlyFee} onChange={e=>setNewCompany({...newCompany,monthlyFee:e.target.value})} style={{...inp,marginBottom:0}}/>
	                )}
	                <input type='number' placeholder='Лимит объектов' value={newCompany.maxProjects} onChange={e=>setNewCompany({...newCompany,maxProjects:e.target.value})} style={{...inp,marginBottom:0}}/>
	                <input type='number' placeholder='Лимит пользователей' value={newCompany.maxUsers} onChange={e=>setNewCompany({...newCompany,maxUsers:e.target.value})} style={{...inp,marginBottom:0}}/>
	              </div>
              <textarea placeholder='Заметки (опц.)' value={newCompany.notes} onChange={e=>setNewCompany({...newCompany,notes:e.target.value})} style={{...inp,height:'50px',marginTop:'8px'}}/>
              <div style={{display:'flex',gap:'8px',alignItems:'center',flexWrap:'wrap',margin:'8px 0'}}>
                <button type='button' onClick={()=>runCompanyPreview(newCompany)} disabled={companyPreviewLoading} style={{...btnG,padding:'7px 12px',fontSize:'12px',opacity:companyPreviewLoading?0.65:1}}>
                  {companyPreviewLoading?'⏳ Проверяю...':'🔎 Проверить ИНН и лимиты'}
                </button>
                <span style={{color:C.textMuted,fontSize:'11px'}}>Проверка не создает компанию и не выдает доступ.</span>
              </div>
              {companyPreview && (
                <div style={{padding:'10px',border:'1.5px solid '+(companyPreview.canCreate?C.successBorder:C.dangerBorder),backgroundColor:companyPreview.canCreate?C.successLight:C.dangerLight,borderRadius:'8px',marginBottom:'8px'}}>
                  <b style={{color:companyPreview.canCreate?C.success:C.danger,fontSize:'12px',display:'block',marginBottom:'6px'}}>
                    {companyPreview.canCreate?'Проверка пройдена':'Нужно разобрать перед созданием'}
                  </b>
                  {companyPreview.account && <p style={{color:C.textSec,fontSize:'11px',margin:'0 0 5px'}}>Аккаунт: {companyPreview.account.name} · тариф {companyPreview.tariff?.name || companyPreview.plan}</p>}
                  {!companyPreview.account && <p style={{color:C.textSec,fontSize:'11px',margin:'0 0 5px'}}>Будет создан новый клиентский аккаунт · тариф {companyPreview.tariff?.name || companyPreview.plan}</p>}
                  {(companyPreview.blockingReasons || []).map(reason=><p key={reason} style={{color:C.danger,fontSize:'11px',fontWeight:800,margin:'3px 0'}}>⛔ {reason}</p>)}
                  {(companyPreview.limitWarnings || []).map(w=>(
                    <p key={w.key} style={{color:w.level==='danger'?C.danger:C.warning,fontSize:'11px',fontWeight:700,margin:'3px 0'}}>⚠️ {w.text}</p>
                  ))}
                  {(companyPreview.duplicates || []).length > 0 && (
                    <div style={{display:'grid',gap:'5px',marginTop:'7px'}}>
                      {companyPreview.duplicates.map(duplicate=>(
                        <div key={duplicate.id} style={{padding:'7px',border:'1px solid '+C.border,borderRadius:'7px',backgroundColor:C.card}}>
                          <b style={{color:C.text,fontSize:'11px',display:'block'}}>{duplicate.name}</b>
                          <span style={{color:C.textMuted,fontSize:'10px'}}>ИНН {duplicate.inn || '—'}{duplicate.kpp?' · КПП '+duplicate.kpp:''} · {duplicate.platform_account_name || 'без аккаунта'} · {duplicate.active?'активна':'неактивна'}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px',marginTop:'10px'}}>
                <button onClick={async()=>{
                  if (!newCompany.name) { alert('Укажите название'); return; }
                  const preview = await runCompanyPreview(newCompany, true);
                  if (!preview) return;
                  if (!preview.canCreate) {
                    const reasons = (preview.blockingReasons || []).join('\n');
                    alert('Компания не создана. Сначала разберите предупреждения:\n' + reasons);
                    return;
                  }
                  const r = await sendJson('/system/companies',{method:'POST',body:JSON.stringify(newCompany)});
                  const data = await r.json().catch(()=>({}));
                  if (data.id) {
                    setCompanyOnboarding(buildCompanyOnboardingResult(data, newCompany, window.location.origin));
                    await loadAll();
                  }
                  else { alert(companyCreateErrorText(data)); }
                }} style={btnO}>✓ Создать компанию и приглашение директору</button>
	                <button onClick={()=>{setShowNewCompany(false);setClientCardRecognition(null);setCompanyPreview(null);}} style={btnG}>Отмена</button>
	              </div>
	            </>)}
	          </div>)}
	          {companies.length===0 && <div style={{...card,padding:'30px',textAlign:'center',color:C.textMuted}}>Пока подключена только ваша компания. Нажмите «+ Подключить аккаунт/компанию» чтобы добавить клиента.</div>}
	          {groupsWithLimitStatus.filter(group => !selectedId || group.companies.some(c => c.id === selectedId)).map(group=>(
	            <div key={group.id} style={{...card,padding:'14px',marginBottom:'12px'}}>
	              <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'10px',flexWrap:'wrap',marginBottom:'10px'}}>
	                <div>
	                  <b style={{color:C.text,fontSize:'14px'}}>🧭 {group.name}</b>
	                  <p style={{color:C.textMuted,margin:'4px 0 0',fontSize:'11px'}}>Компаний: {group.companies.length} · активных пользователей: {group.users}{group.usersTotal!==group.users?' / всего '+group.usersTotal:''} · объектов: {group.projects} · оплачено {formatRub(group.paid)}</p>
	                </div>
		                <span style={badge(C.info,C.infoLight,C.infoBorder)}>{tariffById[group.plan]?.name || group.plan || 'тариф не задан'}</span>
	              </div>
	              {group.usersByRole.length > 0 && (
	                <div style={{display:'flex',gap:'6px',flexWrap:'wrap',alignItems:'center',margin:'0 0 10px'}}>
	                  <span style={{color:C.textMuted,fontSize:'11px'}}>Роли в лимите пользователей:</span>
	                  {group.usersByRole.slice(0,8).map(roleInfo=>(
	                    <span key={roleInfo.role} style={badge(C.textSec,C.bg,C.border)}>
	                      {roleInfo.role}: {roleInfo.active}{roleInfo.total!==roleInfo.active?' / '+roleInfo.total:''}
	                    </span>
	                  ))}
	                  {group.usersByRole.length>8 && <span style={{color:C.textMuted,fontSize:'11px'}}>+{group.usersByRole.length-8} ролей</span>}
	                </div>
	              )}
	              {group.limitWarnings.length > 0 && (
	                <div style={{display:'grid',gap:'6px',margin:'0 0 10px'}}>
	                  {group.limitWarnings.map(w=>{
	                    const isDanger = w.level === 'danger';
	                    return (
	                      <div key={w.key} style={{padding:'8px 10px',border:'1.5px solid '+(isDanger?C.dangerBorder:C.warningBorder),backgroundColor:isDanger?C.dangerLight:C.warningLight,borderRadius:'8px',color:isDanger?C.danger:C.warning,fontSize:'12px',fontWeight:700}}>
	                        {isDanger?'🚨':'⚠️'} {w.text}. Клиент не блокируется автоматически.
	                      </div>
	                    );
	                  })}
	                </div>
	              )}
	              {group.companies.filter(c => !selectedId || c.id === selectedId).map(c=>{
	                const isDemo = c.plan==='demo';
	                const isSampleDemo = Boolean(c.is_demo);
                const paymentLabel = (isDemo || isSampleDemo) && Number(c.monthly_fee ?? c.monthlyFee ?? 0) === 0 && paymentAccessOf(c).status === 'active'
                  ? 'Демо · 0 ₽' : paymentAccessOf(c).label || 'Оплачено';
	                const billingState = c.billing_state || {};
	                const isSuspended = Boolean(c.suspended_at || billingState.status === 'soft_frozen');
	                const billingColors = billingColorSet(billingState.level || (isDemo ? 'info' : 'success'));
	                const activeUsers = Number(c.users_active_count ?? c.users_count ?? 0);
	                const totalUsers = Number(c.users_count ?? activeUsers);
	                const roleSummary = (c.users_by_role || []).filter(roleInfo=>Number(roleInfo.active || roleInfo.total || 0)>0);
	                return (<div key={c.id} style={{padding:'12px 0',borderTop:'1px solid '+C.border}}>
	                  <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'10px',flexWrap:'wrap'}}>
	                    <div style={{flex:1,minWidth:'250px'}}>
	                      <b style={{color:C.text,fontSize:'14px'}}>{c.name}</b> <span style={{color:C.textSec}}>№{c.id}</span>{c.id===1 && <span style={{marginLeft:'8px',fontSize:'10px',color:C.textMuted}}>(основная)</span>}{isSampleDemo && <span style={{marginLeft:'8px',fontSize:'10px',color:C.info}}>демо</span>}
	                      <p style={{color:C.textSec,margin:'3px 0',fontSize:'12px'}}>
	                        {c.inn?'ИНН '+c.inn+' · ':''}{c.contact_name||'—'}{c.contact_phone?' · '+c.contact_phone:''}{c.contact_email?' · '+c.contact_email:''}
	                      </p>
	                      <p style={{color:C.textMuted,margin:0,fontSize:'11px'}}>
	                        👥 {activeUsers} активн.{totalUsers!==activeUsers?' / '+totalUsers+' всего':''} · 🏗 {c.projects_count} объектов · 💰 заплачено {formatRub(c.total_paid)}
	                        {c.trial_until && ' · 🎁 триал до '+c.trial_until}
	                        {c.plan_expires_at && ' · 💼 оплачено до '+c.plan_expires_at}
	                        {' · Оплата: '+paymentLabel}
	                        {paymentAccessOf(c).suspendOn ? ' · Плановая блокировка '+formatPaymentLockDate(paymentAccessOf(c).suspendOn) : ''}
	                        {(c.max_projects || c.max_users) && ' · лимит '+(c.max_projects || '∞')+' объектов / '+(c.max_users || '∞')+' пользователей'}
	                      </p>
	                      {roleSummary.length > 0 && (
	                        <p style={{color:C.textMuted,margin:'5px 0 0',fontSize:'10px'}}>
	                          Роли: {roleSummary.slice(0,6).map(roleInfo=>`${roleInfo.role}: ${roleInfo.active}${roleInfo.total!==roleInfo.active?' / '+roleInfo.total:''}`).join(' · ')}{roleSummary.length>6?' · +'+(roleSummary.length-6):''}
	                        </p>
	                      )}
	                    </div>
	                    <div style={{display:'flex',gap:'4px',flexWrap:'wrap',alignItems:'flex-start'}}>
	                      <span style={badge(billingColors.color,billingColors.bg,billingColors.border)}>{billingState.label || (isSuspended?'⏸ Заморожена':isDemo?'🎁 Демо':(tariffById[c.plan]?.name || c.plan))}</span>
	                      <span style={badge(C.textSec,C.bg,C.border)}>{tariffById[c.plan]?.name || c.plan || 'тариф'}</span>
	                      {c.monthly_fee>0 && <span style={badge(C.text,C.bg,C.border)}>{formatRub(Number(c.monthly_fee)) + '/мес'}</span>}
	                    </div>
	                  </div>
	                  {billingState.reason && <p style={{color:billingColors.color,fontSize:'11px',margin:'6px 0 0',fontWeight:billingNeedsAction(billingState)?700:400}}>🚦 {billingState.reason}</p>}
                    {canManagePlatform && (
                      <div style={{marginTop:'8px'}}>
                        <CompanyExportButton API={API} companyId={c.id} companyName={c.name} btnG={btnG} />
                      </div>
                    )}
                    {canManagePlatform && process.env.REACT_APP_PARTICIPANT_SUPPORT_ENABLED==='1' && <button type="button" aria-expanded={participantsCompanyId===c.id} onClick={()=>setParticipantsCompanyId(participantsCompanyId===c.id?null:c.id)} style={{...btnG,minHeight:44,marginTop:8}}>Участники и доступ</button>}
                    {participantsCompanyId===c.id && canManagePlatform && <OrganizationParticipants key={c.id} company={c} API={API} C={C} inp={inp} btnO={btnO} btnG={btnG}/>}
	                  {canManagePlatform && c.id!==1 && !isSampleDemo && (
	                    <div style={{alignItems:'center',display:'flex',gap:'8px',marginTop:'8px',flexWrap:'wrap'}}>
	                      <button onClick={()=>openPricing(c)} style={{...btnG,padding:'4px 10px',fontSize:'11px'}}>{isDemo ? 'Продлить демо' : 'Настроить тариф'}</button>
	                      {!isDemo && !isSuspended && <button onClick={()=>markCompanyOverdue(c)} style={{...btnG,padding:'4px 10px',fontSize:'11px'}}>⚠️ Просрочка</button>}
	                      {!isSuspended && <button onClick={()=>softSuspendCompany(c)} style={{...btnR,padding:'4px 10px',fontSize:'11px'}}>⏸ Мягко заморозить</button>}
	                      {isSuspended && <button onClick={()=>resumeCompany(c)} style={{...btnGr,padding:'4px 10px',fontSize:'11px'}}>▶ Разморозить</button>}
                      {canManageBilling && <button onClick={()=>openCompanyPayment(c)} style={{...btnO,padding:'4px 10px',fontSize:'11px'}}>💰 Зачислить оплату</button>}
                      {canManageBilling && <button onClick={()=>openCompanyBillingDocument(c)} style={{...btnG,padding:'4px 10px',fontSize:'11px'}}>📄 Счет/акт</button>}
	                      <button
	                        aria-expanded={contractCompanyId === c.id}
	                        onClick={()=>setContractCompanyId(contractCompanyId === c.id ? null : c.id)}
	                        style={{...btnG,padding:'4px 10px',fontSize:'11px'}}
	                      >📃 Договор</button>
	                    </div>
	                  )}
	                  {canManageBilling && c.id!==1 && !isSampleDemo && (
	                    <div style={{display:'flex',gap:'6px',marginTop:'8px',flexWrap:'wrap',alignItems:'center'}}>
	                      <span style={{color:C.textSec,fontSize:'11px'}}>Оплата: {paymentLabel}</span>
	                      {paymentAccessOf(c).suspendOn && <span style={{color:C.danger,fontSize:'11px'}}>Плановая блокировка {formatPaymentLockDate(paymentAccessOf(c).suspendOn)}</span>}
	                      <label style={{color:C.textSec,fontSize:'11px',display:'flex',gap:'4px',alignItems:'center'}}>
	                        Дней до отключения
	                        <input
	                          aria-label={'Дней до отключения '+c.name}
	                          type="number"
	                          min="1"
	                          max="365"
	                          value={graceValue(c)}
	                          onChange={(event)=>setGraceDrafts({...graceDrafts, [c.id]: event.target.value})}
	                          style={{...inp,marginBottom:0,width:'72px',padding:'4px 6px'}}
	                        />
	                      </label>
	                      <button type="button" onClick={()=>changePaymentAccess(c,'set_grace_days',{graceDays:Number(graceValue(c))})} style={{...btnG,padding:'4px 10px',fontSize:'11px'}}>Сохранить срок</button>
	                      {paymentAccessOf(c).status !== 'read_only' && <button type="button" onClick={()=>changePaymentAccess(c,'read_only',{graceDays:Number(graceValue(c))})} style={{...btnG,padding:'4px 10px',fontSize:'11px'}}>Перевести в просмотр</button>}
	                      {paymentAccessOf(c).status !== 'suspended' && <button type="button" onClick={()=>changePaymentAccess(c,'suspend')} style={{...btnR,padding:'4px 10px',fontSize:'11px'}}>Отключить сейчас</button>}
	                      {paymentAccessOf(c).status !== 'active' && <button type="button" onClick={()=>changePaymentAccess(c,'restore')} style={{...btnGr,padding:'4px 10px',fontSize:'11px'}}>Вернуть доступ</button>}
	                    </div>
	                  )}
	                  {contractCompanyId === c.id && (
	                    <ClientContractsPanel
	                      company={c}
	                      API={API}
	                      canManage={canManagePlatform}
	                      C={C}
	                      btnO={btnO}
	                      btnG={btnG}
	                      badge={badge}
	                    />
	                  )}
	                  {c.suspended_reason && <p style={{color:C.danger,fontSize:'11px',margin:'6px 0 0',fontStyle:'italic'}}>⚠️ {c.suspended_reason}</p>}
	                </div>);
	              })}
	            </div>
	          ))}
	        </div>)}

        {/* Пользователи клиентов */}
        {tab==='clientUsers' && canViewClientUsers && (<div>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'12px',flexWrap:'wrap',marginBottom:'14px'}}>
            <div>
              <b style={{color:C.text,fontSize:'15px',display:'block'}}>Пользователи клиентских групп ({clientUsers.length})</b>
              <p style={{color:C.textSec,fontSize:'12px',margin:'4px 0 0'}}>Тестового пользователя можно удалить. Пустая учётная запись исчезнет. Если по человеку уже есть заявки или документы, он скроется из списков, почта освободится, а записи останутся с его именем. Пароль при этом не задаётся и не показывается.</p>
            </div>
            <div style={{display:'flex',gap:'6px',flexWrap:'wrap',justifyContent:'flex-end'}}>
              <span style={badge(C.success,C.successLight,C.successBorder)}>активных {clientUserStats.active}</span>
              <span style={badge(C.textSec,C.bg,C.border)}>отключено {clientUserStats.inactive}</span>
              {clientUserRoleStats.slice(0,5).map(roleInfo=>(
                <span key={roleInfo.role} style={badge(C.textSec,C.bg,C.border)}>
                  {clientUserInviteRoleLabels[roleInfo.role] || roleInfo.role}: {roleInfo.active}{roleInfo.total!==roleInfo.active?' / '+roleInfo.total:''}
                </span>
              ))}
              {canManagePlatform && <button onClick={()=>setShowClientInvite(!showClientInvite)} style={{...btnO,padding:'7px 12px',fontSize:'12px'}}>+ Пригласить</button>}
            </div>
          </div>
          {showClientInvite && canManagePlatform && (<div style={{...card,padding:'14px',marginBottom:'12px'}}>
            <b style={{color:C.text,fontSize:'13px',display:'block',marginBottom:'10px'}}>Пригласить пользователя клиента</b>
            {lastClientInvite && (<div style={{padding:'10px',backgroundColor:C.successLight,border:'1.5px solid '+C.successBorder,borderRadius:'8px',marginBottom:'10px'}}>
              <b style={{color:C.success,fontSize:'12px',display:'block',marginBottom:'6px'}}>Ссылка приглашения</b>
              <div style={{padding:'9px',backgroundColor:C.bgWhite,border:'1px solid '+C.border,borderRadius:'6px',fontSize:'12px',color:C.text,wordBreak:'break-all',userSelect:'all'}}>{lastClientInvite.link}</div>
              <p style={{color:C.textSec,fontSize:'11px',margin:'6px 0 0'}}>{lastClientInvite.platformAccountName || 'аккаунт'}{lastClientInvite.companyName?' · '+lastClientInvite.companyName:''} · {lastClientInvite.roleLabel || clientUserInviteRoleLabels[lastClientInvite.role] || lastClientInvite.role}</p>
              <button onClick={()=>navigator.clipboard.writeText(lastClientInvite.link).then(()=>alert('Скопировано'))} style={{...btnO,padding:'5px 10px',fontSize:'11px',marginTop:'8px'}}>Скопировать</button>
            </div>)}
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:'8px'}}>
              <select aria-label="Аккаунт приглашения" value={clientInvite.platformAccountId} onChange={e=>setClientInvite({...clientInvite,platformAccountId:e.target.value,companyId:'',projectIds:[]})} style={{...inp,marginBottom:0}}>
                <option value=''>Клиентский аккаунт *</option>
                {groupsWithLimitStatus.map(group=><option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
              <select aria-label="Компания приглашения" value={clientInvite.companyId} onChange={e=>{
                const company = companies.find(item=>String(item.id)===String(e.target.value));
                setClientInvite({...clientInvite,companyId:e.target.value,platformAccountId:company?.platform_account_id || clientInvite.platformAccountId,projectIds:[]});
              }} style={{...inp,marginBottom:0}}>
                <option value=''>Компания / весь аккаунт</option>
                {clientInviteCompanyOptions.map(company=><option key={company.id} value={company.id}>{company.name}</option>)}
              </select>
              <select aria-label="Роль приглашения" value={clientInvite.role} onChange={e=>setClientInvite({...clientInvite,role:e.target.value,projectIds:[]})} style={{...inp,marginBottom:0}}>
                <option value='' disabled>Выберите роль</option>
                {Object.entries(clientUserInviteRoleLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
              </select>
              <input placeholder='Имя / должность' value={clientInvite.name} onChange={e=>setClientInvite({...clientInvite,name:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input type='email' placeholder='Email для подписи' value={clientInvite.email} onChange={e=>setClientInvite({...clientInvite,email:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input type='number' min='1' max='60' placeholder='Дней действия' value={clientInvite.expiresInDays} onChange={e=>setClientInvite({...clientInvite,expiresInDays:e.target.value})} style={{...inp,marginBottom:0}}/>
            </div>
            {inviteNeedsObject && <fieldset aria-label="Объекты приглашения" style={{border:'1.5px solid '+C.border,borderRadius:'8px',padding:'8px 10px',marginTop:'10px'}}>
              <legend style={{fontSize:'12px',color:C.textSec}}>Объекты этой компании</legend>
              {!clientInvite.companyId && <span style={{color:C.textMuted,fontSize:'12px'}}>Сначала выберите компанию — объекты другой компании здесь не показываются.</span>}
              {clientInvite.companyId && inviteProjects.map(project=><label key={project.id} style={{display:'block',fontSize:'13px',color:C.text}}>
                <input type={clientInvite.role==='заказчик'?'radio':'checkbox'} name="client-invite-object" aria-label={project.name} checked={(clientInvite.projectIds||[]).includes(project.id)} onChange={()=>toggleInviteProject(project.id)}/> {project.name}
              </label>)}
              {clientInvite.companyId && inviteProjects.length===0 && <span style={{color:C.textMuted,fontSize:'12px'}}>В этой компании пока нет объектов.</span>}
            </fieldset>}
            <div style={{display:'flex',gap:'8px',marginTop:'10px',flexWrap:'wrap',alignItems:'center'}}>
              <SubmitButton onClick={createClientInvite} style={btnO}>+ Создать приглашение</SubmitButton>
              <button onClick={()=>setShowClientInvite(false)} style={btnG}>Скрыть</button>
              <span style={{color:C.textMuted,fontSize:'11px'}}>Владелец/админ аккаунта не получает ERP-права автоматически.</span>
            </div>
          </div>)}
          <div style={{...card,padding:'12px',marginBottom:'12px'}}>
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:'8px'}}>
              <select value={clientUserDraftFilters.platformAccountId} onChange={e=>setClientUserDraftFilters({...clientUserDraftFilters,platformAccountId:e.target.value,companyId:''})} style={{...inp,marginBottom:0}}>
                <option value=''>Все аккаунты</option>
                {groupsWithLimitStatus.map(group=><option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
              <select value={clientUserDraftFilters.companyId} onChange={e=>setClientUserDraftFilters({...clientUserDraftFilters,companyId:e.target.value})} style={{...inp,marginBottom:0}}>
                <option value=''>Все компании</option>
                {clientUserCompanyOptions.map(company=><option key={company.id} value={company.id}>{company.name}</option>)}
              </select>
              <select value={clientUserDraftFilters.role} onChange={e=>setClientUserDraftFilters({...clientUserDraftFilters,role:e.target.value})} style={{...inp,marginBottom:0}}>
                <option value=''>Все роли</option>
                {clientUserRoleOptions.map(role=><option key={role} value={role}>{clientUserInviteRoleLabels[role] || role}</option>)}
              </select>
              <select value={clientUserDraftFilters.active} onChange={e=>setClientUserDraftFilters({...clientUserDraftFilters,active:e.target.value})} style={{...inp,marginBottom:0}}>
                <option value=''>Все статусы</option>
                <option value='true'>Активные</option>
                <option value='false'>Отключенные</option>
              </select>
              <input placeholder='Поиск: имя, email, роль, компания' value={clientUserDraftFilters.search} onChange={e=>setClientUserDraftFilters({...clientUserDraftFilters,search:e.target.value})} style={{...inp,marginBottom:0}}/>
            </div>
            <div style={{display:'flex',gap:'8px',flexWrap:'wrap',marginTop:'10px',alignItems:'center'}}>
              <button onClick={()=>{
                if (selectedId && String(selectedId) !== clientUserDraftFilters.companyId) {
                  setSelectedId(null);
                  setShowClientInvite(false);
                  setClientInvite(emptyClientInvite);
                  setLastClientInvite(null);
                }
                setClientUserFilters(clientUserDraftFilters);
              }} style={{...btnO,padding:'7px 12px',fontSize:'12px'}}>Показать</button>
              <button onClick={()=>{setSelectedId(null);openClientUsers(null);}} style={{...btnG,padding:'7px 12px',fontSize:'12px'}}>Сбросить</button>
              <span style={{color:C.textMuted,fontSize:'11px'}}>{hasClientUserFilters?'Показаны пользователи по фильтрам':'Показаны пользователи всех клиентских компаний'}</span>
            </div>
          </div>
          {user.role === 'system_owner' && clientUserFilters.companyId && (
            <div style={{display:'flex',gap:'8px',alignItems:'center',flexWrap:'wrap',marginBottom:'10px'}}>
              <button type="button" disabled={!pickedClientPeople.length} onClick={() => setDeleteTargets(pickedClientPeople)} style={{...btnR,padding:'7px 12px',fontSize:'12px',opacity:pickedClientPeople.length?1:0.55}}>Удалить выбранных</button>
              <span style={{color:C.textMuted,fontSize:'11px'}}>Отмечены пользователи одной компании: {pickedClientPeople.length}. Для нескольких подтверждение — слово УДАЛИТЬ.</span>
            </div>
          )}
          {user.role === 'system_owner' && !clientUserFilters.companyId && (
            <p style={{color:C.textMuted,fontSize:'11px',margin:'0 0 10px'}}>Чтобы удалить нескольких сразу, выберите одну компанию в фильтре и нажмите «Показать».</p>
          )}
          {clientUsers.length===0 && <div style={{...card,padding:'26px',textAlign:'center',color:C.textMuted}}>Пользователей по выбранным фильтрам нет</div>}
          {clientUsers.map(item=>{
            const selectedCompany = clientUserMoveDrafts[item.id] || item.companyId || '';
            const canTransfer = canManagePlatform && !item.accountLevel && selectedCompany && String(selectedCompany) !== String(item.companyId || '');
            const moveOptions = clientUserMoveCompanyOptions(item);
            return (
              <div key={item.id} style={{...card,padding:'12px',marginBottom:'8px'}}>
                <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:'10px',alignItems:'center'}}>
                  <div style={{minWidth:0}}>
                    <b style={{color:C.text,fontSize:'13px',display:'block',overflowWrap:'anywhere'}}>
                      {user.role === 'system_owner' && clientUserFilters.companyId && (
                        <ClientUserSelectBox
                          item={item}
                          currentUser={user}
                          checked={pickedClientUsers.some((id) => String(id) === String(item.id))}
                          onToggle={(person) => setPickedClientUsers((current) => (
                            current.some((id) => String(id) === String(person.id))
                              ? current.filter((id) => String(id) !== String(person.id))
                              : [...current, person.id]
                          ))}
                        />
                      )}
                      {item.name || item.email}
                    </b>
                    <p style={{color:C.textSec,fontSize:'11px',margin:'3px 0 0',overflowWrap:'anywhere'}}>{item.roleLabel || clientUserInviteRoleLabels[item.role] || item.role || 'роль не указана'}{item.projectName?' · объект '+item.projectName:''}</p>
                    <ClientUserFactLine item={{...item, roleLabel: item.roleLabel || clientUserInviteRoleLabels[item.role]}} C={C} />
                    <p style={{color:C.textMuted,fontSize:'10px',margin:'2px 0 0'}}>{item.twoFactorEnabled?'2FA включена':(item.twoFactorRequired?'2FA требуется':'2FA не требуется')}</p>
                  </div>
                  <div style={{minWidth:0}}>
                    <p style={{color:C.textSec,fontSize:'11px',margin:'0 0 6px'}}>{item.platformAccountName || 'аккаунт не связан'} · {item.companyName || (item.accountLevel?'весь аккаунт':'компания не связана')}</p>
                    {canManagePlatform && (
                      <div style={{display:'flex',gap:'6px',alignItems:'center',flexWrap:'wrap'}}>
                        <select disabled={item.accountLevel} value={selectedCompany} onChange={e=>setClientUserMoveDrafts(current=>({...current,[item.id]:e.target.value}))} style={{...inp,marginBottom:0,minWidth:'190px',fontSize:'11px',padding:'6px 8px',opacity:item.accountLevel?0.6:1}}>
                          <option value=''>Выбрать компанию</option>
                          {moveOptions.map(company=><option key={company.id} value={company.id}>{company.name}</option>)}
                        </select>
                        <button disabled={!canTransfer} onClick={()=>transferClientUser(item)} style={{...btnG,padding:'6px 10px',fontSize:'11px',opacity:canTransfer?1:0.55}}>Перенести</button>
                      </div>
                    )}
                  </div>
                  <div style={{display:'flex',gap:'6px',alignItems:'center',justifyContent:'flex-end',flexWrap:'wrap'}}>
                    {item.accountLevel && <span style={badge(C.info,C.infoLight,C.infoBorder)}>уровень аккаунта</span>}
                    <span style={badge(item.active?C.success:C.textMuted,item.active?C.successLight:C.bg,item.active?C.successBorder:C.border)}>{item.active?'Активен':'Заблокирован'}</span>
                    {canManagePlatform && String(item.id) !== String(user?.id || '') && <button type="button" disabled={resetAccessBusyId===item.id} onClick={()=>resetClientUserAccess(item)} style={{...btnG,padding:'6px 10px',fontSize:'11px'}}>{resetAccessBusyId===item.id?'Выпускаем…':'Сбросить доступ'}</button>}
                    <ClientUserAccessButton item={item} currentUser={user} canManage={canManagePlatform} onChange={changeClientUserAccess} style={{...btnG,padding:'6px 10px',fontSize:'11px'}} />
                    <ClientUserDeleteButton item={item} currentUser={user} onDelete={(person) => setDeleteTargets([person])} style={{...btnR,padding:'6px 10px',fontSize:'11px'}} />
                  </div>
                </div>
                {resetAccessLink?.userId === item.id && (
                  <div style={{marginTop:'10px',padding:'10px',backgroundColor:C.successLight,border:'1.5px solid '+C.successBorder,borderRadius:'8px'}}>
                    <b style={{color:C.success,fontSize:'12px',display:'block',marginBottom:'6px'}}>Одноразовая ссылка сброса доступа</b>
                    <p style={{color:C.textSec,fontSize:'11px',margin:'0 0 6px'}}>
                      {`Пароль здесь не задаётся и не показывается. Ссылка действует до ${resetAccessLink.expiresAt} и срабатывает один раз.${resetAccessLink.emailSent ? ' Письмо со ссылкой отправлено пользователю.' : ' Скопируйте ссылку и передайте её пользователю.'}`}
                    </p>
                    <div style={{padding:'9px',backgroundColor:C.bgWhite,border:'1px solid '+C.border,borderRadius:'6px',fontSize:'12px',color:C.text,wordBreak:'break-all',userSelect:'all'}}>{resetAccessLink.link}</div>
                    <button type="button" onClick={()=>copyResetLink(resetAccessLink.link)} style={{...btnO,padding:'5px 10px',fontSize:'11px',marginTop:'8px'}}>Скопировать</button>
                  </div>
                )}
              </div>
            );
          })}
          <ClientUserDeleteModal
            users={deleteTargets}
            companyId={clientUserFilters.companyId || deleteTargets[0]?.companyId}
            sendJson={sendJson}
            C={C}
            onClose={() => setDeleteTargets([])}
            onDone={async () => { setPickedClientUsers([]); await loadAll(); }}
          />
        </div>)}

	        {/* Тарифы */}
	        {tab==='tariffs' && (<div>
            <p className="owner-note">Продление подписки учитывается один раз: повторное подтверждение того же платежа не сдвигает срок второй раз. Выручка платформы считается по оплатам подписки и не смешивается с деньгами строительных компаний.</p>
            {canManageBilling && <div style={{...card,padding:'14px',marginBottom:'14px',minWidth:0,color:C.text}}>
              <CompanyPlans companies={companies} selected={pricingCompany} select={setPricingCompany}
                tariffs={tariffOptions} API={API} sendJson={sendJson} canEdit={canManagePlatform}
                onReload={loadAll} draftInvoice={prepareTariffInvoice}/>
            </div>}
	          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'12px',flexWrap:'wrap',marginBottom:'14px'}}>
	            <div>
	              <b style={{color:C.text,fontSize:'15px',display:'block'}}>Тарифная сетка платформы</b>
	              <p style={{color:C.textSec,fontSize:'12px',margin:'4px 0 0'}}>Гибридная модель: аккаунт клиента + компании + объекты + пользователи + AI/OCR.</p>
	            </div>
	            <span style={badge(C.warning,C.warningLight,C.warningBorder)}>Условия тарифов</span>
	          </div>
	          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(240px,1fr))',gap:'12px'}}>
	            {tariffOptions.filter(t=>!t.retired).map(t=>{
	              const isCustom = t.id === 'enterprise';
	              return (<div key={t.id} style={{...card,padding:'16px',border:t.id==='group'?'1.5px solid '+C.accent:card.border}}>
	                <div style={{display:'flex',justifyContent:'space-between',gap:'8px',alignItems:'flex-start',marginBottom:'10px'}}>
	                  <div>
	                    <b style={{color:C.text,fontSize:'15px',display:'block'}}>{t.name}</b>
	                    <p style={{color:C.textMuted,fontSize:'11px',margin:'4px 0 0'}}>{t.audience || 'Тариф платформы'}</p>
	                  </div>
	                  <b style={{color:C.success,fontSize:'16px',whiteSpace:'nowrap'}}>{isCustom?'от ':''}{formatRub(Number(t.monthlyFee || 0))}{t.id==='demo'?' / 14 дн.':' / мес.'}</b>
	                </div>
                    {t.annualFee > 0 && <p style={{color:C.textSec,fontSize:'12px'}}>За год: {formatRub(t.annualFee)} · {formatRub(t.annualMonthlyFee)}/мес. (−20%)</p>}
                    {t.vatLabel && <small>{t.vatLabel}</small>}
	                <div className="grid-2-mobile-1" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',marginBottom:'10px'}}>
	                  <div style={{padding:'8px',border:'1px solid '+C.border,borderRadius:'8px'}}><span style={{color:C.textMuted,fontSize:'10px',display:'block'}}>Компании</span><b style={{color:C.text,fontSize:'13px'}}>{t.includedCompanies ?? 'инд.'}</b></div>
	                  <div style={{padding:'8px',border:'1px solid '+C.border,borderRadius:'8px'}}><span style={{color:C.textMuted,fontSize:'10px',display:'block'}}>Объекты</span><b style={{color:C.text,fontSize:'13px'}}>{t.maxProjects ?? 'Без лимита'}</b></div>
	                  <div style={{padding:'8px',border:'1px solid '+C.border,borderRadius:'8px'}}><span style={{color:C.textMuted,fontSize:'10px',display:'block'}}>Пользователи</span><b style={{color:C.text,fontSize:'13px'}}>{t.maxUsers ?? 'инд.'}</b></div>
	                  <div style={{padding:'8px',border:'1px solid '+C.border,borderRadius:'8px'}}><span style={{color:C.textMuted,fontSize:'10px',display:'block'}}>OCR/мес</span><b style={{color:C.text,fontSize:'13px'}}>{t.ocrPages ?? 'инд.'}</b></div>
	                </div>
	                <div style={{display:'flex',gap:'6px',flexWrap:'wrap'}}>
	                  {(t.features || []).map(f=><span key={f} style={badge(C.textSec,C.bg,C.border)}>{f}</span>)}
	                </div>
	              </div>);
	            })}
	          </div>
	          <div style={{...card,padding:'14px',marginTop:'14px',backgroundColor:C.infoLight,border:'1.5px solid '+C.infoBorder}}>
	            <b style={{color:C.info,fontSize:'13px',display:'block',marginBottom:'6px'}}>Условия компании и группы</b>
                <p style={{color:C.textSec,fontSize:'12px',margin:'0'}}>Тарифы выше служат шаблонами. Изменения применяются к выбранной организации и не меняют тариф всей группы или права сотрудников. Дополнительные услуги оформляются отдельно.</p>
	          </div>
	        </div>)}

        {/* Платежи */}
        {tab==='payments' && (<div>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'10px',flexWrap:'wrap',marginBottom:'14px'}}>
            <div>
              <b style={{color:C.text,fontSize:'15px',display:'block'}}>Биллинг платформы</b>
              <p style={{color:C.textSec,fontSize:'12px',margin:'3px 0 0'}}>Документы создают основание, а факт денег фиксируется отдельным платежом. Это выручка платформы, не касса и не платежи клиента по объектам. Повтор того же зачисления не продлевает доступ второй раз.</p>
              {paymentNotice && <p role="status">{paymentNotice}</p>}
            </div>
            <div style={{alignItems:'center',display:'flex',gap:'8px',flexWrap:'wrap'}}>
              <button onClick={()=>setShowNewBillingDocument(!showNewBillingDocument)} style={btnG}>+ Счет/акт</button>
              <button onClick={()=>setShowNewPayment(!showNewPayment)} style={btnO}>+ Зачислить платеж</button>
            </div>
          </div>

          {billingContractNotice && <div role='status' style={{...card,padding:'10px 12px',marginBottom:'14px',color:C.success,backgroundColor:C.successLight,border:'1.5px solid '+C.successBorder}}>{billingContractNotice}</div>}

          {paymentProviders.length > 0 && (<div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(190px,1fr))',gap:'8px',marginBottom:'14px'}}>
            {paymentProviders.map(provider=>{
              const ready = provider.configured;
              return (<div key={provider.id} style={{...card,padding:'11px',border:'1.5px solid '+(ready?C.successBorder:C.warningBorder),backgroundColor:ready?C.successLight:C.warningLight}}>
                <b style={{color:ready?C.success:C.warning,fontSize:'12px',display:'block'}}>{provider.label}</b>
                <p style={{color:C.textSec,fontSize:'11px',margin:'4px 0 0'}}>{ready?'Готов к использованию':'Нужны ключи в .env'} · {provider.mode}</p>
              </div>);
            })}
          </div>)}

          <div style={{...card,padding:'12px',marginBottom:'14px',backgroundColor:C.warningLight,border:'1.5px solid '+C.warningBorder}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'10px',flexWrap:'wrap',marginBottom:'8px'}}>
              <div>
                <b style={{color:C.warning,fontSize:'13px',display:'block'}}>События провайдеров ({paymentEvents.length})</b>
                <p style={{color:C.textSec,fontSize:'11px',margin:'3px 0 0'}}>Входящие события ЮKassa/Robokassa не являются оплатой, пока биллинг не зачислит фактический платеж.</p>
              </div>
              <button onClick={exportPaymentEvents} style={{...btnG,padding:'7px 12px',fontSize:'12px'}}>⬇ Реестр CSV</button>
            </div>
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:'8px',marginBottom:'10px'}}>
              <select value={paymentEventDraftFilters.platformAccountId} onChange={e=>setPaymentEventDraftFilters({...paymentEventDraftFilters,platformAccountId:e.target.value,companyId:''})} style={{...inp,marginBottom:0}}>
                <option value=''>Все аккаунты</option>
                {companyGroups.map(group=><option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
              <select value={paymentEventDraftFilters.companyId} onChange={e=>setPaymentEventDraftFilters({...paymentEventDraftFilters,companyId:e.target.value})} style={{...inp,marginBottom:0}}>
                <option value=''>Все компании</option>
                {paymentEventCompanyOptions.filter(c=>c.id!==1).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <select value={paymentEventDraftFilters.provider} onChange={e=>setPaymentEventDraftFilters({...paymentEventDraftFilters,provider:e.target.value})} style={{...inp,marginBottom:0}}>
                <option value=''>Все провайдеры</option>
                <option value='yukassa'>ЮKassa</option>
                <option value='robokassa'>Robokassa</option>
              </select>
              <select value={paymentEventDraftFilters.actionStatus} onChange={e=>setPaymentEventDraftFilters({...paymentEventDraftFilters,actionStatus:e.target.value})} style={{...inp,marginBottom:0}}>
                <option value=''>Все статусы</option>
                <option value='received'>Получено</option>
                <option value='needs_review'>Нужна проверка</option>
                <option value='payment_recorded'>Платеж зачислен</option>
              </select>
              <input type='date' aria-label='События с даты' value={paymentEventDraftFilters.dateFrom} onChange={e=>setPaymentEventDraftFilters({...paymentEventDraftFilters,dateFrom:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input type='date' aria-label='События по дату' value={paymentEventDraftFilters.dateTo} onChange={e=>setPaymentEventDraftFilters({...paymentEventDraftFilters,dateTo:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input placeholder='Поиск: событие, счет, компания' aria-label='Поиск по событиям платежей' value={paymentEventDraftFilters.search} onChange={e=>setPaymentEventDraftFilters({...paymentEventDraftFilters,search:e.target.value})} style={{...inp,minWidth:0,marginBottom:0,gridColumn:'1 / -1'}}/>
            </div>
            <div style={{display:'flex',gap:'8px',flexWrap:'wrap',marginBottom:'10px',alignItems:'center'}}>
              <button onClick={()=>setPaymentEventFilters(paymentEventDraftFilters)} style={{...btnO,padding:'7px 12px',fontSize:'12px'}}>Показать</button>
              <button onClick={()=>{setPaymentEventDraftFilters(emptyPaymentEventFilters);setPaymentEventFilters(emptyPaymentEventFilters);}} style={{...btnG,padding:'7px 12px',fontSize:'12px'}}>Сбросить</button>
              <span style={{color:C.textMuted,fontSize:'11px'}}>{hasPaymentEventFilters?'Показаны события по фильтрам':'Показаны последние события провайдеров'}</span>
            </div>
            <div style={{display:'grid',gap:'6px'}}>
              {paymentEvents.length===0 && <div style={{padding:'18px',textAlign:'center',color:C.textMuted,fontSize:'12px',backgroundColor:C.card,border:'1px solid '+C.border,borderRadius:'8px'}}>Событий по выбранным фильтрам нет</div>}
              {paymentEvents.map(event=>{
                const eventColors = paymentEventStatusColor(event.action_status);
                const canConfirmEvent = Boolean(event.canConfirm);
                return (<div key={event.id} style={{display:'grid',gridTemplateColumns:'minmax(90px,130px) minmax(0,1fr) auto',gap:'8px',alignItems:'center',padding:'8px',border:'1px solid '+C.border,borderRadius:'8px',backgroundColor:C.card}}>
                  <div>
                    <b style={{color:C.text,fontSize:'12px',display:'block'}}>{event.providerLabel || event.provider || 'provider'}</b>
                    <span style={{color:C.textMuted,fontSize:'10px'}}>{event.received_at ? String(event.received_at).slice(0,16).replace('T',' ') : ''}</span>
                  </div>
                  <div style={{minWidth:0}}>
                    <p style={{color:C.textSec,fontSize:'11px',margin:0,overflowWrap:'anywhere'}}>{event.event_type || 'event'} · {event.provider_status || 'без статуса'} · {event.billing_document_number || 'документ не найден'} · {formatRub(Number(event.amount || 0))}</p>
                    <p style={{color:C.textMuted,fontSize:'10px',margin:'2px 0 0'}}>{event.platform_account_name || '—'} · {event.company_name || '—'}{event.payment_id ? ' · платеж #'+event.payment_id : ''}</p>
                    <p style={{color:canConfirmEvent?C.success:C.warning,fontSize:'10px',margin:'2px 0 0'}}>{event.reviewReason || 'принято в журнал'}</p>
                  </div>
                  <div style={{display:'flex',gap:'6px',alignItems:'center',justifyContent:'flex-end',flexWrap:'wrap'}}>
                    <span style={badge(eventColors.color,eventColors.bg,eventColors.border)}>{event.actionStatusLabel || event.action_status || 'Получено'}</span>
                    {event.amountMatches === false && <span style={badge(C.danger,C.dangerLight,C.dangerBorder)}>сумма</span>}
                    {event.providerMatches === false && <span style={badge(C.danger,C.dangerLight,C.dangerBorder)}>провайдер</span>}
                    {event.currencyMatches === false && <span style={badge(C.danger,C.dangerLight,C.dangerBorder)}>валюта</span>}
                    {canConfirmEvent && <SubmitButton onClick={()=>confirmPaymentEvent(event)} style={{...btnO,padding:'5px 10px',fontSize:'11px'}}>Зачислить</SubmitButton>}
                  </div>
                </div>);
              })}
            </div>
          </div>

          {showNewBillingDocument && (<div style={{...card,padding:'16px',marginBottom:'14px'}}>
            <b style={{color:C.text,fontSize:'13px',display:'block',marginBottom:'10px'}}>Создать платежный документ платформы</b>
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(170px,1fr))',gap:'8px'}}>
              <select aria-label='Компания документа' value={newBillingDocument.companyId} onChange={e=>setNewBillingDocument({...newBillingDocument,companyId:Number(e.target.value),clientContractId:''})} style={{...inp,marginBottom:0}}>
                <option value=''>Компания *</option>
                {companies.filter(c=>c.id!==1).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <select aria-label='Договор документа' value={newBillingDocument.clientContractId} onChange={e=>setNewBillingDocument({...newBillingDocument,clientContractId:e.target.value?Number(e.target.value):''})} disabled={!newBillingDocument.companyId} style={{...inp,marginBottom:0}}>
                <option value=''>Без договора</option>
                {billingContractOptions.filter(contract=>String(contract.company_id)===String(newBillingDocument.companyId)).map(contract=><option key={contract.id} value={contract.id}>{contract.number} · {clientContractStatusLabels[contract.status] || contract.status}</option>)}
              </select>
              <select value={newBillingDocument.documentType} onChange={e=>setNewBillingDocument({...newBillingDocument,documentType:e.target.value})} style={{...inp,marginBottom:0}}>
                <option value='invoice'>Счет</option>
                <option value='act'>Акт</option>
                <option value='offer'>КП</option>
              </select>
              <select value={newBillingDocument.status} onChange={e=>setNewBillingDocument({...newBillingDocument,status:e.target.value})} style={{...inp,marginBottom:0}}>
                <option value='draft'>Черновик</option>
                <option value='issued'>Выставлен</option>
                <option value='payment_expected'>Ожидает оплату</option>
              </select>
              <input type='number' placeholder='Сумма ₽ *' value={newBillingDocument.amount} onChange={e=>setNewBillingDocument({...newBillingDocument,amount:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input type='date' value={newBillingDocument.issueDate} onChange={e=>setNewBillingDocument({...newBillingDocument,issueDate:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input type='date' placeholder='Оплатить до' value={newBillingDocument.dueDate} onChange={e=>setNewBillingDocument({...newBillingDocument,dueDate:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input type='date' placeholder='Период с' value={newBillingDocument.periodStart} onChange={e=>setNewBillingDocument({...newBillingDocument,periodStart:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input type='date' placeholder='Период по' value={newBillingDocument.periodEnd} onChange={e=>setNewBillingDocument({...newBillingDocument,periodEnd:e.target.value})} style={{...inp,marginBottom:0}}/>
              <select value={newBillingDocument.paymentProvider} onChange={e=>setNewBillingDocument({...newBillingDocument,paymentProvider:e.target.value})} style={{...inp,marginBottom:0}}>
                <option value='manual'>Безнал / вручную</option>
                <option value='yukassa'>ЮKassa позже</option>
                <option value='robokassa'>Robokassa позже</option>
              </select>
              <input placeholder='Ссылка на оплату/файл' value={newBillingDocument.paymentUrl} onChange={e=>setNewBillingDocument({...newBillingDocument,paymentUrl:e.target.value})} style={{...inp,marginBottom:0}}/>
            </div>
            <input placeholder='Комментарий' value={newBillingDocument.notes} onChange={e=>setNewBillingDocument({...newBillingDocument,notes:e.target.value})} style={{...inp,marginTop:'8px'}}/>
            <div style={{alignItems:'center',display:'flex',gap:'8px',marginTop:'8px',flexWrap:'wrap'}}>
              <button onClick={async()=>{
                if(!newBillingDocument.companyId||!newBillingDocument.amount) { alert('Заполните компанию и сумму'); return; }
                const response = await sendJson('/system/billing-documents',{method:'POST',body:JSON.stringify(newBillingDocument)});
                const data = await response.json().catch(()=>({}));
                if(!response.ok) { alert(data.detail || 'Не удалось создать документ'); return; }
                setShowNewBillingDocument(false);
                setNewBillingDocument({companyId:'',clientContractId:'',documentType:'invoice',status:'draft',amount:'',issueDate:new Date().toISOString().split('T')[0],dueDate:'',periodStart:'',periodEnd:'',paymentProvider:'manual',paymentUrl:'',fileUrl:'',notes:''});
                await loadAll();
              }} style={btnO}>✓ Создать документ</button>
              <button onClick={()=>setShowNewBillingDocument(false)} style={btnG}>Отмена</button>
            </div>
          </div>)}

          <div style={{marginBottom:'16px'}}>
            <b style={{color:C.text,fontSize:'14px',display:'block',marginBottom:'8px'}}>Документы платформы ({billingDocuments.length})</b>
            {billingDocuments.length===0 && <div style={{...card,padding:'22px',textAlign:'center',color:C.textMuted,marginBottom:'10px'}}>Счетов и актов пока нет</div>}
            {billingDocuments.map(doc=>{
              const colors = billingDocumentStatusColor(doc.status);
              return (<div key={doc.id} style={{...card,padding:'12px',marginBottom:'8px'}}>
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'10px',flexWrap:'wrap'}}>
                  <div style={{minWidth:0,flex:1}}>
                    <b style={{color:C.text,fontSize:'13px',display:'block'}}>{doc.documentTypeLabel || billingDocumentTypeLabels[doc.document_type] || doc.document_type} {doc.number || 'без номера'}</b>
                    <p style={{color:C.textSec,fontSize:'11px',margin:'3px 0 0'}}>{doc.company_name || '—'}{doc.period_start?' · период '+doc.period_start+' – '+(doc.period_end || ''):''}{doc.due_date?' · оплатить до '+doc.due_date:''}</p>
                    <div style={{display:'flex',gap:'6px',alignItems:'center',marginTop:'7px',flexWrap:'wrap'}}>
                      <select
                        aria-label={'Договор для '+(doc.number || 'документа')}
                        value={doc.client_contract_id || ''}
                        disabled={!!doc.module_lines || billingContractWorkingId === doc.id || ['closed','cancelled'].includes(doc.status)}
                        onChange={event=>linkBillingDocumentContract(doc,event.target.value)}
                        style={{...inp,marginBottom:0,padding:'6px 9px',fontSize:'11px',maxWidth:'320px'}}
                      >
                        <option value=''>Без договора</option>
                        {billingContractOptions.filter(contract=>String(contract.company_id)===String(doc.company_id)).map(contract=><option key={contract.id} value={contract.id}>{contract.number} · {clientContractStatusLabels[contract.status] || contract.status}</option>)}
                        {doc.client_contract_id && !billingContractOptions.some(contract=>String(contract.id)===String(doc.client_contract_id)) && <option value={doc.client_contract_id}>{doc.client_contract_number || 'Связанный договор'}</option>}
                      </select>
                      <span style={{color:C.textMuted,fontSize:'10px'}}>{doc.module_lines || ['closed','cancelled'].includes(doc.status)?'Договор зафиксирован':billingContractWorkingId===doc.id?'Сохраняем…':'Сохраняется сразу'}</span>
                    </div>
                    {doc.module_lines?.length > 0 && <ModuleReceipt doc={doc} sendJson={sendJson} reload={loadAll}/>}
                    {(doc.payment_provider || doc.payment_url) && <p style={{color:C.textMuted,fontSize:'11px',margin:'3px 0 0',overflowWrap:'anywhere'}}>{doc.payment_provider || 'manual'}{doc.payment_url?' · '+doc.payment_url:''}</p>}
                    {doc.file_url && <a href={fileSrc(doc.file_url)} target='_blank' rel='noreferrer' style={{color:C.info,fontSize:'11px',fontWeight:800,textDecoration:'none',display:'inline-block',marginTop:'5px'}}>Открыть PDF</a>}
                  </div>
                  <div style={{display:'flex',gap:'6px',alignItems:'center',flexWrap:'wrap',justifyContent:'flex-end'}}>
                    <b style={{color:C.success,fontSize:'14px',whiteSpace:'nowrap'}}>{formatRub(Number(doc.amount || 0))}</b>
                    <span style={badge(colors.color,colors.bg,colors.border)}>{doc.statusLabel || billingDocumentStatusLabels[doc.status] || doc.status}</span>
                    <button onClick={async()=>{
                      const response = await sendJson('/system/billing-documents/'+doc.id+'/generate-pdf',{method:'POST'});
                      const data = await response.json().catch(()=>({}));
                      if(!response.ok){ alert(data.detail || 'Не удалось сформировать PDF'); return; }
                      await loadAll();
                    }} style={{...btnG,padding:'5px 10px',fontSize:'11px'}}>PDF</button>
                    {!['closed','cancelled'].includes(doc.status) && <button onClick={async()=>{
                      const response = await sendJson('/system/billing-documents/'+doc.id+'/prepare-payment',{method:'POST',body:JSON.stringify({provider:doc.payment_provider || 'manual', paymentUrl:doc.payment_url || ''})});
                      const data = await response.json().catch(()=>({}));
                      if(!response.ok){ alert(data.detail || 'Не удалось подготовить оплату'); return; }
                      alert(data.message || 'Провайдер подготовлен');
                      await loadAll();
                    }} style={{...btnG,padding:'5px 10px',fontSize:'11px'}}>Провайдер</button>}
                    {canUseFollowups && <button onClick={()=>openFollowupForm(companies.find(c=>String(c.id)===String(doc.company_id)) || {id:doc.company_id,name:doc.company_name,platform_account_name:doc.platform_account_name}, 'payment', doc)} style={{...btnG,padding:'5px 10px',fontSize:'11px'}}>Задача</button>}
                    {doc.status === 'draft' && <SubmitButton onClick={async()=>{await sendJson('/system/billing-documents/'+doc.id,{method:'PUT',body:JSON.stringify({status:'issued'})});loadAll();}} style={{...btnG,padding:'5px 10px',fontSize:'11px'}}>Выставлен</SubmitButton>}
                    {doc.status !== 'cancelled' && doc.status !== 'closed' && <SubmitButton onClick={async()=>{await sendJson('/system/billing-documents/'+doc.id,{method:'PUT',body:JSON.stringify({status:'payment_expected'})});loadAll();}} style={{...btnO,padding:'5px 10px',fontSize:'11px'}}>Ждет оплату</SubmitButton>}
                    {!doc.module_lines && doc.status !== 'cancelled' && doc.status !== 'closed' && <SubmitButton onClick={async()=>{await sendJson('/system/billing-documents/'+doc.id,{method:'PUT',body:JSON.stringify({status:'closed'})});loadAll();}} style={{...btnGr,padding:'5px 10px',fontSize:'11px'}}>Закрыть</SubmitButton>}
                  </div>
                </div>
              </div>);
            })}
          </div>

          {paymentContractNotice && <div role='status' style={{...card,padding:'10px 12px',marginBottom:'14px',color:C.success,backgroundColor:C.successLight,border:'1.5px solid '+C.successBorder}}>{paymentContractNotice}</div>}
          {showNewPayment && (<div style={{...card,padding:'16px',marginBottom:'14px'}}>
            <b style={{color:C.text,fontSize:'13px',display:'block',marginBottom:'10px'}}>Зачислить фактический платеж</b>
            {paymentError && <p role='alert'>{paymentError}</p>}
            {paymentPending && <p>Сохранён платёж для повторной проверки. Его реквизиты зафиксированы до подтверждения.</p>}
            <fieldset disabled={paymentWorking || paymentPending} style={{border:0,padding:0,margin:0}}>
            <div className="grid-2-mobile-1" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px'}}>
              <select aria-label='Компания платежа' value={newPayment.companyId} onChange={e=>setNewPayment({...newPayment,companyId:Number(e.target.value),clientContractId:''})} style={{...inp,marginBottom:0,gridColumn:'span 2'}}>
                <option value=''>Компания *</option>
                {companies.filter(c=>c.id!==1).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <select aria-label='Договор платежа' value={newPayment.clientContractId} onChange={e=>setNewPayment({...newPayment,clientContractId:e.target.value?Number(e.target.value):''})} disabled={!newPayment.companyId} style={{...inp,marginBottom:0,gridColumn:'span 2'}}>
                <option value=''>Без договора</option>
                {billingContractOptions.filter(contract=>String(contract.company_id)===String(newPayment.companyId)).map(contract=><option key={contract.id} value={contract.id}>{contract.number} · {clientContractStatusLabels[contract.status] || contract.status}</option>)}
              </select>
              <input type='number' placeholder='Сумма ₽ *' value={newPayment.amount} onChange={e=>setNewPayment({...newPayment,amount:e.target.value})} style={{...inp,marginBottom:0}}/>
              <select value={newPayment.method} onChange={e=>setNewPayment({...newPayment,method:e.target.value})} style={{...inp,marginBottom:0}}>
                <option value='card'>💳 Карта</option>
                <option value='transfer'>🏦 Безнал</option>
                <option value='yukassa'>🟣 ЮKassa</option>
                <option value='robokassa'>🤖 Robokassa</option>
              </select>
              <input type='date' placeholder='Дата оплаты' value={newPayment.paymentDate} onChange={e=>setNewPayment({...newPayment,paymentDate:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input placeholder='Номер счёта' value={newPayment.invoiceNumber} onChange={e=>setNewPayment({...newPayment,invoiceNumber:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input type='date' placeholder='Период с' value={newPayment.periodStart} onChange={e=>setNewPayment({...newPayment,periodStart:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input type='date' placeholder='Период по' value={newPayment.periodEnd} onChange={e=>setNewPayment({...newPayment,periodEnd:e.target.value})} style={{...inp,marginBottom:0}}/>
            </div>
            <input placeholder='Заметки' value={newPayment.notes} onChange={e=>setNewPayment({...newPayment,notes:e.target.value})} style={{...inp,marginTop:'8px'}}/>
            </fieldset>
            <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px',marginTop:'8px'}}>
              <button disabled={paymentWorking} onClick={async()=>{
                if (paymentBusy.current) return;
                if(!newPayment.companyId||!newPayment.amount) { setPaymentError('Заполните компанию и сумму'); return; }
                paymentBusy.current = true;
                setPaymentWorking(true);
                setPaymentError('');
                try {
                  const command = preparePayment(user.id, newPayment);
                  setNewPayment(command);
                  setPaymentPending(true);
                  const response = await sendJson('/system/payments',{method:'POST',body:JSON.stringify(command)});
                  const data = await response.json();
                  if (!response.ok) {
                    if (response.status >= 400 && response.status < 500 && response.status !== 409) {
                      finishPayment(user.id);
                      setPaymentPending(false);
                    }
                    setPaymentError(data.detail || 'Не удалось зачислить платеж');
                    return;
                  }
                  if (!data.ok || !data.id) throw new Error('Ответ не содержит подтверждение зачисления');
                  finishPayment(user.id);
                  setPaymentPending(false);
                  setShowNewPayment(false);
                  setPaymentNotice(data.replayed
                    ? 'Повторное подтверждение уже учтённого платежа. Подписка второй раз не продлена.'
                    : 'Платёж платформы зачислен один раз.');
                  setNewPayment({companyId:'',clientContractId:'',amount:'',paymentDate:new Date().toISOString().split('T')[0],method:'card',invoiceNumber:'',periodStart:'',periodEnd:'',notes:''});
                  await loadAll();
                } catch (error) {
                  setPaymentError('Не удалось получить подтверждение. Повторите зачисление: сохранённый номер операции защитит от дубля.');
                } finally {
                  paymentBusy.current = false;
                  setPaymentWorking(false);
                }
              }} style={btnO}>{paymentWorking ? 'Зачисление…' : '✓ Зачислить'}</button>
              <button onClick={()=>setShowNewPayment(false)} style={btnG}>Отмена</button>
            </div>
          </div>)}
          <b style={{color:C.text,fontSize:'14px',display:'block',margin:'4px 0 8px'}}>Фактические платежи ({payments.length})</b>
          {payments.length===0 && <div style={{...card,padding:'30px',textAlign:'center',color:C.textMuted}}>Платежей пока нет</div>}
          {payments.map(p=>(<div key={p.id} style={{...card,padding:'12px',marginBottom:'8px'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:'8px'}}>
              <div>
                <b style={{color:C.text,fontSize:'13px'}}>{p.company_name||'—'}</b>
                <p style={{color:C.textSec,margin:'2px 0',fontSize:'11px'}}>{p.payment_date} · {p.method} · {p.invoice_number||'без номера'}{p.period_start?' · '+p.period_start+' – '+p.period_end:''}</p>
                <select
                  aria-label={'Договор для платежа #'+p.id}
                  value={p.client_contract_id || ''}
                  onChange={event=>linkPaymentContract(p,event.target.value)}
                  disabled={paymentContractWorkingId===p.id || p.contract_locked}
                  style={{...inp,margin:'6px 0 0',padding:'6px 8px',fontSize:'11px'}}
                >
                  <option value=''>Без договора</option>
                  {billingContractOptions.filter(contract=>String(contract.company_id)===String(p.company_id)).map(contract=><option key={contract.id} value={contract.id}>{contract.number} · {clientContractStatusLabels[contract.status] || contract.status}</option>)}
                </select>
              </div>
              <b style={{color:p.status==='paid'?C.success:C.warning,fontSize:'14px'}}>{formatRub(Number(p.amount))}</b>
            </div>
          </div>))}
        </div>)}

        {/* Задачи платформы */}
        {tab==='followups' && canUseFollowups && (<div>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'12px',flexWrap:'wrap',marginBottom:'14px'}}>
            <div>
              <b style={{color:C.text,fontSize:'15px',display:'block'}}>Задачи по демо и оплате ({platformFollowups.length})</b>
              <p style={{color:C.textSec,fontSize:'12px',margin:'4px 0 0'}}>У каждого обращения есть ответственный и срок следующего контакта. Временный доступ поддержки ограничен компанией, причиной и сроком.</p>
            </div>
            <div style={{display:'flex',gap:'6px',flexWrap:'wrap',justifyContent:'flex-end'}}>
              <span style={badge(C.warning,C.warningLight,C.warningBorder)}>открытых {followupStats.open}</span>
              <span style={badge(followupStats.overdue?C.danger:C.success,followupStats.overdue?C.dangerLight:C.successLight,followupStats.overdue?C.dangerBorder:C.successBorder)}>просрочено {followupStats.overdue}</span>
              <span style={badge(C.info,C.infoLight,C.infoBorder)}>сегодня {followupStats.today}</span>
              <button onClick={()=>setShowNewFollowup(!showNewFollowup)} style={btnO}>+ Задача</button>
            </div>
          </div>
          {showNewFollowup && (<div style={{...card,padding:'14px',marginBottom:'14px'}}>
            <b style={{color:C.text,fontSize:'13px',display:'block',marginBottom:'10px'}}>Новая задача контакта</b>
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:'8px'}}>
              <select value={newFollowup.companyId} onChange={e=>{
                const company = companies.find(item=>String(item.id)===String(e.target.value)) || {};
                const channel = company.contact_email ? 'email' : 'call';
                setNewFollowup({
                  ...newFollowup,
                  companyId:e.target.value,
                  billingDocumentId:'',
                  channel,
                  contactName:company.contact_name || '',
                  contactValue:channel==='email' ? (company.contact_email || '') : (company.contact_phone || company.contact_email || ''),
                  title:newFollowup.title || 'Связаться с '+(company.name || ''),
                });
              }} style={{...inp,marginBottom:0}}>
                <option value=''>Компания *</option>
                {companies.filter(c=>c.id!==1).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <select value={newFollowup.billingDocumentId} onChange={e=>setNewFollowup({...newFollowup,billingDocumentId:e.target.value})} style={{...inp,marginBottom:0}}>
                <option value=''>Без платежного документа</option>
                {followupDocumentOptions.map(doc=><option key={doc.id} value={doc.id}>{doc.number || ('Документ #'+doc.id)} · {formatRub(Number(doc.amount || 0))}</option>)}
              </select>
              <select value={newFollowup.source} onChange={e=>setNewFollowup({...newFollowup,source:e.target.value})} style={{...inp,marginBottom:0}}>
                {Object.entries(followupSourceLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
              </select>
              <select value={newFollowup.channel} onChange={e=>setNewFollowup({...newFollowup,channel:e.target.value})} style={{...inp,marginBottom:0}}>
                {Object.entries(followupChannelLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
              </select>
              <input placeholder='Задача *' value={newFollowup.title} onChange={e=>setNewFollowup({...newFollowup,title:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input placeholder='Кому' value={newFollowup.contactName} onChange={e=>setNewFollowup({...newFollowup,contactName:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input placeholder='Телефон / email / мессенджер' value={newFollowup.contactValue} onChange={e=>setNewFollowup({...newFollowup,contactValue:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input type='date' aria-label="Срок следующего контакта (МСК)" value={newFollowup.dueDate} onChange={e=>setNewFollowup({...newFollowup,dueDate:e.target.value})} style={{...inp,marginBottom:0}}/>
              <select value={newFollowup.status} onChange={e=>setNewFollowup({...newFollowup,status:e.target.value})} style={{...inp,marginBottom:0}}>
                {Object.entries(followupStatusLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
              </select>
              <input placeholder='Ответственный' value={newFollowup.responsibleName} onChange={e=>setNewFollowup({...newFollowup,responsibleName:e.target.value})} style={{...inp,marginBottom:0}}/>
            </div>
            <textarea placeholder='Контекст / что обсудить' value={newFollowup.notes} onChange={e=>setNewFollowup({...newFollowup,notes:e.target.value})} style={{...inp,height:'58px',marginTop:'8px'}}/>
            <div style={{alignItems:'center',display:'flex',gap:'8px',flexWrap:'wrap',marginTop:'8px'}}>
              <SubmitButton onClick={createFollowup} style={btnO}>✓ Создать задачу</SubmitButton>
              <button onClick={()=>setShowNewFollowup(false)} style={btnG}>Отмена</button>
            </div>
          </div>)}
          {platformFollowups.length===0 && <div style={{...card,padding:'28px',textAlign:'center',color:C.textMuted}}>Открытых задач по демо и оплате нет</div>}
          {platformFollowups.map(item=>{
            const colors = followupStatusColor(item.status,item.dueDate);
            const closed = ['done','cancelled'].includes(item.status);
            const title = item.title || 'Задача без названия';
            const date = /^\d{4}-\d{2}-\d{2}$/.test(item.dueDate) && new Date(item.dueDate);
            const validDate = date && Number.isFinite(date.getTime()) && date.toISOString().startsWith(item.dueDate);
            return (<article key={item.id} aria-label={title} className="owner-followup" style={card}>
                <div>
                  <header>
                    <b>{title}</b>
                    <span style={badge(colors.color,colors.bg,colors.border)}>{item.statusLabel}</span>
                  </header>
                  <p>{[item.companyName || 'компания не выбрана', item.sourceLabel, item.channelLabel].filter(Boolean).join(' · ')}</p>
                  <p>{item.contactName || 'контакт не указан'}{item.contactValue?' · '+item.contactValue:''}{item.billingDocumentNumber?' · счет '+item.billingDocumentNumber:''}</p>
                  {item.notes && <p>{item.notes}</p>}
                </div>
                <div>
                  <p>Следующий контакт: <b>{validDate
                    ? <time dateTime={item.dueDate}>{formatPaymentLockDate(item.dueDate)}</time>
                    : item.dueDate || 'не указан'}</b></p>
                  <p>Ответственный: {item.responsibleName || '—'}{item.result?' · итог: '+item.result:''}</p>
                </div>
                {!closed && <div className="owner-followup-actions">
                  <SubmitButton onClick={()=>updateFollowup(item,{status:'contacted'})} style={{...btnG,minHeight:44,padding:'8px'}}>Связались</SubmitButton>
                  <SubmitButton onClick={()=>updateFollowup(item,{status:'waiting'})} style={{...btnG,minHeight:44,padding:'8px'}}>Ждем</SubmitButton>
                  <button onClick={async ()=>{
                    const result = (await askText('Итог контакта:', item.result || ''));
                    if (result === null) return;
                    updateFollowup(item,{status:'done',result});
                  }} style={{...btnGr,minHeight:44,padding:'8px'}}>Закрыть</button>
                  <button onClick={async ()=>{
                    const dueDate = (await askText('Новая дата контакта (ГГГГ-ММ-ДД):', item.dueDate || followupDay));
                    if (!dueDate) return;
                    updateFollowup(item,{dueDate,status:'open'});
                  }} style={{...btnG,minHeight:44,padding:'8px'}}>Дата</button>
                </div>}
            </article>);
          })}
        </div>)}

        {tab==='demos' && canManagePlatform && (
          <DemoRequestsPanel
            requests={demos}
            demoCompany={demoCompany}
            tariffs={tariffs}
            sendJson={sendJson}
            onReload={loadAll}
            C={C}
            card={card}
            btnO={btnO}
            btnG={btnG}
            btnGr={btnGr}
            btnR={btnR}
            inp={inp}
            badge={badge}
          />
        )}

        {/* Поддержка */}
        {tab==='dataSupport' && canUseSupport && (
          <SupportDataAccessPanel
            C={C}
            card={card}
            btnO={btnO}
            btnG={btnG}
            inp={inp}
            badge={badge}
            companies={companies}
            user={user}
            canAllowWrite={canManagePlatform}
            fetchJson={fetchJson}
            sendJson={sendJson}
          />
        )}

        {tab==='support' && canUseSupport && (<div>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'12px',flexWrap:'wrap',marginBottom:'14px'}}>
            <div>
              <b style={{color:C.text,fontSize:'15px',display:'block'}}>Режим поддержки{supportSessions && ' (' + supportSessions.length + ')'}</b>
              <p style={{color:C.textSec,fontSize:'12px',margin:'4px 0 0'}}>Сеанс фиксирует причину обращения, ответственного и срок. Доступ к ЖПР, складу и финансам требует отдельного разрешения.</p>
            </div>
            {canManagePlatform && <span style={badge(C.warning,C.warningLight,C.warningBorder)}>Открывает владелец или администратор</span>}
          </div>
          {canManagePlatform && (<div style={{...card,padding:'14px',marginBottom:'14px'}}>
            <b style={{color:C.text,fontSize:'13px',display:'block',marginBottom:'10px'}}>Новый сеанс поддержки</b>
            <div className="owner-support-fields">
              <label>Аккаунт клиента
                <select value={supportForm.platformAccountId} onChange={e=>setSupportForm({...supportForm,platformAccountId:e.target.value,companyId:''})} style={{...inp,marginBottom:0}}>
                  <option value=''>Аккаунт клиента</option>
                  {groupsWithLimitStatus.map(group=><option key={group.id} value={group.id}>{group.name}</option>)}
                </select>
              </label>
              <label>Компания
                <select value={supportForm.companyId} onChange={e=>setSupportForm({...supportForm,companyId:e.target.value})} style={{...inp,marginBottom:0}}>
                  <option value=''>Компания / весь аккаунт</option>
                  {companies.filter(company => !supportForm.platformAccountId || String(company.platform_account_id || company.id) === String(supportForm.platformAccountId)).map(company=><option key={company.id} value={company.id}>{company.name}</option>)}
                </select>
              </label>
              <label>Вид помощи
                <select value={supportForm.scope} onChange={e=>setSupportForm({...supportForm,scope:e.target.value})} style={{...inp,marginBottom:0}}>
                  {Object.entries(supportScopeLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label>Срок в часах
                <input type='number' min='1' max='168' placeholder='Часов' value={supportForm.expiresInHours} onChange={e=>setSupportForm({...supportForm,expiresInHours:e.target.value})} style={{...inp,marginBottom:0}}/>
              </label>
              <label className="owner-support-reason">Причина и согласование
                <textarea placeholder="Что нужно проверить и кто согласовал" value={supportForm.reason} onChange={e=>setSupportForm({...supportForm,reason:e.target.value})} style={{...inp,minHeight:76,marginBottom:0}}/>
              </label>
            </div>
            <button onClick={async()=>{
              const response = await sendJson('/system/support-sessions',{method:'POST',body:JSON.stringify(supportForm)});
              const data = await response.json().catch(()=>({}));
              if (!response.ok) { alert(data.detail || 'Не удалось открыть режим поддержки'); return; }
              setSupportForm({platformAccountId:'',companyId:'',scope:'read_only',reason:'',expiresInHours:24});
              await loadAll();
            }} style={btnO}>✓ Открыть режим поддержки</button>
          </div>)}
          {supportSessions === undefined && <p role="status">Загрузка сеансов поддержки…</p>}
          {supportSessions === null && <div role="alert" className="owner-finder">
            Не удалось загрузить сеансы поддержки. <button type="button" onClick={loadAll}>Загрузить сеансы повторно</button>
          </div>}
          {supportSessions?.length === 0 && <p style={card}>Сеансов поддержки пока нет</p>}
          {supportSessions?.map(session=>{
            const name = session.company_name || session.platform_account_name || 'Аккаунт не выбран';
            const status = {active:'Действует', expired:'Срок истёк', closed:'Закрыт'}[session.status] || 'Статус не указан';
            const closed = session.status === 'closed';
            const stamp = moscowTime(closed ? session.closed_at : session.expires_at, true);
            const date = /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}:\d{2}$/.test(stamp) ? stamp + ' МСК' : 'нет данных';
            const statusColor = session.status === 'active' ? C.success : (session.status === 'expired' ? C.warning : C.textMuted);
            return (<article key={session.id} aria-label={name} className="owner-support-session">
              <div>
                <b>{name}</b>
                <p>{session.reason || 'Причина не указана'}</p>
                <p>{session.scopeLabel || supportScopeLabels[session.scope] || 'Вид помощи не указан'}
                  {session.opened_by_name && <> · Открыл {session.opened_by_name}</>}</p>
                <p>{closed ? 'Дата закрытия' : 'Срок действия'} · {date}</p>
              </div>
              <div className="owner-support-actions">
                <span style={badge(statusColor,C.bg,C.border)}>{status}</span>
                {canManagePlatform && session.status === 'active' && <SubmitButton onClick={async()=>{await sendJson('/system/support-sessions/'+session.id,{method:'PUT',body:JSON.stringify({action:'close'})});loadAll();}} style={{...btnG,padding:'5px 10px',fontSize:'11px'}}>Закрыть сеанс</SubmitButton>}
              </div>
            </article>);
          })}
        </div>)}

        {/* Команда платформы */}
        {tab==='team' && canManageTeam && (<div>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'12px',flexWrap:'wrap',marginBottom:'14px'}}>
            <div>
              <b style={{color:C.text,fontSize:'15px',display:'block'}}>Команда платформы ({platformUsers.length})</b>
              <p style={{color:C.textSec,fontSize:'12px',margin:'4px 0 0'}}>Приглашения идут через одноразовый код. Пароли не создаем и не храним открытым текстом.</p>
            </div>
            <span style={badge(C.info,C.infoLight,C.infoBorder)}>только владелец</span>
          </div>
          <div style={{...card,padding:'14px',marginBottom:'14px'}}>
            <b style={{color:C.text,fontSize:'13px',display:'block',marginBottom:'10px'}}>Пригласить сотрудника платформы</b>
            {lastPlatformInvite && (<div style={{padding:'10px',backgroundColor:C.successLight,border:'1.5px solid '+C.successBorder,borderRadius:'8px',marginBottom:'10px'}}>
              <b style={{color:C.success,fontSize:'12px',display:'block',marginBottom:'6px'}}>Ссылка приглашения</b>
              <div style={{padding:'9px',backgroundColor:C.bgWhite,border:'1px solid '+C.border,borderRadius:'6px',fontSize:'12px',color:C.text,wordBreak:'break-all',userSelect:'all'}}>{lastPlatformInvite.link}</div>
              <button onClick={()=>navigator.clipboard.writeText(lastPlatformInvite.link).then(()=>alert('Скопировано'))} style={{...btnO,padding:'5px 10px',fontSize:'11px',marginTop:'8px'}}>Скопировать</button>
            </div>)}
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(190px,1fr))',gap:'8px'}}>
              <select value={platformInvite.role} onChange={e=>setPlatformInvite({...platformInvite,role:e.target.value})} style={{...inp,marginBottom:0}}>
                <option value='platform_support'>Поддержка платформы</option>
                <option value='platform_admin'>Администратор платформы</option>
                <option value='billing_admin'>Биллинг платформы</option>
              </select>
              <input placeholder='Имя / должность' value={platformInvite.name} onChange={e=>setPlatformInvite({...platformInvite,name:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input type='email' placeholder='Email для подписи приглашения' value={platformInvite.email} onChange={e=>setPlatformInvite({...platformInvite,email:e.target.value})} style={{...inp,marginBottom:0}}/>
              <input type='number' min='1' max='30' placeholder='Дней действия' value={platformInvite.expiresInDays} onChange={e=>setPlatformInvite({...platformInvite,expiresInDays:e.target.value})} style={{...inp,marginBottom:0}}/>
            </div>
            <button onClick={async()=>{
              const response = await sendJson('/system/platform-users/invite',{method:'POST',body:JSON.stringify(platformInvite)});
              const data = await response.json().catch(()=>({}));
              if (!response.ok) { alert(data.detail || 'Не удалось создать приглашение'); return; }
              const link = window.location.origin + '/?invite=' + data.code;
              setLastPlatformInvite({code:data.code, link});
              setPlatformInvite({role:'platform_support',name:'',email:'',expiresInDays:7});
              await loadAll();
            }} style={{...btnO,marginTop:'10px'}}>+ Создать приглашение</button>
          </div>
          {platformUsers.map(item=>(<div key={item.id} style={{...card,padding:'12px',marginBottom:'8px'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px',flexWrap:'wrap'}}>
              <div>
                <b style={{color:C.text,fontSize:'13px'}}>{item.name || item.email}</b>
                <p style={{color:C.textSec,fontSize:'11px',margin:'3px 0 0'}}>{item.email} · {item.roleLabel || platformRoleLabels[item.role] || item.role} · {item.two_factor_enabled ? '2FA включена' : '2FA потребуется при входе'}</p>
              </div>
              <div style={{display:'flex',gap:'6px',alignItems:'center',flexWrap:'wrap'}}>
                <span style={badge(item.active?C.success:C.textMuted,item.active?C.successLight:C.bg,item.active?C.successBorder:C.border)}>{item.active?'Активен':'Отключен'}</span>
                {item.role !== 'system_owner' && <SubmitButton onClick={async()=>{await sendJson('/system/platform-users/'+item.id,{method:'PUT',body:JSON.stringify({active:!item.active})});loadAll();}} style={{...btnG,padding:'5px 10px',fontSize:'11px'}}>{item.active?'Отключить':'Включить'}</SubmitButton>}
              </div>
            </div>
          </div>))}
        </div>)}

        {/* Журнал платформы */}
        {tab==='audit' && (<div>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px',flexWrap:'wrap',marginBottom:'12px'}}>
            <div>
              <b style={{color:C.text,fontSize:'15px',display:'block'}}>Журнал действий платформы ({auditLog.length})</b>
              <p style={{color:C.textSec,fontSize:'12px',margin:'3px 0 0'}}>Создание аккаунтов, компаний, оплаты, заморозки, демо-заявки.</p>
            </div>
            <button onClick={loadAll} style={{...btnG,padding:'7px 12px',fontSize:'12px'}}>Обновить</button>
          </div>
          <div style={{...card,padding:'12px',marginBottom:'12px'}}>
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(190px,1fr))',gap:'8px'}}>
              <select value={auditDraftFilters.platformAccountId} onChange={e=>setAuditDraftFilters({...auditDraftFilters,platformAccountId:e.target.value,companyId:''})} style={{...inp,marginBottom:0}}>
                <option value=''>Все аккаунты</option>
                {groupsWithLimitStatus.map(group=><option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
              <select value={auditDraftFilters.companyId} onChange={e=>setAuditDraftFilters({...auditDraftFilters,companyId:e.target.value})} style={{...inp,marginBottom:0}}>
                <option value=''>Все компании</option>
                {auditCompanyOptions.map(company=><option key={company.id} value={company.id}>{company.name}</option>)}
              </select>
              <select value={auditDraftFilters.action} onChange={e=>setAuditDraftFilters({...auditDraftFilters,action:e.target.value})} style={{...inp,marginBottom:0}}>
                <option value=''>Все действия</option>
                {Object.entries(auditActionLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
              </select>
              <input placeholder='Поиск по журналу' value={auditDraftFilters.search} onChange={e=>setAuditDraftFilters({...auditDraftFilters,search:e.target.value})} style={{...inp,marginBottom:0}}/>
            </div>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'8px',marginTop:'8px',flexWrap:'wrap'}}>
              <span style={{color:C.textMuted,fontSize:'11px'}}>{hasAuditFilters?'Показаны события по выбранным фильтрам':'Показаны последние события платформы'}</span>
              <div style={{display:'flex',gap:'8px',flexWrap:'wrap'}}>
                <button onClick={()=>setAuditFilters(auditDraftFilters)} style={{...btnO,padding:'6px 12px',fontSize:'12px'}}>Показать</button>
                {hasAuditFilters && <button onClick={()=>{setAuditDraftFilters(emptyAuditFilters);setAuditFilters(emptyAuditFilters);}} style={{...btnG,padding:'6px 12px',fontSize:'12px'}}>Сбросить</button>}
              </div>
            </div>
          </div>
          {auditLog.length===0 && <div style={{...card,padding:'30px',textAlign:'center',color:C.textMuted}}>Событий пока нет</div>}
          {auditLog.map(item=>{
            const details = item.details || {};
            const reason = details.reason || details.basis || details.notes || details.source || '';
            const result = details.status || details.after?.status || (details.replayed ? 'повтор без второго продления' : '') || auditActionLabels[item.action] || item.action;
            const meta = [
              'Автор: ' + (item.actor_name || item.actor_role || 'system'),
              item.entity_name,
              item.company_id ? 'компания #' + item.company_id : '',
            ].filter(Boolean).join(' · ');
            return (
              <div key={item.id} style={{...card,padding:'12px',marginBottom:'8px'}}>
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'10px',flexWrap:'wrap'}}>
                  <div style={{minWidth:0,flex:1}}>
                    <b style={{color:C.text,fontSize:'13px',display:'block'}}>{auditActionLabels[item.action] || item.action}</b>
                    <p style={{color:C.textSec,margin:'3px 0 0',fontSize:'11px',overflowWrap:'anywhere'}}>{meta || '—'}</p>
                    <p style={{color:C.textMuted,margin:'4px 0 0',fontSize:'11px',overflowWrap:'anywhere'}}>
                      Основание: {reason || 'не указано'} · Итог: {result}
                    </p>
                    {(details.amount || details.plan || details.status || details.paymentDate || details.periodEnd) && (
                      <p style={{color:C.textMuted,margin:'4px 0 0',fontSize:'11px',overflowWrap:'anywhere'}}>
                        {[details.plan && 'тариф '+details.plan, details.status, details.amount && formatRub(Number(details.amount)), details.paymentDate, details.periodEnd && 'до '+details.periodEnd].filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </div>
                  <span style={badge(C.textSec,C.bg,C.border)}>{item.created_at ? new Date(item.created_at).toLocaleString('ru-RU') : '—'}</span>
                </div>
              </div>
            );
          })}
        </div>)}

        {/* Система */}
        {tab==='system' && <ServiceHealth API={API} fetchJson={fetchJson} />}
      </div>
    </div>
  );
}

export default SystemOwnerCabinet;
