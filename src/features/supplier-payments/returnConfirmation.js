const recordId = value => Number.isSafeInteger(value) && value > 0;
const decimal = value => ['number','string'].includes(typeof value) &&
  /^\d+(?:\.\d+)?$/.test(String(value)) && Number.isFinite(Number(value));

const normalized = value => String(value).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

export async function readReturnResponse(response) {
  let data;
  try { data = await response.json(); }
  catch { throw new Error('Не удалось прочитать ответ сервера. Сверьте документы перед повтором.'); }
  if (!response.ok || !data || typeof data !== 'object' || Array.isArray(data) ||
      data.ok === false || data.error || data.detail) {
    throw new Error(typeof data?.detail === 'string' && data.detail ? data.detail :
      'Нет подтверждения возврата. Сверьте документы перед повтором.');
  }
  return data;
}

const handover = item => recordId(item?.id) && item.nonCash == null && item.operationId == null &&
  item.projectPaymentId == null && item.kind == null;

// Physical handovers and the two types of financial corrections have distinct API responses.
export function confirmedReturn(data, note, main) {
  if (!note) return handover(data);
  if (data.nonCash !== true || data.projectPaymentId != null || !decimal(note.amount) ||
      !decimal(data.amount) || normalized(data.amount) !== normalized(note.amount)) return false;
  return main ? recordId(note.id) && data.id === note.id :
    recordId(data.operationId) && data.kind === 'credit' && data.projectPaymentId === null;
}

export function confirmedSettlement(data, note, kind) {
  if (!recordId(data?.id) || data.id !== note?.id) return false;
  if (kind === 'replace_receive') {
    return data.kind === 'replace' && data.status === 'replaced' && data.stockUnchanged === false;
  }
  if (!decimal(note.amount) || !decimal(data.amount) ||
      normalized(data.amount) !== normalized(note.amount)) return false;
  if (kind === 'refund_cash') {
    return data.kind === 'refund' && data.status === 'refunded' && data.nonCash === false &&
      data.stockUnchanged === true && (recordId(data.operationId) || recordId(data.projectPaymentId));
  }
  if (kind === 'replace') {
    return data.kind === 'replace' && data.status === 'awaiting_replacement' &&
      data.nonCash === true && data.stockUnchanged === true;
  }
  if (kind === 'refund') {
    return data.kind === 'refund' && data.status === 'awaiting_cash' &&
      data.nonCash === true && data.stockUnchanged === true;
  }
  return false;
}

export function settlementLabel(item) {
  const status = item?.settlementStatus || (item?.adjusted ? 'credited' : 'pending');
  if (status === 'credited') return 'зачтено в долг';
  if (status === 'awaiting_cash') return 'ожидает подтверждения возврата денег';
  if (status === 'refunded') return 'возвращено';
  if (status === 'awaiting_replacement') return 'ожидает подтверждения замены';
  if (status === 'replaced') return 'заменено';
  return 'ожидает подтверждения';
}

export function validReturnSource(card) {
  return recordId(card.warehouseInvoiceId) && decimal(card.available) && decimal(card.returned);
}

export function validReturnNote(item, canAdjust) {
  return recordId(item?.id) && typeof item.documentDate === 'string' && typeof item.adjusted === 'boolean' &&
    decimal(item.quantity) && (!canAdjust || (decimal(item.amount) && Number(item.amount) > 0));
}

export function confirmedBatch(result, rows) {
  if (!Array.isArray(result.items) || result.items.length !== rows.length) return false;
  // Separate tables can issue the same numeric ID for different kinds of returns.
  const seen = new Set();
  return result.items.every((item,index) => {
    if (!handover(item) || item.ok === false || item.detail || item.error) return false;
    const row = rows[index];
    const key = (row.stockOnly ? 'stock' : row.deliveryId ? 'delivery' : 'main') + ':' + item.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
