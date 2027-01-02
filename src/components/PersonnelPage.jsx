import { checkedWrite } from '../utils/checkedWrite';
import { confirmAction } from '../utils/actionDialogs';
import SubmitButton from './common/SubmitButton';
import {signedPiecework} from '../utils/signedPiecework';
import React from 'react';
import { staffAssignment } from '../features/personnel/StaffAssignmentSummary';
import StaffProfileSections from '../features/personnel/StaffProfileSections';
import StaffLifecycleDialog from '../features/personnel/StaffLifecycleDialog';
import { loadStaffLifecycle, staffIsFired } from '../features/personnel/staffLifecycle';
import { Check, CheckCircle, ChevronDown, ChevronUp, Edit2, Eye, FileText, Plus, Search, Trash2, X } from 'lucide-react';
import DocumentRecognitionPanel from './DocumentRecognitionPanel';
import TimesheetPrintPanel from '../features/personnel/TimesheetPrintPanel';
import { canEditTimesheet } from '../features/personnel/personnelActions';
import { daysInMonthFor, payrollMonthNow } from '../utils/appRuntimeUtils';
import { useCompanyPdContext } from '../features/pd-consent/useCompanyPdContext';
import { ruCount } from '../utils/ruPlural';
import { formatRub } from '../utils/formatMoney';
import { estimatePackageNames } from '../utils/estimatePackageOptions';
import {
  profileForDocument,
  profileNeedsReveal,
  promptPersonalDataReason,
  revealMasterProfile,
  revealStaffCard,
} from '../utils/personalDataAccess';

const STAFF_SORT_GROUPS = [
  { key: 'management', label: 'Руководство', hint: 'директор, замы' },
  { key: 'engineering', label: 'ИТР / прорабы', hint: 'прорабы, инженеры, сметчики' },
  { key: 'masters', label: 'Мастера', hint: 'мастера, бригадиры' },
  { key: 'contractors', label: 'Субподрядчики', hint: 'ИП, ООО, подрядчики' },
  { key: 'supply', label: 'Снабжение / склад', hint: 'снабженцы, кладовщики' },
  { key: 'accounting', label: 'Бухгалтерия', hint: 'бухгалтерия, офис' },
  { key: 'other', label: 'Прочие', hint: 'без категории' },
];

const staffGroupOrder = STAFF_SORT_GROUPS.reduce((acc, group, index) => ({ ...acc, [group.key]: index }), {});
const staffCollator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });

