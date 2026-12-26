import { formatRuDate } from './ruDate';

test('iso dates render as dd.mm.yyyy', () => {
  expect(formatRuDate('2026-12-26')).toBe('26.12.2026');
  expect(formatRuDate('2026-12-26T10:00:00')).toBe('26.12.2026');
});
