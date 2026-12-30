import SubmitButton from './common/SubmitButton';
import React from 'react';
import { parseAiTaskPayload } from '../utils/aiControlDescriptionUtils';
import { formatRuDate } from '../utils/ruDate';
import { canCreateAssignment } from '../features/assignments/canCreateAssignment';
import { AssignmentLink } from '../features/notifications/AssignmentLink';
import { RecordFocus } from '../features/navigation/RecordFocus';
import {API as DEFAULT_API} from '../api';
import useProtectedFileObjectUrl from '../features/uploads/useProtectedFileObjectUrl';
import {
  Calendar,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  FileText,
  Filter,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  assignmentScopeFromLink, assignmentStats, isClosedTask, isMyOpenTask, isOpenTask,
  isTaskAssignedToUser, isTaskOverdue, moscowDateKey, visibleAssignmentTasks,
  canCloseOrdinaryAssignment, isIncomingAssignmentReport, latestReportOf,
} from '../features/assignments/assignmentListScope';

// Preserve legacy imports used by existing screens/tests.
export { isTaskAssignedToUser, isTaskOverdue, moscowDateKey };

const assignmentDate = value => formatRuDate(moscowDateKey(value));

// Keep manual text, document identifiers and stored payloads intact.
const sourceDate = (match, prefix, iso) => {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return match;
  return prefix + formatRuDate(iso);
};

const assignmentDescription = task => {
  const text = task.description || '';
  if (typeof text !== 'string' || !text) return text;
  const { type } = parseAiTaskPayload(task);
  // A material review raised by a user can have systemGenerated=false.
  if (type === 'invoice_material_review' || (task.systemGenerated && text.includes('Накладная: №'))) {
    return text.replace(/^(Накладная: №[^\r\n]* от )(\d{4}-\d{2}-\d{2})(?=, поставщик:|$)/gm, sourceDate);
  }
  if (type === 'work_room_link_review' || (task.systemGenerated && text.includes('Записи:'))) {
    return text.replace(/^(\d+\. )(\d{4}-\d{2}-\d{2})(?= — )/gm, sourceDate);
  }
  return text;
};

const REVIEW_STATUS = 'На проверке';
const DEFAULT_ROLE_OPTIONS = [
  'прораб',
  'главный_инженер',
  'сметчик',
  'снабженец',
  'кладовщик',
  'бухгалтер',
  'стройконтроль',
  'технадзор',
  'мастер',
  'бригадир',
  'субподрядчик',
];
const EXTRA_ROLE_OPTIONS = [
  'директор',
  'зам_директора',
  'менеджер_crm',
  'заказчик',
  'поставщик',
];
const PLATFORM_ASSIGNMENT_ROLES = new Set(['system_owner', 'platform_admin', 'platform_support', 'billing_admin']);
const ROLE_OPTIONS = Array.from(new Set([...DEFAULT_ROLE_OPTIONS, ...EXTRA_ROLE_OPTIONS]));
const ROLE_ORDER = new Map(ROLE_OPTIONS.map((role, index) => [role, index]));
let assignmentDraftSeq = 0;

const clean = value => String(value || '').trim();
const lower = value => clean(value).toLowerCase();

const roleOrder = role => ROLE_ORDER.has(role) ? ROLE_ORDER.get(role) : ROLE_OPTIONS.length + 1;
const userDisplayName = item => clean(item?.name) || clean(item?.email);

// The manual assignment endpoint treats an empty project list as unrestricted.
// It resolves a name across the company before checking the project and role.
function assignmentRecipients(users, companyId, projectName) {
  const seen = new Set();
  const names = new Map();
  const active = users.filter(item => {
    const company = item?.companyId ?? item?.company_id;
    if (!item || item.active === false || (companyId && company && Number(company) !== companyId)) return false;
    const name = userDisplayName(item);
    const identity = JSON.stringify([item.role, item.id || item.email || name]);
    if (!name || seen.has(identity)) return false;
    seen.add(identity);
    names.set(lower(name), (names.get(lower(name)) || 0) + 1);
    return true;
  });
  return active.filter(item => {
    if (PLATFORM_ASSIGNMENT_ROLES.has(item.role) || names.get(lower(userDisplayName(item))) !== 1) return false;
    const assigned = item.assignedProjects ?? item.assigned_projects;
    const projects = Array.isArray(assigned) ? assigned.map(clean).filter(Boolean) : [];
    return !projects.length || projects.includes(clean(projectName));
  });
}

const matchesRecipient = (row, people) => people.some(person =>
  userDisplayName(person) === row.assignedTo
  && person.role === row.assignedRole
  && String(person.id ?? '') === String(row.assignedUserId ?? '')
);

const createDraftRow = () => ({
  id: 'assignment-draft-' + Date.now() + '-' + (assignmentDraftSeq += 1),
  title: '',
  description: '',
  assignedRole: '',
  assignedTo: '',
  dueDate: '',
});

