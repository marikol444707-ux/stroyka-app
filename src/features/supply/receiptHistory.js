// Only the server can distinguish a stored link from a request-based
// suggestion. Quantity-only roles never need the bill list or financial IDs.
const id = value => /^[1-9]\d*$/.test(String(value)) ? String(value) : '';

export function receiptHistoryLinks(receipts, companyId) {
  const company = id(companyId);
  const result = new Map();
  if (!company) return result;
  const links = new Map();
  for (const receipt of receipts || []) {
    const key = id(receipt.id);
    if (!key || id(receipt.companyId ?? receipt.company_id) !== company) continue;
    const linkedId = receipt.supplierId == null && receipt.supplier_id == null && id(receipt.historySupplierId);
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
