import QRCode from 'qrcode';
import {sanitizeDocumentHtml} from './safeHtml';

export const normalizeStoredUser = (value) => {
  const source = value && typeof value === 'object' && value.user && typeof value.user === 'object'
    ? value.user
    : value;
  if (!source || typeof source !== 'object') return null;
  const {authToken: _discardedAuthToken, ...publicSource} = source;
  const role = String(publicSource.role || '').trim();
  const email = String(publicSource.email || '').trim();
  const name = String(publicSource.name || '').trim();
  if (!role || (!email && !name && !publicSource.id)) return null;
  return {
    ...publicSource,
    role,
    email,
    name: name || email || 'Пользователь',
  };
};

export const clearLegacyBrowserAuthToken = () => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem('authToken');
  } catch {}
};

export const loadStoredUser = () => {
  if (typeof window === 'undefined') return null;
  try {
    clearLegacyBrowserAuthToken();
    const rawUser = localStorage.getItem('user');
    if (!rawUser) return null;
    const user = normalizeStoredUser(JSON.parse(rawUser));
    if (!user) {
      localStorage.removeItem('user');
      return null;
    }
    return user;
  } catch {
    clearLegacyBrowserAuthToken();
    localStorage.removeItem('user');
    return null;
  }
};

export const readStoredJson = (key, fallback) => {
  if (typeof window === 'undefined') return fallback;
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
};

export const writeStoredJson = (key, value) => {
  if (typeof window === 'undefined') return value;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
  return value;
};

export const passwordResetLinkFromLocation = (search) => {
  try {
    const params = new URLSearchParams(search || '');
    const token = (params.get('passwordReset') || '').trim();
    if (!token) return null;
    return {token, email: (params.get('email') || '').trim()};
  } catch (_) {
    return null;
  }
};

export const initialGuestPage = () => {
  if (typeof window === 'undefined') return 'site';
  if (passwordResetLinkFromLocation(window.location.search)) return 'login';
  const path = window.location.pathname.toLowerCase();
  const host = window.location.hostname.toLowerCase();
  const appHost = host === 'app.stroyka26.pro' || host.startsWith('app.');
  if (path === '/app' || path.startsWith('/app/') || path === '/erp' || path.startsWith('/erp/')) return 'login';
  if (path.includes('register')) return 'register';
  if (path.includes('login')) return 'login';
  if (appHost || path.startsWith('/max-app')) return 'login';
  if (path === '/' || path === '/index.html') return 'site';
  return 'notFound';
};

export const mobileScopeForPage = (page) => {
  if (page === 'dashboard') return 'mobile:dashboard';
  if (page === 'assignments') return 'mobile:assignments';
  if (['projects', 'site', 'works', 'documents', 'cable'].includes(page)) return 'mobile:projects-docs';
  if (page === 'estimates') return 'mobile:estimates';
  if (['warehouse', 'materials'].includes(page)) return 'mobile:warehouse';
  if (['supply', 'suppliers'].includes(page)) return 'mobile:supply';
  if (['personnel', 'users'].includes(page)) return 'mobile:people';
  if (page === 'accounting') return 'mobile:accounting';
  if (page === 'history') return 'mobile:history';
  if (page === 'myexpenses') return 'mobile:myexpenses';
  if (page === 'clients') return 'mobile:clients';
  if (page === 'pricelists') return 'mobile:pricelists';
  if (page === 'crm') return 'mobile:crm';
  if (page === 'analytics') return 'mobile:analytics';
  if (page === 'settings') return 'mobile:settings';
  if (page === 'companychat') return 'mobile:chat';
  return '';
};

export const payrollMonthNow = (now = new Date()) => {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
};

export const isIsoTimesheetDay = day => /^\d{4}-\d{2}-\d{2}$/.test(String(day || ''));

export const daysInMonthFor = (month) => {
  const match = String(month || '').match(/^(\d{4})-(\d{2})$/);
  if (!match) return [];
  const year = Number(match[1]);
  const mon = Number(match[2]);
  if (mon < 1 || mon > 12) return [];
  const count = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  return Array.from({length: count}, (_, i) => `${match[1]}-${match[2]}-${String(i + 1).padStart(2, '0')}`);
};

export const daysInMonth = daysInMonthFor(payrollMonthNow());

export const timesheetMapFromRows = (rows = []) => Object.fromEntries(
  (rows || [])
    .filter(row => isIsoTimesheetDay(row?.day))
    .map(row => [`${row.staffId}-${row.day}`, row.hours ?? true])
);

export const requestPushPermission = async () => {
  if (!('Notification' in window)) return false;
  if (Notification.permission === 'granted') return true;
  const permission = await Notification.requestPermission();
  return permission === 'granted';
};

export const sendPushNotification = (title, body) => {
  if (Notification.permission === 'granted') {
    new Notification('🏗️ ' + title, { body, icon: '/favicon.ico' });
  }
};

