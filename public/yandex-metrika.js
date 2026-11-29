// Public pages only. index.html is also the ERP shell, so this counter
// does not start on private routes or when a signed-in session is stored.
(function (window, document) {
  var COUNTER_ID = 114768413;
  var TAG_URL = 'https://mc.yandex.ru/metrika/tag.js?id=114768413';
  var PUBLIC_PATHS = {
    '/': true,
    '/index.html': true,
    '/features.html': true,
    '/project-catalog.html': true,
    '/contacts.html': true,
    '/our-objects.html': true,
    '/privacy.html': true,
    '/terms.html': true
  };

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

  if (!document || typeof document.createElement !== 'function' || window.__stroykaMetrikaInstalled) return;
  window.__stroykaMetrikaInstalled = true;

  var currentScript = document.currentScript;
  var forcePublic = !!(currentScript && currentScript.getAttribute && currentScript.getAttribute('data-public-page') === '1');
  var started = false;

  function shouldTrack() {
    var location = window.location || {};
    return stroykaShouldInitMetrika(location.pathname, location.hostname, window.localStorage, forcePublic);
  }

  function startCounter() {
    if (started || !shouldTrack()) return;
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
    if (shouldTrack()) startCounter();
    else stopCounter();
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
  try {
    var storage = window.localStorage;
    if (storage && typeof storage.setItem === 'function' && !window.__stroykaMetrikaStorageBound) {
      var nativeSetItem = storage.setItem.bind(storage);
      storage.setItem = function (key, value) {
        nativeSetItem(key, value);
        if (key === 'user') syncCounter();
      };
      window.__stroykaMetrikaStorageBound = true;
    }
  } catch (error) {}

  syncCounter();
})(typeof window !== 'undefined' ? window : {}, typeof document !== 'undefined' ? document : {});
