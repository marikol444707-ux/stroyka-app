export function warehouseRequestId() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  if (!window.crypto?.getRandomValues) throw new Error('Для сохранения откройте платформу по HTTPS в современном браузере.');
  const bytes = window.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Business drafts only, no credentials. Session-scoped so an unanswered command
// survives navigation/reload without becoming a second warehouse movement.
const legacyKey = companyId => `warehouse-distribution.pending.v1.${companyId}`;
const key = (companyId, userId) => userId ? `warehouse-distribution.pending.v2.${userId}.${companyId}` : legacyKey(companyId);
export function pendingCommand(companyId, userId) {
  if (userId && sessionStorage.getItem(legacyKey(companyId))) throw new Error('В прежней вкладке осталась неподтверждённая операция. Сначала сверьте её с историей; новая выдача заблокирована.');
  const raw = sessionStorage.getItem(key(companyId, userId));
  if (!raw) return null;
  const value = JSON.parse(raw);
  const isQuantity = number => typeof number === 'string' && /^\d+(\.\d{1,6})?$/.test(number) && Number(number) > 0 && Number(number) < 100000000;
  const payload = value?.payload;
  const rowsValid = value?.path?.endsWith('/returns') ? isQuantity(payload?.quantity)
    : Array.isArray(payload?.rows) && payload.rows.length > 0 && payload.rows.length <= 50
      && payload.rows.every(row => row && Number.isInteger(row.lotId) && Number.isInteger(row.projectId) && isQuantity(row.quantity));
  if ((value?.draftRevision !== undefined && (!Number.isSafeInteger(value.draftRevision) || value.draftRevision <= 0))
      || payload?.companyId !== companyId || typeof payload?.reason !== 'string' || !rowsValid
      || !/^\/warehouse-distributions(?:\/\d+\/returns)?$/.test(value?.path) || !/^[0-9a-f-]{36}$/i.test(value?.id)
      || value.signature !== JSON.stringify({ path: value.path, ...payload })) {
    throw new Error('Неподтверждённая операция повреждена. Требуется сверка истории перед новой выдачей.');
  }
  return value;
}
export function saveCommand(companyId, command, userId) {
  sessionStorage.setItem(key(companyId, userId), JSON.stringify(command));
}
export function clearCommand(companyId, requestId, userId) {
  if (pendingCommand(companyId, userId)?.id === requestId) sessionStorage.removeItem(key(companyId, userId));
}

export async function readResponse(response) {
  let data;
  try { data = await response.json(); }
  catch (e) { if (response.ok) throw e; }
  if (!response.ok) {
    const error = new Error(typeof data?.detail === 'string' ? data.detail : typeof data?.detail?.message === 'string' ? data.detail.message : 'Операция не выполнена. Проверьте данные и права доступа.');
    error.status = response.status;
    error.code = data?.detail?.code;
    throw error;
  }
  return data;
}
export function validateList(data, source = false, beforeId = null) {
  const quantity = value => ['number', 'string'].includes(typeof value) && String(value).trim() !== '' && Number.isFinite(Number(value)) && Number(value) >= 0;
  if (!data || !Array.isArray(data.items) || data.items.some(r => !r || typeof r !== 'object'
      || !Number.isInteger(source ? r.lotId : r.id)
      || typeof r.materialName !== 'string' || typeof r.unit !== 'string'
      || (source ? !quantity(r.availableQuantity) : !quantity(r.quantity) || !quantity(r.returnedQuantity) || !quantity(r.netQuantity))
      || (!source && r.returns !== undefined && (!Array.isArray(r.returns) || r.returns.some(event => !event || !Number.isInteger(event.id) || !quantity(event.quantity)))))) {
    throw new Error('Сервер вернул неизвестный формат истории. Обновите данные.');
  }
  validatePagination(data, data.items.map(row => source ? row.lotId : row.id), beforeId);
  return data;
}
function validatePagination(data, ids, beforeId = null) {
  if (ids.some(id => !Number.isSafeInteger(id) || id <= 0 || (beforeId !== null && id >= beforeId))
      || ('nextCursor' in data && (typeof data.truncated !== 'boolean'
        || data.truncated !== (data.nextCursor !== null)
        || ids.some((id, i) => i > 0 && id >= ids[i - 1])
        || (data.nextCursor !== null && (!Number.isSafeInteger(data.nextCursor) || data.nextCursor <= 0
          || !ids.length || data.nextCursor !== ids[ids.length - 1]))))) {
    throw new Error('Сервер вернул неизвестный формат пагинации. Обновите данные.');
  }
}
function matchesIssue(items, payload) {
  if (!Array.isArray(items) || !items.length || items.length !== payload.rows.length ||
      new Set(items.map(item => item?.id)).size !== items.length ||
      new Set(items.map(item => item?.movementId)).size !== items.length) return false;
  return items.every((item,index) => {
    const row = payload.rows[index];
    return positiveId(item?.id) && positiveId(item.movementId) && item.companyId === payload.companyId &&
      item.lotId === row.lotId && item.projectId === row.projectId && item.reason === payload.reason &&
      (item.recipientId ?? null) === (row.recipientId ?? null) &&
      quantityUnits(item.quantity) === quantityUnits(row.quantity) &&
      quantityUnits(item.netQuantity) === quantityUnits(row.quantity) && quantityUnits(item.returnedQuantity) === 0;
  });
}

