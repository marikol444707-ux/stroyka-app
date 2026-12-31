import { _normalizeUnit, toNum } from '../../utils/measureUtils';

export const workMaterialAccountingEnabled = () => process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED === '1';
const packageName = value => String(value || '').trim() || 'Основная';
const round = value => Math.round(value * 1e6) / 1e6;

// A work may use its own warehouse stock and signed personal issues from
// other assigned packages. Never expose a second package's warehouse balance.
export function workMaterialChoices(target, assigned, rowsForPackage) {
  const current = packageName(target);
  const choices = [...rowsForPackage(current)];
  for (const source of new Set(assigned.map(packageName))) {
    if (source === current) continue;
    for (const row of rowsForPackage(source)) {
      if (packageName(row.workPackage || row.work_package) !== source) continue;
      const personal = toNum(row.personalAvailable ?? (row.materialAccountingVersion === 2 ? 0 : row.quantity));
      if (personal <= 0) continue;
      choices.push({ ...row, workPackage: source, quantity: personal, personalAvailable: personal,
        warehouseAvailable: 0, warehouseMaterialId: null,
        sourceConflict: Boolean(row.personalSourceConflict),
        warehouseSourceConflict: false, personalOnly: true, sourcePreference: 'personal' });
    }
  }
  return choices;
}

export function buildWorkMaterialAvailability({ personalRows = [], warehouseRows = [], projectName,
  workPackage = '', canonicalMaterialMeta, materialNameKey }) {
  const result = {};
  const requestedPackage = String(workPackage || '').trim();
  const add = (item, source) => {
    if (item.project !== projectName) return;
    const itemPackage = packageName(item.workPackage || item.work_package);
    // When the master has several assigned packages, an empty scope means
    // "all personally issued packages". Object stock remains package-scoped.
    if (!(source === 'personal' && !requestedPackage) && itemPackage !== packageName(workPackage)) return;
    const amount = toNum(item.quantity);
    if (!Number.isFinite(amount) || amount <= 0) return;
    if (source === 'warehouse' && (!Number.isSafeInteger(item.id) || item.id <= 0)) return;
    const meta = canonicalMaterialMeta(projectName, item.name, item.unit);
    const nameKey = materialNameKey(meta.name);
    if (!nameKey) return;
    const key = result[nameKey] && result[nameKey].workPackage !== itemPackage
      ? nameKey + '\u0000' + itemPackage : nameKey;
    const unit = _normalizeUnit(item.unit || 'шт');
    const row = result[key] || (result[key] = { id: 'work-material:' + key + ':' + itemPackage, name: meta.name, unit, workPackage: itemPackage,
      quantity: 0, personalAvailable: 0, warehouseAvailable: 0, warehouseMaterialId: null,
      sourceConflict: false, personalSourceConflict: false, warehouseSourceConflict: false,
      aliases: [], sourcePackages: [], materialAccountingVersion: 2 });
    if (row.unit !== unit || (meta.unit && _normalizeUnit(meta.unit) !== unit)) {
      row.personalSourceConflict = true;
      row.sourceConflict = true;
    }
    if (source === 'personal') {
      row.personalAvailable = round(row.personalAvailable + amount);
      if (itemPackage && !row.sourcePackages.includes(itemPackage)) row.sourcePackages.push(itemPackage);
    } else {
      if (row.warehouseMaterialId !== null) {
        row.warehouseSourceConflict = true;
        row.sourceConflict = true;
      }
      row.warehouseMaterialId = item.id;
      row.warehouseAvailable = amount;
    }
    if (item.name !== row.name && !row.aliases.includes(item.name)) row.aliases.push(item.name);
  };
  // Keep the unqualified lookup tied to the requested warehouse package.
  warehouseRows.forEach(row => add(row, 'warehouse'));
  personalRows.forEach(row => add(row, 'personal'));
  Object.values(result).forEach(row => {
    row.sourceConflict = Boolean(row.personalSourceConflict || row.warehouseSourceConflict);
    // An incompatible unit invalidates warehouse evidence as well. A foreign
    // package personal choice has no warehouse fields, so duplicate warehouse
    // conflicts remain independently scoped to warehouseSourceConflict.
    if (row.personalSourceConflict || row.warehouseSourceConflict) {
      row.warehouseAvailable = 0;
      row.warehouseMaterialId = null;
    }
    row.quantity = round(row.personalAvailable + row.warehouseAvailable);
  });
  return result;
}

export function allocateWorkMaterialSources(item, stock) {
  const total = toNum(item.quantity);
  const personal = item.personalOnly ? total : item.sourcePreference === 'warehouse' ? 0
    : item.sourcePreference === 'personal' ? total : Math.min(total, Math.max(0, toNum(stock?.personalAvailable)));
  const warehouse = round(total - personal);
  return { ...item, personalQuantity: personal, warehouseQuantity: warehouse,
    warehouseMaterialId: warehouse > 0 && !stock?.sourceConflict ? stock?.warehouseMaterialId ?? null : null,
    materialAccountingVersion: 2 };
}