const normalizeStaffText = (value) => String(value || '')
  .toLowerCase()
  .replaceAll('ё', 'е')
  .replace(/[_-]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const staffTextHas = (text, words) => words.some(word => text.includes(word));

const loginEmail = value => String(value || '').trim().toLowerCase();

function onboardingMatches(staff, draft, companyContext) {
  const companyId = Number(companyContext?.selectedCompanyId);
  if (companyContext?.mode !== 'company' || !(companyId > 0)) return [];
  const email = loginEmail(draft.email || draft.emailWork);
  const name = normalizeStaffText(draft.name);
  if (!email && !name) return [];
  return staff.flatMap(row => {
    if (Number(row.companyId) !== companyId || !(Number(row.id) > 0)) return [];
    const sameEmail = Boolean(email) && [row.accessEmail, row.emailWork, row.emailPersonal]
      .some(value => loginEmail(value) === email);
    if (!sameEmail && !(name && name === normalizeStaffText(row.name))) return [];
    return [{row, sameEmail}];
  }).sort((a, b) => Number(b.sameEmail) - Number(a.sameEmail));
}

const getStaffGroupKey = (staffRow = {}) => {
  const text = normalizeStaffText([
    staffRow.systemRole,
    staffRow.role,
    staffRow.specialization,
    staffRow.category,
    staffRow.employmentType,
    staffRow.brigade,
  ].filter(Boolean).join(' '));

  if (staffTextHas(text, ['директор', 'зам директора', 'замдиректора', 'руководитель', 'управляющий'])) return 'management';
  if (staffTextHas(text, ['прораб', 'главный инженер', 'инженер', 'сметчик', 'пто', 'технадзор', 'стройконтроль'])) return 'engineering';
  if (staffTextHas(text, ['мастер', 'бригадир', 'отделочник', 'электрик', 'сантехник', 'монтажник', 'штукатур', 'маляр', 'плиточник'])) return 'masters';
  if (staffTextHas(text, ['субподрядчик', 'подрядчик', 'самозанятый', 'ип', 'ооо', 'организация'])) return 'contractors';
  if (staffTextHas(text, ['снабженец', 'снабжение', 'кладовщик', 'склад', 'логист'])) return 'supply';
  if (staffTextHas(text, ['бухгалтер', 'кассир', 'офис', 'кадры', 'юрист', 'документооборот'])) return 'accounting';
  return 'other';
};

const compareStaffRows = (a, b) => {
  const groupDiff = (staffGroupOrder[getStaffGroupKey(a)] ?? 99) - (staffGroupOrder[getStaffGroupKey(b)] ?? 99);
  if (groupDiff !== 0) return groupDiff;
  const specializationDiff = staffCollator.compare(a.specialization || a.category || '', b.specialization || b.category || '');
  if (specializationDiff !== 0) return specializationDiff;
  const roleDiff = staffCollator.compare(a.role || '', b.role || '');
  if (roleDiff !== 0) return roleDiff;
  return staffCollator.compare(a.name || '', b.name || '');
};

export default function PersonnelPage({
  C,
  ROLE_GROUPS,
  ROLE_LABELS,
  PD_CONSENT_TEXT,
  API,
  addStaffDoc,
  buildContractContent,
  buildPositionInstructionContent,
  btnB,
  btnG,
  btnO,
  btnR,
  calcSalary,
  card,
  contracts,
  companyContext,
  createStaffAccessFromPrompt,
  currentUser,
  daysInMonth,
  deleteStaff,
  disableStaffLogin,
  restoreStaff,
  editingItem,
  expandedMaster,
  expandedMasterProject,
  expandedPieceworkProject,
  expandedStaffId,
  estimatesList = [],
  fileSrc,
  findUserForStaff,
  fmtMeasure,
  inp,
  interimActs,
  isMobile = false,
  listSearch,
  linkCurrentUserToStaff,
  linkExistingUserToStaff,
  selectExistingUserToStaff,
  masterProfiles,
  masterRatings,
  matchSearch,
  newStaff,
  newStaffDoc,
  openStaffProfile,
  pdConsents,
  personnelTab,
  piecework,
  projects,
  ratemaster,
  resetStaffAccessPassword,
  roleColor,
  saveStaff,
  setEditingItem,
  setExpandedMaster,
  setExpandedMasterProject,
  setExpandedPieceworkProject,
  setListSearch,
  setNewStaff,
  setNewStaffDoc,
  setPersonnelTab,
  setShowForm,
  setShowPhotoModal,
  setShowStaffDocForm,
  setStaffProfile,
  setStaffExpandedSections,
  showForm,
  showPreview,
  showStaffDocForm,
  staff,
  staffExpandedSections,
  staffProfile,
  staffProfileLoading,
  tbl,
  tblC,
  tblH,
  timesheet,
  toggleDay,
  uploadPhoto,
  users,
  workJournal,
  workedDays,
}) {
  const payrollAllowed = !['зам_директора', 'главный_инженер'].includes(companyContext?.selectedCompany?.role || currentUser?.role);
  const pdContext = useCompanyPdContext(API);
  const [staffGroupFilter, setStaffGroupFilter] = React.useState('all');
  const [lifecycleAction, setLifecycleAction] = React.useState(null);
  const [lifecyclePreview, setLifecyclePreview] = React.useState(null);
  const [lifecycleBusy, setLifecycleBusy] = React.useState(false);
  const [lifecyclePreviewStatus, setLifecyclePreviewStatus] = React.useState('loading');
  const openLifecycle = async (row, action) => {
    setLifecycleAction({row, action});
    setLifecyclePreview(null);
    setLifecyclePreviewStatus('loading');
    try {
      setLifecyclePreview(await loadStaffLifecycle(API, row.id));
      setLifecyclePreviewStatus('ready');
    } catch (error) {
      setLifecyclePreview(null);
      setLifecyclePreviewStatus('error');
    }
  };
  const closeLifecycle = () => {
    if (lifecycleBusy) return;
    setLifecycleAction(null);
    setLifecyclePreview(null);
    setLifecyclePreviewStatus('loading');
  };
  const confirmLifecycle = async () => {
    if (!lifecycleAction || lifecycleBusy || lifecyclePreviewStatus !== 'ready') return;
    setLifecycleBusy(true);
    try {
      if (lifecycleAction.action === 'disable-login') await disableStaffLogin(lifecycleAction.row.id);
      else if (lifecycleAction.action === 'restore') await restoreStaff(lifecycleAction.row.id);
      else await deleteStaff(lifecycleAction.row.id);
      setLifecycleAction(null);
      setLifecyclePreview(null);
      setLifecyclePreviewStatus('loading');
    } finally {
      setLifecycleBusy(false);
    }
  };
  const [staffOpenGroups, setStaffOpenGroups] = React.useState({});
  const [linkingCurrentUser, setLinkingCurrentUser] = React.useState(false);
  const workPayTotal = (work) => Number(work.executionTotal ?? work.execution_total ?? 0);
  const [revealedProfiles, setRevealedProfiles] = React.useState({});
  const [revealedStaff, setRevealedStaff] = React.useState({});
  const [timesheetMonth, setTimesheetMonth] = React.useState(() => {
    const firstIso = (daysInMonth || []).find(day => /^\d{4}-\d{2}-\d{2}$/.test(String(day)));
    return firstIso ? String(firstIso).slice(0, 7) : payrollMonthNow();
  });
  const timesheetDays = daysInMonthFor(timesheetMonth);
  const emptyStaffForm = () => ({name:'',role:'',phone:'',salary:'',project:'',payType:'оклад',email:'',password:'',systemRole:'',lastName:'',firstName:'',middleName:'',birthDate:'',citizenship:'РФ',address:'',photoUrl:'',emailWork:'',emailPersonal:'',phoneExtra:'',passportSeries:'',passportNumber:'',passportIssuedBy:'',passportIssuedDate:'',inn:'',snils:'',specialization:'',category:'',employmentType:'',hiredDate:'',firedDate:'',status:'Активен',brigade:'',bankAccount:'',bankName:'',bankBik:'',bankCorr:'',ogrnip:'',cardNumber:'',signatureUrl:'',notes:'',assignedProjects:[],assignedPackages:[]});
  const showSecrets = async (loader) => {
    const reason = await promptPersonalDataReason();
    if (!reason) return null;
    try {
      return await loader(reason);
    } catch (error) {
      alert(error.message || 'Не удалось показать персональные данные');
      return null;
    }
  };
  const openPersonalDocument = (profile, purpose, render, title) => {
    const open = (full) => showPreview(render(full), title);
    if (!profileNeedsReveal(profile)) {
      open(profile);
      return;
    }
    profileForDocument(API, profile, purpose).then(open).catch((error) => {
      alert(error.message || 'Не удалось подготовить документ');
    });
  };
  const appendStaffNote = (current, line) => {
    const base = String(current || '').trim();
    const addition = String(line || '').trim();
    if (!addition || base.includes(addition)) return base;
    return base ? base + '\n' + addition : addition;
  };
  const splitPassportData = (value = '') => {
    const match = String(value).match(/(\d{4})\s*(\d{6})/);
    return { passportSeries: match?.[1] || '', passportNumber: match?.[2] || '' };
  };
  const splitFullName = (value = '') => {
    const parts = String(value || '').replace(/^(?:ИП|ООО|АО|ПАО|ЗАО)\s+/i, '').trim().split(/\s+/).filter(Boolean);
    return {
      lastName: parts[0] || '',
      firstName: parts[1] || '',
      middleName: parts.slice(2).join(' '),
      name: parts.slice(0, 3).join(' '),
    };
  };
  const employmentTypeFromRecognition = (legalForm = '', docType = '') => {
    const text = (legalForm + ' ' + docType).toLowerCase();
    if (text.includes('самозан')) return 'Самозанятый';
    if (text.includes('ип')) return 'ИП';
    if (text.includes('юр') || text.includes('ооо')) return 'ООО';
    if (text.includes('физ')) return 'ГПХ';
    return '';
  };
  const staffPatchFromRecognition = (result, current = {}) => {
    const extracted = result?.extracted || {};
    const passport = splitPassportData(extracted.passportData);
    const employmentType = employmentTypeFromRecognition(extracted.legalForm, extracted.docType);
    let notes = current.notes || '';
    if (extracted.contractSubject) notes = appendStaffNote(notes, 'Предмет договора: ' + extracted.contractSubject);
    if (extracted.passportData && (!passport.passportSeries || !passport.passportNumber)) notes = appendStaffNote(notes, 'Паспортные данные: ' + extracted.passportData);
    const patch = {
      inn: extracted.inn || '',
      bankAccount: extracted.bankAccount || '',
      bankName: extracted.bank || '',
      bankBik: extracted.bik || '',
      bankCorr: extracted.corrAccount || '',
      ogrnip: extracted.ogrn || '',
      specialization: extracted.workType || '',
      role: extracted.workType || '',
      employmentType,
      passportSeries: passport.passportSeries,
      passportNumber: passport.passportNumber,
      notes,
    };
    if (extracted.counterpartyName && !current.name) Object.assign(patch, splitFullName(extracted.counterpartyName));
    return Object.fromEntries(Object.entries(patch).filter(([, value]) => value));
  };
  const applyStaffRecognition = (result) => {
    setNewStaff(prev => ({ ...prev, ...staffPatchFromRecognition(result, prev) }));
    setStaffExpandedSections(prev => ({ ...prev, docs: true, finance: true, extra: true }));
  };
  const applyStaffDocRecognition = (result) => {
    const extracted = result?.extracted || {};
    const titleParts = [extracted.docType, extracted.number ? '№ ' + extracted.number : '', extracted.counterpartyName].filter(Boolean);
    const notes = [extracted.contractSubject ? 'Предмет договора: ' + extracted.contractSubject : '', extracted.amount ? 'Сумма: ' + extracted.amount : ''].filter(Boolean).join('\n');
    setNewStaffDoc(prev => ({
      ...prev,
      docType: extracted.docType || prev.docType,
      title: titleParts.join(' ') || extracted.documentTitle || prev.title,
      fileUrl: result?.fileUrl || prev.fileUrl,
      signedAt: extracted.docDate || prev.signedAt,
      notes: appendStaffNote(prev.notes, notes),
    }));
  };
  const normalizeAccessList = (value) => Array.isArray(value) ? value.filter(Boolean) : [];
  const staffWorkScope = (s) => {
    const packages = staffAssignment(s).packages ?? normalizeAccessList(s.assignedPackages || s.assigned_packages);
    return packages[0] || s.specialization || s.category || s.brigade || s.project || 'Без специализации';
  };
  const staffSectionsForGroup = (group) => {
    if (!['masters', 'contractors'].includes(group.key)) return [{ key: 'all', label: '', rows: group.rows }];
    const sections = new Map();
    group.rows.forEach((row) => {
      const scope = staffWorkScope(row);
      if (!sections.has(scope)) sections.set(scope, []);
      sections.get(scope).push(row);
    });
    return [...sections.entries()]
      .sort(([a], [b]) => staffCollator.compare(a, b))
      .map(([label, rows]) => ({ key: label, label, rows: rows.slice().sort(compareStaffRows) }));
  };
  const openStaffEdit = (s) => {
    const assignment = staffAssignment(s);
    const access = assignment.linked ? findUserForStaff(s) : null;
    const accessProject = s.project || '';
    const email = (assignment.linked && s.accessEmail) || access?.email || s.emailWork || s.email || '';
    const assignedProjects = assignment.projects ?? normalizeAccessList(s.assignedProjects || s.assigned_projects);
    const assignedPackages = assignment.packages ?? normalizeAccessList(s.assignedPackages || s.assigned_packages);
    setEditingItem(s);
    setNewStaff({
      ...emptyStaffForm(),
      ...s,
      salary: String(s.salary || ''),
      project: accessProject,
      email: email || s.emailPersonal || '',
      emailWork: email,
      password: '',
      systemRole: assignment.role || s.systemRole || '',
      assignedProjects: assignment.linked || assignedProjects.length ? assignedProjects : (accessProject ? [accessProject] : []),
      assignedPackages
    });
    setStaffExpandedSections(prev => ({...prev, access: true}));
    setShowForm(true);
  };
  const packageOptionsForProjects = (projectNames=[]) => {
    return estimatePackageNames(estimatesList, { projectNames: Array.isArray(projectNames) ? projectNames : [] });
  };
  const accessProjectRoles = ['прораб','технадзор','стройконтроль','мастер','субподрядчик','бригадир','снабженец','кладовщик'];
  const packageAccessRoles = ['мастер','субподрядчик','бригадир','прораб','главный_инженер'];
  const formGrid2 = {display:'grid',gridTemplateColumns:isMobile?'1fr':'1fr 1fr',gap:'10px'};
  const formGrid3 = {display:'grid',gridTemplateColumns:isMobile?'1fr':'1fr 1fr 1fr',gap:'10px'};
  const fullWidthInput = {...inp,marginBottom:0,gridColumn:isMobile?'auto':'span 2'};
  const staffProfileGrid = {display:'grid',gridTemplateColumns:isMobile?'1fr':'repeat(auto-fit,minmax(200px,1fr))',gap:'10px',marginBottom:'14px'};
  const staffProfileDocsGrid = {display:'grid',gridTemplateColumns:isMobile?'1fr':'1fr 1fr',gap:'14px'};
  const staffDocumentFormGrid = {display:'grid',gridTemplateColumns:isMobile?'1fr':'1fr 1fr',gap:'6px',marginBottom:'6px'};
  const staffDocumentFileGrid = {display:'grid',gridTemplateColumns:isMobile?'1fr':'1fr 1fr 1fr',gap:'6px',marginBottom:'6px'};
  const renderStaffSections = s => (
    <StaffProfileSections
      key={JSON.stringify([companyContext?.mode, companyContext?.selectedCompanyId, s.companyId, s.id])}
      row={s} companyContext={companyContext} C={C}
      data={staffProfileLoading ? <p>Загрузка данных…</p> : !staffProfile ? <p>Не удалось загрузить данные</p> : (
        <div style={staffProfileGrid}>
          <div style={{padding:'10px',backgroundColor:C.bgWhite,borderRadius:'8px',border:'1px solid '+C.border}}><p style={{margin:0,fontSize:'10px',color:C.textSec}}>Тип занятости</p><b style={{fontSize:'12px',color:C.text}}>{s.employmentType||'не указан'}</b></div>
          {!isMobile && <div style={{padding:'10px',backgroundColor:C.bgWhite,borderRadius:'8px',border:'1px solid '+C.border}}><p style={{margin:0,fontSize:'10px',color:C.textSec}}>Паспорт</p><b style={{fontSize:'12px',color:C.text}}>{(revealedStaff[s.id]?.passportSeries ?? s.passportSeries)||(revealedStaff[s.id]?.passportNumber ?? s.passportNumber)?((revealedStaff[s.id]?.passportSeries ?? s.passportSeries)+' '+(revealedStaff[s.id]?.passportNumber ?? s.passportNumber)):'не заполнен'}</b> {(s.passportSeries || s.passportNumber) && <button type="button" onClick={() => showSecrets((reason) => revealStaffCard(API, s.id, {reason})).then((full) => { if (full) setRevealedStaff((prev) => ({...prev, [s.id]: full})); })} style={{...btnB, padding:'2px 8px', fontSize:'11px', marginLeft:'6px'}}>Показать</button>}</div>}
          <div style={{padding:'10px',backgroundColor:C.bgWhite,borderRadius:'8px',border:'1px solid '+C.border}}><p style={{margin:0,fontSize:'10px',color:C.textSec}}>ИНН</p><b style={{fontSize:'12px',color:C.text}}>{s.inn||'не заполнен'}</b></div>
          {!isMobile && <div style={{padding:'10px',backgroundColor:C.bgWhite,borderRadius:'8px',border:'1px solid '+C.border}}><p style={{margin:0,fontSize:'10px',color:C.textSec}}>Банк</p><b style={{fontSize:'12px',color:C.text}}>{s.bankName||'не указан'}</b></div>}
        </div>
      )}
    />
  );
  const searchedStaff = staff
    .filter(s => !s.companyId || companyContext?.mode !== 'company' || !companyContext.selectedCompanyId
      || Number(s.companyId) === Number(companyContext.selectedCompanyId))
    .filter(s=>matchSearch(
      listSearch,
      s.name,
      s.role,
      s.project,
      s.specialization,
      s.systemRole,
      staffAssignment(s).role,
      ...(staffAssignment(s).projects || []),
      s.category,
      s.employmentType,
      s.brigade,
      s.email,
      s.emailWork,
      s.phone
    ))
    .slice()
    .sort(compareStaffRows);
  const filteredStaff = staffGroupFilter === 'all'
    ? searchedStaff
    : searchedStaff.filter(s => getStaffGroupKey(s) === staffGroupFilter);
  const visibleStaffLimit = isMobile ? 40 : filteredStaff.length;
  const accruals = personnelTab==='piecework' ? signedPiecework(
    companyContext?.mode==='company' ? companyContext.selectedCompanyId : 0,staff,interimActs,piecework
  ) : null;
  const visibleStaff = filteredStaff.slice(0, visibleStaffLimit);
  const staffGroupCounts = STAFF_SORT_GROUPS.reduce((acc, group) => {
    acc[group.key] = searchedStaff.filter(s => getStaffGroupKey(s) === group.key).length;
    return acc;
  }, { all: searchedStaff.length });
  const visibleStaffGroups = STAFF_SORT_GROUPS
    .map(group => ({ ...group, rows: visibleStaff.filter(s => getStaffGroupKey(s) === group.key) }))
    .filter(group => group.rows.length > 0);
  const isStaffGroupOpen = (groupKey) => Boolean(staffOpenGroups[groupKey]);
  const toggleStaffGroup = (groupKey) => setStaffOpenGroups(prev => ({ ...prev, [groupKey]: !prev[groupKey] }));
  const timesheetEditable = canEditTimesheet(companyContext);
  const selectedCompanyRole = String(
    companyContext?.selectedCompany?.role || currentUser?.role || '',
  ).trim();
  const currentUserId = Number(currentUser?.id || 0);
  const currentUserEmail = String(currentUser?.email || '').trim();
  const matches = showForm && !editingItem && personnelTab === 'staff'
    ? onboardingMatches(staff, newStaff, companyContext) : [];
  const emailTaken = matches.some(match => match.sameEmail);
  const currentUserStaff = currentUserId > 0
    ? staff.find(row => Number(row?.accessUserId || 0) === currentUserId)
    : null;
  const needsCurrentUserStaffLink = ['директор', 'зам_директора'].includes(selectedCompanyRole)
    && Boolean(currentUserEmail)
    && !currentUserStaff
    && typeof linkCurrentUserToStaff === 'function';
  const handleCurrentUserStaffLink = async () => {
    if (linkingCurrentUser) return;
    setLinkingCurrentUser(true);
    try {
      await linkCurrentUserToStaff();
    } catch (error) {
      alert(error?.message || 'Не удалось добавить основной аккаунт в персонал');
    } finally {
      setLinkingCurrentUser(false);
    }
  };
  return (
    <div>
      <div style={{display:'flex',gap:'8px',marginBottom:'20px',flexWrap:'wrap'}}>
        {['staff','timesheet','piecework'].map(tab=>(
          <button key={tab} onClick={()=>{setPersonnelTab(tab);setShowForm(false);}} style={{...personnelTab===tab?btnO:btnG,fontSize:'12px',padding:'7px 14px'}}>
            {{staff:'👥 Сотрудники',timesheet:'📅 Табель',piecework:'💵 Сдельные'}[tab]}
          </button>
        ))}
      </div>

      {personnelTab==='masters'&&(
        <div>
          <h3 style={{color:C.text,marginBottom:'15px',fontSize:'15px',fontWeight:'700'}}>Мастера и субподрядчики</h3>
          {ROLE_GROUPS.filter(g=>['рабочие','субподрядчики'].includes(g.key)).map(group=>{
            const groupUsers=users.filter(u=>group.roles.includes(u.role));
            if(groupUsers.length===0) return null;
            return (
              <div key={group.key} style={{marginBottom:'20px'}}>
                <div style={{display:'flex',alignItems:'center',gap:'8px',marginBottom:'10px',padding:'8px 12px',backgroundColor:C.bg,borderRadius:'8px',border:'1.5px solid '+C.border}}>
                  <div style={{width:'10px',height:'10px',borderRadius:'50%',backgroundColor:group.color}}/>
                  <b style={{color:C.text,fontSize:'13px'}}>{group.label}</b>
                  <span style={{color:C.textSec,fontSize:'12px'}}>{'('+groupUsers.length+')'}</span>
                </div>
                {groupUsers.map(u=>{
                  const profile=masterProfiles.find(p=>p.userId===u.id);
                  const consent=pdConsents.find(c=>c.userId===u.id);
                  const contract=contracts.find(c=>c.masterId===u.id);
                  const myActs=interimActs.filter(a=>a.masterId===u.id);
                  const totalEarned=myActs.reduce((s,a)=>s+(a.totalAmount||0),0);
                  const totalPaid=myActs.reduce((s,a)=>s+(a.paidAmount||0),0);
                  const totalAdvance=myActs.reduce((s,a)=>s+Number(a.advanceAmount||0),0);
                  const rating=masterRatings[u.id]||0;
                  const isOpen=expandedMaster===u.id;
                  return (
                    <div key={u.id} style={{...card,marginBottom:'10px',marginLeft:'12px'}}>
                      <div style={{padding:'14px',cursor:'pointer',display:'flex',justifyContent:'space-between',alignItems:'center'}} onClick={()=>setExpandedMaster(isOpen?null:u.id)}>
                        <div style={{display:'flex',alignItems:'center',gap:'12px'}}>
                          <div style={{width:'42px',height:'42px',borderRadius:'12px',backgroundColor:roleColor(u.role),display:'flex',alignItems:'center',justifyContent:'center',fontSize:'16px',color:'white',fontWeight:'800',flexShrink:0}}>{u.name.charAt(0)}</div>
                          <div>
                            <b style={{color:C.text,fontSize:'14px'}}>{u.name}</b>
                            <p style={{color:C.textSec,margin:'2px 0',fontSize:'12px'}}>{ROLE_LABELS[u.role]+(profile?' · '+profile.contractType+(profile.specialization?' · '+profile.specialization:''):'')}</p>
                            <div style={{display:'flex',gap:'4px',marginTop:'3px'}}>
                              {[1,2,3,4,5].map(s=>(
                                <span key={s} style={{color:s<=rating?'#f59e0b':'#d1d5db',fontSize:'16px',cursor:'pointer'}} onClick={e=>{e.stopPropagation();ratemaster(u.id,s);}}>
                                  {s<=rating?'★':'☆'}
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>
                        <div style={{display:'flex',alignItems:'center',gap:'10px'}}>
                          <div style={{textAlign:'right'}}>
                            <p style={{color:C.success,margin:0,fontSize:'13px',fontWeight:'600'}}>{formatRub(totalEarned)}</p>
                            {totalEarned-totalPaid-totalAdvance>0&&<p style={{color:C.danger,margin:'2px 0 0',fontSize:'11px'}}>{'Долг: '+formatRub((totalEarned-totalPaid-totalAdvance))}</p>}
                          </div>
                          {isOpen?<ChevronUp size={16} color={C.textMuted}/>:<ChevronDown size={16} color={C.textMuted}/>}
                        </div>
                      </div>
                      {isOpen&&(
                        <div style={{borderTop:'1.5px solid '+C.border,padding:'14px'}}>
                          <div className="grid-2-mobile-1" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'10px',marginBottom:'15px'}}>
                            <div style={{padding:'10px',backgroundColor:C.bg,borderRadius:'8px',border:'1.5px solid '+C.border}}>
                              <p style={{color:C.textSec,fontSize:'11px',margin:'0 0 4px'}}>Профиль</p>
                              {profile?(
                                <div>
                                  <p style={{margin:'2px 0',fontSize:'12px',color:C.text}}>{'ФИО: '+profile.fullName}</p>
                                  <p style={{margin:'2px 0',fontSize:'12px',color:C.text}}>{'ИНН: '+(revealedProfiles[profile.userId]?.inn ?? profile.inn)} <button type="button" onClick={() => showSecrets((reason) => revealMasterProfile(API, profile.userId, {reason})).then((full) => { if (full) setRevealedProfiles((prev) => ({...prev, [profile.userId]: full})); })} style={{...btnB, padding:'2px 8px', fontSize:'11px'}}>Показать</button></p>
                                  <p style={{margin:'2px 0',fontSize:'12px',color:C.text}}>{'Банк: '+profile.bankName}</p>
                                  <p style={{margin:'2px 0',fontSize:'12px',color:C.text}}>{'Р/с: '+(revealedProfiles[profile.userId]?.bankAccount ?? profile.bankAccount)}</p>
                                </div>
                              ):<p style={{color:C.textMuted,fontSize:'12px'}}>Не заполнен</p>}
                            </div>
                            <div style={{padding:'10px',backgroundColor:C.bg,borderRadius:'8px',border:'1.5px solid '+C.border}}>
                              <p style={{color:C.textSec,fontSize:'11px',margin:'0 0 4px'}}>Документы</p>
                              <div style={{display:'flex',flexDirection:'column',gap:'6px'}}>
                                {consent?(
                                  <div style={{display:'flex',gap:'6px',alignItems:'center'}}>
                                    <CheckCircle size={14} color={C.success}/>
                                    <span style={{fontSize:'12px',color:C.success}}>ПД подписано</span>
                                    {consent.scanUrl&&<img src={fileSrc(consent.scanUrl)} alt="" onClick={()=>setShowPhotoModal(fileSrc(consent.scanUrl))} style={{width:'28px',height:'28px',borderRadius:'4px',objectFit:'cover',cursor:'pointer'}}/>}
                                  </div>
                                ):<span style={{fontSize:'12px',color:C.warning}}>⚠️ ПД не подписано</span>}
                                {contract?(
                                  <div style={{display:'flex',gap:'6px',alignItems:'center'}}>
                                    <CheckCircle size={14} color={C.success}/>
                                    <span style={{fontSize:'12px',color:C.success}}>{'Договор № '+contract.contractNumber}</span>
                                  </div>
                                ):<span style={{fontSize:'12px',color:C.warning}}>⚠️ Договора нет</span>}
                              </div>
                            </div>
                          </div>
                          <div style={{display:'flex',gap:'8px',flexWrap:'wrap',marginBottom:'15px'}}>
                            {profile&&contract&&<button onClick={()=>openPersonalDocument(revealedProfiles[profile.userId] || profile, 'contract', (full)=>buildContractContent(full, contract), 'Договор')} style={btnB}><Eye size={13}/>Договор</button>}
                            {profile&&<button onClick={()=>openPersonalDocument(revealedProfiles[profile.userId] || profile, 'consent', (full)=>PD_CONSENT_TEXT(full, pdContext), 'Согласие на ПД')} style={btnG}><FileText size={13}/>Согласие ПД</button>}
                            {profile&&<button onClick={()=>showPreview(buildPositionInstructionContent(u.role,profile.fullName),'Должностная инструкция')} style={btnG}><FileText size={13}/>Должн. инструкция</button>}
                          </div>
                          <b style={{color:C.text,fontSize:'13px',display:'block',marginBottom:'8px'}}>Работы по проектам:</b>
                          {[...new Set(workJournal.filter(j=>j.masterId===u.id).map(j=>j.project))].map(projectName=>{
                            const pWorks=workJournal.filter(j=>j.masterId===u.id&&j.project===projectName);
                            const pTotal=pWorks.reduce((s,w)=>s+workPayTotal(w),0);
                            const isProjectOpen=expandedMasterProject===u.id+'-'+projectName;
                            return (
                              <div key={projectName} style={{marginBottom:'8px',borderRadius:'8px',border:'1.5px solid '+C.border,overflow:'hidden'}}>
                                <div style={{padding:'10px 12px',cursor:'pointer',display:'flex',justifyContent:'space-between',alignItems:'center',backgroundColor:C.bg}} onClick={()=>setExpandedMasterProject(isProjectOpen?null:u.id+'-'+projectName)}>
                                  <b style={{fontSize:'12px',color:C.text}}>{projectName}</b>
                                  <div style={{display:'flex',gap:'8px',alignItems:'center'}}>
                                    <span style={{fontSize:'12px',color:C.success,fontWeight:'600'}}>{formatRub(pTotal)}</span>
                                    {isProjectOpen?<ChevronUp size={14}/>:<ChevronDown size={14}/>}
                                  </div>
                                </div>
                                {isProjectOpen&&(
                                  <div style={{padding:'8px 12px'}}>
                                    {pWorks.map(w=>(
                                      <div key={w.id} style={{padding:'6px 0',borderBottom:'1px solid '+C.border,display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                                        <div>
                                          <span style={{fontSize:'12px',color:C.text}}>{w.description}</span>
                                          <p style={{color:C.textSec,margin:'1px 0',fontSize:'11px'}}>{fmtMeasure(w.quantity,w.unit)+' · '+w.date}</p>
                                        </div>
                                        <b style={{fontSize:'12px',color:C.success}}>{formatRub(workPayTotal(w))}</b>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}

      {personnelTab==='staff'&&(
        <div>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'15px'}}>
            <b style={{color:C.text,fontSize:'15px',fontWeight:'700'}}>Сотрудники компании</b>
            <button onClick={()=>{setShowForm(!showForm);setEditingItem(null);setNewStaff(emptyStaffForm());}} style={btnO}><Plus size={14}/>Добавить</button>
          </div>
          {showForm&&(
            <div style={{...card,padding:'20px',marginBottom:'16px'}}>
              <b style={{color:C.text,fontSize:'12px',display:'block',marginBottom:'8px'}}>👤 Основное</b>
              <div style={{...formGrid3,marginBottom:'10px'}}>
                <input placeholder='Фамилия *' value={newStaff.lastName} onChange={e=>setNewStaff({...newStaff,lastName:e.target.value,name:[e.target.value,newStaff.firstName,newStaff.middleName].filter(Boolean).join(' ')})} style={{...inp,marginBottom:0}}/>
                <input placeholder='Имя *' value={newStaff.firstName} onChange={e=>setNewStaff({...newStaff,firstName:e.target.value,name:[newStaff.lastName,e.target.value,newStaff.middleName].filter(Boolean).join(' ')})} style={{...inp,marginBottom:0}}/>
                <input placeholder='Отчество' value={newStaff.middleName} onChange={e=>setNewStaff({...newStaff,middleName:e.target.value,name:[newStaff.lastName,newStaff.firstName,e.target.value].filter(Boolean).join(' ')})} style={{...inp,marginBottom:0}}/>
              </div>
              <div style={{...formGrid2,marginBottom:'10px'}}>
                <input placeholder='Должность (напр. штукатур)' value={newStaff.role} onChange={e=>setNewStaff({...newStaff,role:e.target.value})} style={{...inp,marginBottom:0}}/>
                <input placeholder='Специализация' value={newStaff.specialization} onChange={e=>setNewStaff({...newStaff,specialization:e.target.value})} style={{...inp,marginBottom:0}}/>
                <input placeholder='Телефон' value={newStaff.phone} onChange={e=>setNewStaff({...newStaff,phone:e.target.value})} style={{...inp,marginBottom:0}}/>
                <select value={newStaff.project} onChange={e=>setNewStaff({...newStaff,project:e.target.value})} style={{...inp,marginBottom:0}}><option value=''>Объект</option>{projects.map(p=><option key={p.id} value={p.name}>{p.name}</option>)}</select>
                <select value={newStaff.payType} onChange={e=>setNewStaff({...newStaff,payType:e.target.value})} style={{...inp,marginBottom:0}}><option value='оклад'>Оклад</option><option value='сдельно'>Сдельно</option><option value='почасово'>Почасово</option></select>
                {payrollAllowed && newStaff.payType!=='сдельно'&&<input placeholder={newStaff.payType==='почасово'?'Ставка ₽/ч':'Оклад (₽)'} type='number' step='any' inputMode='decimal' value={newStaff.salary} onChange={e=>setNewStaff({...newStaff,salary:e.target.value})} style={{...inp,marginBottom:0}}/>}
                <select value={newStaff.status} onChange={e=>setNewStaff({...newStaff,status:e.target.value})} style={{...inp,marginBottom:0}} disabled={staffIsFired(newStaff)}><option>Активен</option><option>Отпуск</option><option>Больничный</option>{staffIsFired(newStaff) && <option>Уволен</option>}</select>
                <select value={newStaff.employmentType} onChange={e=>setNewStaff({...newStaff,employmentType:e.target.value})} style={{...inp,marginBottom:0}}><option value=''>Тип занятости</option><option>Трудовой договор</option><option>ГПХ</option><option>Самозанятый</option><option>ИП</option><option>ООО</option></select>
              </div>

              <div onClick={()=>setStaffExpandedSections(s=>({...s,access:!s.access}))} style={{padding:'8px 12px',backgroundColor:C.bg,borderRadius:'8px',cursor:'pointer',marginBottom:'6px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                <b style={{fontSize:'12px',color:C.text}}>🔐 Доступ в систему</b>
                <span style={{fontSize:'14px',color:C.textSec}}>{staffExpandedSections.access?'▾':'▸'}</span>
              </div>
              {staffExpandedSections.access&&(
                <div style={{padding:'10px',marginBottom:'10px',backgroundColor:C.bgWhite,borderRadius:'8px',border:'1px solid '+C.border}}>
                  <p style={{color:C.textSec,fontSize:'12px',margin:'0 0 8px'}}>Укажите роль и почту для входа. Для нового аккаунта нужен пароль. Если карточка уже есть, назначьте объекты в ней.</p>
                  <div style={formGrid2}>
                    <select value={newStaff.systemRole} onChange={e=>setNewStaff({...newStaff,systemRole:e.target.value})} style={{...inp,marginBottom:0}}><option value=''>Системная роль</option>{Object.keys(ROLE_LABELS).filter(r=>!['заказчик','поставщик','system_owner'].includes(r)).map(r=><option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</select>
                    <input type='email' placeholder='Email для входа' value={newStaff.email} onChange={e=>setNewStaff({...newStaff,email:e.target.value,emailWork:e.target.value})} style={{...inp,marginBottom:0}}/>
                    <input type="password" autoComplete="new-password" placeholder={editingItem ? 'Новый пароль (оставьте пустым, если не меняем)' : 'Пароль'} value={newStaff.password} onChange={e=>setNewStaff({...newStaff,password:e.target.value})} style={fullWidthInput}/>
                  </div>
                  {newStaff.systemRole && newStaff.project && !(newStaff.assignedProjects || []).includes(newStaff.project) && (
                    <p role="status" style={{fontSize:12,color:C.textSec}}>
                      При сохранении основной объект «{newStaff.project}» войдёт в назначения сотрудника.
                    </p>
                  )}
                  {accessProjectRoles.includes(newStaff.systemRole)&&(()=>{const ap=newStaff.assignedProjects||[];return(
                    <div style={{marginTop:'10px',padding:'10px',backgroundColor:C.bg,borderRadius:'8px',border:'1px solid '+C.border}}>
                      <b style={{fontSize:'11px',color:C.text,display:'block',marginBottom:'6px'}}>📍 Назначить объекты (приказ директора)</b>
                      <p style={{color:C.textMuted,fontSize:'10px',margin:'0 0 8px'}}>Сотрудник увидит только назначенные объекты своей компании. Для снабженца, кладовщика, мастера, субподрядчика и бригадира объект обязателен.</p>
                      <div style={{maxHeight:'140px',overflowY:'auto',display:'flex',flexDirection:'column',gap:'4px'}}>
                        {projects.filter(p=>p.status!=='Завершён').map(pr=>(
                          <label key={pr.id} style={{display:'flex',alignItems:'center',gap:'6px',cursor:'pointer',padding:'4px 6px',borderRadius:'6px',backgroundColor:ap.includes(pr.name)?C.successLight:'transparent'}}>
                            <input type='checkbox' checked={ap.includes(pr.name)} onChange={()=>{const next=ap.includes(pr.name)?ap.filter(n=>n!==pr.name):[...ap,pr.name];setNewStaff({...newStaff,assignedProjects:next});}}/>
                            <span style={{fontSize:'12px',color:C.text}}>{pr.name}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  );})()}
                  {packageAccessRoles.includes(newStaff.systemRole)&&(()=>{const selectedProjects=newStaff.assignedProjects?.length?newStaff.assignedProjects:(newStaff.project?[newStaff.project]:[]);const packages=packageOptionsForProjects(selectedProjects);const apk=newStaff.assignedPackages||[];return(
                    <div style={{marginTop:'10px',padding:'10px',backgroundColor:C.bg,borderRadius:'8px',border:'1px solid '+C.border}}>
                      <b style={{fontSize:'11px',color:C.text,display:'block',marginBottom:'6px'}}>📁 Пакеты работ и смет</b>
                      <p style={{color:C.textMuted,fontSize:'10px',margin:'0 0 8px'}}>Для электрика выбираем «Электрика», для вентиляции — «Вентиляция». Так мастер не увидит чужие сметы и работы.</p>
                      {packages.length===0?<p style={{color:C.textMuted,fontSize:'11px',margin:0}}>По выбранным объектам активных пакетов смет пока нет.</p>:(
                        <div style={{maxHeight:'150px',overflowY:'auto',display:'flex',flexWrap:'wrap',gap:'6px'}}>
                          {packages.map(pkg=>(
                            <label key={pkg} style={{display:'flex',alignItems:'center',gap:'6px',cursor:'pointer',padding:'5px 8px',borderRadius:'999px',border:'1px solid '+(apk.includes(pkg)?C.info:C.border),backgroundColor:apk.includes(pkg)?C.infoLight:'transparent'}}>
                              <input type='checkbox' checked={apk.includes(pkg)} onChange={()=>{const next=apk.includes(pkg)?apk.filter(n=>n!==pkg):[...apk,pkg];setNewStaff({...newStaff,assignedPackages:next});}}/>
                              <span style={{fontSize:'11px',color:C.text}}>{pkg}</span>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  );})()}
                </div>
              )}

              {matches.length > 0 && (
                <section aria-label="Найденные карточки" style={{...card,padding:12,marginBottom:10}}>
                  <b role="status">{emailTaken
                    ? 'Эта почта уже есть в компании. Откройте нужную карточку или исправьте почту.'
                    : 'Есть сотрудник с таким именем. Если это другой человек, продолжайте заполнение.'}</b>
                  <p style={{fontSize:13,color:C.textSec}}>При открытии карточки несохранённые данные формы будут сброшены. Проверьте роль и объекты перед сохранением.</p>
                  {matches.map(({row,sameEmail}) => (
                    <button key={row.id} type="button" onClick={()=>openStaffEdit(row)}
                      style={{...btnG,display:'block',whiteSpace:'normal',textAlign:'left',marginTop:6,width:'100%'}}>
                      Открыть №{row.id} · {[row.name,row.role,row.project,row.status,sameEmail && 'Совпадает почта'].filter(Boolean).join(' · ')}
                    </button>
                  ))}
                </section>
              )}

              <div onClick={()=>setStaffExpandedSections(s=>({...s,docs:!s.docs}))} style={{padding:'8px 12px',backgroundColor:C.bg,borderRadius:'8px',cursor:'pointer',marginBottom:'6px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                <b style={{fontSize:'12px',color:C.text}}>📄 Документы</b>
                <span style={{fontSize:'14px',color:C.textSec}}>{staffExpandedSections.docs?'▾':'▸'}</span>
              </div>
              {staffExpandedSections.docs&&(
                <div style={{padding:'10px',marginBottom:'10px',backgroundColor:C.bgWhite,borderRadius:'8px',border:'1px solid '+C.border}}>
                  <div style={formGrid2}>
                    {editingItem && <button type="button" onClick={() => showSecrets((reason) => revealStaffCard(API, editingItem.id, {reason})).then((full) => { if (full) setNewStaff((prev) => ({...prev, ...full, salary: String(full.salary || prev.salary || '')})); })} style={{...btnB, marginBottom:'8px'}}>Показать</button>}
                    <input placeholder='Паспорт серия' value={newStaff.passportSeries} onChange={e=>setNewStaff({...newStaff,passportSeries:e.target.value})} style={{...inp,marginBottom:0}}/>
                    <input placeholder='Паспорт номер' value={newStaff.passportNumber} onChange={e=>setNewStaff({...newStaff,passportNumber:e.target.value})} style={{...inp,marginBottom:0}}/>
                    <input placeholder='Кем выдан' value={newStaff.passportIssuedBy} onChange={e=>setNewStaff({...newStaff,passportIssuedBy:e.target.value})} style={fullWidthInput}/>
                    <label className="form-date"><span>Дата выдачи паспорта · дд.мм.гггг</span><input title="Дата выдачи паспорта · ДД.ММ.ГГГГ" aria-label="Дата выдачи паспорта" type='date' placeholder='Дата выдачи' value={newStaff.passportIssuedDate} onChange={e=>setNewStaff({...newStaff,passportIssuedDate:e.target.value})} style={{...inp,marginBottom:0}}/></label>
                    <label className="form-date"><span>Дата рождения · дд.мм.гггг</span><input title="Дата рождения · ДД.ММ.ГГГГ" aria-label="Дата рождения" type='date' placeholder='Дата рождения' value={newStaff.birthDate} onChange={e=>setNewStaff({...newStaff,birthDate:e.target.value})} style={{...inp,marginBottom:0}}/></label>
                    <input placeholder='ИНН' value={newStaff.inn} onChange={e=>setNewStaff({...newStaff,inn:e.target.value})} style={{...inp,marginBottom:0}}/>
                    <input placeholder='СНИЛС' value={newStaff.snils} onChange={e=>setNewStaff({...newStaff,snils:e.target.value})} style={{...inp,marginBottom:0}}/>
                    <input placeholder='Гражданство' value={newStaff.citizenship} onChange={e=>setNewStaff({...newStaff,citizenship:e.target.value})} style={{...inp,marginBottom:0}}/>
                    <input placeholder='Адрес проживания' value={newStaff.address} onChange={e=>setNewStaff({...newStaff,address:e.target.value})} style={fullWidthInput}/>
                  </div>
                </div>
              )}

              <div onClick={()=>setStaffExpandedSections(s=>({...s,finance:!s.finance}))} style={{padding:'8px 12px',backgroundColor:C.bg,borderRadius:'8px',cursor:'pointer',marginBottom:'6px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                <b style={{fontSize:'12px',color:C.text}}>💰 Финансы (для выплат)</b>
                <span style={{fontSize:'14px',color:C.textSec}}>{staffExpandedSections.finance?'▾':'▸'}</span>
              </div>
              {staffExpandedSections.finance&&(
                <div style={{padding:'10px',marginBottom:'10px',backgroundColor:C.bgWhite,borderRadius:'8px',border:'1px solid '+C.border}}>
                  <div style={formGrid2}>
                    <input placeholder='Расчётный счёт' value={newStaff.bankAccount} onChange={e=>setNewStaff({...newStaff,bankAccount:e.target.value})} style={{...inp,marginBottom:0}}/>
                    <input placeholder='Банк' value={newStaff.bankName} onChange={e=>setNewStaff({...newStaff,bankName:e.target.value})} style={{...inp,marginBottom:0}}/>
                    <input placeholder='БИК' value={newStaff.bankBik} onChange={e=>setNewStaff({...newStaff,bankBik:e.target.value})} style={{...inp,marginBottom:0}}/>
                    <input placeholder='Кор/счёт' value={newStaff.bankCorr} onChange={e=>setNewStaff({...newStaff,bankCorr:e.target.value})} style={{...inp,marginBottom:0}}/>
                    {(newStaff.employmentType==='ИП'||newStaff.employmentType==='ООО')&&<input placeholder='ОГРНИП / ОГРН' value={newStaff.ogrnip} onChange={e=>setNewStaff({...newStaff,ogrnip:e.target.value})} style={{...inp,marginBottom:0}}/>}
                    <input placeholder='Номер карты' value={newStaff.cardNumber} onChange={e=>setNewStaff({...newStaff,cardNumber:e.target.value})} style={{...inp,marginBottom:0}}/>
                  </div>
                </div>
              )}

              <div onClick={()=>setStaffExpandedSections(s=>({...s,extra:!s.extra}))} style={{padding:'8px 12px',backgroundColor:C.bg,borderRadius:'8px',cursor:'pointer',marginBottom:'6px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                <b style={{fontSize:'12px',color:C.text}}>📝 Дополнительно</b>
                <span style={{fontSize:'14px',color:C.textSec}}>{staffExpandedSections.extra?'▾':'▸'}</span>
              </div>
              {staffExpandedSections.extra&&(
                <div style={{padding:'10px',marginBottom:'10px',backgroundColor:C.bgWhite,borderRadius:'8px',border:'1px solid '+C.border}}>
                  <div style={formGrid2}>
                    <input placeholder='Email личный' value={newStaff.emailPersonal} onChange={e=>setNewStaff({...newStaff,emailPersonal:e.target.value})} style={{...inp,marginBottom:0}}/>
                    <input placeholder='Доп. телефон (родственник)' value={newStaff.phoneExtra} onChange={e=>setNewStaff({...newStaff,phoneExtra:e.target.value})} style={{...inp,marginBottom:0}}/>
                    <label className="form-date"><span>Дата приёма на работу · дд.мм.гггг</span><input title="Дата приёма на работу · ДД.ММ.ГГГГ" aria-label="Дата приёма на работу" type='date' placeholder='Дата приёма' value={newStaff.hiredDate} onChange={e=>setNewStaff({...newStaff,hiredDate:e.target.value})} style={{...inp,marginBottom:0}}/></label>
                    <label className="form-date"><span>Дата увольнения · дд.мм.гггг</span><input title="Дата увольнения · ДД.ММ.ГГГГ" aria-label="Дата увольнения" type='date' placeholder='Дата увольнения' value={newStaff.firedDate} readOnly style={{...inp,marginBottom:0}}/></label>
                    <input placeholder='Бригада/Подразделение' value={newStaff.brigade} onChange={e=>setNewStaff({...newStaff,brigade:e.target.value})} style={{...inp,marginBottom:0}}/>
                    <input placeholder='Категория/разряд' value={newStaff.category} onChange={e=>setNewStaff({...newStaff,category:e.target.value})} style={{...inp,marginBottom:0}}/>
                    <textarea placeholder='Заметки' value={newStaff.notes} onChange={e=>setNewStaff({...newStaff,notes:e.target.value})} style={{...fullWidthInput,minHeight:'60px',fontFamily:'inherit'}}/>
                  </div>
                </div>
              )}

              {pdContext.aiEnabled === false ? (
                <p style={{color:C.textSec,fontSize:'12px',margin:'8px 0'}}>Распознавание документов выключено. Включить ИИ может директор в разделе «Настройки».</p>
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
                projectName={newStaff.project || newStaff.name || 'Персонал'}
                context="staff-documents"
                entityType="worker"
                currentFields={newStaff}
                onApplyExtracted={applyStaffRecognition}
                applyExtractedLabel="Заполнить сотрудника"
              />
              )}

              <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px',marginTop:'14px'}}>
                <SubmitButton onClick={saveStaff} disabled={emailTaken} style={btnO}><Check size={14}/>{editingItem?'Сохранить':'Добавить'}</SubmitButton>
                <button onClick={()=>{setShowForm(false);setEditingItem(null);}} style={btnG}><X size={14}/>Отмена</button>
              </div>
            </div>
          )}
          {needsCurrentUserStaffLink&&(
            <div style={{...card,padding:'14px',marginBottom:'14px',border:'1.5px solid '+C.warning,backgroundColor:C.warningLight||C.bgWhite}}>
              <b style={{display:'block',color:C.warning,marginBottom:'5px'}}>Основной директор не связан с персоналом</b>
              <div style={{color:C.textSec,fontSize:'12px',lineHeight:1.5,marginBottom:'10px'}}>
                Аккаунт {currentUserEmail} не имеет своей карточки сотрудника. Поэтому «Мои траты» не могут попасть в возмещение.
              </div>
              <button
                type="button"
                onClick={handleCurrentUserStaffLink}
                disabled={linkingCurrentUser}
                style={{...btnO,opacity:linkingCurrentUser ? 0.65 : 1}}
              >
                <Plus size={14}/>{linkingCurrentUser?'Добавляю…':'Связать с карточкой сотрудника'}
              </button>
            </div>
          )}
          <div style={{position:'relative',marginBottom:'12px'}}>
            <Search size={14} style={{position:'absolute',left:'10px',top:'50%',transform:'translateY(-50%)',color:C.textMuted}}/>
            <input placeholder='🔍 Поиск сотрудника (ФИО, должность, объект)' value={listSearch} onChange={e=>setListSearch(e.target.value)} style={{...inp,marginBottom:0,paddingLeft:'32px'}}/>
          </div>
          <div style={{display:'flex',gap:'8px',flexWrap:'wrap',marginBottom:'12px'}}>
            {[{key:'all',label:'Все',hint:'все сотрудники'}, ...STAFF_SORT_GROUPS].map(group => {
              const count = staffGroupCounts[group.key] || 0;
              if (group.key !== 'all' && count === 0) return null;
              const active = staffGroupFilter === group.key;
              return (
                <button
                  key={group.key}
                  onClick={() => setStaffGroupFilter(group.key)}
                  title={group.hint}
                  aria-pressed={active}
                  style={{
                    ...(active ? btnO : btnG),
                    minHeight: 36, padding: isMobile ? '8px 10px' : '7px 12px',
                    fontSize: isMobile ? '11px' : '12px',
                    lineHeight: 1.2,
                  }}
                >
                  {group.label} · {count}
                </button>
              );
            })}
          </div>
          {isMobile&&(
            <div style={{display:'flex',flexDirection:'column',gap:'12px'}}>
              {visibleStaffGroups.map(group => {
                const groupOpen = isStaffGroupOpen(group.key);
                return (
                <div key={group.key} style={{...card,overflow:'hidden'}}>
                  <div
                    onClick={() => toggleStaffGroup(group.key)}
                    role="button"
                    aria-expanded={groupOpen}
                    style={{padding:'12px 14px',backgroundColor:C.bg,borderBottom:groupOpen?'1.5px solid '+C.border:'none',cursor:'pointer'}}
                  >
                    <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'10px'}}>
                      <div>
                        <b style={{color:C.text,fontSize:'13px'}}>{group.label}</b>
                        {groupOpen&&<p style={{color:C.textMuted,fontSize:'11px',margin:'2px 0 0'}}>{group.hint}</p>}
                      </div>
                      <div style={{display:'flex',alignItems:'center',gap:'8px',color:C.textSec,fontSize:'12px',fontWeight:700}}>
                        <span>{group.rows.length}</span>
                        {groupOpen?<ChevronUp size={16}/>:<ChevronDown size={16}/>}
                      </div>
                    </div>
                  </div>
                  {groupOpen&&<div style={{display:'flex',flexDirection:'column'}}>
                    {staffSectionsForGroup(group).map(section => (
                      <React.Fragment key={section.key}>
                        {section.label&&(
                          <div style={{padding:'8px 14px',backgroundColor:C.bgWhite,borderBottom:'1px solid '+C.border,color:C.textSec,fontSize:'11px',fontWeight:800,letterSpacing:0,textTransform:'uppercase'}}>
                            {section.label} · {section.rows.length}
                          </div>
                        )}
                        {section.rows.map(s=>{
                          const accountMatch=findUserForStaff(s);
                          const hasAccess=Number(s.accessUserId || 0) > 0 ? accountMatch : null;
                          const suggestedAccess=hasAccess ? null : accountMatch;
                          const isExp=expandedStaffId===s.id;
                          return (
                            <div key={s.id} style={{borderBottom:'1px solid '+C.border}}>
                              <div
                                onClick={()=>openStaffProfile(s)}
                                style={{padding:'12px 14px',display:'flex',gap:'10px',alignItems:'flex-start',cursor:'pointer',backgroundColor:isExp?C.bg:'transparent'}}
                              >
                                <div style={{width:'36px',height:'36px',borderRadius:'10px',backgroundColor:C.bgWhite,border:'1.5px solid '+C.border,display:'flex',alignItems:'center',justifyContent:'center',color:C.text,fontWeight:800,flexShrink:0}}>
                                  {(s.name||'?').slice(0,1)}
                                </div>
                                <div style={{minWidth:0,flex:1}}>
                                  <b style={{display:'block',color:C.text,fontSize:'13px',lineHeight:1.25,overflowWrap:'anywhere'}}>{s.name||'Без имени'}</b>
                                  <p style={{color:C.textSec,margin:'3px 0 0',fontSize:'11px',lineHeight:1.35,overflowWrap:'anywhere'}}>
                                    {[s.role, s.specialization].filter(Boolean).join(' · ') || 'Должность не указана'}
                                  </p>
                                  <div style={{display:'flex',gap:'6px',flexWrap:'wrap',marginTop:'7px'}}>
                                    <span style={{padding:'3px 7px',borderRadius:'999px',backgroundColor:C.bgWhite,border:'1px solid '+C.border,color:C.textSec,fontSize:'10px'}}>{s.project||'Без объекта'}</span>
                                    <span style={{padding:'3px 7px',borderRadius:'999px',backgroundColor:C.bgWhite,border:'1px solid '+C.border,color:C.textSec,fontSize:'10px'}}>{s.payType==='сдельно'?'Сдельно':'Оклад'}</span>
                                    {staffWorkScope(s)&&<span style={{padding:'3px 7px',borderRadius:'999px',backgroundColor:C.bgWhite,border:'1px solid '+C.border,color:C.textSec,fontSize:'10px'}}>{staffWorkScope(s)}</span>}
                                  </div>
                                  <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'8px',marginTop:'9px'}}>
                                    {payrollAllowed && <b style={{color:C.success,fontSize:'12px'}}>{formatRub(calcSalary(s))}</b>}
                                    {hasAccess
                                      ? <span style={{padding:'3px 7px',borderRadius:'999px',backgroundColor:C.successLight,color:C.success,fontSize:'10px',fontWeight:700,maxWidth:'140px',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>✅ {hasAccess.email||'доступ'}</span>
                                      : suggestedAccess
                                        ? <span style={{padding:'3px 7px',borderRadius:'999px',backgroundColor:C.warningLight,color:C.warning,fontSize:'10px',fontWeight:700,maxWidth:'160px',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>не связан · {suggestedAccess.email||'аккаунт'}</span>
                                        : <span style={{padding:'3px 7px',borderRadius:'999px',backgroundColor:C.bgWhite,color:C.textMuted,fontSize:'10px'}}>без доступа</span>}
                                  </div>
                                </div>
                                <div style={{paddingTop:'2px',color:C.textSec,flexShrink:0}}>{isExp?<ChevronUp size={16}/>:<ChevronDown size={16}/>}</div>
                              </div>
                              {isExp&&(
                                <div style={{padding:'0 14px 12px'}}>
                                  {renderStaffSections(s)}
                                  {staffProfileLoading?<p style={{color:C.textMuted,fontSize:'11px',margin:'0 0 10px'}}>Загрузка профиля...</p>:staffProfile?(
                                    <div style={{display:'grid',gap:'8px',marginBottom:'10px'}}>
                                      <div className="grid-2-mobile-1" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px'}}>
                                        <div style={{padding:'8px',backgroundColor:C.bgWhite,borderRadius:'8px',border:'1px solid '+C.border}}><p style={{margin:0,fontSize:'10px',color:C.textSec}}>Договоры</p><b style={{fontSize:'11px',color:C.text}}>{staffProfile.contracts.length}</b></div>
                                        <div style={{padding:'8px',backgroundColor:C.bgWhite,borderRadius:'8px',border:'1px solid '+C.border}}><p style={{margin:0,fontSize:'10px',color:C.textSec}}>Акты</p><b style={{fontSize:'11px',color:C.text}}>{staffProfile.acts.length}</b></div>
                                      </div>
                                    </div>
                                  ):<p style={{color:C.textMuted,fontSize:'11px',margin:'0 0 10px'}}>Не удалось загрузить профиль</p>}
                                  <div style={{alignItems:'center',display:'flex',gap:'8px',flexWrap:'wrap'}} onClick={e=>e.stopPropagation()}>
                                    {hasAccess
                                      ? <button onClick={()=>resetStaffAccessPassword(hasAccess,s)} style={{...btnG,padding:'6px 9px',fontSize:'11px'}}>🔑 Пароль</button>
                                      : suggestedAccess
                                        ? <button onClick={()=>linkExistingUserToStaff(s,suggestedAccess)} style={{...btnB,padding:'6px 9px',fontSize:'11px'}}>🔗 Связать</button>
                                        : <>
                                            <button onClick={()=>selectExistingUserToStaff(s)} style={{...btnB,padding:'6px 9px',fontSize:'11px'}}>🔗 Выбрать аккаунт</button>
                                            <SubmitButton onClick={()=>createStaffAccessFromPrompt(s)} style={{...btnB,padding:'6px 9px',fontSize:'11px'}}>🔐 Доступ</SubmitButton>
                                          </>}
                                    <button aria-label={"Изменить сотрудника " + s.name} title="Изменить данные, email и роль" onClick={()=>openStaffEdit(s)} style={{...btnG,padding:'6px 9px',fontSize:'11px'}}><Edit2 size={11}/>Изменить</button>
                                    {staffIsFired(s)
                                      ? <button aria-label={"Восстановить сотрудника " + s.name} title="Восстановить сотрудника и прежние назначения" onClick={()=>openLifecycle(s,'restore')} style={{...btnG,padding:'6px 9px',fontSize:'11px'}}>Восстановить</button>
                                      : <>
                                          {Number(s.accessUserId || 0) > 0 && s.accessActive !== false && <button aria-label={"Отключить вход " + s.name} title="Отключить вход, сотрудник остаётся в штате" onClick={()=>openLifecycle(s,'disable-login')} style={{...btnR,padding:'6px 9px',fontSize:'11px'}}>Отключить вход</button>}
                                          <button aria-label={"Уволить сотрудника " + s.name} title="Уволить, сохранить историю работ" onClick={()=>openLifecycle(s,'dismiss')} style={{...btnR,padding:'6px 9px',fontSize:'11px'}}><Trash2 size={11}/>Уволить</button>
                                        </>}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </React.Fragment>
                    ))}
                  </div>}
                </div>
                );
              })}
            </div>
          )}
          {!isMobile&&(<table style={tbl}>
            <thead>
              <tr>
                <th style={tblH}></th>
                <th style={tblH}>ФИО</th>
                <th style={tblH}>Должность</th>
                <th style={tblH}>Объект</th>
                {payrollAllowed && <th style={tblH}>Тип оплаты</th>}
                {payrollAllowed && <th style={tblH}>Зарплата</th>}
                <th style={tblH}>Доступ</th>
                <th style={tblH}></th>
              </tr>
            </thead>
            <tbody>
              {visibleStaffGroups.map(group => {
                const groupOpen = isStaffGroupOpen(group.key);
                return (
                <React.Fragment key={group.key}>
                  <tr onClick={() => toggleStaffGroup(group.key)} style={{cursor:'pointer'}}>
                    <td colSpan='8' style={{...tblC,backgroundColor:C.bg,borderTop:'1.5px solid '+C.border,borderBottom:'1.5px solid '+C.border}}>
                      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'8px',flexWrap:'wrap'}}>
                        <div style={{display:'flex',alignItems:'center',gap:'8px',flexWrap:'wrap'}}>
                          <b style={{color:C.text,fontSize:'12px'}}>{group.label}</b>
                          <span style={{color:C.textSec,fontSize:'11px'}}>· {group.rows.length}</span>
                          {groupOpen&&<span style={{color:C.textMuted,fontSize:'10px'}}>{group.hint}</span>}
                        </div>
                        <span style={{display:'inline-flex',alignItems:'center',gap:'6px',color:C.textSec,fontSize:'11px',fontWeight:700}}>
                          {groupOpen ? 'Свернуть' : 'Открыть'}
                          {groupOpen?<ChevronUp size={14}/>:<ChevronDown size={14}/>}
                        </span>
                      </div>
                    </td>
                  </tr>
                  {groupOpen&&staffSectionsForGroup(group).map(section => (
                    <React.Fragment key={section.key}>
                      {section.label&&(
                        <tr>
                          <td colSpan='8' style={{...tblC,backgroundColor:C.bgWhite,borderBottom:'1px solid '+C.border,padding:'8px 12px'}}>
                            <b style={{color:C.textSec,fontSize:'11px',textTransform:'uppercase',letterSpacing:0}}>{section.label} · {section.rows.length}</b>
                          </td>
                        </tr>
                      )}
                      {section.rows.map(s=>{
                        const accountMatch=findUserForStaff(s);
                        const hasAccess=Number(s.accessUserId || 0) > 0 ? accountMatch : null;
                        const suggestedAccess=hasAccess ? null : accountMatch;
                        const isExp=expandedStaffId===s.id;
                        return (
                          <React.Fragment key={s.id}>
                        <tr style={{cursor:'pointer',backgroundColor:isExp?C.bg:'transparent'}} onClick={()=>openStaffProfile(s)}>
                          <td style={{...tblC,width:'24px',textAlign:'center'}}>{isExp?<ChevronUp size={14}/>:<ChevronDown size={14}/>}</td>
                          <td style={tblC}><b style={{fontSize:'13px'}}>{s.name}</b><p style={{color:C.textSec,margin:'1px 0',fontSize:'11px'}}>{s.phone}</p></td>
                          <td style={tblC}>{s.role}{s.specialization?' · '+s.specialization:''}</td>
                          <td style={tblC}>{s.project||'—'}</td>
                          {payrollAllowed && <td style={tblC}>{s.payType==='сдельно'?'Сдельно':'Оклад: '+formatRub((s.salary||0))}</td>}
                          {payrollAllowed && <td style={{...tblC,fontWeight:'600',color:C.success}}>{formatRub(calcSalary(s))}</td>}
                          <td style={tblC} onClick={e=>e.stopPropagation()}>
                            {hasAccess
                              ? <div style={{display:'flex',alignItems:'center',gap:'6px',flexWrap:'wrap'}}><span style={{padding:'2px 8px',borderRadius:'10px',backgroundColor:C.successLight,color:C.success,fontSize:'11px',fontWeight:'600'}}>✅ {hasAccess.email||'есть'}</span><button onClick={()=>resetStaffAccessPassword(hasAccess,s)} style={{...btnG,padding:'3px 8px',fontSize:'11px'}}>🔑 Пароль</button></div>
                              : suggestedAccess
                                ? <div style={{display:'flex',alignItems:'center',gap:'6px',flexWrap:'wrap'}}><span style={{padding:'2px 8px',borderRadius:'10px',backgroundColor:C.warningLight,color:C.warning,fontSize:'11px',fontWeight:'600'}}>не связан · {suggestedAccess.email||'аккаунт'}</span><button onClick={()=>linkExistingUserToStaff(s,suggestedAccess)} style={{...btnB,padding:'3px 8px',fontSize:'11px'}}>🔗 Связать</button></div>
                                : <div style={{display:'flex',alignItems:'center',gap:'6px',flexWrap:'wrap'}}>
                                    <button onClick={()=>selectExistingUserToStaff(s)} style={{...btnB,padding:'3px 8px',fontSize:'11px'}}>🔗 Выбрать аккаунт</button>
                                    <SubmitButton onClick={()=>createStaffAccessFromPrompt(s)} style={{...btnB,padding:'3px 8px',fontSize:'11px'}}>🔐 Выдать</SubmitButton>
                                  </div>}
                          </td>
                          <td style={tblC} onClick={e=>e.stopPropagation()}>
                            <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px'}}>
                              <button aria-label={"Изменить сотрудника " + s.name} title="Изменить данные, email и роль" onClick={()=>openStaffEdit(s)} style={{...btnG,padding:'3px 7px'}}><Edit2 size={11}/></button>
                              {staffIsFired(s)
                                ? <button aria-label={"Восстановить сотрудника " + s.name} title="Восстановить сотрудника" onClick={()=>openLifecycle(s,'restore')} style={{...btnG,padding:'3px 7px',fontSize:'11px'}}>Восстановить</button>
                                : <>
                                    {Number(s.accessUserId || 0) > 0 && s.accessActive !== false && <button aria-label={"Отключить вход " + s.name} title="Отключить вход" onClick={()=>openLifecycle(s,'disable-login')} style={{...btnR,padding:'3px 7px',fontSize:'11px'}}>Вход</button>}
                                    <button aria-label={"Уволить сотрудника " + s.name} title="Уволить, сохранить историю" onClick={()=>openLifecycle(s,'dismiss')} style={{...btnR,padding:'3px 7px'}}><Trash2 size={11}/></button>
                                  </>}
                            </div>
                          </td>
                        </tr>
                        {isExp&&(
                          <tr>
                            <td colSpan='8' style={{padding:'14px 18px',backgroundColor:C.bg,borderBottom:'1.5px solid '+C.border}}>
                              {renderStaffSections(s)}
                              {staffProfileLoading?<p style={{color:C.textMuted,fontSize:'12px'}}>⏳ Загрузка профиля...</p>:staffProfile?(
                                <div>
                              <div style={staffProfileDocsGrid}>
                                <div style={{...card,padding:'12px'}}>
                                  <b style={{fontSize:'12px',color:C.text,display:'block',marginBottom:'8px'}}>📄 Договоры ({staffProfile.contracts.length})</b>
                                  {staffProfile.contracts.length===0?<p style={{color:C.textMuted,fontSize:'11px'}}>Договоров нет</p>:staffProfile.contracts.map(c=>(<div key={c.id} style={{padding:'6px 0',borderBottom:'1px solid '+C.border,fontSize:'11px'}}><b>№{c.contractNumber}</b> · {c.project} · {c.status||'-'}</div>))}
                                </div>
                                <div style={{...card,padding:'12px'}}>
                                  <b style={{fontSize:'12px',color:C.text,display:'block',marginBottom:'8px'}}>📋 Акты ({staffProfile.acts.length})</b>
                                  {staffProfile.acts.length===0?<p style={{color:C.textMuted,fontSize:'11px'}}>Актов нет</p>:staffProfile.acts.map(a=>(<div key={a.id} style={{padding:'6px 0',borderBottom:'1px solid '+C.border,fontSize:'11px',display:'flex',justifyContent:'space-between',gap:'8px'}}><span>№{a.actNumber} · {a.project}{a.workPackage?' · '+a.workPackage:''}</span><b style={{color:C.success,whiteSpace:'nowrap'}}>{formatRub(a.totalAmount)}</b></div>))}
                                </div>
                                <div style={{...card,padding:'12px'}}>
                                  <b style={{fontSize:'12px',color:C.text,display:'block',marginBottom:'8px'}}>✅ Согласия на ПД ({staffProfile.pdConsents.length})</b>
                                  {staffProfile.pdConsents.length===0?<p style={{color:C.warning,fontSize:'11px'}}>⚠️ Не подписано</p>:staffProfile.pdConsents.map(p=>(<div key={p.id} style={{padding:'6px 0',fontSize:'11px',color:C.success}}>✓ Подписано {p.signedAt}</div>))}
                                </div>
                                <div style={{...card,padding:'12px'}}>
                                  <b style={{fontSize:'12px',color:C.text,display:'block',marginBottom:'8px'}}>🔒 Инструктажи ТБ ({staffProfile.tbJournal.length})</b>
                                  {staffProfile.tbJournal.length===0?<p style={{color:C.warning,fontSize:'11px'}}>⚠️ Инструктажей нет</p>:staffProfile.tbJournal.slice(0,5).map(t=>(<div key={t.id} style={{padding:'4px 0',fontSize:'11px'}}><b>{t.instructionType}</b> · {t.projectName} · {t.date}</div>))}
                                </div>
                              </div>

                              <div style={{...card,padding:'12px',marginTop:'14px'}}>
                                <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'8px'}}>
                                  <b style={{fontSize:'12px',color:C.text}}>📎 Прочие документы ({staffProfile.customDocuments.length})</b>
                                  <button onClick={()=>setShowStaffDocForm(true)} style={{...btnO,padding:'4px 10px',fontSize:'11px'}}><Plus size={11}/>Добавить</button>
                                </div>
                                {showStaffDocForm&&(
                                  <div style={{marginBottom:'10px',padding:'10px',backgroundColor:C.bg,borderRadius:'8px'}}>
                                    <div style={staffDocumentFormGrid}>
                                      <select value={newStaffDoc.docType} onChange={e=>setNewStaffDoc({...newStaffDoc,docType:e.target.value})} style={{...inp,marginBottom:0,fontSize:'12px'}}>
                                        {['Трудовой договор','Договор ГПХ','Договор с самозанятым','Договор с ИП','Приказ','Должн. инструкция','Мед. книжка','Справка о статусе самозанятого','Чек НПД','Прочее'].map(t=><option key={t}>{t}</option>)}
                                      </select>
                                      <input placeholder='Название/Номер' value={newStaffDoc.title} onChange={e=>setNewStaffDoc({...newStaffDoc,title:e.target.value})} style={{...inp,marginBottom:0,fontSize:'12px'}}/>
                                    </div>
                                    <div style={staffDocumentFileGrid}>
                                      <input type='file' accept='image/*,.pdf' onChange={async e=>{if(e.target.files[0]){const url=await uploadPhoto(e.target.files[0],{projectName:s.project,context:'staff-documents'});setNewStaffDoc({...newStaffDoc,fileUrl:url});}}} style={{fontSize:'11px'}}/>
                                      <label className="form-date"><span>Дата подписания · дд.мм.гггг</span><input title="Дата подписания · ДД.ММ.ГГГГ" aria-label="Дата подписания" type='date' value={newStaffDoc.signedAt} onChange={e=>setNewStaffDoc({...newStaffDoc,signedAt:e.target.value})} style={{...inp,marginBottom:0,fontSize:'12px'}}/></label>
                                      <label className="form-date"><span>Действует до · дд.мм.гггг</span><input title="Действует до · ДД.ММ.ГГГГ" aria-label="Действует до" type='date' placeholder='Истекает' value={newStaffDoc.expiresAt} onChange={e=>setNewStaffDoc({...newStaffDoc,expiresAt:e.target.value})} style={{...inp,marginBottom:0,fontSize:'12px'}}/></label>
                                    </div>
                                    {pdContext.aiEnabled === false ? (
                                      <p style={{color:C.textSec,fontSize:'12px',margin:'8px 0'}}>Распознавание документов выключено. Включить ИИ может директор в разделе «Настройки».</p>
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
                                      projectName={s.project || s.name || 'Документы персонала'}
                                      context="staff-documents"
                                      entityType="staff_document"
                                      currentFields={newStaffDoc}
                                      onApplyExtracted={applyStaffDocRecognition}
                                      applyExtractedLabel="Заполнить документ"
                                    />
                                    )}
                                    <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px'}}>
                                      <SubmitButton onClick={()=>addStaffDoc(s.id)} style={{...btnO,fontSize:'11px',padding:'4px 10px'}}><Check size={11}/>Сохранить</SubmitButton>
                                      <button onClick={()=>setShowStaffDocForm(false)} style={{...btnG,fontSize:'11px',padding:'4px 10px'}}><X size={11}/>Отмена</button>
                                    </div>
                                  </div>
                                )}
                                {staffProfile.customDocuments.map(d=>(
                                  <div key={d.id} style={{padding:'6px 0',borderBottom:'1px solid '+C.border,fontSize:'11px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                                    <div style={{flex:1}}><b>{d.docType}</b> · {d.title}{d.signedAt?' · подписан '+d.signedAt:''}{d.expiresAt?' · истекает '+d.expiresAt:''}</div>
                                    <div style={{display:'flex',gap:'4px'}}>
                                      {d.fileUrl&&<a href={fileSrc(d.fileUrl)} target='_blank' rel='noreferrer' style={{...btnB,padding:'2px 8px',fontSize:'10px',textDecoration:'none'}}>👁️</a>}
                                      <button aria-label="Удалить акт" title="Удалить акт" onClick={async()=>{
                                        if((await confirmAction('Удалить документ?'))){
                                          if (!await checkedWrite(API+'/staff-documents/'+d.id,{method:'DELETE'})) return false;
                                          const data=await fetch(API+'/staff/'+s.id+'/profile').then(r=>r.json());
                                          setStaffProfile(data);
                                        }
                                      }} style={{...btnR,padding:'2px 7px'}}><Trash2 size={10}/></button>
                                    </div>
                                  </div>
                                ))}
                                {staffProfile.customDocuments.length===0&&<p style={{color:C.textMuted,fontSize:'11px',padding:'4px'}}>Нет загруженных документов</p>}
                              </div>

                              {staffProfile.workJournal.length>0&&(
                                <div style={{...card,padding:'12px',marginTop:'14px'}}>
                                  <b style={{fontSize:'12px',color:C.text,display:'block',marginBottom:'8px'}}>💼 Последние работы ({staffProfile.workJournal.length})</b>
                                  {staffProfile.workJournal.slice(0,8).map((w,i)=>(<div key={i} style={{padding:'4px 0',borderBottom:'1px solid '+C.border,fontSize:'11px',display:'flex',justifyContent:'space-between'}}><span>{w.project} · {w.description} · {w.quantity} {w.unit}</span><b style={{color:C.success}}>{formatRub(workPayTotal(w))}</b></div>))}
                                </div>
                              )}
                            </div>
                          ):<p style={{color:C.textMuted,fontSize:'12px'}}>Не удалось загрузить профиль</p>}
                        </td>
                      </tr>
                    )}
                          </React.Fragment>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </React.Fragment>
                );
              })}
            </tbody>
          </table>)}
          {visibleStaff.length < filteredStaff.length&&(
            <div style={{padding:'12px',color:C.textMuted,fontSize:'12px',textAlign:'center'}}>
              Показаны первые {visibleStaff.length} из {filteredStaff.length}. Уточните поиск, чтобы быстрее найти сотрудника.
            </div>
          )}
        </div>
      )}

      {personnelTab==='timesheet'&&(
        <div>
          <h3 style={{color:C.text,marginBottom:'15px',fontSize:'15px',fontWeight:'700'}}>Табель учёта</h3>
          <div style={{display:'flex',gap:'8px',alignItems:'center',marginBottom:'12px',flexWrap:'wrap'}}>
            <label style={{color:C.textSec,fontSize:'12px'}} htmlFor="timesheet-month">Месяц табеля</label>
            <input id="timesheet-month" type="month" value={timesheetMonth} onChange={event => setTimesheetMonth(event.target.value)} style={{padding:'5px 8px',fontSize:'12px'}} />
          </div>
          {typeof showPreview==='function' && <TimesheetPrintPanel API={API} companyContext={companyContext} currentUser={currentUser}
            month={timesheetMonth} showPreview={showPreview} button={btnG}/> }
          {!timesheetEditable && (
            <p style={{color:C.textSec,margin:'-6px 0 14px',fontSize:'12px',lineHeight:1.45}}>
              Чтобы отметить день, выберите одну компанию вверху экрана. В режиме «Все компании» табель только для просмотра.
            </p>
          )}
          <div style={{overflowX:'auto'}}>
            <table style={tbl}>
              <thead>
                <tr>
                  <th style={{...tblH,minWidth:'150px'}}>Сотрудник</th>
                  {timesheetDays.map(d=><th key={d} style={{...tblH,textAlign:'center',padding:'6px 4px',minWidth:'28px'}}>{Number(String(d).slice(-2))}</th>)}
                  <th style={tblH}>Дни</th>
                  {payrollAllowed && <th style={tblH}>Итого</th>}
                </tr>
              </thead>
              <tbody>
                {visibleStaff.map(s=>(
                  <tr key={s.id}>
                    <td style={tblC}><b style={{fontSize:'12px'}}>{s.name}</b><p style={{color:C.textSec,margin:'1px 0',fontSize:'11px'}}>{s.role}</p></td>
                    {timesheetDays.map(d=>(
                      <td key={d} style={{...tblC,textAlign:'center',padding:'4px',cursor:timesheetEditable?'pointer':'default'}} onClick={timesheetEditable?()=>toggleDay(s.id,d):undefined}>
                        <div style={{width:'22px',height:'22px',borderRadius:'6px',backgroundColor:timesheet[s.id+'-'+d]?C.success:'transparent',border:'1.5px solid '+(timesheet[s.id+'-'+d]?C.success:C.border),display:'flex',alignItems:'center',justifyContent:'center',margin:'auto',fontSize:'10px',color:'white',fontWeight:'700'}}>
                          {timesheet[s.id+'-'+d]?'✓':''}
                        </div>
                      </td>
                    ))}
                    <td style={{...tblC,fontWeight:'600'}}>{workedDays(s.id, timesheetMonth)}</td>
                    {payrollAllowed && <td style={{...tblC,fontWeight:'700',color:C.success}}>{formatRub(calcSalary(s, timesheetMonth))}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            {visibleStaff.length < filteredStaff.length&&(
              <div style={{padding:'12px',color:C.textMuted,fontSize:'12px',textAlign:'center'}}>
                Показаны первые {visibleStaff.length} из {filteredStaff.length}. Уточните поиск для нужной бригады или сотрудника.
              </div>
            )}
          </div>
        </div>
      )}

      {personnelTab==='piecework'&&(
        <div>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'15px',gap:'12px',flexWrap:'wrap'}}>
            <b style={{color:C.text,fontSize:'15px',fontWeight:'700'}}>Сдельные начисления</b>
            <span style={{color:C.textSec,fontSize:'12px'}}>Формируются автоматически из подтверждённого ЖПР и актов</span>
          </div>
          <div style={{...card,padding:'14px',marginBottom:'16px',borderColor:C.warningBorder||C.border,backgroundColor:C.warningLight||C.bg}}>
            <b style={{color:C.warning||C.text,fontSize:'12px'}}>Ручное добавление отключено</b>
            <p style={{color:C.textSec,margin:'6px 0 0',fontSize:'12px',lineHeight:1.45}}>
              Чтобы начислить оплату мастеру или субподрядчику, исполнитель закрывает работу в ЖПР с помещением, руководитель подтверждает, затем бухгалтерия формирует акт закрытия.
            </p>
          </div>
          {!!accruals.review.length && <p role="alert">Проверьте привязку и период актов № {accruals.review.join(', ')}.</p>}
          {filteredStaff.map(s=>{
            const forStaff = row => Number(row.staffId) === Number(s.id);
            const acts = accruals.rows.filter(forStaff);
            const works = accruals.journal.filter(forStaff);
            const sWorks = [...acts, ...works];
            const sTotal=sWorks.reduce((ss,p)=>ss+Number(p.total||0),0);
            if(sWorks.length===0) return null;
            const countLabel = [
              acts.length && ruCount(acts.length, 'акт', 'акта', 'актов'),
              works.length && ruCount(works.length, 'работа', 'работы', 'работ'),
            ].filter(Boolean).join(' · ');
            const isOpen=expandedPieceworkProject===s.id;
            return (
              <div key={s.id} style={{...card,marginBottom:'10px'}}>
                <div style={{padding:'14px',cursor:'pointer',display:'flex',justifyContent:'space-between',alignItems:'center'}} onClick={()=>setExpandedPieceworkProject(isOpen?null:s.id)}>
                  <div><b style={{color:C.text,fontSize:'13px'}}>{s.name}</b><p style={{color:C.textSec,margin:'2px 0',fontSize:'12px'}}>{countLabel}</p></div>
                  <div style={{display:'flex',alignItems:'center',gap:'10px'}}><b style={{color:C.success,fontSize:'14px'}}>{formatRub(sTotal)}</b>{isOpen?<ChevronUp size={16}/>:<ChevronDown size={16}/>}</div>
                </div>
                {isOpen&&(
                  <div style={{borderTop:'1.5px solid '+C.border,padding:'12px 14px'}}>
                    {sWorks.map(w=>(
                      <div key={w.id} style={{padding:'8px 0',borderBottom:'1px solid '+C.border,display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                        <div><b style={{fontSize:'12px',color:C.text}}>{w.description}</b><p style={{color:C.textSec,margin:'1px 0',fontSize:'11px'}}>{w.quantity+' '+w.unit+' × '+formatRub(w.pricePerUnit) + ' · '+w.date+(w.project?' · '+w.project:'')}</p></div>
                        <div style={{display:'flex',gap:'6px',alignItems:'center'}}><b style={{fontSize:'12px',color:C.success}}>{formatRub(w.total)}</b></div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {lifecycleAction && (
        <StaffLifecycleDialog
          action={lifecycleAction.action}
          preview={lifecyclePreview}
          row={lifecycleAction.row}
          companyContext={companyContext}
          roleLabels={ROLE_LABELS}
          C={C}
          card={card}
          btnG={btnG}
          btnR={btnR}
          btnGr={btnG}
          busy={lifecycleBusy}
          previewStatus={lifecyclePreviewStatus}
          onCancel={closeLifecycle}
          onConfirm={confirmLifecycle}
        />
      )}
    </div>
  );
}
