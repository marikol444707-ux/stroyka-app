import { roundKopecks } from './formatMoney';
import { actAdvance, actCashPaid, actRetention, actToolDeduction, isConfirmedDebtAct } from './actSettlement';

const cents = value => Math.round(Number(value || 0) * 100);
const fromCents = value => value / 100;

export const moneyCents = value => cents(value);
export const moneyFromCents = value => fromCents(value);

export function confirmedActDebt(act) {
  if (!isConfirmedDebtAct(act)) return 0;
  if (act?.confirmedRemainingAmount != null) return Math.max(0, Number(act.confirmedRemainingAmount) || 0);
  return Math.max(0, roundKopecks(
    Number(act?.totalAmount ?? act?.total_amount ?? 0)
    - actCashPaid(act) - actAdvance(act) - actRetention(act) - actToolDeduction(act)
  ));
}

export function performerDebtRemainder({
  accrued = 0,
  advances = 0,
  retentions = 0,
  payments = 0,
} = {}) {
  const remainder = cents(accrued) - cents(advances) - cents(retentions) - cents(payments);
  return fromCents(remainder);
}

export function uniqueAccrualTotal(entries = []) {
  const seen = new Set();
  let total = 0;
  for (const entry of entries) {
    const key = String(entry?.basis || entry?.id || '');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    total += cents(entry?.amount);
  }
  return fromCents(total);
}
