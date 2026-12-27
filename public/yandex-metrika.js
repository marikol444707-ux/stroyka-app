// Public pages only. index.html is also the ERP shell, so this counter
// does not start on private routes or when a signed-in session is stored.
// The tag itself loads only after the visitor presses «Принять».
(function (window, document) {
  var COUNTER_ID = 114768413;
  var TAG_URL = 'https://mc.yandex.ru/metrika/tag.js?id=114768413';
  var CONSENT_KEY = 'stroyka_cookie_consent';
  var CONSENT_VERSION = '2026-11-30';
  var PUBLIC_PATHS = {
    '/': true,
    '/index.html': true,
    '/features.html': true,
    '/project-catalog.html': true,
    '/contacts.html': true,
    '/our-objects.html': true,
    '/our-objects/avtomoyka-kafe.html': true,
    '/privacy.html': true,
    '/terms.html': true,
    '/soglasie.html': true,
    '/soglasie-erp.html': true
  };
  var settingsOpen = false;
  var started = false;

  function normalizePath(pathname) {
    var path = String(pathname || '/').split('?')[0].split('#')[0].toLowerCase();
    if (path.length > 1 && path.charAt(path.length - 1) === '/') path = path.slice(0, -1);
    return path || '/';
  }

  function isErpHost(hostname) {
    var host = String(hostname || '').toLowerCase();
    return host === 'app.stroyka26.pro' || host.indexOf('app.') === 0;
  }

  function hasErpSession(storage) {
    try {
      var raw = storage && typeof storage.getItem === 'function' ? storage.getItem('user') : '';
      if (!raw) return false;
      var user = JSON.parse(raw);
      if (!user || typeof user !== 'object') return false;
      var role = String(user.role || '').trim();
      var email = String(user.email || '').trim();
      var name = String(user.name || '').trim();
      return !!(role && (user.id || email || name));
    } catch (error) {
      return true;
    }
  }

  function stroykaShouldInitMetrika(pathname, hostname, storage, forcePublic) {
    if (isErpHost(hostname) || !PUBLIC_PATHS[normalizePath(pathname)]) return false;
    if (forcePublic) return true;
    return !hasErpSession(storage);
  }

  window.stroykaShouldInitMetrika = stroykaShouldInitMetrika;

  function storageOf() {
    try {
      return window.localStorage;
    } catch (error) {
      return null;
    }
  }

  function readChoice(storage) {
    try {
      var raw = storage && typeof storage.getItem === 'function' ? storage.getItem(CONSENT_KEY) : '';
      if (!raw) return '';
      var data = JSON.parse(raw);
      if (!data || data.v !== CONSENT_VERSION) return '';
      if (data.choice === 'accepted' || data.choice === 'rejected') return data.choice;
    } catch (error) {}
    return '';
  }

  function writeChoice(choice) {
    var storage = storageOf();
    if (!storage || typeof storage.setItem !== 'function') return;
    storage.setItem(CONSENT_KEY, JSON.stringify({ v: CONSENT_VERSION, choice: choice }));
  }

  function pageLocation() {
    return window.location || {};
  }

  var currentScript = document && document.currentScript;
  var forcePublic = !!(currentScript && currentScript.getAttribute && currentScript.getAttribute('data-public-page') === '1');

  function shouldTrack() {
    var location = pageLocation();
    return stroykaShouldInitMetrika(location.pathname, location.hostname, storageOf(), forcePublic);
  }

  function mayTrack() {
    return shouldTrack() && readChoice(storageOf()) === 'accepted';
  }

  function shouldShowBanner() {
    // Logged-in visitors on the React shell never get Metrika, so they are not asked.
    // Static public pages still ask, because that counter can run after «Принять».
    if (!shouldTrack()) return false;
    if (settingsOpen) return true;
    return !readChoice(storageOf());
  }

  function ensureStyles() {
    if (!document || !document.head || typeof document.createElement !== 'function' || typeof document.head.appendChild !== 'function') return;
    if (typeof document.getElementById === 'function' && document.getElementById('stroyka-cookie-css')) return;
    var link = document.createElement('link');
    if (link) {
      link.id = 'stroyka-cookie-css';
      link.rel = 'stylesheet';
      link.href = '/cookie-consent.css';
    }
    document.head.appendChild(link);
  }

  function renderBanner() {
    if (!document || !document.body || typeof document.createElement !== 'function' || typeof document.body.appendChild !== 'function') return;
    ensureStyles();
    var existing = typeof document.getElementById === 'function' ? document.getElementById('stroyka-cookie-banner') : null;
    var visible = shouldShowBanner();
    if (document.body.classList && typeof document.body.classList.toggle === 'function') {
      document.body.classList.toggle('stroyka-cookie-open', visible);
    }
    if (!visible) {
      if (existing && existing.parentNode && typeof existing.parentNode.removeChild === 'function') {
        existing.parentNode.removeChild(existing);
      }
      return;
    }
    if (existing) return;
    var banner = document.createElement('div');
    banner.id = 'stroyka-cookie-banner';
    banner.className = 'stroyka-cookie';
    banner.setAttribute('role', 'dialog');
    banner.setAttribute('aria-label', 'Согласие на cookie');
    var inner = document.createElement('div');
    inner.className = 'stroyka-cookie-inner';
    var text = document.createElement('p');
    text.appendChild(document.createTextNode('Сайт использует cookie и Яндекс.Метрику, включая запись визита (Вебвизор). Счётчик включается только после кнопки «Принять». Подробнее — в '));
    var policy = document.createElement('a');
    policy.href = '/privacy.html#cookies';
    policy.target = '_blank';
    policy.rel = 'noopener noreferrer';
    policy.appendChild(document.createTextNode('политике обработки персональных данных'));
    text.appendChild(policy);
    text.appendChild(document.createTextNode('.'));
    var actions = document.createElement('div');
    actions.className = 'stroyka-cookie-actions';
    function makeButton(label, className, choice) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = className;
      button.appendChild(document.createTextNode(label));
      if (typeof button.addEventListener === 'function') {
        button.addEventListener('click', function () {
          settingsOpen = false;
          writeChoice(choice);
          syncCounter();
        });
      }
      return button;
    }
    actions.appendChild(makeButton('Принять', 'stroyka-cookie-accept', 'accepted'));
    actions.appendChild(makeButton('Отклонить', 'stroyka-cookie-reject', 'rejected'));
    inner.appendChild(text);
    inner.appendChild(actions);
    banner.appendChild(inner);
    document.body.appendChild(banner);
  }

  window.stroykaOpenCookieSettings = function () {
    settingsOpen = true;
    renderBanner();
  };

  if (!document || typeof document.createElement !== 'function' || window.__stroykaMetrikaInstalled) return;
  window.__stroykaMetrikaInstalled = true;

  function startCounter() {
    if (started || !mayTrack()) return;
    (function (m, e, t, r, i, k, a) {
      m[i] = m[i] || function () { (m[i].a = m[i].a || []).push(arguments); };
      m[i].l = 1 * new Date();
      for (var j = 0; j < document.scripts.length; j++) { if (document.scripts[j].src === r) { return; } }
      k = e.createElement(t);
      a = e.getElementsByTagName(t)[0];
      k.async = 1;
      k.src = r;
      a.parentNode.insertBefore(k, a);
    })(window, document, 'script', TAG_URL, 'ym');
    window.ym(COUNTER_ID, 'init', { webvisor: true, clickmap: true, accurateTrackBounce: true, trackLinks: true });
    started = true;
  }

  function stopCounter() {
    if (!started) return;
    started = false;
    try {
      if (typeof window.ym === 'function') window.ym(COUNTER_ID, 'destruct');
    } catch (error) {}
  }

  function syncCounter() {
    if (mayTrack()) startCounter();
    else stopCounter();
    renderBanner();
  }

  var history = window.history;
  if (history && !window.__stroykaMetrikaHistoryBound) {
    window.__stroykaMetrikaHistoryBound = true;
    ['pushState', 'replaceState'].forEach(function (method) {
      var original = history[method];
      if (typeof original !== 'function') return;
      history[method] = function () {
        var result = original.apply(history, arguments);
        syncCounter();
        return result;
      };
    });
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('popstate', syncCounter);
    window.addEventListener('storage', syncCounter);
  }
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('click', function (event) {
      var node = event && event.target;
      while (node && node !== document) {
        if (node.getAttribute && node.getAttribute('data-cookie-settings') === '1') {
          if (event.preventDefault) event.preventDefault();
          settingsOpen = true;
          renderBanner();
          return;
        }
        node = node.parentNode;
      }
    });
  }
  try {
    var storage = storageOf();
    if (storage && typeof storage.setItem === 'function' && !window.__stroykaMetrikaStorageBound) {
      var nativeSetItem = storage.setItem.bind(storage);
      storage.setItem = function (key, value) {
        nativeSetItem(key, value);
        if (key === 'user' || key === CONSENT_KEY) syncCounter();
      };
      window.__stroykaMetrikaStorageBound = true;
    }
  } catch (error) {}

  syncCounter();
  if (!document.body && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', syncCounter);
  }
})(typeof window !== 'undefined' ? window : {}, typeof document !== 'undefined' ? document : {});
