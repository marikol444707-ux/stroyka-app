import {readFileSync} from 'fs';
import path from 'path';

// jsdom does not parse the day layout's @container rules. Check the scope
// of the overrides here, and exercise scrolling in a browser.
const css = readFileSync(path.join(__dirname, 'directorDay.css'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');

test('release only the day header when focus moves from its controls to the content', () => {
  expect(css).toContain('.director-day:has(:focus-visible) > .safe-sticky-header:not(:focus-within) { position: relative; }');
});

test('keep the day header in flow on short screens without changing other sections', () => {
  const short = '@media (max-height: 360px) { .director-day > .safe-sticky-header { position: relative; } }';
  expect(css).toContain(short);
  expect(css.replace(short, '')).not.toMatch(/\.director-day > \.safe-sticky-header\s*\{[^}]*position:/);
});
