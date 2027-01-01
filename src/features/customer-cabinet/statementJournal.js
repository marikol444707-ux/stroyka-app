export const SIGNED_SETTLEMENT_STATUSES = new Set([
  'Подписан',
  'Оплачен',
  'Частично оплачен',
  'Оплачен частично',
]);

// Customer statements must use the same signed settlement ledger as the director.
// Rows without the field are kept for older API fixtures; the current API returns
// "Не подписан" for rows that belong only to a daily control act.
export function customerSettlementJournal(rows = []) {
  return rows.filter(row => row?.settlementActStatus == null
    || SIGNED_SETTLEMENT_STATUSES.has(String(row.settlementActStatus)));
}
