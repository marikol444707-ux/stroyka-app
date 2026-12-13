const timestamp = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

const precise = new Intl.DateTimeFormat('ru-RU', {
  timeZone:'Europe/Moscow', day:'2-digit', month:'2-digit', year:'numeric',
  hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23',
});

export function moscowTime(value, seconds=false) {
  if (!value) return '—';
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text.split('-').reverse().join('.');
  const legacy = text.match(/^(\d\d)\.(\d\d)\.(\d{4}),? (\d\d:\d\d)$/);
  const iso = legacy ? legacy[3]+'-'+legacy[2]+'-'+legacy[1]+'T'+legacy[4]+'+03:00' : text.replace(' ', 'T');
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(iso)) return text;
  const date = new Date(/(?:Z|[+-]\d\d:?\d\d)$/i.test(iso) ? iso : iso+'Z');
  return Number.isNaN(date.getTime()) ? '—' : (seconds ? precise : timestamp).format(date).replace(',', '');
}

export const warehouseStamp = row => [
  moscowTime(row.dateTime || row.createdAt || row.documentSnapshotFrozenAt || row.date),
  row.issuedBy || row.createdBy || 'Автор не указан',
].join(' · ');
