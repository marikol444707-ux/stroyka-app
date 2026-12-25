import { performerDebtRemainder, uniqueAccrualTotal } from './performerDebt';

test('accepted work minus two advances and two payments leaves one remainder', () => {
  expect(performerDebtRemainder({
    accrued: 80000,
    advances: 20000,
    payments: 30000,
  })).toBe(30000);
});

test('unique bases are summed and the same work is counted once', () => {
  expect(uniqueAccrualTotal([
    { basis: 'registry:1', amount: 50000 },
    { basis: 'journal:2', amount: 30000 },
  ])).toBe(80000);
  expect(uniqueAccrualTotal([
    { basis: 'work:7', amount: 50000 },
    { basis: 'work:7', amount: 50000 },
  ])).toBe(50000);
});
