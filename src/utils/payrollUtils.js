export const STANDARD_DAY_HOURS = 8;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const payTypeKind = value => {
  const text = String(value || '').trim().toLowerCase();
  if (['сдельно', 'сдельная', 'сдельщик', 'subcontract', 'piecework'].includes(text)) return 'piecework';
  if (['почасово', 'часовая', 'hourly'].includes(text)) return 'hourly';
  return 'salary';
};

export const isIsoTimesheetDay = day => ISO_DAY.test(String(day || ''));

const timesheetValue = (staffId, day, timesheet = {}) => {
  if (!isIsoTimesheetDay(day)) return undefined;
  return timesheet[`${staffId}-${day}`];
};

const scopedTimesheetDays = (days = [], month = '') => (
  (days || []).filter(day => isIsoTimesheetDay(day) && (!month || String(day).slice(0, 7) === month))
);

export const workedDaysForStaff = (staffId, timesheet = {}, days = [], month = '') => (
  scopedTimesheetDays(days, month).filter(day => timesheetValue(staffId, day, timesheet)).length
);

export const confirmedHoursForStaff = (staffId, timesheet = {}, days = [], month = '') => {
  const scopedDays = scopedTimesheetDays(days, month);
  const keys = scopedDays.length
    ? scopedDays.map(day => [`${staffId}-${day}`, timesheetValue(staffId, day, timesheet)])
    : Object.entries(timesheet || {}).filter(([key]) => {
      if (!key.startsWith(`${staffId}-`)) return false;
      const day = key.slice(String(staffId).length + 1);
      return isIsoTimesheetDay(day) && (!month || day.slice(0, 7) === month);
    });
  return keys.reduce((sum, [, value]) => {
    if (!value) return sum;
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
