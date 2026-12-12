import { estimateItemTotal, estimateSectionsOf } from '../../utils/estimateUtils';

export function roundedRowTotal(estimate) {
  const sections = estimateSectionsOf(estimate);
  if (!sections.length) {
    const fallback = Number(estimate?.summaryTotal ?? estimate?.total ?? estimate?.totalAmount ?? 0);
    return Math.round(Number.isFinite(fallback) ? fallback : 0);
  }
  return sections.reduce((sectionSum, section) => (
    sectionSum + (section.items || []).reduce((itemSum, item) => itemSum + Math.round(Number(estimateItemTotal(item)) || 0), 0)
  ), 0);
}

export function roundedContractTotal(estimates = []) {
  return (estimates || []).reduce((sum, estimate) => sum + roundedRowTotal(estimate), 0);
}

export function customerBudgetAmount(project, roundedTotal, rawPlan) {
  const stored = Number(project?.budget || 0);
  const hasEstimate = roundedTotal != null || rawPlan != null;
  const estimate = roundedTotal == null ? Math.round(Number(rawPlan) || 0) : roundedTotal;
  if (!(stored > 0)) return hasEstimate ? estimate : 0;
  const fractional = Math.abs(stored - Math.round(stored)) > 0.001;
  if (rawPlan != null && Number.isFinite(Number(rawPlan)) && fractional && Math.abs(stored - Number(rawPlan)) < 1) return estimate;
  return stored;
}
