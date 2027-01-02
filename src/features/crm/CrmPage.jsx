import '../../styles/cabinetFieldFocus.css';
import { RecordFocus } from '../navigation/RecordFocus';
import { workflowNotifications } from '../notifications/workflowNotifications';
import CrmDay from './CrmDay';
import SubmitButton from '../../components/common/SubmitButton';
import { checkedWrite } from '../../utils/checkedWrite';
import React from 'react';
import { AlertTriangle, Building2, Check, ClipboardList, Edit2, ExternalLink, FileText, Filter, Plus, Search, Trash2, Upload, UserCheck, Users, X } from 'lucide-react';
import DocumentRecognitionPanel from '../../components/DocumentRecognitionPanel';
import PhotoAttachmentField from '../../components/PhotoAttachmentField';
import { takeRememberedCrmLead } from './crmLeadLink';
import { phoneMask } from '../public-site/phoneMask';
import { leadReviewStatus, publicComparisonUrlFromLeadNotes } from './leadUtils';
import { formatRub } from '../../utils/formatMoney';
import { formatRuDate } from '../../utils/ruDate';
import { promptAction } from '../../utils/actionDialogs';
import FormErrorNotice from '../../components/common/FormErrorNotice';
import ClientsPage from '../../components/ClientsPage';
import OpportunityCandidatesPanel from './OpportunityCandidatesPanel';
import { isCrmDueToday, isCrmPastDue, useCrmBusinessDay } from './crmDueToday';

function formatCrmDateTime(value) {
  const time = String(value || '').match(/^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2})/);
  return time ? formatRuDate(value) + ' ' + time[1] : formatRuDate(value);
}

const EMPTY_LEAD = {
  name: '',
  phone: '',
  email: '',
  source: '',
  budget: '',
  notes: '',
  stage: 'Новый',
  photoUrl: '',
  leadType: 'Клиент',
  counterpartyType: '',
  responsibleName: '',
  nextContactAt: '',
  address: '',
  workType: '',
  area: '',
  priority: 'Обычный',
  lossReason: '',
  legalForm: '',
  passportData: '',
  inn: '',
  kpp: '',
  ogrn: '',
  legalAddress: '',
  contractSubject: '',
  bank: '',
  bik: '',
  bankAccount: '',
  corrAccount: '',
  signerName: '',
  signerBasis: '',
  documentStatus: 'Не собраны',
  reviewStatus: 'Новая',
};

const LEAD_TYPES = ['Клиент', 'Поставщик', 'Мастер', 'Бригадир', 'Субподрядчик', 'Партнер', 'Другое'];
const LEGAL_FORMS = ['', 'Физлицо', 'Самозанятый', 'ИП', 'Юрлицо'];
const PRIORITIES = ['Низкий', 'Обычный', 'Высокий', 'Срочно'];
const DOCUMENT_TYPES = ['Смета', 'КП', 'Договор', 'Реквизиты', 'Паспортные данные', 'ТЗ / обмеры', 'Доверенность', 'Прочее'];

const field = (inp) => ({ ...inp, marginBottom: 0, width: '100%', minWidth: 0, boxSizing: 'border-box' });
const safeList = (value) => Array.isArray(value) ? value : [];

