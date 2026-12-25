import { isOpenAiStatus } from '../../utils/statusMetaUtils';

const CLOSED_STATUSES = ['Закрыто', 'Отклонено', 'Отменено', 'Исправлено'];
const clean = value => String(value || '').trim();
const lower = value => clean(value).toLowerCase();
export const moscowDateKey = (value) => {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(value);
  }
  const text = clean(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  if (!text) return '';
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
};
export const isClosedTask = task => CLOSED_STATUSES.includes(task?.status || '');
export const isOpenTask = task => isOpenAiStatus(task?.status) && !isClosedTask(task);

export const isTaskAssignedToUser = (task, user, companyRole = '') => {
  if (!task || !user) return false;
  const assignedRole = lower(task.assignedRole);
  const assignedTo = lower(task.assignedTo);
  const role = lower(companyRole || user.role);
  const identityMatch = [user.name, user.email, user.id].some(value => lower(value) && assignedTo === lower(value));
  if (identityMatch) return true;
  if (assignedTo && assignedTo !== assignedRole) return false;
  return Boolean(assignedRole && assignedRole === role);
};

export const isTaskOverdue = (task, today = moscowDateKey(new Date())) => {
  const due = moscowDateKey(task?.dueDate);
  return Boolean(due && today) && due < today && isOpenTask(task);
};

// The dashboard and register use exactly the same already-loaded set.
export const visibleAssignmentTasks = (tasks, showSystemTasks = false, linkedId = null) =>
  (Array.isArray(tasks) ? tasks : []).filter(task => task && (
    showSystemTasks || !task.systemGenerated || (linkedId != null && Number(linkedId) === Number(task.id))
  ));

export const isMyOpenTask = (task, user, companyRole) =>
  isOpenTask(task) && isTaskAssignedToUser(task, user, companyRole);

export function assignmentStats(tasks, user, companyRole, today = moscowDateKey(new Date())) {
  const rows = tasks.filter(task => !task.archivedAt);
  return {
    all: rows.length,
    archived: tasks.length - rows.length,
    open: rows.filter(isOpenTask).length,
    mine: rows.filter(task => isMyOpenTask(task, user, companyRole)).length,
    review: rows.filter(task => task.status === 'На проверке').length,
    // Array.filter passes the item index as its second argument; explicitly
    // pass the date rather than accidentally treating the index as a date.
    overdue: rows.filter(task => isTaskOverdue(task, today)).length,
  };
}

// Scope links select only one of the existing register views for the current
// company/user. They never carry a task payload or grant new access.
export const DASHBOARD_ASSIGNMENT_SCOPES = ['mine', 'overdue', 'all'];
export function assignmentScopeFromLink(link, user, companyId, companyMode) {
  const currentCompany = Number(companyId || user?.companyId || user?.company_id);
  if (link?.intent !== 'scope' || companyMode === 'all_companies' || !user?.id
    || link.userId !== user.id || !Number.isSafeInteger(currentCompany) || currentCompany <= 0
    || currentCompany !== Number(link.companyId)) return null;
  return DASHBOARD_ASSIGNMENT_SCOPES.includes(link.scope) ? link.scope : null;
}
