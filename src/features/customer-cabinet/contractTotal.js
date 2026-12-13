import { estimateItemTotal, estimateSectionsOf } from '../../utils/estimateUtils';
import { roundKopecks } from '../../utils/projectEstimateItemsUtils';

export function roundedRowTotal(estimate) {
  const sections = estimateSectionsOf(estimate);
  if (!sections.length) return roundKopecks(estimate?.summaryTotal ?? estimate?.total ?? estimate?.totalAmount ?? 0);
  return roundKopecks(sections.reduce((sum,section)=>sum+(section.items||[]).reduce(
    (amount,row)=>amount+roundKopecks(estimateItemTotal(row)),0),0));
}

export function roundedContractTotal(estimates = []) {
  return roundKopecks((estimates || []).reduce((sum, estimate) => sum + roundedRowTotal(estimate), 0));
}

export function customerBudgetAmount(project, roundedTotal, rawPlan) {
  const stored=Number(project?.estimateSummary?.budget ?? project?.budget);
  return stored > 0 ? roundKopecks(stored) : roundKopecks(roundedTotal ?? rawPlan);
}