export default function CrmPage({
  API,
  C,
  CRM_STAGES,
  btnG,
  btnB,
  btnO,
  btnR,
  card,
  createProjectFromLead,
  deleteLead,
  editingItem,
  inp,
  leads,
  newLead,
  saveLead,
  setEditingItem,
  setLeads,
  setNewLead,
  setShowForm,
  showForm,
  noticeActor,
  managerDay = false,
  isMobile = false,
  appendPhotos,
  uploadPhoto,
  fileSrc,
  setShowPhotoModal,
  users = [],
  showClientsTab = false,
  clients = [],
  projects = [],
  newClient,
  setNewClient,
  saveClient,
  deleteClient,
  listSearch = '',
  setListSearch,
  expandedClient,
  setExpandedClient,
  matchSearch,
}) {
  const [details, setDetails] = React.useState({ documents: [], tasks: [], stageHistory: [] });
  const [objectDraft, setObjectDraft] = React.useState(null);
  const [objectError, setObjectError] = React.useState('');
  const [detailsLoading, setDetailsLoading] = React.useState(false);
  const [documentForm, setDocumentForm] = React.useState({ docType: 'Договор', title: '', status: 'Загружен', number: '', docDate: '', confidential: false, notes: '', fileUrl: '' });
  const [taskForm, setTaskForm] = React.useState({ title: '', dueDate: '', assignedTo: '', notes: '' });
  const [inviteResult, setInviteResult] = React.useState(null);
  const [filters, setFilters] = React.useState({ search: '', leadType: '', responsibleName: '', attention: '', source: '' });
  const [pendingDelete, setPendingDelete] = React.useState(null);
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState('');
  const [crmSection, setCrmSection] = React.useState('leads');
  const [possibleOrders, setPossibleOrders] = React.useState(false);
  const fail = message => { setFormError(message || 'Не удалось выполнить действие'); };
  const compact = isMobile || (typeof window !== 'undefined' && window.innerWidth <= 1100);
  const today = useCrmBusinessDay();
  const isPastDue = React.useCallback(dateValue => isCrmPastDue(dateValue, today), [today]);

  const reloadLeads = React.useCallback(async () => {
    if (!setLeads) return;
    const rows = await fetch(API + '/crm/lead-summaries').then(r => r.json()).catch(() => []);
    setLeads(Array.isArray(rows) ? rows : []);
  }, [API, setLeads]);

  const detailRequest = React.useRef(0);
  const [detailsError, setDetailsError] = React.useState(false);
  const loadDetails = React.useCallback(async (leadId) => {
    const request = ++detailRequest.current;
    setDetailsError(false);
    if (!leadId) {
      setDetailsLoading(false);
      setDetails({ documents: [], tasks: [], stageHistory: [] });
      return;
    }
    setDetails({ documents: [], tasks: [], stageHistory: [] });
    setDetailsLoading(true);
    const data = await fetch(API + '/crm/leads/' + leadId + '/details').then(r => r.ok ? r.json() : null).catch(() => null);
    if (request !== detailRequest.current) return;
    setDetailsError(!data);
    setDetails({
      documents: safeList(data?.documents),
      tasks: safeList(data?.tasks),
      stageHistory: safeList(data?.stageHistory),
    });
    setDetailsLoading(false);
  }, [API]);

  const startNew = () => {
    detailRequest.current += 1;
    setShowForm(managerDay || !showForm);
    setEditingItem(null);
    setNewLead(EMPTY_LEAD);
    setDetails({ documents: [], tasks: [], stageHistory: [] });
  };

  const editLead = React.useCallback((lead) => {
    setEditingItem(lead);
    setNewLead({ ...EMPTY_LEAD, ...lead });
    setShowForm(true);
    loadDetails(lead.id);
    setInviteResult(null);
  }, [loadDetails, setEditingItem, setNewLead, setShowForm]);

  const saveCurrentLead = async () => {
    if (!newLead?.name) return fail('Укажите имя / название заявки');
    setSaving(true);
    setFormError('');
    try {
      const result = await saveLead(editingItem ? { ...newLead, id: editingItem.id } : newLead);
      if (result?.error) return fail(result.error);
      setShowForm(false);
      setEditingItem(null);
      setDetails({ documents: [], tasks: [], stageHistory: [] });
      if (result?.warning) fail(result.warning);
    } catch {
      fail('Не удалось сохранить заявку');
    } finally {
      setSaving(false);
    }
  };

  const removeLead = async (id) => {
    if (saving || pendingDelete !== id) return;
    setSaving(true);
    setFormError('');
    try {
      const result = await deleteLead(id);
      if (result?.error) return fail(result.error);
      if (editingItem?.id === id) {
        detailRequest.current += 1;
        setEditingItem(null);
        setShowForm(false);
        setDetails({ documents: [], tasks: [], stageHistory: [] });
      }
      if (result?.warning) fail(result.warning);
    } catch {
      fail('Не удалось удалить заявку');
    } finally {
      setSaving(false);
      setPendingDelete(null);
    }
  };

  const uploadCrmDocument = async (file) => {
    if (!file || !editingItem?.id) return;
    if (!uploadPhoto) return fail('Загрузка файлов недоступна');
    const url = await uploadPhoto(file, { projectName: newLead.name || 'CRM', context: 'crm-documents' });
    if (!url) return;
    const payload = {
      ...documentForm,
      fileUrl: url,
      title: documentForm.title || file.name,
    };
    const res = await fetch(API + '/crm/leads/' + editingItem.id + '/documents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return fail(data.detail || 'Не удалось загрузить документ CRM');
    }
    setDocumentForm({ docType: 'Договор', title: '', status: 'Загружен', number: '', docDate: '', confidential: false, notes: '', fileUrl: '' });
    await loadDetails(editingItem.id);
    await reloadLeads();
  };

  const deleteCrmDocument = async (docId) => {
    if (!await checkedWrite(API + '/crm/documents/' + docId, { method: 'DELETE' })) return false;
    await loadDetails(editingItem.id);
    await reloadLeads();
  };

  const createRecognizedCrmDocument = async (docPatch) => {
    if (!editingItem?.id) return fail('Сначала сохраните карточку CRM');
    const res = await fetch(API + '/crm/leads/' + editingItem.id + '/documents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(docPatch),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return fail(data.detail || 'Не удалось добавить распознанный документ');
    await loadDetails(editingItem.id);
    await reloadLeads();
  };

  const createTask = async () => {
    if (!editingItem?.id || !taskForm.title) return;
    const res = await fetch(API + '/crm/leads/' + editingItem.id + '/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(taskForm),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return fail(data.detail || 'Не удалось создать задачу');
    }
    setTaskForm({ title: '', dueDate: '', assignedTo: '', notes: '' });
    await loadDetails(editingItem.id);
    await reloadLeads();
  };

  const closeTask = async (task) => {
    if (!await checkedWrite(API + '/crm/tasks/' + task.id, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...task, status: 'Закрыта' }),
    })) return false;
    await loadDetails(editingItem.id);
    await reloadLeads();
  };

  const approveSupplier = async (lead) => {
    const res = await fetch(API + '/crm/leads/' + lead.id + '/approve-supplier', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return fail(data.detail || 'Не удалось одобрить поставщика');
    await reloadLeads();
    alert('Поставщик создан/связан. Дальше отправьте ему приглашение из раздела снабжения.');
  };

  const approveWorker = async (lead, role) => {
    const res = await fetch(API + '/crm/leads/' + lead.id + '/approve-worker', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return fail(data.detail || 'Не удалось одобрить исполнителя');
    await reloadLeads();
    alert('Исполнитель создан/связан. Дальше выдайте доступ через приглашение.');
  };

  const createInviteForLead = async (lead) => {
    if (!lead?.id) return;
    const role = {
      'Поставщик': 'поставщик',
      'Мастер': 'мастер',
      'Бригадир': 'бригадир',
      'Субподрядчик': 'субподрядчик',
      'Клиент': 'заказчик',
    }[lead.leadType] || '';
    if (!role) return fail('Для этого типа заявки роль приглашения не определена');
    let projectName = '';
    let assignedPackages = [];
    const customerProject = role === 'заказчик' && (lead.projectId || editingItem?.projectId);
    const needsProject = !customerProject && ['мастер', 'бригадир', 'субподрядчик', 'заказчик'].includes(role);
    const needsPackage = ['мастер', 'бригадир', 'субподрядчик'].includes(role);
    if (needsProject || needsPackage) {
      const answer = await promptAction({
        title: 'Приглашение',
        submitLabel: 'Создать приглашение',
        fields: [
          ...(needsProject ? [{ name: 'projectName', label: 'Объект для доступа', required: true }] : []),
          ...(needsPackage ? [{ name: 'pkg', label: 'Пакет работ / раздел сметы', defaultValue: lead.workType || lead.counterpartyType || 'Основная', required: true }] : []),
        ],
      });
      if (!answer) return;
      projectName = String(answer.projectName || '').trim();
      if (needsPackage) assignedPackages = [String(answer.pkg || '').trim()];
    }
    const res = await fetch(API + '/crm/leads/' + lead.id + '/create-invite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role,
        projectName,
        ...(customerProject ? {projectId: customerProject} : {}),
        assignedProjects: projectName ? [projectName] : [],
        assignedPackages,
        expiresInDays: 14,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return fail(data.detail || 'Не удалось создать приглашение');
    const link = data.link && data.link.startsWith('/') ? window.location.origin + data.link : data.link;
    setInviteResult({ ...data, link, leadId:lead.id });
    await reloadLeads();
  };

  const transferDocumentsToProject = async (lead) => {
    if (!lead?.id) return;
    let projectName = '';
    if (!lead.projectId) {
      const answer = await promptAction({
        title: 'Передать документы в объект',
        submitLabel: 'Передать',
        fields: [{ name: 'projectName', label: 'Название объекта', defaultValue: lead.name || '', required: true }],
      });
      if (!answer) return;
      projectName = String(answer.projectName || '').trim();
      if (!projectName) return;
    }
    const res = await fetch(API + '/crm/leads/' + lead.id + '/transfer-documents-to-project', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectName }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return fail(data.detail || 'Не удалось передать документы в объект');
    await loadDetails(lead.id);
    await reloadLeads();
    alert('Передано документов: ' + (data.created || []).length + (data.skipped?.length ? ', уже были: ' + data.skipped.length : ''));
  };

  const allLeads = safeList(leads);
  const [focus, clearFocus] = React.useContext(RecordFocus);
  const notice = focus?.recordType === 'crm_lead' ? focus : null;
  const inScope = notice && noticeActor && notice.userId === noticeActor.id
    && notice.companyId === noticeActor.companyId && notice.role === noticeActor.role;
  const target = inScope && allLeads.find(row => Number(row.id) === notice.id
    && workflowNotifications(noticeActor, [], [], [], [row]).some(event => event.id === notice.eventId));
  const formRef = React.useRef(null);
  const listRef = React.useRef(null);
  const noticeForm = React.useRef(false);
  const pendingRef = React.useRef(null);
  const sameCard = showForm && target && crmSection === 'leads' && !possibleOrders
    && Number(editingItem?.id) === notice.id && Number(editingItem?.companyId) === notice.companyId;
  React.useLayoutEffect(() => {
    if (!notice || !inScope) return;
    const destination = sameCard ? formRef.current : pendingRef.current;
    destination?.focus({preventScroll:true});
    destination?.scrollIntoView?.({block:'start'});
  }, [notice, inScope, sameCard]);
  React.useEffect(() => {
    if (!notice) return;
    if (!inScope) {
      clearFocus(null);
      return;
    }
    if (!target || (showForm && !sameCard)) return;
    clearFocus(null);
    if (sameCard) return;
    setCrmSection('leads');
    setPossibleOrders(false);
    noticeForm.current = true;
    editLead(target);
  }, [notice, inScope, target, showForm, sameCard, clearFocus, editLead]);

  React.useLayoutEffect(() => {
    if (!noticeForm.current) return;
    const destination = showForm ? formRef.current : listRef.current;
    destination?.focus({preventScroll:true});
    destination?.scrollIntoView?.({block:'start'});
    if (!showForm) noticeForm.current = false;
  }, [showForm]);
  React.useEffect(() => {
    if (typeof window === 'undefined' || showForm || notice) return undefined;
    let leadId = '';
    let storage = null;
    try {
      storage = window.sessionStorage;
      leadId = storage.getItem('stroykaOpenCrmLead') || '';
    } catch {
      return undefined;
    }
    if (!/^\d+$/.test(leadId)) return undefined;
    const lead = allLeads.find(item => String(item.id) === leadId);
    if (!lead) return undefined;
    takeRememberedCrmLead(storage);
    setPossibleOrders(false);
    editLead(lead);
    return undefined;
  }, [allLeads, editLead, showForm, notice]);
  const attentionForLead = React.useCallback((lead) => ({
    fresh: (lead.stage || 'Новый') === 'Новый',
    overdue: (!managerDay || lead.stage !== 'Отказ') && (isPastDue(lead.nextContactAt) || isPastDue(lead.nextTaskDueDate)),
    today: isCrmDueToday(lead, today),
    noResponsible: !String(lead.responsibleName || '').trim(),
    noDocuments: Number(lead.documentsCount || 0) === 0 && !['Отказ', 'Новый'].includes(lead.stage || ''),
    openTasks: Number(lead.openTasksCount || 0) > 0,
  }), [isPastDue, today, managerDay]);

  React.useEffect(() => {
    if (!managerDay && filters.attention === 'fresh') {
      setFilters(current => ({...current, attention:''}));
    }
  }, [managerDay, filters.attention]);

  const { search, leadType, source, responsibleName } = filters;
  const matching = React.useMemo(() => {
    const query = search.trim().toLowerCase();
    return allLeads.filter(lead => {
      if (leadType && lead.leadType !== leadType) return false;
      if (source && (lead.source || '') !== source) return false;
      if (responsibleName && (lead.responsibleName || '') !== responsibleName) return false;
      if (!query) return true;
      return [
        lead.name, lead.phone, lead.email, lead.source, lead.address,
        lead.workType, lead.responsibleName, lead.notes, lead.stage,
      ].some(value => String(value || '').toLowerCase().includes(query));
    });
  }, [allLeads, search, leadType, source, responsibleName]);

  const filteredLeads = React.useMemo(() => filters.attention
    ? matching.filter(lead => attentionForLead(lead)[filters.attention]) : matching,
  [matching, filters.attention, attentionForLead]);
  const counts = React.useMemo(() => {
    const result = {fresh:0, today:0, overdue:0, openTasks:0};
    if (managerDay) matching.forEach(lead => {
      const flags = attentionForLead(lead);
      Object.keys(result).forEach(key => { if (flags[key]) result[key] += 1; });
    });
    return result;
  }, [matching, attentionForLead, managerDay]);

  const responsibleOptions = React.useMemo(
    () => [...new Set(allLeads.map(lead => lead.responsibleName).filter(Boolean))].sort(),
    [allLeads],
  );
  const sourceOptions = React.useMemo(
    () => [...new Set(allLeads.map(lead => String(lead.source || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru')),
    [allLeads],
  );

  const summary = React.useMemo(() => {
    const openStages = new Set(['На проверке', 'Квалификация', 'Замер / ТЗ', 'Смета / КП', 'Договор']);
    const open = allLeads.filter(lead => openStages.has(lead.stage || 'Новый'));
    const overdue = allLeads.filter(lead => attentionForLead(lead).overdue);
    const todayRows = allLeads.filter(lead => attentionForLead(lead).today);
    const noResponsible = allLeads.filter(lead => attentionForLead(lead).noResponsible && (lead.stage || '') !== 'Отказ');
    const budget = open.reduce((sum, lead) => sum + Number(lead.budget || 0), 0);
    return {
      total: allLeads.length,
      visible: filteredLeads.length,
      open: open.length,
      overdue: overdue.length,
      today: todayRows.length,
      noResponsible: noResponsible.length,
      budget,
    };
  }, [allLeads, attentionForLead, filteredLeads.length]);

  const publicSiteLeads = React.useMemo(
    () => allLeads.filter(lead => String(lead.createdBy || '').trim().toLowerCase() === 'сайт'),
    [allLeads],
  );

  const grouped = React.useMemo(() => {
    const map = new Map((CRM_STAGES || []).map(stage => [stage, []]));
    filteredLeads.forEach(lead => {
      const stage = lead.stage || 'Новый';
      if (!map.has(stage)) map.set(stage, []);
      map.get(stage).push(lead);
    });
    if (managerDay && filters.attention) {
      map.forEach((items, stage) => { if (!items.length) map.delete(stage); });
    }
    return map;
  }, [CRM_STAGES, filteredLeads, managerDay, filters.attention]);

  const stageColor = (stage) => {
    if (stage === 'Отказ') return [C.danger, C.dangerLight, C.dangerBorder];
    if (stage === 'Договор' || stage === 'Передан в объект') return [C.success, C.successLight, C.successBorder];
    if (stage.includes('Одобрен')) return [C.info || C.accent, C.infoLight || C.accentLight, C.infoBorder || C.accentBorder || C.border];
    return [C.text, C.bg, C.border];
  };

  const renderLeadCard = (lead) => {
    const photos = String(lead.photoUrl || lead.photo_url || '').split(',').map(x => x.trim()).filter(Boolean);
    const isSupplier = lead.leadType === 'Поставщик';
    const isWorker = ['Мастер', 'Бригадир', 'Субподрядчик'].includes(lead.leadType);
    const attention = attentionForLead(lead);
    const comparisonUrl = publicComparisonUrlFromLeadNotes(lead.notes);
    const borderColor = attention.overdue ? C.danger : attention.today ? C.warning : C.accent;
    return (
      <article key={lead.id} style={{ ...card, padding: compact ? '12px' : '14px', borderLeft: '3px solid ' + borderColor, marginBottom: '10px', overflow: 'hidden' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'flex-start' }}>
          <div style={{ minWidth: 0 }}>
            <b style={{ color: C.text, fontSize: '14px', display: 'block', overflowWrap: 'anywhere' }}>{lead.name || 'Без названия'}</b>
            <p style={{ color: C.textSec, margin: '4px 0 0', fontSize: '12px', overflowWrap: 'anywhere' }}>
              {[lead.phone, lead.email].filter(Boolean).join(' · ') || 'Контакт не указан'}
            </p>
          </div>
          <span style={{ flex: '0 0 auto', color: C.accent, backgroundColor: C.accentLight, border: '1px solid ' + C.accentBorder, borderRadius: '999px', padding: '3px 7px', fontSize: '10px', fontWeight: 700 }}>
            {lead.leadType || 'Клиент'}
          </span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', marginTop: '8px' }}>
          {lead.source && <span style={miniBadge(C.textSec, C.bg, C.border)}>Источник: {lead.source}</span>}
          {lead.reviewStatus && <span style={miniBadge(C.info || C.accent, C.infoLight || C.accentLight, C.infoBorder || C.accentBorder || C.border)}>{leadReviewStatus(lead)}</span>}
          {lead.documentStatus && <span style={miniBadge(C.warning, C.warningLight, C.warningBorder)}>{lead.documentStatus}</span>}
          {Number(lead.openTasksCount || 0) > 0 && <span style={miniBadge(C.textSec, C.bg, C.border)}>Задач: {lead.openTasksCount}</span>}
          {Number(lead.documentsCount || 0) > 0 && <span style={miniBadge(C.success, C.successLight, C.successBorder)}>Док: {lead.documentsCount}</span>}
          {attention.noResponsible && <span style={miniBadge(C.warning, C.warningLight, C.warningBorder)}>без ответственного</span>}
        </div>
        {(lead.nextContactAt || lead.nextTaskDueDate) && (
          <p style={{ color: attention.overdue ? C.danger : C.warning, margin: '7px 0 0', fontSize: '12px', fontWeight: 700 }}>
            {attention.overdue && <AlertTriangle size={12} style={{ verticalAlign: '-2px', marginRight: '4px' }} />}
            {lead.nextContactAt ? 'Следующий контакт: ' + formatCrmDateTime(lead.nextContactAt) : 'Ближайшая задача: ' + formatCrmDateTime(lead.nextTaskDueDate)}
          </p>
        )}
        {lead.responsibleName ? <p style={{ color: C.textSec, margin: '7px 0 0', fontSize: '12px' }}>Ответственный: {lead.responsibleName}</p> : null}
        {lead.budget ? <p style={{ color: C.success, margin: '7px 0 0', fontSize: '13px', fontWeight: 800 }}>{String(lead.createdBy || '').trim().toLowerCase() === 'сайт' || String(lead.source || '').includes('Сайт') ? 'Предварительная оценка: ' : ''}{formatRub(Number(lead.budget))}{lead.createdAt ? ' · ' + formatRuDate(lead.createdAt) : ''}</p> : null}
        {lead.projectId ? <p style={{ color: C.success, margin: '7px 0 0', fontSize: '12px' }}>Связанный объект #{lead.projectId}</p> : null}
        {photos.length > 0 && (
          <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginTop: '8px' }}>
            {photos.slice(0, 4).map((url, index) => (
              <img key={url + index} src={fileSrc ? fileSrc(url) : url} alt="" onClick={() => setShowPhotoModal && setShowPhotoModal(fileSrc ? fileSrc(url) : url)} style={{ width: '48px', height: '48px', borderRadius: '7px', objectFit: 'cover', cursor: 'pointer', border: '1px solid ' + C.border }} />
            ))}
            {photos.length > 4 && <span style={{ alignSelf: 'center', color: C.textSec, fontSize: '11px' }}>+{photos.length - 4}</span>}
          </div>
        )}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '10px' }}>
          <button onClick={() => editLead(lead)} style={{ ...btnG, padding: '6px 9px', fontSize: '11px' }}><Edit2 size={12} />Открыть</button>
          {comparisonUrl && (
            <a href={comparisonUrl} target="_blank" rel="noreferrer" style={{ ...btnG, padding: '6px 9px', fontSize: '11px', textDecoration: 'none' }}>
              <ExternalLink size={12} />Открыть сравнение
            </a>
          )}
          {lead.stage !== 'Отказ' && lead.leadType === 'Клиент' && createProjectFromLead && (
            <button onClick={() => { setObjectError(''); setObjectDraft({ lead, name: lead.name || '' }); }} disabled={!!lead.projectId} style={{ ...btnG, padding: '6px 9px', fontSize: '11px', opacity: lead.projectId ? 0.7 : 1 }}>
              <Building2 size={12} />{lead.projectId ? 'Объект создан' : 'В объект'}
            </button>
          )}
          {isSupplier && <SubmitButton onClick={() => approveSupplier(lead)} style={{ ...btnG, padding: '6px 9px', fontSize: '11px' }}><UserCheck size={12} />Одобрить</SubmitButton>}
          {isWorker && <SubmitButton onClick={() => approveWorker(lead, lead.leadType === 'Бригадир' ? 'бригадир' : (lead.leadType === 'Субподрядчик' ? 'субподрядчик' : 'мастер'))} style={{ ...btnG, padding: '6px 9px', fontSize: '11px' }}><Users size={12} />В исполнители</SubmitButton>}
          {pendingDelete === lead.id ? (
            <div role="group" aria-label="Подтверждение удаления" style={{width:'100%'}}>
              <p>Удалить заявку «{lead.name}» вместе с её задачами и записями о документах?</p>
              <button type="button" disabled={saving} onClick={() => setPendingDelete(null)} style={btnG}>Отмена</button>
              <button type="button" disabled={saving} onClick={() => removeLead(lead.id)} style={btnR}>Да, удалить</button>
            </div>
          ) : (
            <button  title={'Удалить заявку ' + lead.name} type="button" disabled={saving} aria-label={'Удалить заявку ' + lead.name}
              onClick={() => setPendingDelete(lead.id)} style={{ ...btnR, padding: '6px 9px', fontSize: '11px' }}>
              <Trash2 size={12} />
            </button>
          )}
        </div>
      </article>
    );
  };

  const submitObjectDraft = async () => {
    if (!objectDraft?.lead) return;
    const result = await createProjectFromLead(objectDraft.lead, objectDraft.name);
    if (result?.error) {
      setObjectError(result.error);
      return;
    }
    setObjectDraft(null);
    setObjectError('');
  };

  return (
    <div className="cabinet-field-focus" onChange={() => { if (formError) setFormError(''); }} style={{ width: '100%', maxWidth: '100%', minWidth: 0, overflowX: 'auto' }}>
      <FormErrorNotice message={formError} onClose={() => setFormError('')} />
      {inScope && !sameCard && (showForm || !target) && (
        <div ref={pendingRef} tabIndex={-1} style={{...card, padding:12, color:C.text, overflowWrap:'anywhere', scrollMarginTop:88}}>
          <p role="status">{showForm ? 'Сохраните или закройте открытую форму для перехода к заявке.'
            : 'Заявки пока нет в доступном списке. Когда она появится, карточка откроется.'}</p>
          <button type="button" style={{...btnG, minHeight:44}} onClick={() => clearFocus(null)}>Отменить переход</button>
        </div>
      )}
      {showClientsTab && (
        <div role="tablist" aria-label="Разделы CRM" style={{alignItems:'center',flexWrap:'wrap', display: 'flex', gap: '8px', marginBottom: '14px' }}>
          <button type="button" role="tab" aria-selected={crmSection === 'leads'} onClick={() => setCrmSection('leads')} style={btnG}>Заявки</button>
          <button type="button" role="tab" aria-selected={crmSection === 'clients'} onClick={() => setCrmSection('clients')} style={btnG}>Заказчики</button>
        </div>
      )}
      {showClientsTab && crmSection === 'clients' ? (
        <ClientsPage
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          btnR={btnR}
          clients={clients}
          projects={projects}
          showForm={showForm}
          setShowForm={setShowForm}
          editingItem={editingItem}
          setEditingItem={setEditingItem}
          newClient={newClient}
          setNewClient={setNewClient}
          saveClient={saveClient}
          listSearch={listSearch}
          setListSearch={setListSearch}
          expandedClient={expandedClient}
          setExpandedClient={setExpandedClient}
          deleteClient={deleteClient}
          matchSearch={typeof matchSearch === 'function' ? matchSearch : () => true}
          isMobile={isMobile}
          API={API}
          uploadPhoto={uploadPhoto}
        />
      ) : null}
      {(!showClientsTab || crmSection === 'leads') && <>
      {objectDraft && (
        <div role="dialog" aria-label="Название объекта" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 80, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ ...card, padding: 16, width: 'min(420px, 100%)', background: C.bg || '#fff' }}>
            <b style={{ color: C.text }}>Название объекта</b>
            <input aria-label="Название объекта" value={objectDraft.name} onChange={event => setObjectDraft({ ...objectDraft, name: event.target.value })} style={{ ...inp, marginTop: 10, width: '100%', boxSizing: 'border-box' }} />
            {objectError && <p role="alert" style={{ color: C.danger }}>{objectError}</p>}
            <div style={{alignItems:'center',flexWrap:'wrap', display: 'flex', gap: 8, marginTop: 12 }}>
              <SubmitButton type="button" onClick={submitObjectDraft} style={btnO}>Создать объект</SubmitButton>
              <button type="button" onClick={() => { setObjectDraft(null); setObjectError(''); }} style={btnG}>Отмена</button>
            </div>
          </div>
        </div>
      )}
      {managerDay ? (
        <CrmDay summary={summary} counts={counts} attention={filters.attention} possibleOrders={possibleOrders}
          onNew={() => { setPossibleOrders(false); startNew(); }}
          onQueue={attention => {
            setPossibleOrders(false);
            setFilters(current => ({ ...current, attention }));
          }}/>
      ) : <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '18px' }}>
        <div>
          <h3 style={{ color: C.text, margin: 0, fontSize: compact ? '15px' : '16px', fontWeight: 800 }}>CRM — входящие заявки</h3>
          <p style={{ color: C.textSec, margin: '3px 0 0', fontSize: '12px' }}>Клиенты, поставщики и исполнители проходят проверку до выдачи роли.</p>
        </div>
        <button onClick={startNew} style={{ ...btnO, width: compact ? '100%' : 'auto', justifyContent: 'center', minHeight: compact ? '44px' : undefined }}>
          <Plus size={14} />Новая заявка
        </button>
      </div>

      <CrmSummary C={C} card={card} compact={compact} summary={summary} />
      </>}
      <PublicSiteLeadStats C={C} card={card} compact={compact} leads={publicSiteLeads} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <button type="button" ref={listRef} aria-pressed={!possibleOrders} onClick={() => setPossibleOrders(false)} style={{...btnG, scrollMarginTop:88}}>Обращения</button>
        <button type="button" aria-pressed={possibleOrders} onClick={() => setPossibleOrders(true)} style={btnG}>Возможные заказы</button>
        {!managerDay && <button type="button" onClick={() => setFilters(current => ({ ...current, attention: 'today' }))} style={btnG}>
          Ждут ответа сегодня: {summary.today}
        </button>}
      </div>
      {possibleOrders ? (
        <OpportunityCandidatesPanel API={API} C={C} compact={compact} />
      ) : (
      <>
      <CrmFilters
        C={C}
        inp={inp}
        btnG={btnG}
        compact={compact}
        managerDay={managerDay}
        filters={filters}
        setFilters={setFilters}
        leadTypes={LEAD_TYPES}
        responsibleOptions={responsibleOptions}
        sourceOptions={sourceOptions}
      />

      {showForm && (
        <section ref={formRef} tabIndex={-1} aria-label={editingItem ? 'Карточка заявки' : 'Новая заявка'}
          style={{ ...card, scrollMarginTop: '88px', padding: compact ? '14px' : '18px', marginBottom: '18px', maxWidth: '1180px', boxSizing: 'border-box' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', marginBottom: '14px' }}>
            <div>
              <b style={{ color: C.text, fontSize: '14px' }}>{editingItem ? 'Карточка заявки' : 'Новая заявка'}</b>
              <p style={{ color: C.textSec, margin: '3px 0 0', fontSize: '12px' }}>CRM хранит входные данные, документы и проверку. Роли выдаются отдельно через приглашение.</p>
            </div>
            <button onClick={() => { setShowForm(false); setEditingItem(null); }} style={{ ...btnG, padding: '7px 10px' }}><X size={13} />Закрыть</button>
          </div>

          {inviteResult?.link && inviteResult.leadId === editingItem?.id && (
            <div style={{ padding: '10px 12px', border: '1.5px solid ' + C.successBorder, backgroundColor: C.successLight, borderRadius: '8px', marginBottom: '12px' }}>
              <b style={{ color: C.success, fontSize: '12px' }}>Приглашение создано</b>
              {inviteResult.invite?.project_name && <p style={{margin:'4px 0'}}>Объект — {inviteResult.invite.project_name}</p>}
              <p style={{ color: C.text, margin: '4px 0 0', fontSize: '12px', overflowWrap: 'anywhere' }}>{inviteResult.link}</p>
            </div>
          )}

          <FormGrid compact={compact}>
            <select value={newLead.leadType || 'Клиент'} onChange={e => setNewLead({ ...newLead, leadType: e.target.value })} style={field(inp)}>{LEAD_TYPES.map(x => <option key={x}>{x}</option>)}</select>
            <select value={newLead.stage || 'Новый'} onChange={e => {
              if (e.target.value === 'Передан в объект' && !(newLead.projectId || editingItem?.projectId)) {
                setObjectError('Стадию «Передан в объект» можно поставить только после создания или привязки объекта');
                return;
              }
              setObjectError('');
              setNewLead({ ...newLead, stage: e.target.value });
            }} style={field(inp)}>{CRM_STAGES.map(x => <option key={x} disabled={x === 'Передан в объект' && !(newLead.projectId || editingItem?.projectId)}>{x}</option>)}</select>
            {objectError && <p role="alert" style={{ color: C.danger, fontSize: '12px' }}>{objectError}</p>}
            <input placeholder="Имя / компания *" value={newLead.name || ''} onChange={e => setNewLead({ ...newLead, name: e.target.value })} style={field(inp)} />
            <input placeholder="Телефон" value={newLead.phone || ''} onChange={e => setNewLead({ ...newLead, phone: phoneMask(e.target.value) })} style={field(inp)} />
            <input placeholder="Email" value={newLead.email || ''} onChange={e => setNewLead({ ...newLead, email: e.target.value })} style={field(inp)} />
            <input placeholder="Источник" value={newLead.source || ''} onChange={e => setNewLead({ ...newLead, source: e.target.value })} style={field(inp)} />
            {!editingItem && (
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', color: C.textSec, fontSize: '12px', minHeight: '38px' }}>
                <input type="checkbox" checked={Boolean(newLead.external)} onChange={e => setNewLead({ ...newLead, external: e.target.checked })} />
                Заявка с рекламы — сразу сообщить владельцу
              </label>
            )}
            <input placeholder="Тип работ / специализация" value={newLead.workType || ''} onChange={e => setNewLead({ ...newLead, workType: e.target.value })} style={field(inp)} />
            <input placeholder="Адрес / город" value={newLead.address || ''} onChange={e => setNewLead({ ...newLead, address: e.target.value })} style={field(inp)} />
            <input placeholder="Бюджет (₽)" type="number" step="any" value={newLead.budget || ''} onChange={e => setNewLead({ ...newLead, budget: e.target.value })} style={field(inp)} />
            <input placeholder="Площадь / объем" type="number" step="any" value={newLead.area || ''} onChange={e => setNewLead({ ...newLead, area: e.target.value })} style={field(inp)} />
            <select value={newLead.priority || 'Обычный'} onChange={e => setNewLead({ ...newLead, priority: e.target.value })} style={field(inp)}>{PRIORITIES.map(x => <option key={x}>{x}</option>)}</select>
            <select value={newLead.legalForm || ''} onChange={e => setNewLead({ ...newLead, legalForm: e.target.value })} style={field(inp)}>{LEGAL_FORMS.map(x => <option key={x} value={x}>{x || 'Тип контрагента'}</option>)}</select>
            <input placeholder="Ответственный" value={newLead.responsibleName || ''} onChange={e => setNewLead({ ...newLead, responsibleName: e.target.value })} list="crm-users" style={field(inp)} />
            <label className="form-date"><span>Следующий контакт · дд.мм.гггг</span><input title="Следующий контакт · ДД.ММ.ГГГГ" aria-label="Следующий контакт" placeholder="Следующий контакт" type="date" value={newLead.nextContactAt || ''} onChange={e => setNewLead({ ...newLead, nextContactAt: e.target.value })} style={field(inp)} /></label>
            <datalist id="crm-users">{safeList(users).map(u => <option key={u.id || u.name} value={u.name} />)}</datalist>
          </FormGrid>

          <SectionTitle C={C} title="Реквизиты и персональные данные" subtitle="Паспорт и банковские данные показываем только в карточке, не в списках." />
          <FormGrid compact={compact}>
            <input placeholder="ИНН" value={newLead.inn || ''} onChange={e => setNewLead({ ...newLead, inn: e.target.value })} style={field(inp)} />
            <input placeholder="КПП" value={newLead.kpp || ''} onChange={e => setNewLead({ ...newLead, kpp: e.target.value })} style={field(inp)} />
            <input placeholder="ОГРН / ОГРНИП" value={newLead.ogrn || ''} onChange={e => setNewLead({ ...newLead, ogrn: e.target.value })} style={field(inp)} />
            <input placeholder="Банк" value={newLead.bank || ''} onChange={e => setNewLead({ ...newLead, bank: e.target.value })} style={field(inp)} />
            <input placeholder="БИК" value={newLead.bik || ''} onChange={e => setNewLead({ ...newLead, bik: e.target.value })} style={field(inp)} />
            <input placeholder="Расчетный счет" value={newLead.bankAccount || ''} onChange={e => setNewLead({ ...newLead, bankAccount: e.target.value })} style={field(inp)} />
            <input placeholder="Корр. счет" value={newLead.corrAccount || ''} onChange={e => setNewLead({ ...newLead, corrAccount: e.target.value })} style={field(inp)} />
            <input placeholder="Подписант" value={newLead.signerName || ''} onChange={e => setNewLead({ ...newLead, signerName: e.target.value })} style={field(inp)} />
            <input placeholder="Основание подписи" value={newLead.signerBasis || ''} onChange={e => setNewLead({ ...newLead, signerBasis: e.target.value })} style={field(inp)} />
            <textarea placeholder="Юридический адрес" value={newLead.legalAddress || ''} onChange={e => setNewLead({ ...newLead, legalAddress: e.target.value })} style={{ ...field(inp), height: '70px', resize: 'vertical' }} />
            <textarea placeholder="Паспортные данные / данные физлица" value={newLead.passportData || ''} onChange={e => setNewLead({ ...newLead, passportData: e.target.value })} style={{ ...field(inp), height: '70px', resize: 'vertical' }} />
            <textarea placeholder="Предмет договора" value={newLead.contractSubject || ''} onChange={e => setNewLead({ ...newLead, contractSubject: e.target.value })} style={{ ...field(inp), height: '70px', resize: 'vertical' }} />
            <textarea placeholder="Причина отказа" value={newLead.lossReason || ''} onChange={e => setNewLead({ ...newLead, lossReason: e.target.value })} style={{ ...field(inp), height: '70px', resize: 'vertical' }} />
          </FormGrid>

          <textarea placeholder="Заметки" value={newLead.notes || ''} onChange={e => setNewLead({ ...newLead, notes: e.target.value })} style={{ ...field(inp), height: '86px', resize: 'vertical', marginTop: '10px' }} />
          {editingItem?.id && (
            <section aria-label="История смены статуса" style={{ marginTop: 12 }}>
              <b style={{ color: C.text, fontSize: 12 }}>История смены статуса</b>
              {safeList(details.stageHistory).length === 0 ? (
                <p style={{ color: C.textSec, fontSize: 12, margin: '6px 0 0' }}>Смена статуса ещё не записывалась.</p>
              ) : safeList(details.stageHistory).map(item => (
                <p key={item.id || item.changedAt} style={{ color: C.textSec, fontSize: 12, margin: '4px 0 0' }}>
                  {(item.fromStage || 'создание') + ' → ' + (item.toStage || '')}{item.changedBy ? ' · ' + item.changedBy : ''}{item.changedAt ? ' · ' + formatCrmDateTime(item.changedAt) : ''}
                </p>
              ))}
            </section>
          )}
          <div style={{ marginTop: '10px' }}>
            <PhotoAttachmentField
              C={C}
              btnG={btnG}
              value={newLead.photoUrl || ''}
              onChange={photoUrl => setNewLead({ ...newLead, photoUrl })}
              appendPhotos={appendPhotos}
              fileSrc={fileSrc}
              setShowPhotoModal={setShowPhotoModal}
              projectName={newLead.name || 'CRM'}
              context="crm-leads"
              title="Фото объекта / документов"
            />
          </div>

          <DocumentRecognitionPanel
            API={API}
            C={C}
            card={card}
            inp={inp}
            btnG={btnG}
            btnO={btnO}
            btnB={btnB}
            uploadPhoto={uploadPhoto}
            fileSrc={fileSrc}
            projectName={newLead.name || 'CRM'}
            context="crm-counterparty-documents"
            entityType={newLead.leadType || 'CRM'}
            currentFields={newLead}
            onApplyLead={patch => setNewLead(prev => ({ ...prev, ...patch }))}
            onCreateCrmDocument={editingItem?.id ? createRecognizedCrmDocument : null}
          />

          {editingItem?.id && (
            <div style={{ display: 'grid', gridTemplateColumns: compact ? '1fr' : '1.1fr .9fr', gap: '12px', marginTop: '14px' }}>
              <DocumentsPanel
                C={C}
                card={card}
                inp={inp}
                btnG={btnG}
                btnR={btnR}
                fileSrc={fileSrc}
                details={details}
                detailsLoading={detailsLoading}
                documentForm={documentForm}
                setDocumentForm={setDocumentForm}
                uploadCrmDocument={uploadCrmDocument}
                deleteCrmDocument={deleteCrmDocument}
              />
              {detailsLoading ? <p role="status">Загрузка задач…</p> : detailsError ? (
                <button type="button" onClick={() => loadDetails(editingItem.id)}>Не удалось загрузить карточку. Повторить</button>
              ) : <TasksPanel
                C={C}
                inp={inp}
                btnG={btnG}
                taskForm={taskForm}
                setTaskForm={setTaskForm}
                tasks={details.tasks}
                users={users}
                createTask={createTask}
                closeTask={closeTask}
              />}
            </div>
          )}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '15px' }}>
            <button onClick={saveCurrentLead} disabled={saving} style={{ ...btnO, minHeight: compact ? '44px' : undefined }}><Check size={14} />{saving ? 'Сохраняем...' : (editingItem ? 'Сохранить' : 'Создать')}</button>
            {editingItem?.id && newLead.leadType === 'Поставщик' && <SubmitButton onClick={() => approveSupplier({ ...newLead, id: editingItem.id })} style={btnG}><UserCheck size={14} />Одобрить поставщика</SubmitButton>}
            {editingItem?.id && ['Мастер', 'Бригадир', 'Субподрядчик'].includes(newLead.leadType) && <SubmitButton onClick={() => approveWorker({ ...newLead, id: editingItem.id }, newLead.leadType === 'Бригадир' ? 'бригадир' : (newLead.leadType === 'Субподрядчик' ? 'субподрядчик' : 'мастер'))} style={btnG}><Users size={14} />В исполнители</SubmitButton>}
            {editingItem?.id && ['Поставщик', 'Мастер', 'Бригадир', 'Субподрядчик', 'Клиент'].includes(newLead.leadType) && <SubmitButton onClick={() => createInviteForLead({ ...newLead, id: editingItem.id })} style={btnG}><UserCheck size={14} />Создать приглашение</SubmitButton>}
            {editingItem?.id && details.documents.length > 0 && <button onClick={() => transferDocumentsToProject({ ...newLead, id: editingItem.id })} style={btnG}><FileText size={14} />Документы в объект</button>}
          </div>
        </section>
      )}

      <div role="region" aria-label="Колонки воронки CRM" style={{ display: 'grid', gridTemplateColumns: compact ? '1fr' : `repeat(${Math.max(grouped.size, 1)}, minmax(220px, 1fr))`, gap: '12px', overflowX: compact ? 'hidden' : 'auto', alignItems: 'start', paddingRight: compact ? 0 : 16, paddingBottom: 8 }}>
        {managerDay && !grouped.size && <p style={{color:C.textSec}}>По выбранным условиям заявок нет</p>}
        {Array.from(grouped.entries()).map(([stage, items]) => {
          const [color, bg, border] = stageColor(stage);
          return (
            <section key={stage} style={{ minWidth: compact ? 0 : '220px' }}>
              <div style={{ padding: '9px 11px', backgroundColor: bg, border: '1.5px solid ' + border, borderRadius: '8px', marginBottom: '10px', display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                <b style={{ color, fontSize: '12px', overflowWrap: 'anywhere' }}>{stage}</b>
                <span style={{ color: C.textSec, fontSize: '11px' }}>{items.length}</span>
              </div>
              {items.length ? items.map(renderLeadCard) : <div style={{ ...card, padding: '14px', color: C.textMuted, fontSize: '12px', borderStyle: 'dashed' }}>Заявок нет</div>}
            </section>
          );
        })}
      </div>
      </>
      )}
      </>}
    </div>
  );
}

function PublicSiteLeadStats({ C, card, compact, leads }) {
  const [period, setPeriod] = React.useState('30');
  const filtered = React.useMemo(() => {
    if (period === 'all') return leads;
    const cutoff = Date.now() - Number(period) * 24 * 60 * 60 * 1000;
    return leads.filter(lead => {
      const createdAt = Date.parse(lead.createdAt || '');
      return Number.isFinite(createdAt) && createdAt >= cutoff;
    });
  }, [leads, period]);

  const campaigns = React.useMemo(() => {
    const groups = new Map();
    filtered.forEach(lead => {
      const source = String(lead.source || '').trim();
      const channel = source.includes(' / ') ? source.split(' / ').slice(1).join(' / ').trim() : '';
      let label = channel;
      if (!label) {
        const text = String(lead.notes || '');
        const utmLine = text.split(/\r?\n/).find(line => line.trim().startsWith('UTM:')) || '';
        const values = Object.fromEntries(
          [...utmLine.matchAll(/(utm_source|utm_medium|utm_campaign)=([^·\n]+)/g)]
            .map(([, key, value]) => [key, value.trim()]),
        );
        label = values.utm_campaign
          ? [values.utm_campaign, values.utm_source, values.utm_medium].filter(Boolean).join(' · ')
          : (values.utm_source || values.utm_medium)
            ? [values.utm_source, values.utm_medium].filter(Boolean).join(' · ')
            : (source || 'Без UTM-метки');
      }
      groups.set(label, (groups.get(label) || 0) + 1);
    });
    return [...groups.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ru'));
  }, [filtered]);

  if (!leads.length) return null;
  const converted = filtered.filter(lead => ['Договор', 'Передан в объект'].includes(lead.stage) || Boolean(lead.projectId)).length;
  const rejected = filtered.filter(lead => lead.stage === 'Отказ').length;
  const active = filtered.filter(lead => !['Новый', 'Договор', 'Передан в объект', 'Отказ'].includes(lead.stage || 'Новый') && !lead.projectId).length;
  const metrics = [
    { label: 'Заявок с сайта', value: filtered.length, color: C.text },
    { label: 'В работе', value: active, color: C.accent },
    { label: 'Стали объектом / договором', value: converted, color: C.success },
    { label: 'Отказ', value: rejected, color: C.textSec },
  ];
  const buttonStyle = (selected) => ({
    border: `1px solid ${selected ? (C.accent || '#f97316') : C.border}`,
    color: selected ? (C.accent || '#f97316') : C.textSec,
    background: selected ? (C.accentLight || 'rgba(249,115,22,.1)') : 'transparent',
    borderRadius: '8px', padding: '6px 10px', minHeight: '36px', cursor: 'pointer', font: 'inherit',
  });

  return (
    <section aria-labelledby="public-site-lead-stats-title" style={{ ...card, padding: compact ? '12px' : '14px', marginBottom: '12px', minWidth: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
        <div>
          <h4 id="public-site-lead-stats-title" style={{ color: C.text, fontSize: '14px', margin: 0 }}>Заявки с сайта</h4>
          <p style={{ color: C.textSec, fontSize: '11px', margin: '3px 0 0' }}>Считаются отправленные формы, а не просмотры страниц.</p>
        </div>
        <div role="group" aria-label="Период статистики заявок с сайта" style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {[['30', '30 дней'], ['90', '90 дней'], ['all', 'Всё время']].map(([value, label]) => (
            <button key={value} type="button" aria-pressed={period === value} onClick={() => setPeriod(value)} style={buttonStyle(period === value)}>{label}</button>
          ))}
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: compact ? 'repeat(2,minmax(0,1fr))' : 'repeat(4,minmax(0,1fr))', gap: '8px' }}>
        {metrics.map(metric => (
          <div key={metric.label} style={{ border: `1px solid ${C.border}`, borderRadius: '8px', padding: '9px', minWidth: 0 }}>
            <span style={{ display: 'block', color: C.textSec, fontSize: '10px', lineHeight: 1.35, marginBottom: '4px' }}>{metric.label}</span>
            <b style={{ color: metric.color, fontSize: '15px' }}>{metric.value}</b>
          </div>
        ))}
      </div>
      {campaigns.length > 0 && (
        <div style={{ marginTop: '10px' }}>
          <b style={{ display: 'block', color: C.text, fontSize: '11px', marginBottom: '5px' }}>Источники и кампании</b>
          <div style={{ display: 'grid', gap: '4px' }}>
            {campaigns.slice(0, 8).map(([label, count]) => (
              <div key={label} style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', color: C.textSec, fontSize: '11px', minWidth: 0 }}>
                <span style={{ overflowWrap: 'anywhere' }}>{label}</span><b style={{ color: C.text, flex: '0 0 auto' }}>{count}</b>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function CrmSummary({ C, card, compact, summary }) {
  const money = (value) => formatRub(Number(value || 0));
  const items = [
    { label: 'Всего заявок', value: summary.total, color: C.text },
    { label: 'В работе', value: summary.open, color: C.accent },
    { label: 'На сегодня', value: summary.today, color: C.warning },
    { label: 'Просрочено', value: summary.overdue, color: C.danger },
    { label: 'Без ответственного', value: summary.noResponsible, color: C.warning },
    { label: 'Потенциал', value: money(summary.budget), color: C.success },
  ];
  return (
    <div style={{ display: 'grid', gridTemplateColumns: compact ? 'repeat(2,minmax(0,1fr))' : 'repeat(6,minmax(120px,1fr))', gap: '10px', marginBottom: '12px' }}>
      {items.map(item => (
        <div key={item.label} style={{ ...card, padding: compact ? '10px' : '12px', minWidth: 0 }}>
          <span style={{ color: C.textSec, fontSize: '11px', display: 'block', marginBottom: '4px' }}>{item.label}</span>
          <b style={{ color: item.color, fontSize: compact ? '15px' : '16px', overflowWrap: 'anywhere' }}>{item.value}</b>
        </div>
      ))}
      {summary.visible !== summary.total && (
        <div style={{ ...card, padding: compact ? '10px' : '12px', minWidth: 0, borderColor: C.infoBorder || C.border }}>
          <span style={{ color: C.textSec, fontSize: '11px', display: 'block', marginBottom: '4px' }}>Показано</span>
          <b style={{ color: C.info || C.accent, fontSize: compact ? '15px' : '16px' }}>{summary.visible}</b>
        </div>
      )}
    </div>
  );
}

function CrmFilters({ managerDay, C, inp, btnG, compact, filters, setFilters, leadTypes, responsibleOptions, sourceOptions = [] }) {
  const update = (patch) => setFilters(current => ({ ...current, ...patch }));
  const reset = () => setFilters({ search: '', leadType: '', responsibleName: '', attention: '', source: '' });
  return (
    <div style={{ display: 'grid', gridTemplateColumns: compact ? '1fr' : 'minmax(180px,1.2fr) repeat(4,minmax(130px,1fr)) auto', gap: '8px', alignItems: 'center', marginBottom: '14px' }}>
      <label style={{ position: 'relative', display: 'block' }}>
        <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: C.textMuted }} />
        <input
          aria-label="Поиск заявок"
          value={filters.search}
          onChange={event => update({ search: event.target.value })}
          placeholder="Поиск: клиент, телефон, объект, источник"
          style={{ ...inp, marginBottom: 0, paddingLeft: '32px', width: '100%', boxSizing: 'border-box' }}
        />
      </label>
      <select aria-label="Тип заявки" value={filters.leadType} onChange={event => update({ leadType: event.target.value })} style={field(inp)}>
        <option value="">Все типы</option>
        {leadTypes.map(type => <option key={type}>{type}</option>)}
      </select>
      <select aria-label="Источник" value={filters.source || ''} onChange={event => update({ source: event.target.value })} style={field(inp)}>
        <option value="">Все источники</option>
        {sourceOptions.map(source => <option key={source} value={source}>{source}</option>)}
      </select>
      <select aria-label="Ответственный" value={filters.responsibleName} onChange={event => update({ responsibleName: event.target.value })} style={field(inp)}>
        <option value="">Все ответственные</option>
        {responsibleOptions.map(name => <option key={name}>{name}</option>)}
      </select>
      <select aria-label="Состояние заявки" value={filters.attention} onChange={event => update({ attention: event.target.value })} style={field(inp)}>
        <option value="">Все состояния</option>
        {managerDay && <option value="fresh">Новые</option>}
        <option value="overdue">Просрочено</option>
        <option value="today">На сегодня</option>
        <option value="noResponsible">Без ответственного</option>
        <option value="noDocuments">Нет документов</option>
        <option value="openTasks">Есть задачи</option>
      </select>
      <button onClick={reset} style={{ ...btnG, justifyContent: 'center', minHeight: compact ? '42px' : undefined }}>
        <Filter size={13} />Сброс
      </button>
    </div>
  );
}

function miniBadge(color, bg, border) {
  return {
    color,
    backgroundColor: bg,
    border: '1px solid ' + border,
    borderRadius: '999px',
    padding: '2px 6px',
    fontSize: '10px',
    fontWeight: 700,
  };
}

function FormGrid({ compact, children }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: compact ? '1fr' : 'repeat(3,minmax(180px,1fr))', gap: '10px' }}>
      {children}
    </div>
  );
}

function SectionTitle({ C, title, subtitle }) {
  return (
    <div style={{ margin: '16px 0 10px' }}>
      <b style={{ color: C.text, fontSize: '13px' }}>{title}</b>
      <p style={{ color: C.textSec, margin: '2px 0 0', fontSize: '11px' }}>{subtitle}</p>
    </div>
  );
}

function DocumentsPanel({ C, inp, btnG, btnR, fileSrc, details, detailsLoading, documentForm, setDocumentForm, uploadCrmDocument, deleteCrmDocument }) {
  return (
    <div style={{ border: '1.5px solid ' + C.border, borderRadius: '8px', padding: '12px', backgroundColor: C.bg }}>
      <SectionTitle C={C} title="Документы сделки" subtitle="Смета, КП, договор, реквизиты, паспортные данные, ТЗ." />
      <div className="grid-2-mobile-1" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '8px' }}>
        <select value={documentForm.docType} onChange={e => setDocumentForm({ ...documentForm, docType: e.target.value })} style={field(inp)}>{DOCUMENT_TYPES.map(x => <option key={x}>{x}</option>)}</select>
        <input placeholder="Название" value={documentForm.title} onChange={e => setDocumentForm({ ...documentForm, title: e.target.value })} style={field(inp)} />
        <input placeholder="Номер" value={documentForm.number} onChange={e => setDocumentForm({ ...documentForm, number: e.target.value })} style={field(inp)} />
        <label className="form-date"><span>Дата документа · дд.мм.гггг</span><input title="Дата документа · ДД.ММ.ГГГГ" aria-label="Дата документа" type="date" value={documentForm.docDate} onChange={e => setDocumentForm({ ...documentForm, docDate: e.target.value })} style={field(inp)} /></label>
      </div>
      <label style={{ ...btnG, display: 'inline-flex', cursor: 'pointer', marginBottom: '10px' }}>
        <Upload size={13} />Загрузить файл
        <input type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,image/*" style={{ display: 'none' }} onChange={async e => { if (e.target.files?.[0]) await uploadCrmDocument(e.target.files[0]); e.target.value = ''; }} />
      </label>
      {detailsLoading && <p style={{ color: C.textMuted, fontSize: '12px' }}>Загружаем документы...</p>}
      {safeList(details.documents).map(doc => (
        <div key={doc.id} style={{ padding: '8px 0', borderTop: '1px solid ' + C.border, display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'center' }}>
          <div style={{ minWidth: 0 }}>
            <b style={{ color: C.text, fontSize: '12px', display: 'block', overflowWrap: 'anywhere' }}><FileText size={12} /> {doc.docType || 'Документ'} · {doc.title || 'без названия'}</b>
            <p style={{ color: C.textSec, margin: '2px 0 0', fontSize: '11px' }}>{[doc.number, formatRuDate(doc.docDate), doc.status].filter(Boolean).join(' · ')}</p>
          </div>
          <div style={{ display: 'flex', gap: '5px', flex: '0 0 auto' }}>
            {doc.fileUrl && <a href={fileSrc ? fileSrc(doc.fileUrl) : doc.fileUrl} target="_blank" rel="noreferrer" style={{ ...btnG, padding: '5px 8px', fontSize: '11px', textDecoration: 'none' }}>Файл</a>}
            <button aria-label="Удалить запись" title="Удалить запись" onClick={() => deleteCrmDocument(doc.id)} style={{ ...btnR, padding: '5px 8px', fontSize: '11px' }}><Trash2 size={11} /></button>
          </div>
        </div>
      ))}
      {!detailsLoading && safeList(details.documents).length === 0 && <p style={{ color: C.textMuted, fontSize: '12px', margin: 0 }}>Документы еще не загружены</p>}
    </div>
  );
}

function TasksPanel({ C, inp, btnG, taskForm, setTaskForm, tasks, users, createTask, closeTask }) {
  return (
    <div style={{ border: '1.5px solid ' + C.border, borderRadius: '8px', padding: '12px', backgroundColor: C.bg }}>
      <SectionTitle C={C} title="Следующие шаги" subtitle="Звонки, КП, замер, запрос документов." />
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 130px', gap: '8px', marginBottom: '8px' }}>
        <input placeholder="Задача" value={taskForm.title} onChange={e => setTaskForm({ ...taskForm, title: e.target.value })} style={field(inp)} />
        <label className="form-date"><span>Срок выполнения · дд.мм.гггг</span><input title="Срок выполнения · ДД.ММ.ГГГГ" aria-label="Срок выполнения" type="date" value={taskForm.dueDate} onChange={e => setTaskForm({ ...taskForm, dueDate: e.target.value })} style={field(inp)} /></label>
        <input placeholder="Ответственный" value={taskForm.assignedTo} onChange={e => setTaskForm({ ...taskForm, assignedTo: e.target.value })} list="crm-task-users" style={field(inp)} />
        <SubmitButton onClick={createTask} style={{ ...btnG, justifyContent: 'center' }}><ClipboardList size={13} />Добавить</SubmitButton>
        <datalist id="crm-task-users">{safeList(users).map(u => <option key={u.id || u.name} value={u.name} />)}</datalist>
      </div>
      {safeList(tasks).map(task => (
        <div key={task.id} style={{ padding: '8px 0', borderTop: '1px solid ' + C.border, display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
          <div>
            <b style={{ color: C.text, fontSize: '12px' }}>{task.title}</b>
            <p style={{ color: C.textSec, margin: '2px 0 0', fontSize: '11px' }}>{[formatCrmDateTime(task.dueDate), task.assignedTo, task.status].filter(Boolean).join(' · ')}</p>
          </div>
          {task.status !== 'Закрыта' && <button aria-label="Завершить задачу" title="Завершить задачу" onClick={() => closeTask(task)} style={{ ...btnG, padding: '5px 8px', fontSize: '11px' }}><Check size={11} /></button>}
        </div>
      ))}
      {safeList(tasks).length === 0 && <p style={{ color: C.textMuted, fontSize: '12px', margin: 0 }}>Задач нет</p>}
    </div>
  );
}
