import { withStoredCompanyContextHeaders } from './features/company-context/companyContextStorage';
import { clearSupportDataView, supportSessionHeaderValue } from './features/platform-admin/supportDataAccess';
import { clearPrivateBrowserStorage } from './features/app-shell/privateBrowserStorage';
import { clearLegacyBrowserAuthToken } from './utils/appRuntimeUtils';
import { withSupplierPaymentContext } from './features/supplier-payments/paymentClient';

const isLocalHost = typeof window !== 'undefined'
  && ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);

const configuredApiUrl = (process.env.REACT_APP_API_URL || '').replace(/\/$/, '');

export const API = configuredApiUrl || (isLocalHost ? 'http://localhost:8001' : '');

const isClientErrorLoggingEnabled = () => process.env.REACT_APP_CLIENT_ERROR_LOGGING === 'true'
  || (!isLocalHost && process.env.REACT_APP_CLIENT_ERROR_LOGGING !== 'false');

export const SERVER_REJECTED_MESSAGE = 'Сервер не принял запрос, обратитесь в поддержку';

const jsonParseFailed = (error) => {
  const message = String(error?.message || '');
  return error?.name === 'SyntaxError'
    || message.includes('Unexpected token')
    || message.includes('is not valid JSON');
};

export async function readApiJson(response) {
  const type = String(response?.headers?.get?.('content-type') || '').toLowerCase();
  if (type.includes('text/html')) throw new Error(SERVER_REJECTED_MESSAGE);
  if (typeof response?.json !== 'function') throw new Error(SERVER_REJECTED_MESSAGE);
  try {
    return await response.json();
  } catch (error) {
    if (error?.message === SERVER_REJECTED_MESSAGE || jsonParseFailed(error)) {
      throw new Error(SERVER_REJECTED_MESSAGE);
    }
    throw error;
  }
}

export const attachApiJson = (response) => {
  if (!response || response.__stroykaJsonGuard || typeof response.json !== 'function') return response;
  const nativeJson = response.json.bind(response);
  const guarded = async () => {
    const type = String(response.headers?.get?.('content-type') || '').toLowerCase();
    if (type.includes('text/html')) throw new Error(SERVER_REJECTED_MESSAGE);
    try {
      return await nativeJson();
    } catch (error) {
      if (jsonParseFailed(error)) throw new Error(SERVER_REJECTED_MESSAGE);
      throw error;
    }
  };
  try {
    response.json = guarded;
    response.__stroykaJsonGuard = true;
    return response;
  } catch (_error) {
    return response;
  }
};

const clipClientErrorText = (value, limit = 1000) => {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > limit ? text.slice(0, limit - 1) + '…' : text;
};

export const sendClientError = (payload) => {
  if (!isClientErrorLoggingEnabled() || typeof window === 'undefined') return;
  const body = JSON.stringify({
    type: clipClientErrorText(payload.type || payload.name || 'ClientError', 120),
    message: clipClientErrorText(payload.message, 500),
    stack: clipClientErrorText(payload.stack, 1200),
    path: clipClientErrorText(window.location.pathname + window.location.search, 255),
  });
  const url = API + '/client-errors';
  const beaconFallback = () => {
    try {
      if (navigator.sendBeacon) {
        return navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }));
      }
    } catch (_e) {}
    return false;
  };
  try {
    const headers = { 'Content-Type': 'application/json' };
    return fetch(url, {
      method: 'POST',
      headers,
      body,
      keepalive: true,
      credentials: 'include',
    }).catch(beaconFallback);
  } catch (_e) {
    return beaconFallback();
  }
};

export const installClientErrorLogging = () => {
  if (typeof window === 'undefined' || window.__stroykaClientErrorLoggingInstalled) return;
  window.addEventListener('error', (event) => {
    const err = event.error || {};
    sendClientError({
      type: err.name || 'WindowError',
      message: err.message || event.message,
      stack: err.stack || '',
    });
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason || {};
    sendClientError({
      type: reason.name || 'UnhandledRejection',
      message: reason.message || String(reason),
      stack: reason.stack || '',
    });
  });
  window.__stroykaClientErrorLoggingInstalled = true;
};

