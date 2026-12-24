import { accountableBalance, formatMoney, formatRub } from './formatMoney';

test('money uses a space, a comma and two kopecks', () => {
  expect(formatMoney(857012.804)).toBe('857 012,80');
  expect(formatRub(857012.804)).toBe('857 012,80 ₽');
  expect(formatRub(0)).toBe('0,00 ₽');
  expect(formatRub('нет')).toBe('0,00 ₽');
});

test('accountable remainder closes 800.05 with 300.03 and 500.02', () => {
  expect(accountableBalance({amount: 800.05, spentAmount: 300.03, returnedAmount: 0})).toBe(500.02);
  expect(accountableBalance({amount: 800.05, spentAmount: 800.05, returnedAmount: 0})).toBe(0);
  expect(accountableBalance({amount: 500.05, spentAmount: 300.03, returnedAmount: 0})).toBe(200.02);
});
