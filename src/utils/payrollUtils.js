export const STANDARD_DAY_HOURS = 8;

const payTypeKind = value => {
  const text = String(value || '').trim().toLowerCase();
  if (['сдельно', 'сдельная', 'сдельщик', 'subcontract', 'piecework'].includes(text)) return 'piecework';
  if (['почасово', 'часовая', 'hourly'].includes(text)) return 'hourly';
  return 'salary';
};

const timesheetValue = (staffId, day, timesheet = {}) => (
  timesheet[`${staffId}-${day}`] ?? timesheet[`${staffId}-${String(day).padStart(2, '0')}`]
);

export const workedDaysForStaff = (staffId, timesheet = {}, days = []) => (
  (days || []).filter(day => timesheetValue(staffId, day, timesheet)).length
);

export const confirmedHoursForStaff = (staffId, timesheet = {}, days = [], month = '') => {
  const keys = days && days.length
    ? days.map(day => [`${staffId}-${day}`, timesheetValue(staffId, day, timesheet)])
    : Object.entries(timesheet || {}).filter(([key]) => key.startsWith(`${staffId}-`)).map(([key, value]) => [key, value]);
  return keys.reduce((sum, [key, value]) => {
    if (!value) return sum;
    const day = String(key).slice(String(staffId).length + 1);
    if (month && /^\d{4}-\d{2}/.test(day) && day.slice(0, 7) !== month) return sum;
    const hours = value === true ? STANDARD_DAY_HOURS : Number(value);
    return sum + (Number.isFinite(hours) && hours > 0 ? hours : 0);
  }, 0);
};

export const pieceworkTotalForStaff = (staffId, piecework = []) => (
  (piecework || [])
    .filter(item => Number(item.staffId) === Number(staffId))
    .reduce((sum, item) => sum + Number(item.total || 0), 0)
);

export const calcStaffSalary = (staff, timesheet = {}, piecework = [], days = [], month = '') => {
  if (!staff) return 0;
  const kind = payTypeKind(staff.payType);
  if (kind === 'piecework') return pieceworkTotalForStaff(staff.id, piecework);
  if (kind === 'hourly') {
    return Math.round(Number(staff.salary || 0) * confirmedHoursForStaff(staff.id, timesheet, days, month) * 100) / 100;
  }
  // QA-20: opening the timesheet must not rewrite a monthly salary.
  return Number(staff.salary || 0);
};
