// Use integer millionths for stock and hundredths for prices. Do not round a
// mistyped quantity or subtract floats such as 0.3 - 0.1 in the defect form.
function scaled(value, places) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const text = typeof value === 'number' ? value.toFixed(places) : value;
  if (typeof value === 'number' && Number(text) !== value) return null;
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length > places) return null;
  const result = Number(whole + fraction.padEnd(places, '0'));
  return Number.isSafeInteger(result) && result < 1e14 ? result : null;
}

export const units = value => scaled(value, 6);
export const validPrice = value => scaled(value, 2) > 0;
export const displayQuantity = value => (value / 1e6).toLocaleString('ru-RU', { maximumFractionDigits: 6 });
export function remaining(entry) {
  const used = units(entry.quantity);
  const reserved = units(entry.defectQuantity);
  return used === null || reserved === null || reserved > used ? null : used - reserved;
}

export function correctionError(correction, entry) {
  if (!correction) return '';
  if (!entry || remaining(entry) === null || units(entry.quantity) !== units(correction.expectedQuantity)) {
    return 'Расход изменился. Откройте исправление заново.';
  }
  const value = units(correction.quantity);
  if (value === null) return 'Введите количество от нуля, до шести знаков после запятой.';
  if (value < units(entry.defectQuantity)) return 'Расход не может быть меньше количества в действующих актах брака.';
  if (value === units(entry.quantity)) return 'Укажите новое количество.';
  return '';
}

export function defectLines(quantities, entries) {
  const items = [];
  for (const [id, quantity] of Object.entries(quantities)) {
    if (quantity === '') continue;
    const value = units(quantity);
    if (value === 0) continue;
    const entry = entries.find(row => row.id === Number(id));
    if (!entry || remaining(entry) === null) return { error: 'Данные расхода изменились. Обновите журнал.' };
    if (value === null) return { error: 'Проверьте количество брака. Допускается до шести знаков после запятой.' };
    if (value > remaining(entry)) return { error: 'Количество брака превышает расход за вычетом других актов.' };
    items.push({ entryId: entry.id, quantity });
  }
  if (items.length > 200) return { error: 'В одном акте допускается до 200 строк.' };
  return { items };
}

const positiveId = value => Number.isSafeInteger(value) && value > 0;
export function confirmedPosting({ path, payload }, result) {
  if (path === '/work-journal') return positiveId(result?.id);
  if (result?.ok !== true) return false;
  const match = path.match(/^\/work-journal\/(\d+)\/material-(corrections|defects)(?:\/(\d+)\/decisions)?$/);
  if (!match) return true;
  if (result.journalId !== Number(match[1]) || result.requestId !== payload.requestId) return false;
  if (match[2] === 'corrections') {
    return positiveId(result.correctionId) && result.entryId === payload.entryId &&
      units(result.quantity) !== null && units(result.quantity) === units(payload.quantity);
  }
  if (!positiveId(result.id)) return false;
  if (match[3]) {
    const amount = scaled(result.amount, 2);
    return result.id === Number(match[3]) && positiveId(result.decisionId) && result.status === payload.decision
      && (payload.decision === 'confirmed' ? amount > 0 : amount === 0);
  }
  return result.status === 'pending' && Array.isArray(result.items) && result.items.length === payload.items.length
    && payload.items.every(line => units(line.quantity) > 0 && result.items.some(item =>
      item?.entryId === line.entryId && units(item.quantity) === units(line.quantity)));
}
