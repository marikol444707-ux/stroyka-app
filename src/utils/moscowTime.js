import {createContext,useContext} from 'react';

export const CompanyTimeZone=createContext('Europe/Moscow');
export const useCompanyZone=()=>useContext(CompanyTimeZone);
const formats = new Map();
function formatter(timeZone, seconds) {
  const key = timeZone + (seconds ? '/s' : '/m');
  if (!formats.has(key)) formats.set(key,new Intl.DateTimeFormat('ru-RU',{
    timeZone, day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',
    ...(seconds ? {second:'2-digit'} : {}), hourCycle:'h23',
  }));
  return formats.get(key);
}

export function moscowTime(value, seconds=false, zone='Europe/Moscow') {
  if (!value) return '—';
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text.split('-').reverse().join('.');
  const legacy = text.match(/^(\d\d)\.(\d\d)\.(\d{4}),? (\d\d:\d\d)$/);
  const iso = legacy ? legacy[3]+'-'+legacy[2]+'-'+legacy[1]+'T'+legacy[4]+'Z' : text.replace(' ', 'T');
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(iso)) return text;
  const date = new Date(/(?:Z|[+-]\d\d:?\d\d)$/i.test(iso) ? iso : iso+'Z');
  return Number.isNaN(date.getTime()) ? '—' : formatter(zone,seconds).format(date).replace(',', '');
}

export const warehouseStamp = (row,zone) => [
  moscowTime(row.dateTime || row.createdAt || row.documentSnapshotFrozenAt || row.date,false,zone),
  row.issuedBy || row.createdBy || 'Автор не указан',
].join(' · ');

export function companyStamp(value,zone='Europe/Moscow') {
  const stamp=moscowTime(value,false,zone).replace(/^(\d{2}\.\d{2}\.\d{4}) /,'$1, ');
  return stamp.includes(' ') ? stamp + (zone==='Europe/Moscow' ? ' МСК' : ' '+zone) : stamp;
}

export function businessDate(value = new Date(), zone = 'Europe/Moscow') {
  if (!value) return '';
  const text = value instanceof Date ? value.toISOString() : String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const stamp = moscowTime(text, false, zone);
  return /^\d{2}\.\d{2}\.\d{4}/.test(stamp) ? stamp.slice(0, 10).split('.').reverse().join('-') : '';
}

// Use only the selected company's confirmed requisites; stale/missing profiles
// must not select another company's business calendar.
export function companyBusinessZone(selectedCompanyId, requisites) {
  const id = Number(selectedCompanyId);
  if (!Number.isSafeInteger(id) || id <= 0 || Number(requisites?.companyId) !== id) return 'Europe/Moscow';
  const zone = requisites?.timeZone || 'Europe/Moscow';
  try { formatter(zone, false); return zone; } catch { return 'Europe/Moscow'; }
}