const roleLabel = role => ({
  директор: 'Директор',
  зам_директора: 'Зам. директора',
  главный_инженер: 'Гл. инженер',
  прораб: 'Прораб',
  кладовщик: 'Кладовщик',
  бухгалтер: 'Бухгалтер',
  снабженец: 'Снабженец',
  стройконтроль: 'Стройконтроль',
  сметчик: 'Сметчик',
  мастер: 'Мастер',
  бригадир: 'Бригадир',
  субподрядчик: 'Субподрядчик',
  технадзор: 'Технадзор',
  менеджер_crm: 'Менеджер CRM',
  заказчик: 'Заказчик',
  поставщик: 'Поставщик',
  system_owner: 'Владелец платформы',
  platform_support: 'Поддержка платформы',
}[role] || role || 'Роль');

const statusMeta = (C, status) => {
  if (status === 'Закрыто' || status === 'Готово') return { color: C.success, bg: C.successLight, border: C.successBorder };
  if (status === 'Отклонено' || status === 'Отменено') return { color: C.danger, bg: C.dangerLight, border: C.dangerBorder };
  if (status === REVIEW_STATUS) return { color: C.warning, bg: C.warningLight, border: C.warningBorder };
  if (status === 'В работе' || status === 'Принято к исполнению') return { color: C.info, bg: C.infoLight, border: C.infoBorder };
  return { color: C.accent, bg: C.accentLight, border: C.accentBorder || C.border };
};

const chipStyle = (C, status) => {
  const meta = statusMeta(C, status);
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    padding: '4px 8px',
    borderRadius: '999px',
    color: meta.color,
    backgroundColor: meta.bg,
    border: '1px solid ' + meta.border,
    fontSize: '11px',
    fontWeight: 700,
    whiteSpace: 'nowrap',
  };
};

function TaskReportForm({ C, btnG, btnO, inp, isMobile, submitAiTaskReport, task, uploadPhoto }) {
  const fileInputRef = React.useRef(null);
  const requestKeyRef = React.useRef('');
  const requestPayloadRef = React.useRef('');
  const [text, setText] = React.useState('');
  const [attachments, setAttachments] = React.useState([]);
  const [sending, setSending] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);

  const [uploadFailed, setUploadFailed] = React.useState(false);
  const canSend = !sending && !uploading && !uploadFailed && Boolean(clean(text) || attachments.length);

  const handleFile = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || uploading || sending || typeof uploadPhoto !== 'function') return;
    setUploadFailed(false);
    setUploading(true);
    try {
      const url = await uploadPhoto(file, { projectName: task.projectName, context: 'ai-task-reports' });
      if (url) {
        setAttachments(prev => [...prev, {
          url,
          type: file.type && file.type.startsWith('image/') ? 'photo' : 'file',
          name: file.name,
          source: 'assignments-page',
        }]);
      } else {
        setUploadFailed(true);
      }
    } catch {
      setUploadFailed(true);
    } finally {
      setUploading(false);
    }
  };

  const sendReport = async () => {
    if (!canSend) return;
    if (typeof submitAiTaskReport !== 'function') return;
    setSending(true);
    try {
      const payloadKey = JSON.stringify({
        text: clean(text),
        attachments: attachments.map(item => item.url || ''),
      });
      if (requestKeyRef.current && requestPayloadRef.current !== payloadKey) {
        requestKeyRef.current = '';
      }
      if (!requestKeyRef.current) {
        requestKeyRef.current = 'report-' + task.id + '-' + Date.now();
        requestPayloadRef.current = payloadKey;
      }
      const result = await submitAiTaskReport(task.id, {
        text,
        attachments,
        nextStatus: REVIEW_STATUS,
        requestKey: requestKeyRef.current,
      });
      if (result) {
        setText('');
        setAttachments([]);
        requestKeyRef.current = '';
        requestPayloadRef.current = '';
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div style={{ borderTop: '1px solid ' + C.border, marginTop: '12px', paddingTop: '12px' }}>
      <textarea
        disabled={sending}
        value={text}
        onChange={e => setText(e.target.value)}
        placeholder="Краткий отчет по поручению"
        style={{ ...inp, minHeight: '68px', resize: 'vertical', width: '100%', boxSizing: 'border-box' }}
      />
      {attachments.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
          {attachments.map((item, idx) => (
            <span key={item.url + idx} style={{ ...chipStyle(C, 'В работе'), maxWidth: '100%' }}>
              <Paperclip size={12} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name || item.url}</span>
            </span>
          ))}
        </div>
      )}
      <div style={{alignItems:'center', display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '10px' }}>
        {uploadFailed && (
          <div role="alert" style={{ width: '100%', color: C.danger }}>
            Не удалось прикрепить файл. Выберите его ещё раз или продолжите без него.
            <button type="button" style={btnG} onClick={() => setUploadFailed(false)}>Продолжить без этого файла</button>
          </div>
        )}
        <input aria-label="Приложить файл к отчёту" disabled={sending || uploading} ref={fileInputRef} type="file" accept="image/*,.pdf" onChange={handleFile} style={{ display: 'none' }} />
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading || sending || typeof uploadPhoto !== 'function'}
          style={{ ...btnG, minHeight: isMobile ? '40px' : undefined }}
        >
          <Paperclip size={14} />{uploading ? 'Загрузка' : 'Фото/файл'}
        </button>
        <SubmitButton
          onClick={sendReport}
          disabled={!canSend}
          style={{ ...btnO, minHeight: isMobile ? '40px' : undefined, opacity: canSend ? 1 : 0.65 }}
        >
          <Send size={14} />{sending ? 'Отправка' : 'Отправить отчет'}
        </SubmitButton>
      </div>
    </div>
  );
}

