import { daysInMonth, daysInMonthFor, payrollMonthNow, timesheetMapFromRows } from './appRuntimeUtils';
import { calcStaffSalary, confirmedHoursForStaff } from './payrollUtils';

const hourly = { id: 5, payType: 'почасово', salary: 500 };
const historicalDaysInMonth = Array.from({ length: 31 }, (_, i) => String(i + 1));

const loadedTimesheet = (month, count = 20, staffId = 5) => timesheetMapFromRows(
  daysInMonthFor(month).slice(0, count).map(day => ({ staffId, day })),
);

test('hourly rate multiplies confirmed hours before other payroll parts', () => {
  const timesheet = loadedTimesheet('2026-12');
  expect(confirmedHoursForStaff(5, timesheet, daysInMonthFor('2026-12'), '2026-12')).toBe(160);
  expect(calcStaffSalary(hourly, timesheet, [], daysInMonthFor('2026-12'), '2026-12')).toBe(80000);
});

test('monthly salary stays the same when the timesheet is opened', () => {
  const timesheet = loadedTimesheet('2026-12');
  expect(calcStaffSalary({ id: 5, payType: 'оклад', salary: 10000 }, timesheet, [], daysInMonth, '2026-12')).toBe(10000);
  expect(calcStaffSalary({ id: 5, payType: 'оклад', salary: 10000 }, {}, [], daysInMonth, '2026-12')).toBe(10000);
});

test('production daysInMonth and GET /timesheet rows keep December hours out of January', () => {
  expect(daysInMonth).toEqual(daysInMonthFor(payrollMonthNow()));
  expect(daysInMonth.every(day => /^\d{4}-\d{2}-\d{2}$/.test(day))).toBe(true);
  const timesheet = loadedTimesheet('2026-12');
  expect(Object.keys(timesheet)[0]).toBe('5-2026-12-01');
  expect(calcStaffSalary(hourly, timesheet, [], daysInMonth, '2026-12')).toBe(80000);
  expect(calcStaffSalary(hourly, timesheet, [], daysInMonth, '2027-01')).toBe(0);
  expect(calcStaffSalary(hourly, timesheet, [], daysInMonthFor('2026-12'), '2026-12')).toBe(80000);
  expect(calcStaffSalary(hourly, timesheet, [], daysInMonthFor('2027-01'), '2027-01')).toBe(0);
});

test('historical day numbers 1..31 still read ISO marks of the selected month only', () => {
  const timesheet = loadedTimesheet('2026-12');
  expect(calcStaffSalary(hourly, timesheet, [], historicalDaysInMonth, '2026-12')).toBe(80000);
  expect(calcStaffSalary(hourly, timesheet, [], historicalDaysInMonth, '2027-01')).toBe(0);
});

test('legacy marks without a month are not reused for every payroll period', () => {
  const legacy = timesheetMapFromRows(Array.from({ length: 20 }, (_, i) => ({ staffId: 5, day: String(i + 1) })));
  const bareKeys = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`5-${i + 1}`, true]));
  expect(legacy).toEqual({});
  expect(calcStaffSalary(hourly, bareKeys, [], daysInMonth, '2026-12')).toBe(0);
  expect(calcStaffSalary(hourly, bareKeys, [], historicalDaysInMonth, '2026-12')).toBe(0);
  expect(calcStaffSalary(hourly, bareKeys, [], historicalDaysInMonth, '2027-01')).toBe(0);
});

test('February uses the real month length including a leap day', () => {
  expect(daysInMonthFor('2026-02')).toHaveLength(28);
  expect(daysInMonthFor('2024-02')).toHaveLength(29);
  const leap = loadedTimesheet('2024-02', 29);
  expect(calcStaffSalary(hourly, leap, [], daysInMonthFor('2024-02'), '2024-02')).toBe(29 * 8 * 500);
  expect(calcStaffSalary(hourly, leap, [], historicalDaysInMonth, '2024-02')).toBe(29 * 8 * 500);
  expect(calcStaffSalary(hourly, leap, [], daysInMonthFor('2024-03'), '2024-03')).toBe(0);
  expect(calcStaffSalary(hourly, leap, [], historicalDaysInMonth, '2026-02')).toBe(0);
});
