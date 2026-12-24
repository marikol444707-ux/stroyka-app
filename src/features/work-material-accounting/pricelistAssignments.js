import { _normalizeUnit } from '../../utils/measureUtils';

export function pricelistAssignments(rows = [], project, item, companyId) {
  const name = value => String(value || '').trim().toLocaleLowerCase('ru');
  return rows.filter(row => row.projectName === project?.name
    && Number(row.companyId) === Number(companyId)
    && (row.workPackage || 'Основная') === 'Прайс'
    && name(row.name) === name(item.name)
    && _normalizeUnit(row.unit) === _normalizeUnit(item.unit));
}

// Workers receive assigned contract lines, not the customer price directory.
export function workerPriceItems(items, rows, project, companyId, enabled) {
  if (!enabled || project?.pricelistId || !project) return Array.isArray(items) ? items : [];
  if (!(Number(companyId) > 0) || Number(project.companyId) !== Number(companyId)) return [];
  const result = [];
  for (const row of rows || []) {
    if (row.projectName !== project.name || Number(row.companyId) !== Number(companyId)
        || row.workPackage !== 'Прайс' || !row.name || !row.id) continue;
    if (result.some(item => pricelistAssignments([row], project, item, companyId).length)) continue;
    result.push({id: row.id, name: row.name, unit: row.unit, category: 'По договору', price: row.priceBrigade});
  }
  return result;
}
