// Both writeoff and reversal return the new warehouse_history ID and resulting stock.
export function confirmedWriteoff(data) {
  return Number.isSafeInteger(data?.historyId) && data.historyId > 0 &&
    Number.isFinite(data.remaining) && data.remaining >= 0 &&
    data.ok !== false && !data.error && !data.detail;
}
