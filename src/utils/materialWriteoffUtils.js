import { allocateWorkMaterialSources, workMaterialAccountingEnabled } from '../features/work-material-accounting/materialSources';
import { _normalizeUnit, toNum } from './measureUtils';

export const buildMaterialWriteoffRows = ({
  projectName,
  usedMaterials = [],
  materialAvailabilityMapForWork,
  canonicalMaterialMeta,
  materialNameKey,
}) => {
  return (usedMaterials || [])
    .filter(m => m?.name)
    .map(m => {
      const workPackage = m.workPackage || m.work_package || '';
      const stockByName = materialAvailabilityMapForWork(projectName, workPackage);
      const meta = canonicalMaterialMeta(projectName, m.name, m.unit);
      const key = materialNameKey(meta.name);
      const source = stockByName[key] || null;
      const stock = m.personalOnly && source && workMaterialAccountingEnabled()
        ? { ...source, quantity: source.personalAvailable, warehouseAvailable: 0, warehouseMaterialId: null }
        : source;
      const qty = toNum(m.quantity);
      const normQty = toNum(m.normQuantity);
      const unit = meta.unit || m.unit || stock?.unit || 'шт';
      const available = toNum(stock?.quantity);
      const tolerance = normQty > 0 ? Math.max(0.001, normQty * 0.1) : 0;
      const overNormQty = normQty > 0 ? Math.max(0, qty - normQty) : 0;
      const overNorm = normQty > 0 && overNormQty > tolerance;
      const sources = workMaterialAccountingEnabled()
        ? (m.materialAccountingVersion === 2 ? m : allocateWorkMaterialSources(m, stock)) : null;
      const sourceConflict = !!stock?.sourceConflict || Boolean(sources && stock
        && _normalizeUnit(m.unit || 'шт') !== _normalizeUnit(stock.unit || 'шт'));
      const invalidSources = Boolean(sources && (
        [qty, sources.personalQuantity, sources.warehouseQuantity].some(value => (
          typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value >= 1e8
          || value !== Number(value.toFixed(6))
        )) || Math.round((sources.personalQuantity + sources.warehouseQuantity) * 1e6) !== Math.round(qty * 1e6)
      ));
      const overStock = qty > available + 0.000001 || (sources && (sourceConflict || invalidSources
        || sources.personalQuantity > toNum(stock?.personalAvailable) + 0.000001
        || sources.warehouseQuantity > toNum(stock?.warehouseAvailable) + 0.000001
        || (sources.warehouseQuantity > 0 && !sources.warehouseMaterialId)));
      const noNorm = qty > 0 && normQty <= 0;
      const restAfter = Math.max(0, available - qty);
      return {
        ...m,
        ...(sources || {}),
        sourceConflict,
        invalidSources,
        key,
        qty,
        unit,
        stock,
        available,
        normQty,
        overNorm,
        overNormQty,
        overStock,
        noNorm,
        restAfter,
      };
    });
};

export const getMaterialWriteoffAvailableQty = ({
  projectName,
  materialName,
  workPackage = '',
  materialAvailabilityMapForWork,
  canonicalMaterialMeta,
  materialNameKey,
}) => {
  const meta = canonicalMaterialMeta(projectName, materialName);
  const stock = materialAvailabilityMapForWork(projectName, workPackage)[materialNameKey(meta.name)];
  return stock ? toNum(stock.quantity) : 0;
};

export const capMaterialWriteoffQtyValue = ({
  projectName,
  materialName,
  quantity,
  workPackage = '',
  materialWriteoffAvailableQty,
}) => {
  const qty = toNum(quantity);
  if (workMaterialAccountingEnabled()) return quantity;
  if (qty <= 0) return quantity || '';
  const available = materialWriteoffAvailableQty(projectName, materialName, workPackage);
  if (available > 0 && qty > available) return Math.round(available * 1000) / 1000;
  return qty;
};

export const buildMaterialWriteoffBlockMessage = ({
  projectName,
  rows = [],
  isPersonalMaterialRole,
  fmtMeasure,
}) => {
  const bad = rows.filter(r => !r.stock || r.overStock);
  if (!bad.length) return '';
  return bad.map(r => {
    if (r.invalidSources) return 'Проверьте расход «' + r.name + '»: сумма источников должна совпадать с количеством, точность — до шести знаков.';
    if (r.sourceConflict) return 'У материала «' + r.name + '» неоднозначный остаток или разные единицы. Уточните складскую позицию.';
    if (r.materialAccountingVersion === 2) return 'Недостаточно материала «' + r.name + '» в выбранных источниках: с мастера ' + fmtMeasure(r.personalQuantity, r.unit) + ' (доступно ' + fmtMeasure(r.stock?.personalAvailable || 0, r.unit) + '), со склада ' + fmtMeasure(r.warehouseQuantity, r.unit) + ' (доступно ' + fmtMeasure(r.stock?.warehouseAvailable || 0, r.unit) + ').';
    if (!r.stock) return isPersonalMaterialRole()
      ? 'Материал «' + r.name + '» не выдан вам или получение не подтверждено.'
      : 'Материал «' + r.name + '» не найден на складе объекта «' + projectName + '».';
    return 'Недостаточно материала «' + r.name + '»: выбрано ' + fmtMeasure(r.qty, r.unit) + ', доступно ' + fmtMeasure(r.available, r.stock.unit || r.unit) + '.';
  }).join('\n');
};

export const requestMaterialNormOverrunReason = async ({
  rows = [],
  workName = '',
  fmtMeasure,
  confirmFn,
  promptFn,
}) => {
  const overRows = rows.filter(row => row.overNorm);
  if (!overRows.length) return '';
  const lines = overRows
    .slice(0, 6)
    .map(row => '• ' + row.name + ': списать ' + fmtMeasure(row.qty, row.unit) + ', норма ' + fmtMeasure(row.normQty, row.unit) + ', перерасход ' + fmtMeasure(row.overNormQty, row.unit));
  const ok = (await confirmFn('По работе «' + workName + '» есть перерасход материала выше нормы.\n\n' + lines.join('\n') + '\n\nОтправить всё равно? Прораб увидит перерасход в контроле норм.'));
  if (!ok) return null;
  const reason = (await promptFn('Кратко укажите причину перерасхода для прораба:', ''));
  if (reason === null) return null;
  return reason.trim() || 'Причина не указана';
};

export const applyMaterialOverNormReasonToRows = ({
  usedMaterials = [],
  rows = [],
  reason = '',
  materialNameKey,
}) => {
  if (!reason) return usedMaterials || [];
  const overKeys = new Set(rows.filter(r => r.overNorm).map(r => r.key));
  return (usedMaterials || []).map(m => overKeys.has(materialNameKey(m.name)) ? { ...m, overNorm: true, overNormReason: reason } : m);
};
