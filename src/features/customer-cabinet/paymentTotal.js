import { paymentKopecks } from '../../utils/paymentMoney';
import { positiveId } from './projectSelection';

export function customerPaymentTotal(rows) {
  const seen = new Set();
  let total = 0;
  for (const row of rows) {
    const id = positiveId(row.id);
    const amount = paymentKopecks(row.amount);
    if (!id || seen.has(id) || !amount) return null;
    seen.add(id);
    total += amount;
    if (!Number.isSafeInteger(total)) return null;
  }
  return total;
}