function ReportAttachment({attachment, API}) {
  const name = attachment.name || 'Вложение отчета';
  const {src, loading, error, contentType} = useProtectedFileObjectUrl(
    attachment.url, url => url.startsWith('/') ? API + url : url,
  );
  if (loading) return <span role="status">Загрузка: {name}</span>;
  if (error || !src) return <span role="alert">Файл недоступен: {name}</span>;
  const image = contentType ? contentType.startsWith('image/') : attachment.type === 'photo';
  return <a href={src} aria-label={name} target="_blank" rel="noopener noreferrer" download={image ? undefined : name}>
    {image ? <img src={src} alt={name} style={{width: 96, height: 96, objectFit: 'cover'}}/> : name}
  </a>;
}

function ReportAttachments({report, API}) {
  return <div style={{display: 'flex', gap: '8px', flexWrap: 'wrap'}}>
    {(report.attachments || []).map((attachment, index) => (
      <ReportAttachment key={attachment.id || attachment.url + index} {...{attachment, API}}/>
    ))}
  </div>;
}

// Report records are immutable history entries. Closing with a comment
// creates a separate entry; it does not replace the executor's report.
function AssignmentReportEntry({report, API, C, latest = false, legacyReturn = false}) {
  const label = report.status === 'Закрытие' ? 'Комментарий при закрытии'
    : report.status === 'На доработке' || (!report.status && legacyReturn) ? 'Причина возврата'
    : latest ? 'Последний отчет' : 'Отчет';
  const reportDate = assignmentDate(report.createdAt);
  return (
    <div style={{ marginTop: '8px', padding: '10px 12px', borderRadius: '8px', backgroundColor: C.bg, border: '1px solid ' + C.border }}>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px', color: C.textSec, fontSize: '11px', marginBottom: '4px', overflowWrap: 'anywhere' }}>
        <FileText size={12} />{label}{report.authorName ? ': ' + report.authorName : ''}{report.id && ' · № ' + report.id}
        {reportDate && ' · ' + reportDate}
        {report.status && <span style={chipStyle(C, report.status)}>{report.status}</span>}
      </div>
      <div style={{ color: C.text, fontSize: '13px', lineHeight: 1.45, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {report.text || 'Отчет без текста'}
      </div>
      <ReportAttachments report={report} API={API}/>
    </div>
  );
}

function AssignmentCard({
  focusRequest,
  API,
  C,
  btnB,
  btnG,
  btnO,
  btnR,
  card,
  inp,
  isMobile,
  acceptAiTask,
  closeAiTask,
  submitAiTaskReport,
  task,
  uploadPhoto,
  user,
}) {
  const [expanded, setExpanded] = React.useState(false);
  const cardRef = React.useRef(null);
  React.useLayoutEffect(() => {
    if (!focusRequest) return;
    setExpanded(true);
    cardRef.current?.scrollIntoView?.({block: 'center'});
  }, [focusRequest]);
  const [closing, setClosing] = React.useState(false);
  const [closeText, setCloseText] = React.useState('');
  const latestReport = latestReportOf(task);
  const previousReports = (task.reports || []).filter(report => report.id !== latestReport?.id);
  const closed = isClosedTask(task);
  const ordinary = task.ownerScope !== 'platform' && !task.systemGenerated;
  const reviewing = task.status === REVIEW_STATUS && Boolean(latestReport?.id);
  const canClose = ordinary
    ? canCloseOrdinaryAssignment(task, user, latestReport)
    : ['директор', 'зам_директора', 'главный_инженер', 'прораб', 'стройконтроль', 'технадзор'].includes(user?.role || '');
  const overdue = isTaskOverdue(task);
  const dueLabel = assignmentDate(task.dueDate);
  const assigned = [task.assignedRole && roleLabel(task.assignedRole), task.assignedTo].filter(Boolean).join(' / ');

  const runAccept = async () => {
    if (typeof acceptAiTask === 'function') await acceptAiTask(task.id, 'В работе');
  };

  const runClose = async status => {
    if (typeof closeAiTask !== 'function') return;
    setClosing(true);
    try {
      const result = await closeAiTask(task.id, {
        status, text: closeText, ...(ordinary && reviewing ? {reportId:latestReport.id} : {}),
      });
      if (result) setCloseText('');
    } finally {
      setClosing(false);
    }
  };

  return (
    <div ref={cardRef} role={expanded ? 'region' : undefined} aria-label={expanded ? task.title : undefined}
      style={{ ...card, ...(expanded ? {outline:'2px solid '+C.accent} : {}), padding: isMobile ? '14px' : '16px', marginBottom: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0, flex: '1 1 280px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '7px' }}>
            <span style={chipStyle(C, task.status || 'Новое')}>{task.status || 'Новое'}</span>
            {overdue && <span style={chipStyle(C, 'Отклонено')}>Просрочено</span>}
            {(task.reportsCount || latestReport) && <span style={chipStyle(C, REVIEW_STATUS)}>Записей в истории: {task.reportsCount || 1}</span>}
          </div>
          <h3 style={{ margin: 0, color: C.text, fontSize: isMobile ? '16px' : '18px', lineHeight: 1.25, overflowWrap: 'anywhere' }}>
            {task.title || 'Поручение'}
          </h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '8px', color: C.textSec, fontSize: '12px' }}>
            {task.projectName && <span><ClipboardList size={12} style={{ verticalAlign: '-2px' }} /> {task.projectName}</span>}
            {assigned && <span><UserCheck size={12} style={{ verticalAlign: '-2px' }} /> {assigned}</span>}
            {dueLabel && <span><Calendar size={12} style={{ verticalAlign: '-2px' }} /> до {dueLabel}</span>}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: isMobile ? 'flex-start' : 'flex-end' }}>
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)} style={{ ...btnG, padding: '8px 10px' }}>
            <ExternalLink size={14} />{expanded ? 'Свернуть' : 'Открыть'}
          </button>
          {closed && !task.archivedAt && task.ownerScope !== 'platform' && ['директор', 'зам_директора'].includes(user?.role) && (
            <button type="button" disabled={closing} style={btnG} onClick={async () => {
              setClosing(true);
              try { await closeAiTask(task.id, {archive:true}); } finally { setClosing(false); }
            }}>В архив</button>
          )}
          {!closed && task.status !== 'В работе' && task.status !== 'На доработке' && task.status !== REVIEW_STATUS && (
            <button onClick={runAccept} style={{ ...btnB, padding: '8px 10px' }}>
              <CheckCircle2 size={14} />В работу
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <dl style={{display:'grid', gridTemplateColumns:'auto 1fr', gap:8, color:C.text, overflowWrap:'anywhere'}}>
          <dt>Поручение</dt><dd>№ {task.id}</dd>
          <dt>Автор</dt><dd>{task.createdBy || 'Не указан'}</dd>
          <dt>Создано</dt><dd>{assignmentDate(task.createdAt) || 'Дата не указана'}</dd>
          {task.acceptedBy && <><dt>Принял</dt><dd>{task.acceptedBy}</dd></>}
          {task.closedBy && <><dt>Закрыл</dt><dd>{task.closedBy}</dd></>}
          {task.closedAt && <><dt>Закрыто</dt><dd>{assignmentDate(task.closedAt) || 'Дата не указана'}</dd></>}
          {task.archivedAt && <><dt>В архиве с</dt><dd>{assignmentDate(task.archivedAt) || 'Дата не указана'}</dd></>}
        </dl>
      )}
      {task.description && (
        <p style={{ margin: '12px 0 0', color: C.text, fontSize: '13px', lineHeight: 1.55, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {assignmentDescription(task)}
        </p>
      )}

      {latestReport && (
        <AssignmentReportEntry report={latestReport} API={API} C={C} latest
          legacyReturn={ordinary && task.status === 'На доработке'}/>
      )}
      {previousReports.length > 0 && (
        <details style={{marginTop: '12px'}} open={closed && latestReport?.status === 'Закрытие' ? true : undefined}>
          <summary>История отчетов ({previousReports.length})</summary>
          {previousReports.map(report => (
            <AssignmentReportEntry key={report.id} report={report} API={API} C={C}/>
          ))}
        </details>
      )}

      {!closed && (
        <TaskReportForm
          C={C}
          btnG={btnG}
          btnO={btnO}
          inp={inp}
          isMobile={isMobile}
          submitAiTaskReport={submitAiTaskReport}
          task={task}
          uploadPhoto={uploadPhoto}
        />
      )}

      {!closed && canClose && (
        <div style={{ borderTop: '1px solid ' + C.border, marginTop: '12px', paddingTop: '12px' }}>
          <input
            value={closeText}
            onChange={e => setCloseText(e.target.value)}
            placeholder={ordinary && reviewing ? 'Для возврата укажите, что доработать' : 'Комментарий при закрытии'}
            style={{ ...inp, width: '100%', boxSizing: 'border-box', marginBottom: '8px' }}
          />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <button onClick={() => runClose('Закрыто')} disabled={closing} style={{ ...btnO, padding: '8px 10px' }}>
              <CheckCircle2 size={14} />{ordinary && reviewing ? 'Принять отчёт и закрыть' : 'Закрыть'}
            </button>
            {ordinary ? reviewing && (
              <button onClick={() => runClose('На доработке')} disabled={closing || !closeText.trim()} style={{ ...btnR, padding: '8px 10px' }}>
                <XCircle size={14} />Вернуть на доработку
              </button>
            ) : <button onClick={() => runClose('Отклонено')} disabled={closing} style={{ ...btnR, padding: '8px 10px' }}>
              <XCircle size={14} />Отклонить отчет
            </button>}
          </div>
        </div>
      )}
    </div>
  );
}