function matchesReturn(item, {path,payload}) {
  const event = Array.isArray(item?.returns) && item.returns[item.returns.length - 1];
  return positiveId(item?.id) && path === '/warehouse-distributions/' + item.id + '/returns' &&
    item.companyId === payload.companyId && positiveId(event?.id) && positiveId(event.movementId) &&
    event.reason === payload.reason && quantityUnits(event.quantity) === quantityUnits(payload.quantity);
}

export function validateCommandResult(data, command) {
  const valid = data?.ok === true && !data.error && !data.detail && positiveId(data.operationId) &&
    data.requestId === command.id && (command.path.endsWith('/returns')
      ? matchesReturn(data.item, command) : matchesIssue(data.items, command.payload));
  if (!valid) throw new Error('Результат операции не подтверждён сервером. Повторите тот же запрос.');
}

export const transferPath = '/warehouse-distributions/transfers';
const legacyTransferKey = companyId => `warehouse-transfers.pending.v1.${companyId}`;
const transferKey = (companyId, userId) => userId ? `warehouse-transfers.pending.v2.${userId}.${companyId}` : legacyTransferKey(companyId);
const positiveId = value => Number.isSafeInteger(value) && value > 0;
export const transferQuantity = (value, allowZero = false) => typeof value === 'string' && /^\d+(\.\d{1,6})?$/.test(value)
  && Number(value) >= 0 && (allowZero || Number(value) > 0) && Number(value) < 100000000;
export function readTransferCommand(companyId, userId) {
  if (userId && sessionStorage.getItem(legacyTransferKey(companyId))) throw new Error('В прежней вкладке осталось неподтверждённое перемещение. Сначала сверьте его с историей; новая операция заблокирована.');
  const raw = sessionStorage.getItem(transferKey(companyId, userId));
  if (!raw) return null;
  const value = JSON.parse(raw);
  const payload = value?.payload;
  const receipt = /^\/warehouse-distributions\/transfers\/[1-9]\d*\/receipts$/.test(value?.path);
  if ((value?.draftRevision !== undefined && (!Number.isSafeInteger(value.draftRevision) || value.draftRevision <= 0))
      || !payload || payload.companyId !== companyId || !/^[0-9a-f-]{36}$/i.test(value?.id)
      || typeof payload.reason !== 'string' || !payload.reason.trim() || payload.reason.length > 1000
      || !transferQuantity(payload.quantity, receipt)
      || (receipt ? !transferQuantity(payload.expectedQuantity) || Number(payload.quantity) > Number(payload.expectedQuantity)
        : value.path !== transferPath || !positiveId(payload.allocationId) || !positiveId(payload.toProjectId))
      || value.signature !== JSON.stringify({ path: value.path, ...payload })) {
    throw new Error('Неподтверждённое перемещение повреждено. Требуется сверка перед новой операцией.');
  }
  return value;
}
export function saveTransferCommand(companyId, command, userId) {
  sessionStorage.setItem(transferKey(companyId, userId), JSON.stringify(command));
}
export function clearTransferCommand(companyId, id, userId) {
  if (readTransferCommand(companyId, userId)?.id === id) sessionStorage.removeItem(transferKey(companyId, userId));
}
export function activeDestination(project, companyId) {
  const status = String(project.status || '').trim().toLowerCase().replace(/ё/g, 'е');
  return Number(project.companyId ?? project.company_id) === companyId && positiveId(Number(project.id)) &&
    !project.archived && !['завершен', 'архив', 'закрыт', 'закрытый'].includes(status);
}