export const installAuthFetch = () => {
  if (typeof window === 'undefined' || window.__stroykaAuthFetchInstalled) return;
  clearLegacyBrowserAuthToken();
  const nativeFetch = window.fetch.bind(window);
  const authPublicPaths = [
    '/login',
    '/login/2fa/setup-confirm',
    '/login/2fa/verify',
    '/register',
    '/password-reset-request',
    '/password-reset',
    '/password-reset/request',
    '/password-reset/confirm',
    '/auth/session',
    '/demo-request',
    '/site/referral-statistics',
    '/supplier-offers/email-quote/access',
    '/supplier-offers/email-quote/respond',
  ];
  const csrfMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
  const csrfPublicPaths = new Set(['/site/leads', '/site/lead-files']);
  const csrfHeaderName = 'X-CSRF-Token';
  let csrfToken = '';
  let csrfTokenPromise = null;
  let sessionGeneration = 0;
  const resetSessionCsrf = () => {
    sessionGeneration += 1;
    csrfToken = '';
    csrfTokenPromise = null;
  };
  const getRequestPath = (input) => {
    try {
      const url = typeof input === 'string' ? input : input?.url;
      if (!url) return '';
      return new URL(url, window.location.origin).pathname;
    } catch (_e) {
      return '';
    }
  };
  const isAuthPublicPath = (path) => authPublicPaths.some(publicPath => path === publicPath || path.startsWith(publicPath + '/'));
  const getRequestMethod = (input, init = {}) => {
    const method = init.method || (typeof Request !== 'undefined' && input instanceof Request ? input.method : '') || 'GET';
    return String(method).toUpperCase();
  };
  const hasCsrfHeader = (input, init) => {
    const headers = new Headers(init.headers || {});
    if (headers.has(csrfHeaderName)) return true;
    try {
      if (typeof Request !== 'undefined' && input instanceof Request) {
        return input.headers.has(csrfHeaderName);
      }
    } catch (_e) {}
    return false;
  };
  const fetchCsrfToken = async () => {
    if (csrfToken) return csrfToken;
    if (!csrfTokenPromise) {
      const generation = sessionGeneration;
      const pending = nativeFetch(API + '/csrf-token', { credentials: 'include' })
        .then(async (response) => {
          if (!response.ok) return '';
          const data = await response.json().catch(() => ({}));
          if (generation !== sessionGeneration) return '';
          csrfToken = typeof data.csrfToken === 'string' ? data.csrfToken : '';
          return csrfToken;
        })
        .catch(() => '')
        .finally(() => {
          if (csrfTokenPromise === pending) csrfTokenPromise = null;
        });
      csrfTokenPromise = pending;
    }
    return csrfTokenPromise;
  };
  const withCsrfToken = (init, token) => {
    if (!token) return init;
    const headers = new Headers(init.headers || {});
    if (!headers.has(csrfHeaderName)) headers.set(csrfHeaderName, token);
    return {...init, headers};
  };
  const expireFrontendSession = (response) => {
    // Токен/сессия истекли или стали недействительны — сервер отвечает 401.
    // Чистим сессию и возвращаем на экран входа, чтобы приложение не показывало
    // пустые данные (нули, «Проектов нет»), как будто всё удалено.
    if (!window.__stroykaSessionExpiring) {
      window.__stroykaSessionExpiring = true;
      try {
        clearPrivateBrowserStorage();
        clearLegacyBrowserAuthToken();
        localStorage.removeItem('user');
        sessionStorage.setItem('authExpiredNotice', '1');
      } catch (e) {}
      window.location.reload();
    }
    return response;
  };
  const explainSubscriptionReadOnly = async (response) => {
    const unpaid = response.status === 402;
    const expired = response.status === 403;
    if ((!unpaid && !expired) || window.__stroykaSubscriptionReadOnlyNotified) return response;
    try {
      const payload = await response.clone().json();
      const unpaidCode = payload?.code === 'payment_read_only';
      const expiredCode = payload?.code === 'subscription_read_only';
      if ((unpaid && !unpaidCode) || (expired && !expiredCode)) return response;
      window.__stroykaSubscriptionReadOnlyNotified = true;
      window.alert(payload.detail || 'Доступ только для просмотра: оплатите подписку');
    } catch (_e) {}
    return response;
  };
  window.fetch = async (input, init = {}) => {
    const path = getRequestPath(input);
    const isPublicAuthRequest = isAuthPublicPath(path);
    if (isPublicAuthRequest) {
      const isLogin = path === '/login' || path === '/login/2fa/verify' || path === '/login/2fa/setup-confirm';
      if (isLogin) resetSessionCsrf();
      const response = attachApiJson(await nativeFetch(input, {...init, credentials: init.credentials || 'include'}));
      if (isLogin && response.ok) resetSessionCsrf();
      return response;
    }
    const generation = sessionGeneration;
    const method = getRequestMethod(input, init);
    let nextInit = withStoredCompanyContextHeaders({...init, credentials: init.credentials || 'include'});
    nextInit = withSupplierPaymentContext(path, nextInit);
    const supportSession = supportSessionHeaderValue();
    if (supportSession) {
      const headers = new Headers(nextInit.headers || {});
      if (!headers.has('X-Support-Data-Session')) headers.set('X-Support-Data-Session', supportSession);
      nextInit = {...nextInit, headers};
    }
    if (csrfMethods.has(method) && !csrfPublicPaths.has(path) && !hasCsrfHeader(input, init)) {
      nextInit = withCsrfToken(nextInit, await fetchCsrfToken());
    }
    // A mutation waiting for old CSRF must never continue under the next login.
    if (generation !== sessionGeneration) throw new DOMException('Session changed', 'AbortError');
    const response = attachApiJson(await nativeFetch(input, nextInit));
    if (generation !== sessionGeneration) return response;
    if (path === '/logout' && response.ok) {
      resetSessionCsrf();
      clearSupportDataView();
    }
    if (response.status === 403 && response.headers?.get?.('X-Support-Session-Status') === 'inactive') {
      clearSupportDataView();
      if (typeof window.alert === 'function') {
        window.alert('Сессия поддержки уже закончилась. Откройте новую, если доступ ещё нужен.');
      }
      window.location.reload();
      return response;
    }
    if (response.status === 403 && response.headers?.get?.('X-Support-Access') === 'read-only') {
      try {
        const payload = await response.clone().json();
        const detail = typeof payload?.detail === 'string' ? payload.detail : '';
        if (detail && typeof window.alert === 'function' && !window.__stroykaSupportReadOnlyNotified) {
          window.__stroykaSupportReadOnlyNotified = true;
          window.alert(detail);
        }
      } catch (_error) {}
    }
    if (response.status === 402 || response.status === 403) return explainSubscriptionReadOnly(response);
    if (response.status !== 401) return response;
    return expireFrontendSession(response);
  };
  window.__stroykaAuthFetchInstalled = true;
};
