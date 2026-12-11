import {
  companyContextStorageKeyForUser,
  writeStoredCompanySelection,
} from '../company-context/companyContextStorage';

export const SUPPORT_DATA_VIEW_KEY = 'stroyka.supportDataView';
export const SUPPORT_DATA_HEADER = 'X-Support-Data-Session';

const PLATFORM_ROLES = ['system_owner', 'platform_admin', 'platform_support'];

function storage() {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch (_error) {
    return null;
  }
}

export function readSupportDataView() {
  const box = storage();
  if (!box) return null;
  try {
    const parsed = JSON.parse(box.getItem(SUPPORT_DATA_VIEW_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return null;
    const companyId = Number(parsed.companyId);
    const sessionId = Number(parsed.id);
    const actorUserId = Number(parsed.actorUserId);
    if (!Number.isInteger(companyId) || companyId <= 0) return null;
    if (!Number.isInteger(sessionId) || sessionId <= 0) return null;
    if (!Number.isInteger(actorUserId) || actorUserId <= 0) return null;
    const expiresAt = new Date(parsed.expiresAt).getTime();
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      clearStoredSupportView(box, parsed);
      return null;
    }
    return {
      id: sessionId,
      companyId,
      companyName: String(parsed.companyName || ''),
      expiresAt: parsed.expiresAt,
      accessMode: parsed.accessMode === 'write' ? 'write' : 'read',
      actorUserId,
      actorName: String(parsed.actorName || ''),
    };
  } catch (_error) {
    return null;
  }
}

function clearStoredSupportView(box, parsed) {
  box.removeItem(SUPPORT_DATA_VIEW_KEY);
  const actorUserId = Number(parsed?.actorUserId);
  if (!Number.isInteger(actorUserId) || actorUserId <= 0) return;
  try {
    window.localStorage.removeItem(companyContextStorageKeyForUser({id: actorUserId}));
  } catch (_error) {}
}

export function clearSupportDataView() {
  const box = storage();
  if (!box) return;
  let parsed = null;
  try {
    parsed = JSON.parse(box.getItem(SUPPORT_DATA_VIEW_KEY) || 'null');
  } catch (_error) {
    parsed = null;
  }
  clearStoredSupportView(box, parsed);
}

export function startSupportDataView(user, session) {
  const box = storage();
  const companyId = Number(session?.companyId);
  const sessionId = Number(session?.id);
  if (!box || !user?.id || !Number.isInteger(companyId) || companyId <= 0 || !Number.isInteger(sessionId) || sessionId <= 0) {
    return false;
  }
  if (Number(session.actorUserId) !== Number(user.id)) return false;
  box.setItem(SUPPORT_DATA_VIEW_KEY, JSON.stringify({
    id: sessionId,
    companyId,
    companyName: session.companyName || '',
    expiresAt: session.expiresAt,
    accessMode: session.accessMode === 'write' ? 'write' : 'read',
    actorUserId: Number(user.id),
    actorName: session.actorName || user.name || '',
  }));
  writeStoredCompanySelection(user, {mode: 'company', companyId});
  return true;
}

export function directorUserForSupportView(user) {
  if (!user || !PLATFORM_ROLES.includes(user.role)) return null;
  const view = readSupportDataView();
  if (!view) return null;
  if (Number(view.actorUserId) !== Number(user.id)) {
    clearSupportDataView();
    return null;
  }
  return {
    ...user,
    role: 'директор',
    companyId: view.companyId,
    company_id: view.companyId,
    platformRole: user.role,
    supportView: true,
    supportDataSession: view,
    assignedProjects: [],
    assigned_projects: [],
    projectName: '',
    project_name: '',
  };
}

export function supportSessionHeaderValue() {
  const view = readSupportDataView();
  return view ? String(view.id) : '';
}

export function formatSupportWhen(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('ru-RU');
}
