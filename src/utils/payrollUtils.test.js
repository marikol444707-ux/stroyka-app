import { daysInMonth, daysInMonthFor, payrollMonthNow } from './appRuntimeUtils';
import { calcStaffSalary, confirmedHoursForStaff } from './payrollUtils';

const hourly = { id: 5, payType: 'почасово', salary: 500 };
const marksFor = (month, count = 20) => {
  const days = daysInMonthFor(month).slice(0, count);
  return {
    days: daysInMonthFor(month),
    timesheet: Object.fromEntries(days.map(day => [`5-${day}`, true])),
  };
};

test('hourly rate multiplies confirmed hours before other payroll parts', () => {
  const { days, timesheet } = marksFor('2026-12');
  expect(confirmedHoursForStaff(5, timesheet, days, '2026-12')).toBe(160);
  expect(calcStaffSalary(hourly, timesheet, [], days, '2026-12')).toBe(80000);
});

test('monthly salary stays the same when the timesheet is opened', () => {
  const { days, timesheet } = marksFor('2026-12');
  expect(calcStaffSalary({ id: 5, payType: 'оклад', salary: 10000 }, timesheet, [], days, '2026-12')).toBe(10000);
  expect(calcStaffSalary({ id: 5, payType: 'оклад', salary: 10000 }, {}, [], days, '2026-12')).toBe(10000);
});

test('hourly attendance stays inside the selected month and does not leak to the next one', () => {
  const november = marksFor('2026-11');
  expect(calcStaffSalary(hourly, november.timesheet, [], daysInMonthFor('2026-11'), '2026-11')).toBe(80000);
  expect(calcStaffSalary(hourly, november.timesheet, [], daysInMonthFor('2026-12'), '2026-12')).toBe(0);
  const december = marksFor('2026-12');
  expect(calcStaffSalary(hourly, december.timesheet, [], daysInMonthFor('2026-12'), '2026-12')).toBe(80000);
  expect(calcStaffSalary(hourly, december.timesheet, [], daysInMonthFor('2027-01'), '2027-01')).toBe(0);
  expect(daysInMonth).toEqual(daysInMonthFor(payrollMonthNow()));
});

test('legacy day numbers without a month are not reused for every payroll period', () => {
  const legacy = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`5-${i + 1}`, true]));
  expect(calcStaffSalary(hourly, legacy, [], daysInMonthFor('2026-12'), '2026-12')).toBe(0);
  expect(calcStaffSalary(hourly, legacy, [], ['1', '2', '3'], '2026-12')).toBe(0);
});

test('February uses the real month length including a leap day', () => {
  expect(daysInMonthFor('2026-02')).toHaveLength(28);
  expect(daysInMonthFor('2024-02')).toHaveLength(29);
  const leap = marksFor('2024-02', 29);
  expect(calcStaffSalary(hourly, leap.timesheet, [], daysInMonthFor('2024-02'), '2024-02')).toBe(29 * 8 * 500);
  expect(calcStaffSalary(hourly, leap.timesheet, [], daysInMonthFor('2024-03'), '2024-03')).toBe(0);
});
