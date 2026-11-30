import { readFileSync, readdirSync, statSync } from 'fs';
import path from 'path';

const root = path.resolve(__dirname, '../../..');
const forbidden = ['api.' + 'qrserver.com', 'cors' + 'proxy.io'];

const walk = (dir, hits) => {
  readdirSync(dir).forEach((name) => {
    if (['node_modules', 'build', '.git', 'coverage', 'dist'].includes(name)) return;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      walk(full, hits);
      return;
    }
    if (!/\.(js|jsx|py|html|css|json|md|conf)$/.test(name)) return;
    const text = readFileSync(full, 'utf8');
    forbidden.forEach((needle) => {
      if (text.includes(needle)) hits.push(`${path.relative(root, full)}: ${needle}`);
    });
  });
};

test('public forms link to the separate consent and the privacy policy', () => {
  const page = readFileSync(path.join(root, 'src/components/PublicSitePage.jsx'), 'utf8');
  const consent = readFileSync(path.join(root, 'src/features/public-site/PublicLeadConsent.jsx'), 'utf8');
  const register = readFileSync(path.join(root, 'src/pages/RegisterPage.jsx'), 'utf8');
  expect(page).toContain('<PublicLeadConsent checked={leadConsent}');
  expect(page).toContain('<PublicLeadConsent checked={partnerConsent}');
  expect(page).not.toContain("scrollTo('privacy')");
  expect(consent).toContain('Даю согласие на обработку персональных данных на условиях');
  expect(consent).toContain('href="/soglasie.html"');
  expect(consent).toContain('target="_blank"');
  expect(consent).toContain('Политика обработки персональных данных');
  expect(consent).toContain('href="/privacy.html"');
  expect(consent).toContain('required');
  expect(register).toContain('href="/soglasie.html"');
  expect(register).toContain('href="/privacy.html"');
  expect(register).toContain('href="/terms.html"');
  expect(register).toContain('useState(false)');
});

test('catalog wording and footers do not keep the old public phrases', () => {
  const files = [
    'src/features/public-site/publicSiteContent.jsx',
    'public/project-catalog.html',
    'public/project-catalog.json',
    'src/features/public-site/PublicProjectFinancing.jsx',
  ];
  files.forEach((relative) => {
    const text = readFileSync(path.join(root, relative), 'utf8');
    expect(text).not.toContain('open space');
    expect(text).not.toContain('white box');
  });
  const financing = readFileSync(path.join(root, 'src/features/public-site/PublicProjectFinancing.jsx'), 'utf8');
  expect(financing).toContain('не кредит');
  expect(financing).toContain('в договоре');
  ['public/features.html', 'public/contacts.html', 'public/project-catalog.html'].forEach((relative) => {
    const html = readFileSync(path.join(root, relative), 'utf8');
    expect(html).not.toContain('href="/llms.txt"');
    expect(html).toContain('Настройки cookies');
  });
  const index = readFileSync(path.join(root, 'public/index.html'), 'utf8');
  expect(index).toContain('rel="alternate"');
  expect(index).toContain('llms.txt');
});

test('the site no longer calls the foreign QR service or the open CORS proxy', () => {
  const hits = [];
  ['src', 'public', 'backend', 'scripts'].forEach((dir) => walk(path.join(root, dir), hits));
  expect(hits).toEqual([]);
});
