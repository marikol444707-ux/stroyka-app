import { formatMoney, formatRub } from './formatMoney';

test('money uses a space, a comma and two kopecks', () => {
  expect(formatMoney(857012.804)).toBe('857 012,80');
  expect(formatRub(857012.804)).toBe('857 012,80 ₽');
  expect(formatRub(0)).toBe('0,00 ₽');
  expect(formatRub('нет')).toBe('0,00 ₽');
});
