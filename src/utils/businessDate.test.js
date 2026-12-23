import { businessDate } from './moscowTime';

test('business day uses the company timezone without moving date-only entries', () => {
  const instant = '2026-12-23T21:03:00+00:00';
  expect(businessDate(instant)).toBe('2026-12-24');
  expect(businessDate(instant,'Europe/Kaliningrad')).toBe('2026-12-23');
  expect(businessDate('2026-12-23')).toBe('2026-12-23');
  expect(businessDate(new Date(instant))).toBe('2026-12-24');
});
