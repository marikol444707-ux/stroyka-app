import { calcStaffSalary, confirmedHoursForStaff } from './payrollUtils';

const days = Array.from({ length: 20 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
const timesheet = Object.fromEntries(days.map(day => [`5-${day}`, true]));

test('hourly rate multiplies confirmed hours before other payroll parts', () => {
  expect(confirmedHoursForStaff(5, timesheet, days, '2026-12')).toBe(160);
  expect(calcStaffSalary({ id: 5, payType: 'почасово', salary: 500 }, timesheet, [], days, '2026-12')).toBe(80000);
});

test('monthly salary stays the same when the timesheet is opened', () => {
  expect(calcStaffSalary({ id: 5, payType: 'оклад', salary: 10000 }, timesheet, [], days, '2026-12')).toBe(10000);
  expect(calcStaffSalary({ id: 5, payType: 'оклад', salary: 10000 }, {}, [], days, '2026-12')).toBe(10000);
});
