import { readFileSync } from 'fs';
import path from 'path';
import vm from 'vm';

const root = path.resolve(__dirname, '../../..');
const read = (relativePath) => readFileSync(path.join(root, relativePath), 'utf8');

const PUBLIC_PAGES = [
  'features.html',
  'project-catalog.html',
  'contacts.html',
  'our-objects.html',
  'our-objects/avtomoyka-kafe.html',
  'privacy.html',
  'soglasie.html',
  'terms.html',
];

const ERP_ROUTES = [
  '/login',
  '/register',
  '/dashboard',
  '/crm',
  '/projects',
  '/warehouse',
  '/supply',
  '/accounting',
  '/personnel',
  '/estimates',
  '/myexpenses',
  '/settings',
  '/app',
  '/app/estimates',
  '/erp',
  '/max-app',
  '/api/health',
];

const ERP_USER = JSON.stringify({ id: 7, role: 'директор', email: 'director@stroyka26.pro', name: 'Директор' });
const ACCEPTED_CONSENT = JSON.stringify({ v: '2026-11-30', choice: 'accepted' });
const acceptedStorage = { stroyka_cookie_consent: ACCEPTED_CONSENT };

const bootMetrika = (pathname, options = {}) => {
  const inserted = [];
  const location = { pathname, hostname: options.hostname || 'stroyka26.pro' };
  const storage = {
    values: { ...(options.storage || {}) },
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(this.values, key) ? this.values[key] : null;
    },
    setItem(key, value) {
      this.values[key] = String(value);
    },
  };
  const document = {
    scripts: [],
    currentScript: options.forcePublic
      ? { getAttribute: (name) => (name === 'data-public-page' ? '1' : null) }
      : null,
    createElement() {
      return { async: 0, src: '' };
    },
    getElementsByTagName() {
      return [{
        parentNode: {
          insertBefore(node) {
            inserted.push(node.src);
            document.scripts.push({ src: node.src });
          },
        },
      }];
    },
  };
  const history = {
    pushState(_state, _title, url) {
      if (typeof url === 'string') location.pathname = url.split('?')[0].split('#')[0];
    },
    replaceState(_state, _title, url) {
      if (typeof url === 'string') location.pathname = url.split('?')[0].split('#')[0];
    },
  };
  const sandbox = { Date, document, history, location, localStorage: storage };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = () => {};
  vm.createContext(sandbox);
  vm.runInContext(read('public/yandex-metrika.js'), sandbox);
  return { inserted, sandbox, location, storage };
};

const queuedCalls = (sandbox) => (
  sandbox.ym && sandbox.ym.a ? sandbox.ym.a.map((args) => Array.from(args)) : []
);

test('webmaster verification file, Google meta and public Metrika counter are present', () => {
  const verification = read('public/yandex_bf1e930f40c739ae.html');
  expect(verification).toBe([
    '<html>',
    '    <head>',
    '        <meta http-equiv="Content-Type" content="text/html; charset=UTF-8">',
    '    </head>',
    '    <body>Verification: bf1e930f40c739ae</body>',
    '</html>',
    '',
  ].join('\n'));

  const index = read('public/index.html');
  const head = index.slice(0, index.indexOf('</head>'));
  expect(head).toContain('<meta name="google-site-verification" content="SC0SP3cIkU1TjR_1mFCmENZ7Mbzd2NNg5MeSC0DqEIs" />');
  expect(head).toContain('src="%PUBLIC_URL%/yandex-metrika.js"');
  expect(head).not.toContain('data-public-page');
  expect(index).not.toContain('https://mc.yandex.ru/watch/114768413');

  const metrika = read('public/yandex-metrika.js');
  expect(metrika).toContain('https://mc.yandex.ru/metrika/tag.js?id=114768413');
  expect(metrika).toContain('webvisor: true');
  expect(metrika).toContain('clickmap: true');
  expect(metrika).toContain('accurateTrackBounce: true');
  expect(metrika).toContain('trackLinks: true');
  expect(metrika).toContain('function stroykaShouldInitMetrika');
  expect(metrika).toContain('Принять');
  expect(metrika).toContain('Отклонить');
  expect(metrika).toContain('stroyka_cookie_consent');

  PUBLIC_PAGES.forEach((page) => {
    const html = read(`public/${page}`);
    expect(html).toContain('<script src="/yandex-metrika.js" data-public-page="1"></script>');
    expect(html).not.toContain('mc.yandex.ru');
    expect(html).toContain('Настройки cookies');
  });

  const robots = read('public/robots.txt');
  expect(robots).toContain('Allow: /yandex_bf1e930f40c739ae.html');
  robots.split('\n').filter((line) => line.toLowerCase().startsWith('disallow:')).forEach((line) => {
    const rule = line.slice(line.indexOf(':') + 1).trim();
    expect('/yandex_bf1e930f40c739ae.html'.startsWith(rule)).toBe(false);
  });

  const privacy = read('public/privacy.html');
  expect(privacy).toContain('Яндекс.Метрику');
  expect(privacy).toContain('Вебвизор');
  expect(privacy).toContain('cookies');
  expect(privacy).not.toContain('обезличен');
  expect(privacy).toContain('10 рабочих дней');
  expect(privacy).toContain('privacy@stroyka26.pro');

  const leadForm = read('src/components/PublicSitePage.jsx');
  expect(leadForm).toContain('<textarea className="ym-disable-keys ym-hide-content" value={lead.comment}');
  expect(leadForm).toContain('<input className="ym-disable-keys ym-hide-content" value={lead.name}');
  expect(leadForm).toContain('className="ym-disable-keys ym-hide-content"\n              value={lead.phone}');
  expect((leadForm.match(/ym-disable-keys ym-hide-content/g) || []).length).toBe(10);
  expect(read('src/features/public-site/PublicLayoutRequestEditor.jsx')).toContain('className="ym-disable-keys ym-hide-content"');
  expect(read('src/features/public-site/PublicProjectFilePicker.jsx')).toContain('className="ym-hide-content"');
  expect(read('scripts/publish-frontend.sh')).toContain("--exclude='/index.html'");
  expect(read('scripts/publish-frontend.sh')).not.toContain('yandex_bf1e930f40c739ae.html');
});

