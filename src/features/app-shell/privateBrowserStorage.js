import { readStoredCompanySelection } from '../company-context/companyContextStorage';

// Shared office browsers used to keep these under one key for every login.
// Activity and the safety journal now come from the server. The rest stay in
// the browser only until a server store exists, and only under a company+user key.
export const LEGACY_PRIVATE_STORAGE_KEYS = [
  'activityLog',
  'masterRatings',
  'notifications',
  'tbJournal',
  'geoCheckins',
  'signedDocs',
  'actPayments',
  'weatherLog',
  'salaryEdits',
  'payrollExtras',
  'customRoomTypes',
  'leads',
  'companyName',
];

export const RECORD_KEYS = ['weatherLog','geoCheckins','salaryEdits','payrollExtras'];
export const SERVER_PRIVATE_KEYS = [...RECORD_KEYS, 'activityLog', 'tbJournal', 'auditLog'];

export const CLIENT_PRIVATE_KEYS = [
  'masterRatings',
  'notifications',
  'signedDocs',
  'actPayments',
  'customRoomTypes',
];

export const PRIVATE_STORAGE_DEFAULTS = {
  activityLog: [],
  auditLog: [],
  tbJournal: [],
  masterRatings: {},
  notifications: [],
  geoCheckins: [],
  signedDocs: {},
  actPayments: [],
  weatherLog: [],
  salaryEdits: {},
  payrollExtras: {},
  customRoomTypes: [],
};

const defaultStorage = () => (typeof localStorage !== 'undefined' ? localStorage : null);

export const privateScopeFromActor = (user, companyContext = {}) => {
  const userId = Number(user?.id);
  const mode = companyContext?.mode || companyContext?.companyMode || '';
  const rawCompanyId = companyContext?.companyId ?? companyContext?.selectedCompanyId;
  const companyId = Number(rawCompanyId);
  return {
    userId: Number.isInteger(userId) && userId > 0 ? userId : null,
    companyId: mode === 'company' && Number.isInteger(companyId) && companyId > 0 ? companyId : null,
    companyMode: mode === 'all_companies' ? 'all_companies' : (mode === 'company' ? 'company' : ''),
  };
};

export const privateScopeFromStorage = (storage = defaultStorage()) => {
  if (!storage) return privateScopeFromActor(null, {});
  try {
    const user = JSON.parse(storage.getItem('user') || 'null');
    const selection = user ? readStoredCompanySelection(user, storage) : null;
    return privateScopeFromActor(user, {
      mode: selection?.mode,
      companyId: selection?.companyId,
    });
  } catch (_error) {
    return privateScopeFromActor(null, {});
  }
};

export const privateStorageKey = (baseKey, scope) => {
  const userId = Number(scope?.userId);
  if (!Number.isInteger(userId) || userId <= 0) return null;
  if (!CLIENT_PRIVATE_KEYS.includes(baseKey) && !RECORD_KEYS.includes(baseKey)) return null;
  const companyId = Number(scope?.companyId);
  const companyPart = Number.isInteger(companyId) && companyId > 0
    ? String(companyId)
    : (scope?.companyMode === 'all_companies' ? 'all' : 'none');
  return `stroyka.private.v1.${companyPart}.${userId}.${baseKey}`;
};

export const readPrivateJson = (baseKey, scope, fallback, storage = defaultStorage()) => {
  if (RECORD_KEYS.includes(baseKey)) return fallback;
  const key = privateStorageKey(baseKey, scope);
  if (!key || !storage) return fallback;
  try {
    const raw = storage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch (_error) {
    return fallback;
  }
};

export const writePrivateJson = (baseKey, value, scope = null, storage = defaultStorage()) => {
  if (!storage || RECORD_KEYS.includes(baseKey)) return value;
  const resolved = scope?.userId ? scope : privateScopeFromStorage(storage);
  const key = privateStorageKey(baseKey, resolved);
  if (!key) return value;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch (_error) {}
  return value;
};

const storageKeys = (storage) => {
  const keys = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key) keys.push(key);
  }
  return keys;
};

export const clearPrivateBrowserStorage = (storage = defaultStorage()) => {
  if (!storage) return;
  const userId = privateScopeFromStorage(storage).userId;
  const userPattern = userId ? new RegExp(`^stroyka\\.private\\.v1\\.[^.]+\\.${userId}\\.`) : null;
  storageKeys(storage).forEach((key) => {
    // Pending migrations must survive logout, including ambiguous legacy data.
    if (RECORD_KEYS.includes(key.split('.').pop())) return;
    if (LEGACY_PRIVATE_STORAGE_KEYS.includes(key) || (userPattern && userPattern.test(key))) {
      storage.removeItem(key);
    }
  });
};

export const hydratePrivateSetters = (setters = {}, scope, storage = defaultStorage()) => {
  Object.entries(setters).forEach(([key, setter]) => {
    if (typeof setter !== 'function') return;
    if (SERVER_PRIVATE_KEYS.includes(key)) {
      setter(PRIVATE_STORAGE_DEFAULTS[key]);
      return;
    }
    if (!CLIENT_PRIVATE_KEYS.includes(key)) return;
    setter(readPrivateJson(key, scope, PRIVATE_STORAGE_DEFAULTS[key], storage));
  });
};
