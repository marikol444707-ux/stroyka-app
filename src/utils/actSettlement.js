export const isDailyReport = act => (act?.sourceType ?? act?.source_type) === 'daily_work';
export const actLabel = act => isDailyReport(act) ? 'Дневной отчёт' : 'Акт';
export const isSettlementAct = act => Boolean(act) && !isDailyReport(act) && act.status !== 'Аннулирован';
export const actCashPaid = act => Number(act?.paidAmount ?? act?.paid_amount ?? 0);
export const actAdvance = act => Number(act?.advanceAmount || 0);
export const actRetention = act => Math.max(0, Number(act?.retentionOutstanding ?? (Number(act?.retentionAmount || 0) - Number(act?.retentionReleased || 0))));
export const actToolDeduction = act => Number(act?.toolDeductionAmount || 0);
export const actRemaining = act => !isSettlementAct(act) ? 0 : Math.max(0, Number(act?.remainingAmount ?? (
  Number(act?.totalAmount ?? act?.total_amount ?? 0) - actCashPaid(act) - actAdvance(act) - actRetention(act) - actToolDeduction(act)
)));

// The same work may be listed in a daily report and in a settlement act.
export function actRegistryRow(act) {
  const header = [actLabel(act) + ' №' + act.id, act.project, act.masterName, act.workPackage,
    act.periodStart, act.periodEnd, act.status];
  return isSettlementAct(act)
    ? [...header, act.totalAmount, act.paidAmount, actAdvance(act), actRetention(act),
      actToolDeduction(act), actRemaining(act), null]
    : [...header, null, null, null, null, null, null, act.totalAmount];
}