export const doPrint = (content) => {
  const safeContent = sanitizeDocumentHtml(content);
  const documentLandscape = /data-print-layout="(?:torg12|upd|local-estimate)-landscape"/.test(safeContent)
    ? '@page{size:A4 landscape;margin:10mm}@media print{body{padding:0!important}.torg12-table,.upd-table,.local-estimate-table{min-width:0!important}.torg12-table tr,.upd-table tr,.local-estimate-table tr{break-inside:avoid}.local-estimate-table td,.local-estimate-table th{overflow-wrap:anywhere}}'
    : '';
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;border:none;';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument || iframe.contentWindow.document;
  doc.open();
  doc.write('<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:Arial,sans-serif;padding:30px;font-size:12px;color:#000}table{width:100%;border-collapse:collapse;margin:15px 0}td,th{border:1px solid #333;padding:6px;text-align:left}th{background:#f5f5f5}h2{text-align:center;margin-bottom:5px}p{margin:4px 0}.signatures{display:flex;justify-content:space-between;margin-top:40px}.sig{text-align:center;width:30%}.sig-line{border-top:1px solid #333;margin-top:30px;padding-top:5px}@media print{body{padding:15px}}'+documentLandscape+'</style></head><body>'+safeContent+'</body></html>');
  doc.close();
  setTimeout(() => {
    // Focusing a hidden frame outside a modal breaks Tab and Escape in the preview.
    if (!document.querySelector('dialog[open]')) iframe.contentWindow.focus();
    iframe.contentWindow.print();
    setTimeout(() => iframe.remove(), 2000);
  }, 300);
};

export const generateQR = (text, size = 150) => {
  const value = String(text || ' ');
  const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
  const count = qr.modules.size;
  const cells = [];
  for (let y = 0; y < count; y += 1) {
    for (let x = 0; x < count; x += 1) {
      if (qr.modules.get(y, x)) cells.push(`<rect x="${x}" y="${y}" width="1" height="1"/>`);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${count} ${count}" width="${size}" height="${size}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/>${cells.join('')}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
};

export const createFileSrc = (apiBase = '') => (url) => {
  const value = String(url || '').trim();
  if (!value) return '';
  if (/^(https?:|data:|blob:)/i.test(value)) return value;
  return apiBase + value;
};

export const calcVat = (total, vatType) => {
  const amount = Number(total || 0);
  const match = String(vatType || '').match(/НДС\s*(\d+(?:[,.]\d+)?)%/i);
  if (match) {
    const rate = Number(match[1].replace(',', '.')) / 100;
    if (rate > 0) {
      const base = Math.round((amount / (1 + rate)) * 100) / 100;
      return { base, vat: Math.round((amount - base) * 100) / 100, total: amount };
    }
  }
  return { base: amount, vat: 0, total: amount };
};

export const matchSearchFields = (query, ...fields) => {
  if (!query || query.trim().length < 2) return true;
  const needle = query.toLowerCase().trim();
  return fields.some(field => String(field || '').toLowerCase().includes(needle));
};

export const buildPagedPath = (path, params = {}) => {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    query.set(key, String(value));
  });
  const queryString = query.toString();
  return queryString ? `${path}?${queryString}` : path;
};

export const readApiResult = async (res) => {
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (e) {}
  if (!res.ok) {
    throw new Error(data?.detail || data?.error || text.slice(0, 240) || ('HTTP ' + res.status));
  }
  return data;
};

export const mergeRowsByIdValue = (current = [], incoming = []) => {
  const rows = new Map();
  [...(Array.isArray(current) ? current : []), ...(Array.isArray(incoming) ? incoming : [])].forEach((row, index) => {
    if (!row) return;
    const key = row.id !== undefined && row.id !== null ? `id:${row.id}` : `row:${index}:${JSON.stringify(row)}`;
    rows.set(key, row);
  });
  return Array.from(rows.values());
};

export const createWorkJournalPageState = (
  { projectId = '', projectName = '', search = '', dateFrom = '', dateTo = '', rows = [], loading = false, error = '' } = {},
  pageLimit = 0,
) => ({
  projectId,
  projectName,
  search,
  dateFrom,
  dateTo,
  hasMore: Array.isArray(rows) && rows.length === pageLimit,
  loading,
  error,
});

export const createMaterialNormsPageState = ({ search = '', rows = [], loading = false, error = '' } = {}, pageLimit = 0) => ({
  search,
  hasMore: Array.isArray(rows) && rows.length === pageLimit,
  loading,
  error,
});

export const createMaterialsPageState = (
  { projectName = '', search = '', rows = [], loading = false, error = '' } = {},
  pageLimit = 0,
) => ({
  projectName,
  search,
  hasMore: Array.isArray(rows) && rows.length === pageLimit,
  loading,
  error,
});
