// The server may return zero received before the first receipt. Only the
// receipt timestamp or the final delivery status establishes acceptance.
export const hasReceipt = row => Boolean(row.receivedAt || row.received_at)
  || ['Принято', 'Проблема'].includes(row.status);

export function receiptShortage(row) {
  if (!hasReceipt(row)) return 0;
  const reported = Number(row.shortageQuantity ?? row.shortage_quantity);
  if (reported > 0) return reported;
  const received = row.receivedQuantity ?? row.received_quantity;
  if (received == null || received === '') return 0;
  // Match the server's fallback for old receipts without a shipped quantity.
  const shipped = Number(row.shippedQuantity ?? row.shipped_quantity)
    || Number(row.plannedQuantity ?? row.planned_quantity);
  const missing = shipped - Number(received);
  return missing > 0 ? Number(missing.toPrecision(12)) : 0;
}

export const hasProblem = row => hasReceipt(row) && (
  row.status === 'Проблема' || receiptShortage(row) > 0
  || ['Брак', 'Несоответствие', 'Недостача', 'Частично'].includes(row.qualityStatus ?? row.quality_status)
);
