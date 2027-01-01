import { createJournalIdCheck, createJournalLineLinks } from './journalLineLinks';
import { estimateSectionsOf, estimateItemTotal, isEstimateWorkItem, estimatePackage } from '../../utils/estimateUtils';
import { roundKopecks } from '../../utils/formatMoney';
import { roundedContractTotal } from './contractTotal';
import { customerProjectRecord } from './projectSelection';

export function customerProgress(project, estimates = [], journal = []) {
  if (project?.estimateSummary && project.estimateSummary.source !== 'unlinked') return project.estimateSummary;
  if (estimates.some(estimate => estimate.sectionsLoaded !== true)) {
    return { plan: null, done: null, percent: null, source: 'loading' };
  }
  if (new Set(estimates.map(estimatePackage)).size !== estimates.length) {
    return { plan: null, done: null, percent: null, source: 'conflict' };
  }
  const lines = new Map();
  const links = createJournalLineLinks();
  const acceptId = createJournalIdCheck();
  const plan = roundedContractTotal(estimates);
  for (const estimate of estimates) {
    for (const [sectionIndex, section] of estimateSectionsOf(estimate).entries()) {
      for (const [itemIndex, item] of (section.items || []).entries()) {
        if (!isEstimateWorkItem(item, section.name)) continue;
        const quantity = Number(item.quantity);
        const total = Number(estimateItemTotal(item));
        if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(total) || total <= 0) continue;
        const lineKey = links.add(estimate.id, sectionIndex, itemIndex, item);
        lines.set(lineKey, { quantity, total, done: 0 });
      }
    }
  }
  if (plan <= 0) {
    const value = project?.progress;
    const percent = value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))
      ? Math.max(0, Math.min(100, Number(value))) : null;
    return { plan: 0, done: null, percent, source: 'manual' };
  }
  let unmatched = false;
  let duplicate = false;
  let matched = 0;
  let unmatchedCount = 0;
  for (const entry of journal) {
    if (!customerProjectRecord(entry, project) || entry.status !== 'Подтверждено') continue;
    const line = lines.get(links.resolve(entry));
    const quantity = Number(entry.quantity);
    const idIsUnique = acceptId(entry);
    if (!idIsUnique || entry.unexpectedWorkId || !line || !Number.isFinite(quantity) || quantity < 0) {
      if (!idIsUnique) duplicate = true;
      unmatched = true;
      unmatchedCount += 1;
      continue;
    }
    matched += 1;
    line.done += quantity;
  }
  if (duplicate) {
    return { plan, done: null, percent: null, source: 'unlinked', unmatchedCount };
  }
  if (unmatched && matched === 0) {
    return { plan, done: null, percent: null, source: 'unlinked', unmatchedCount };
  }
  const done = roundKopecks([...lines.values()].reduce((sum, line) =>
    sum + roundKopecks(Math.min(line.done, line.quantity) / line.quantity * line.total), 0));
  const works = [...lines.values()];
  const workPlan = roundKopecks(works.reduce((sum, line) => sum + roundKopecks(line.total), 0));
  const complete = works.every(line => line.done >= line.quantity);
  const percent = workPlan > 0 ? (complete ? 100 : Math.min(99, Math.round(done * 100 / workPlan))) : null;
  const result = { plan, done, percent, source: unmatched ? 'partial' : 'confirmed' };
  if (unmatched) result.unmatchedCount = unmatchedCount;
  return result;
}