test('Metrika is not loaded before a cookie choice or after a refusal', () => {
  expect(bootMetrika('/').inserted).toEqual([]);
  expect(bootMetrika('/features.html', { forcePublic: true }).inserted).toEqual([]);
  expect(bootMetrika('/', {
    storage: { stroyka_cookie_consent: JSON.stringify({ v: '2026-11-30', choice: 'rejected' }) },
  }).inserted).toEqual([]);
  expect(bootMetrika('/', {
    storage: { stroyka_cookie_consent: JSON.stringify({ v: '1999-01-01', choice: 'accepted' }) },
  }).inserted).toEqual([]);
  expect(queuedCalls(bootMetrika('/').sandbox).some((call) => call[1] === 'init')).toBe(false);
});

test('Metrika initialises on public routes only after consent and stays off on ERP routes', () => {
  const home = bootMetrika('/', { storage: acceptedStorage });
  expect(home.inserted).toEqual(['https://mc.yandex.ru/metrika/tag.js?id=114768413']);
  expect(queuedCalls(home.sandbox)).toEqual([
    [114768413, 'init', {
      webvisor: true,
      clickmap: true,
      accurateTrackBounce: true,
      trackLinks: true,
    }],
  ]);

  expect(bootMetrika('/features.html', { storage: acceptedStorage }).inserted).toHaveLength(1);
  expect(bootMetrika('/', { hostname: 'app.stroyka26.pro', storage: acceptedStorage }).inserted).toEqual([]);
  expect(bootMetrika('/', { storage: { ...acceptedStorage, user: ERP_USER } }).inserted).toEqual([]);

  const publicWithSession = bootMetrika('/privacy.html', {
    forcePublic: true,
    storage: { ...acceptedStorage, user: ERP_USER },
  });
  expect(publicWithSession.inserted).toHaveLength(1);

  ERP_ROUTES.forEach((route) => {
    const erp = bootMetrika(route, { storage: acceptedStorage });
    expect(erp.inserted).toEqual([]);
    expect(queuedCalls(erp.sandbox).some((call) => call[1] === 'init')).toBe(false);
    expect(erp.sandbox.stroykaShouldInitMetrika(route, 'stroyka26.pro', null, true)).toBe(false);
  });

  const leaving = bootMetrika('/', { storage: acceptedStorage });
  leaving.sandbox.history.pushState({}, '', '/crm');
  expect(queuedCalls(leaving.sandbox).some((call) => call[1] === 'destruct')).toBe(true);

  const signingIn = bootMetrika('/', { storage: acceptedStorage });
  signingIn.sandbox.localStorage.setItem('user', ERP_USER);
  expect(queuedCalls(signingIn.sandbox).some((call) => call[1] === 'destruct')).toBe(true);
});

test('дата политики в карте совпадает с версией на странице', () => {
  const date = read('public/privacy.html').match(/privacy-v\d+-(\d{4}-\d{2}-\d{2})/)[1];
  expect(read('public/sitemap.xml').split('/privacy.html</loc>')[1].split('</url>')[0]).toContain('<lastmod>' + date + '</lastmod>');
});