// Warehouse quantities have at most six fractional digits. Keep sums in integer millionths.
export const quantityUnits = value => {
  if (!['number', 'string'].includes(typeof value) || !/^\d+(\.\d{1,6})?$/.test(String(value))) return null;
  const [whole, fraction = ''] = String(value).split('.');
  const units = Number(whole) * 1000000 + Number(fraction.padEnd(6, '0'));
  return Number.isSafeInteger(units) ? units : null;
};

function balancedTransfer(item) {
  const valid = value => ['number', 'string'].includes(typeof value) && transferQuantity(String(value), true);
  if (![item.quantity, item.receivedQuantity, item.inTransitQuantity].every(valid)) return false;
  const shipped = quantityUnits(item.quantity);
  let received = 0, lastId = 0, shortage = false;
  for (const receipt of item.receipts) {
    if (!positiveId(receipt?.id) || receipt.id <= lastId || typeof receipt.reason !== 'string' ||
        ![receipt.quantity, receipt.expectedQuantity, receipt.discrepancyQuantity].every(valid)) return false;
    lastId = receipt.id;
    const actual = quantityUnits(receipt.quantity);
    const expected = quantityUnits(receipt.expectedQuantity);
    if (!expected || expected > shipped - received || actual > expected ||
        quantityUnits(receipt.discrepancyQuantity) !== expected - actual ||
        (actual ? !positiveId(receipt.allocationId) : receipt.allocationId !== null)) return false;
    shortage = shortage || expected > actual;
    received += actual;
  }
  const remaining = shipped - received;
  const status = !remaining ? 'received' : shortage ? 'discrepancy' : received ? 'partial' : 'in_transit';
  return shipped > 0 && received === quantityUnits(item.receivedQuantity) &&
    remaining === quantityUnits(item.inTransitQuantity) && item.status === status;
}

export function validateTransfer(item, companyId) {
  if (!item || item.companyId !== companyId || item.fromProjectId === item.toProjectId
      || !['id', 'sourceAllocationId', 'fromProjectId', 'toProjectId', 'warehouseInvoiceId', 'lotId'].every(key => positiveId(item[key]))
      || !['fromProjectName', 'toProjectName', 'materialName', 'unit', 'reason'].every(key => typeof item[key] === 'string')
      || !Array.isArray(item.receipts) || !balancedTransfer(item)) {
    throw new Error('Не удалось сверить перемещение и остаток в пути. Обновите данные.');
  }
  return item;
}
export function validateTransferPage(data, companyId, beforeId = null) {
  if (!data || data.ok === false || data.error || data.detail || !Array.isArray(data.items) || !('nextCursor' in data)) throw new Error('Неизвестный формат списка перемещений.');
  data.items.forEach(item => validateTransfer(item, companyId));
  validatePagination(data, data.items.map(item => item.id), beforeId);
  return data;
}
export function validateTransferResult(data, command) {
  const {payload, path, source} = command;
  const item = validateTransfer(data?.item, payload.companyId);
  const event = item.receipts[item.receipts.length - 1];
  const matches = path === transferPath
    ? item.sourceAllocationId === payload.allocationId && item.toProjectId === payload.toProjectId &&
      item.status === 'in_transit' && data.receiptId == null && item.reason === payload.reason &&
      quantityUnits(item.quantity) === quantityUnits(payload.quantity)
    : path === transferPath + '/' + item.id + '/receipts' && event && event.id === data.receiptId &&
      event.reason === payload.reason && quantityUnits(event.quantity) === quantityUnits(payload.quantity) &&
      quantityUnits(event.expectedQuantity) === quantityUnits(payload.expectedQuantity);
  if (data.ok !== true || data.error || data.detail || data.requestId !== command.id || !matches ||
      (source && Object.keys(source).some(key => source[key] !== item[key]))) {
    throw new Error('Результат перемещения не подтверждён. Повторите тот же запрос.');
  }
  return item;
}
