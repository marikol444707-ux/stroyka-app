export const isDailyReport = act => (act?.sourceType ?? act?.source_type) === 'daily_work';
export const actLabel = act => isDailyReport(act) ? 'Дневной отчёт' : 'Акт';
export const CONFIRMED_DEBT_STATUSES = new Set(['Подписан', 'Оплачен', 'Частично оплачен', 'Оплачен частично']);
export const REVIEWED_ACT_STATUSES = new Set(['Проверен', 'На проверке']);
export const isCancelledAct = act => String(act?.status || '') === 'Аннулирован';
export const isSettlementAct = act => Boolean(act) && !isDailyReport(act) && !isCancelledAct(act);
export const isConfirmedDebtAct = act => isSettlementAct(act) && CONFIRMED_DEBT_STATUSES.has(String(act.status || ''));
export const isReviewedAct = act => isSettlementAct(act) && (
  REVIEWED_ACT_STATUSES.has(String(act.status || '')) || Boolean(act.scanUrl || act.scan_url)
) && !isConfirmedDebtAct(act);
export const isDraftAct = act => isSettlementAct(act) && !isConfirmedDebtAct(act) && !isReviewedAct(act);
export const actCashPaid = act => Number(act?.paidAmount ?? act?.paid_amount ?? 0);
export const canSignAct = act => isSettlementAct(act) && !isConfirmedDebtAct(act) && actCashPaid(act) <= 0;
export const actAdvance = act => Number(act?.advanceAmount || 0);
export const actRetention = act => Math.max(0, Number(act?.retentionOutstanding ?? (Number(act?.retentionAmount || 0) - Number(act?.retentionReleased || 0))));
export const actToolDeduction = act => Number(act?.toolDeductionAmount || 0);
const operationalRemaining = act => Math.max(0, Number(act?.remainingAmount ?? (
  Number(act?.totalAmount ?? act?.total_amount ?? 0) - actCashPaid(act) - actAdvance(act) - actRetention(act) - actToolDeduction(act)
)));
export const actPlanAmount = act => isDraftAct(act) || isReviewedAct(act)
  ? Number(act?.totalAmount ?? act?.total_amount ?? 0)
  : 0;
export const actOperationalRemaining = act => !isSettlementAct(act) ? 0 : operationalRemaining(act);
export const actRemaining = act => !isConfirmedDebtAct(act) ? 0 : operationalRemaining(act);

// The same work may be listed in a daily report and in a settlement act.
export function actRegistryRow(act) {
  const header = [actLabel(act) + ' №' + act.id, act.project, act.masterName, act.workPackage,
    act.periodStart, act.periodEnd, act.status];
  if (!isSettlementAct(act) || isDraftAct(act) || isReviewedAct(act)) {
    return [...header, null, null, null, null, null, null, act.totalAmount];
  }
  return [...header, act.totalAmount, act.paidAmount, actAdvance(act), actRetention(act),
    actToolDeduction(act), actRemaining(act), null];
}