export default function AssignmentsPage({
  API = DEFAULT_API,
  C,
  aiTasks = [],
  acceptAiTask,
  btnB,
  btnG,
  btnO,
  btnR,
  card,
  createAiTask,
  inp,
  isMobile,
  projects = [],
  refreshData,
  submitAiTaskReport,
  uploadPhoto,
  user,
  users = [],
  closeAiTask,
  selectedCompanyId,
  selectedCompanyRole = '',
  selectedCompanyMode,
}) {
  const projectOptions = React.useMemo(
    () => (projects || []).filter(project => !project.archived && project.status !== 'Завершён'),
    [projects],
  );
  const leadership = ['директор', 'зам_директора'].includes(user?.role || selectedCompanyRole || '');
  const inboxCompanyId = Number(selectedCompanyId || user?.companyId || user?.company_id);
  const inboxAvailable = selectedCompanyMode !== 'all_companies' && Boolean(user?.id)
    && Number.isSafeInteger(inboxCompanyId) && inboxCompanyId > 0;
  const scopePicked = React.useRef(false);
  const [filters, setFilters] = React.useState({
    scope: leadership ? (inboxAvailable ? 'open' : 'review') : 'mine', project: '', status: '', role: '', search: '',
  });
  const canCreate = canCreateAssignment(user);
  const [showCreate, setShowCreate] = React.useState(false);
  const [link, setLink] = React.useContext(AssignmentLink);
  const quickCreate = link?.intent === 'create' && canCreate && link.userId && link.userId === user?.id
    && link.companyId && Number(link.companyId) === Number(selectedCompanyId || user?.companyId);
  const [showSystemTasks, setShowSystemTasks] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState('');
  const [draft, setDraft] = React.useState(() => ({
    projectName: '',
    // Navigation may finish before projects have loaded. Never substitute another site.
    quickCreate: Boolean(quickCreate),
    projectId: quickCreate ? link.projectId : null,
    rows: [createDraftRow()],
  }));
  const focusState = React.useContext(RecordFocus);
  const focus = Array.isArray(focusState) ? focusState[0] : null;
  const setFocus = Array.isArray(focusState) ? focusState[1] : null;
  React.useLayoutEffect(() => {
    const target = link || (focus?.recordType === 'assignment' ? {id: focus.id, companyId: focus.companyId, userId: user?.id} : null);
    if (!target) return;
    if (link && typeof setLink === 'function') setLink(null);
    if (focus?.recordType === 'assignment' && typeof setFocus === 'function') setFocus(null);
    if (target.intent === 'create') {
      if (quickCreate && !creating) {
        setShowCreate(true);
        // The registry may already be mounted with its default site selected.
        // Do not move an unfinished assignment to a different project.
        const hasDraft = draft.rows.length > 1 || draft.rows.some(row =>
          [row.title, row.description, row.assignedRole, row.assignedTo, row.dueDate].some(clean)
        );
        if (hasDraft) {
          setCreateError('Сначала завершите текущий черновик или очистите его поля.');
        } else {
          setDraft({ projectName: '', quickCreate: true, projectId: target.projectId ?? null, rows: [createDraftRow()] });
          setCreateError('');
        }
      }
      return;
    }
    if (target.intent === 'scope') {
      const scope = assignmentScopeFromLink(target, user, selectedCompanyId, selectedCompanyMode);
      if (scope) {
        scopePicked.current = true;
        setFilters({scope, project: '', status: '', role: '', search: ''});
      }
      return;
    }
    if (target.userId && target.userId !== user?.id) return;
    if (target.companyId && Number(target.companyId) !== Number(user?.companyId)) return;
    scopePicked.current = true;
    setFilters({scope: 'all', project: '', status: '', role: '', search: '', link: target});
  }, [link, setLink, focus, setFocus, user, selectedCompanyId, selectedCompanyMode, quickCreate, creating, draft]);

  const canInspectSystemTasks = ['директор', 'зам_директора'].includes(user?.role || '');

  const systemTasksCount = React.useMemo(
    () => (aiTasks || []).filter(task => task.systemGenerated).length,
    [aiTasks],
  );

  const assignmentTasks = React.useMemo(
    () => visibleAssignmentTasks(aiTasks, showSystemTasks, filters.link?.id),
    [aiTasks, showSystemTasks, filters.link],
  );

  React.useEffect(() => {
    if (draft.projectName || projectOptions.length === 0) return;
    if (draft.quickCreate && draft.projectId == null && projectOptions.length > 1) return;
    const project = draft.projectId != null
      ? projectOptions.find(item => Number(item.id) === Number(draft.projectId))
      : projectOptions[0];
    if (project?.name) setDraft(prev => ({ ...prev, projectName: project.name }));
  }, [draft.projectName, draft.projectId, draft.quickCreate, projectOptions]);

  const uniqueProjects = React.useMemo(() => {
    const names = new Set();
    projectOptions.forEach(project => project.name && names.add(project.name));
    assignmentTasks.forEach(task => task.projectName && names.add(task.projectName));
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'ru'));
  }, [assignmentTasks, projectOptions]);

  const statusOptions = React.useMemo(() => Array.from(new Set(assignmentTasks.map(task => task.status || 'Новое'))), [assignmentTasks]);
  const roleOptions = ROLE_OPTIONS;
  const filterRoles = React.useMemo(() => {
    const roles = new Set(assignmentTasks.map(task => task.assignedRole));
    return ROLE_OPTIONS.filter(role => roles.has(role));
  }, [assignmentTasks]);

  const stats = React.useMemo(
    () => assignmentStats(assignmentTasks, user, selectedCompanyRole, undefined, inboxCompanyId),
    [assignmentTasks, selectedCompanyRole, user, inboxCompanyId],
  );
  React.useEffect(() => {
    if (!leadership || scopePicked.current) return;
    const nextScope = !inboxAvailable ? 'review' : (stats.incoming > 0 ? 'incoming' : 'open');
    setFilters(prev => (prev.scope === nextScope ? prev : { ...prev, scope: nextScope }));
  }, [leadership, inboxAvailable, stats.incoming]);

  const filteredTasks = React.useMemo(() => {
    const term = lower(filters.search);
    return assignmentTasks
      .filter(task => {
        if (Boolean(task.archivedAt) !== (filters.scope === 'archive')) return false;
        if (filters.project && task.projectName !== filters.project) return false;
        if (filters.status && (task.status || 'Новое') !== filters.status) return false;
        if (filters.role && task.assignedRole !== filters.role) return false;
        if (filters.scope === 'open' && !isOpenTask(task)) return false;
        if (filters.scope === 'mine' && !isMyOpenTask(task, user, selectedCompanyRole)) return false;
        if (filters.scope === 'review' && task.status !== REVIEW_STATUS) return false;
        if (filters.scope === 'incoming' && (!inboxAvailable || !isIncomingAssignmentReport(task, user, inboxCompanyId))) return false;
        if (filters.scope === 'overdue' && !isTaskOverdue(task)) return false;
        if (filters.scope === 'closed' && !isClosedTask(task)) return false;
        if (term) {
          const haystack = lower([task.title, task.description, task.projectName, task.assignedRole, task.assignedTo, latestReportOf(task)?.text].join(' '));
          if (!haystack.includes(term) && !lower(assignmentDescription(task)).includes(term)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aReview = a.status === REVIEW_STATUS ? 1 : 0;
        const bReview = b.status === REVIEW_STATUS ? 1 : 0;
        if (aReview !== bReview) return bReview - aReview;
        const aOverdue = isTaskOverdue(a) ? 1 : 0;
        const bOverdue = isTaskOverdue(b) ? 1 : 0;
        if (aOverdue !== bOverdue) return bOverdue - aOverdue;
        return String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
      });
  }, [assignmentTasks, filters, selectedCompanyRole, user, inboxAvailable, inboxCompanyId]);

  const sortedAssignees = React.useMemo(() =>
    assignmentRecipients(users || [], inboxCompanyId, draft.projectName).sort((a, b) => (
      roleOrder(a.role) - roleOrder(b.role)
      || roleLabel(a.role).localeCompare(roleLabel(b.role), 'ru')
      || userDisplayName(a).localeCompare(userDisplayName(b), 'ru')
    )), [users, inboxCompanyId, draft.projectName]);

  React.useEffect(() => {
    if (creating || !draft.rows.some(row => row.assignedTo && !matchesRecipient(row, sortedAssignees))) return;
    setDraft(prev => ({
      ...prev,
      rows: prev.rows.map(row => row.assignedTo && !matchesRecipient(row, sortedAssignees)
        ? { ...row, assignedTo: '', assignedUserId: null }
        : row),
    }));
  }, [creating, draft.rows, sortedAssignees]);

  const assigneeGroupsForRole = React.useCallback((role = '') => {
    const groups = new Map();
    sortedAssignees
      .filter(item => !role || item.role === role)
      .forEach(item => {
        const key = item.role || 'no_role';
        if (!groups.has(key)) groups.set(key, { role: key, label: roleLabel(item.role || 'Без роли'), items: [] });
        groups.get(key).items.push(item);
      });
    return Array.from(groups.values()).sort((a, b) => (
      roleOrder(a.role) - roleOrder(b.role) || a.label.localeCompare(b.label, 'ru')
    ));
  }, [sortedAssignees]);

  const validDraftRows = React.useMemo(
    () => (draft.rows || []).filter(row => clean(row.title)),
    [draft.rows],
  );

  const updateDraftRow = (rowId, patch) => {
    setDraft(prev => ({
      ...prev,
      rows: (prev.rows || []).map(row => row.id === rowId ? { ...row, ...patch } : row),
    }));
  };

  const addDraftRow = () => {
    setDraft(prev => ({ ...prev, rows: [...(prev.rows || []), createDraftRow()] }));
  };

  const removeDraftRow = rowId => {
    setDraft(prev => {
      const rows = (prev.rows || []).filter(row => row.id !== rowId);
      return { ...prev, rows: rows.length ? rows : [createDraftRow()] };
    });
  };

  const createTask = async () => {
    const projectName = clean(draft.projectName);
    const rows = (draft.rows || []).filter(row => clean(row.title));
    if (!projectName || rows.length === 0 || typeof createAiTask !== 'function' || creating) return;
    if (rows.some(row => !matchesRecipient(row, sortedAssignees) || !clean(row.dueDate))) {
      setCreateError('Укажите одного ответственного и срок по каждому поручению.');
      return;
    }
    setCreateError('');
    setCreating(true);
    try {
      for (const row of rows) {
        const payload = {
          projectName,
          title: clean(row.title),
          description: row.description,
          assignedRole: row.assignedRole,
          assignedTo: row.assignedTo,
          dueDate: row.dueDate,
          actionLabel: 'Открыть объект',
          actionPayload: JSON.stringify({
            type: 'manual_assignment',
            ...(row.assignedUserId ? { assignedUserId: row.assignedUserId } : {}),
            source: 'assignments_page',
            projectName,
          }),
        };
        const result = await createAiTask(payload);
        if (!result) {
          setCreateError('Не все поручения созданы. Проверьте оставшиеся строки.');
          return;
        }
        // Each row is a separate request. Never resend a confirmed row on retry.
        setDraft(prev => ({ ...prev, rows: prev.rows.filter(item => item.id !== row.id) }));
      }
      setDraft({ projectName, rows: [createDraftRow()] });
      setFilters({ scope: 'open', project: '', status: '', role: '', search: '' });
      setShowCreate(false);
    } catch {
      setCreateError('Не удалось подтвердить создание. Перед повтором проверьте список поручений.');
    } finally {
      setCreating(false);
    }
  };

  const draftRows = draft.rows || [];
  const canSubmitDraft = clean(draft.projectName) && validDraftRows.length > 0 && !creating
    && validDraftRows.every(row => matchesRecipient(row, sortedAssignees) && clean(row.dueDate));

  const statButton = (id, label, value) => {
    const active = filters.scope === id;
    return (
    <button
      type="button"
      aria-pressed={active}
      onClick={() => {
        scopePicked.current = true;
        setFilters(prev => id === 'incoming'
          ? {scope:id, project:'', status:'', role:'', search:''}
          : {...prev, scope:id});
      }}
      style={{
        border: '1.5px solid ' + (active ? (C.accentBorder || C.accent) : C.border),
        backgroundColor: active ? C.accentLight : C.bgWhite,
        color: active ? C.accent : C.text,
        borderRadius: '8px',
        padding: isMobile ? '12px 14px' : '10px 12px',
        minHeight: isMobile ? '72px' : '64px',
        minWidth: 0,
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: '3px',
        cursor: 'pointer',
      }}
    >
      <span style={{ fontSize: '18px', fontWeight: 800 }}>{value}</span>
      <span style={{ fontSize: '11px', fontWeight: 700, color: active ? C.accent : C.textSec }}>{label}</span>
    </button>
    );
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap', flexDirection: isMobile ? 'column' : 'row', marginBottom: '18px' }}>
        <div>
          <h2 style={{ margin: 0, color: C.text, fontSize: isMobile ? '22px' : '26px', fontWeight: 800 }}>Поручения</h2>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', width: isMobile ? '100%' : 'auto' }}>
          <button onClick={() => typeof refreshData === 'function' && refreshData('assignments')} style={btnG}>
            <RefreshCw size={14} />Обновить
          </button>
          {canCreate && (
            <button disabled={creating} onClick={() => setShowCreate(value => !value)} style={btnO}>
              <Plus size={14} />Поручение
            </button>
          )}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fit, minmax(110px, 1fr))', gap: '10px', marginBottom: '14px' }}>
        {statButton('open', 'Открытые', stats.open)}
        {statButton('mine', 'Мои задачи', stats.mine)}
        {statButton('review', 'Все на проверке', stats.review)}
        {inboxAvailable && statButton('incoming', 'На согласование', stats.incoming)}
        {statButton('overdue', 'Просрочены', stats.overdue)}
        {statButton('all', 'Все', stats.all)}
        {statButton('archive', 'Архив', stats.archived)}
      </div>

      {showCreate && canCreate && (
        <fieldset disabled={creating} className="assignment-draft" style={{ ...card, margin: '0 0 14px', minWidth: 0, padding: isMobile ? '14px' : '16px' }}>
          <h3 style={{ margin: '0 0 12px', color: C.text, fontSize: '16px' }}>Новое поручение</h3>
          {createError && <p role="alert" style={{ color: C.danger }}>{createError}</p>}
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '10px' }}>
            <select aria-label="Объект поручения" value={draft.projectName} onChange={e => setDraft(prev => ({ ...prev, projectName: e.target.value }))} style={{ ...inp, width: '100%', boxSizing: 'border-box' }}>
              <option value="">Объект</option>
              {projectOptions.map(project => <option key={project.id || project.name} value={project.name}>{project.name}</option>)}
            </select>

            {draftRows.map((row, index) => {
              const assigneeGroups = assigneeGroupsForRole(row.assignedRole);
              return (
                <div
                  key={row.id}
                  style={{
                    borderTop: index === 0 ? 'none' : '1px solid ' + C.border,
                    paddingTop: index === 0 ? 0 : '12px',
                    marginTop: index === 0 ? 0 : '2px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                    <div style={{ color: C.textSec, fontSize: '12px', fontWeight: 700 }}>Поручение {index + 1}</div>
                    {draftRows.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeDraftRow(row.id)}
                        style={{ ...btnG, padding: '7px 9px' }}
                      >
                        <XCircle size={14} />Убрать
                      </button>
                    )}
                  </div>
                  <div className="assignment-draft-fields">
                    <input
                      value={row.title}
                      onChange={e => updateDraftRow(row.id, { title: e.target.value })}
                      placeholder="Что нужно сделать"
                      style={inp}
                    />
                    <select
                      aria-label="Роль исполнителя"
                      value={row.assignedRole}
                      onChange={e => updateDraftRow(row.id, { assignedRole: e.target.value, assignedTo: '', assignedUserId: null })}
                      style={inp}
                    >
                      <option value="">Роль</option>
                      {roleOptions.map(role => <option key={role} value={role}>{roleLabel(role)}</option>)}
                    </select>
                    <input
                      aria-label="Срок поручения"
                      type="date"
                      value={row.dueDate}
                      onChange={e => updateDraftRow(row.id, { dueDate: e.target.value })}
                      style={inp}
                    />
                    <select
                      aria-label="Исполнитель"
                      value={row.assignedTo}
                      onChange={e => {
                        const option = e.target.selectedOptions[0];
                        updateDraftRow(row.id, {
                          assignedTo: e.target.value,
                          assignedUserId: option?.dataset.userId || null,
                          assignedRole: option?.dataset.role || row.assignedRole,
                        });
                      }}
                      style={inp}
                    >
                      <option value="">{assigneeGroups.length ? 'Исполнитель не выбран'
                        : row.assignedRole ? 'Нет доступных исполнителей этой роли на объекте'
                        : 'Нет доступных исполнителей на объекте'}</option>
                      {assigneeGroups.map(group => (
                        <optgroup key={group.role} label={group.label}>
                          {group.items.map(item => (
                            <option key={item.id || item.email || item.name} value={userDisplayName(item)} data-user-id={item.id} data-role={item.role}>
                              {userDisplayName(item) + (item.role ? ' / ' + roleLabel(item.role) : '')}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </div>
                  <textarea
                    value={row.description}
                    onChange={e => updateDraftRow(row.id, { description: e.target.value })}
                    placeholder="Детали поручения"
                    style={{ ...inp, minHeight: '70px', resize: 'vertical', width: '100%', boxSizing: 'border-box', marginTop: '10px' }}
                  />
                </div>
              );
            })}
          </div>
          <div style={{alignItems:'center', display: 'flex', gap: '8px', marginTop: '10px', flexWrap: 'wrap' }}>
            <button type="button" onClick={addDraftRow} style={btnG}>
              <Plus size={14} />Еще поручение
            </button>
            <SubmitButton onClick={createTask} disabled={!canSubmitDraft} style={{ ...btnO, opacity: !canSubmitDraft ? 0.65 : 1 }}>
              <Plus size={14} />{creating ? 'Создание' : validDraftRows.length > 1 ? 'Создать ' + validDraftRows.length : 'Создать'}
            </SubmitButton>
            <button onClick={() => setShowCreate(false)} style={btnG}>Отмена</button>
          </div>
        </fieldset>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1.1fr 0.8fr 0.8fr 0.8fr', gap: '10px', marginBottom: '14px' }}>
        <label style={{ position: 'relative' }}>
          <Search size={14} style={{ position: 'absolute', top: '50%', left: '11px', transform: 'translateY(-50%)', color: C.textMuted }} />
          <input
            value={filters.search}
            onChange={e => setFilters(prev => ({ ...prev, search: e.target.value }))}
            placeholder="Поиск по поручениям"
            style={{ ...inp, width: '100%', boxSizing: 'border-box', paddingLeft: '32px' }}
          />
        </label>
        <select value={filters.project} onChange={e => setFilters(prev => ({ ...prev, project: e.target.value }))} style={inp}>
          <option value="">Все объекты</option>
          {uniqueProjects.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
        <select value={filters.role} onChange={e => setFilters(prev => ({ ...prev, role: e.target.value }))} style={inp}>
          <option value="">Все роли</option>
          {filterRoles.map(role => <option key={role} value={role}>{roleLabel(role)}</option>)}
        </select>
        <select value={filters.status} onChange={e => setFilters(prev => ({ ...prev, status: e.target.value }))} style={inp}>
          <option value="">Все статусы</option>
          {statusOptions.map(status => <option key={status} value={status}>{status}</option>)}
        </select>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: C.textSec, fontSize: '12px', marginBottom: '10px', flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
          <Filter size={14} />Показано {filteredTasks.length} из {assignmentTasks.length}
        </span>
        {!showSystemTasks && systemTasksCount > 0 && (
          <span>Скрыто ИИ-контроля: {systemTasksCount}</span>
        )}
        {canInspectSystemTasks && systemTasksCount > 0 && (
          <button
            type="button"
            onClick={() => setShowSystemTasks(value => !value)}
            style={{ ...btnG, padding: '6px 9px', fontSize: '12px' }}
          >
            {showSystemTasks ? 'Скрыть ИИ-контроль' : 'Показать ИИ-контроль'}
          </button>
        )}
      </div>

      {filteredTasks.length === 0 && (
        <div style={{ ...card, padding: '22px', textAlign: 'center', color: C.textSec, fontSize: '13px' }}>
          Поручений по выбранным фильтрам нет.
        </div>
      )}

      {filteredTasks.map(task => (
        <AssignmentCard
          focusRequest={filters.link?.id === task.id && Number(filters.link.companyId) === Number(task.companyId)
            ? filters.link : null}
          key={task.id}
          API={API}
          C={C}
          btnB={btnB}
          btnG={btnG}
          btnO={btnO}
          btnR={btnR}
          card={card}
          closeAiTask={closeAiTask}
          inp={inp}
          isMobile={isMobile}
          acceptAiTask={acceptAiTask}
          submitAiTaskReport={submitAiTaskReport}
          task={task}
          uploadPhoto={uploadPhoto}
          user={user}
        />
      ))}
    </div>
  );
}
