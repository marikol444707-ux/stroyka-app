import { sameStoredProjectOwner } from '../features/estimates/projectEstimateOwnership';
import { estimateKind, estimatePackage, estimateTotal, isArchivedEstimate } from './estimateUtils';

export function activeCustomerEstimateTotal(project, estimates = []) {
  const groups = new Map();
  (estimates || []).forEach(estimate => {
    if (!sameStoredProjectOwner(project, estimate)) return;
    if (isArchivedEstimate(estimate) || estimate?.status !== 'Активная') return;
    if (estimateKind(estimate) !== 'Заказчик') return;
    const key = estimatePackage(estimate);
    const rows = groups.get(key) || [];
    rows.push(estimate);
    groups.set(key, rows);
  });
  let total = 0;
  groups.forEach(rows => {
    if (rows.length === 1) total += estimateTotal(rows[0]);
  });
  return total;
}

export function displayedProjectBudget(project, estimates = []) {
  const stored = Number(project?.budget || 0);
  if (Number.isFinite(stored) && stored > 0) return stored;
  return activeCustomerEstimateTotal(project, estimates);
}
