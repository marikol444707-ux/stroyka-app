// Only use explicit receipt/bill links in the active company. This index
// enriches the history display, never the amount payable or source documents.
const id = value => /^[1-9]\d*$/.test(String(value)) ? String(value) : '';
const owner = row => id(row.companyId ?? row.company_id);
const supplier = row => id(row.supplierId ?? row.supplier_id);

export function receiptHistoryLinks(receipts, bills, companyId) {
  const company = id(companyId);
  const result = new Map();
  const links = new Map();
  if (!company) return result;
  const byId = new Map();
  const reverse = new Map();
  for (const bill of bills || []) {
    const key = id(bill.id);
    if (!key || owner(bill) !== company) continue;
    byId.set(key, byId.has(key) ? null : bill);
    const receiptId = id(bill.warehouseInvoiceId ?? bill.warehouse_invoice_id);
    if (receiptId) reverse.set(receiptId, reverse.has(receiptId) ? null : key);
  }
  for (const receipt of receipts || []) {
    const key = id(receipt.id);
    if (!key || owner(receipt) !== company) continue;
    const refs = [receipt.settlementInvoiceId, receipt.settlement_invoice_id,
      receipt.supplierInvoiceId, receipt.supplier_invoice_id].filter(value => value != null).map(id);
    if (reverse.has(key)) refs.push(reverse.get(key));
    const bill = new Set(refs).size === 1 && byId.get(refs[0]);
    const linkedId = bill && receipt.supplierId == null && receipt.supplier_id == null && supplier(bill);
    // Conflicting repeated copies of the same receipt cannot establish a link.
    const previous = links.get(key);
    if (!links.has(key)) links.set(key, linkedId ? {linkedId, receipt} : null);
    else if (previous?.linkedId !== linkedId) links.set(key, null);
  }
  for (const link of links.values()) {
    if (!link) continue;
    const {linkedId, receipt} = link;
    if (!result.has(linkedId)) result.set(linkedId, []);
    result.get(linkedId).push(receipt);
  }
  return result;
}
