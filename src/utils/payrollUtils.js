export const STANDARD_DAY_HOURS = 8;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_NUMBER = /^\d{1,2}$/;
const MONTH = /^\d{4}-\d{2}$/;

const payTypeKind = value => {
  const text = String(value || '').trim().toLowerCase();
  if (['сдельно', 'сдельная', 'сдельщик', 'subcontract', 'piecework'].includes(text)) return 'piecework';
  if (['почасово', 'часовая', 'hourly'].includes(text)) return 'hourly';
  return 'salary';
};

export const isIsoTimesheetDay = day => ISO_DAY.test(String(day || ''));

export const isRealIsoTimesheetDay = day => {
  const text = String(day || '');
  if (!ISO_DAY.test(text)) return false;
  const [year, month, date] = text.split('-').map(Number);
  const value = new Date(Date.UTC(year, month - 1, date));
  return value.getUTCFullYear() === year && value.getUTCMonth() === month - 1 && value.getUTCDate() === date;
};

export const timesheetDayKey = (day, month = '') => {
  const text = String(day || '');
  if (isRealIsoTimesheetDay(text)) return text;
  if (DAY_NUMBER.test(text) && MONTH.test(String(month || ''))) {
    const iso = `${month}-${text.padStart(2, '0')}`;
    return isRealIsoTimesheetDay(iso) ? iso : '';
  }
  return '';
};

const timesheetValue = (staffId, day, timesheet = {}, month = '') => {
  const iso = timesheetDayKey(day, month);
  if (!iso) return undefined;
  return timesheet[`${staffId}-${iso}`];
};

const scopedTimesheetDays = (days = [], month = '') => (
  (days || []).map(day => timesheetDayKey(day, month)).filter(day => day && (!month || day.slice(0, 7) === month))
);

export const workedDaysForStaff = (staffId, timesheet = {}, days = [], month = '') => (
  scopedTimesheetDays(days, month).filter(day => timesheetValue(staffId, day, timesheet, month)).length
);

export const confirmedHoursForStaff = (staffId, timesheet = {}, days = [], month = '') => {
  const scopedDays = scopedTimesheetDays(days, month);
  const keys = scopedDays.length
    ? scopedDays.map(day => [day, timesheetValue(staffId, day, timesheet, month)])
    : Object.entries(timesheet || {}).filter(([key]) => {
      if (!key.startsWith(`${staffId}-`)) return false;
      const day = key.slice(String(staffId).length + 1);
      return isRealIsoTimesheetDay(day) && (!month || day.slice(0, 7) === month);
    }).map(([key, value]) => [key, value]);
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
