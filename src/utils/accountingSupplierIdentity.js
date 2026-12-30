import { groupCompanySuppliers } from './supplierUtils';

// Read-only grouping for accounting documents. The global supplier catalog's
// relation metadata may include contact-based candidates; it is not legal proof.
const ownerKey = row => String(row?.companyId ?? row?.company_id ?? '');
const idKey = value => String(value || '');
const legalPart = (value, lengths) => {
  const part = String(value ?? '').replace(/\s/g, '');
  return !part || (lengths.includes(part.length) && /^\d+$/.test(part)) ? part : null;
};
const legalKey = row => {
  const inn = legalPart(row.inn, [10, 12]);
  const kpp = legalPart(row.kpp, [9]);
  const ogrn = legalPart(row.ogrn, [13, 15]);
  // Missing fields cannot bridge two contradictory legal identities.
  return inn && kpp !== null && ogrn !== null ? [inn, kpp, ogrn].join(':') : '';
};

export const buildAccountingSupplierLookup = (suppliers = []) => {
  const byId = new Map();
  const byGroup = new Map();
  suppliers.forEach(row => {
    const id = idKey(row.id);
    if (!id) return;
    const owner = ownerKey(row);
    const legal = legalKey(row);
    const key = owner && legal ? `legal:${owner}:${legal}` : `card:${owner}:${id}`;
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push({key, row});
  });

  // Reuse the directory's reciprocal merge rules. A document must name
  // the same company explicitly before it can follow an archived card.
  const merged = new Map();
  const catalog = suppliers.filter(row => Number(row.companySupplierLinkId) > 0 && Number(row.companyId) > 0);
  for (const group of groupCompanySuppliers(catalog)) {
    const ids = group._supplierIds;
    if (ids.length < 2) continue;
    const owner = ownerKey(group);
    const unique = ids.every(id => byId.get(String(id))?.filter(entry => ownerKey(entry.row) === owner).length === 1);
    if (!unique) continue;
    for (const id of ids) merged.set(`${owner}:${id}`, group);
  }

  // A merged card cannot also supply the label of another legacy group.
  for (const entries of byId.values()) {
    for (const {key, row} of entries) {
      if (merged.has(`${ownerKey(row)}:${row.id}`)) continue;
      if (!byGroup.has(key)) byGroup.set(key, []);
      byGroup.get(key).push(row);
    }
  }

  // Preserve the actual origin of each document even when a group has a
  // legally identical canonical card. Never import unverified related IDs.
  return (supplierId, record, documentKey) => {
    const id = idKey(supplierId);
    const owner = ownerKey(record);
    const candidates = byId.get(id) || [];
    const exact = candidates.filter(entry => owner && ownerKey(entry.row) === owner);
    const unscoped = candidates.filter(entry => !ownerKey(entry.row));
    const match = owner
      ? (exact.length === 1 ? exact[0] : (!exact.length && unscoped.length === 1 ? unscoped[0] : null))
      : (candidates.length === 1 ? candidates[0] : null);
    if (!match) return {
      key: id ? `card:${owner}:${id}` : `unassigned:${owner}:${documentKey}`,
      supplier: null, original: null, ids: id ? [supplierId] : [],
    };
    const companyGroup = merged.get(`${ownerKey(match.row)}:${id}`);
    if (companyGroup && !owner) return {
      key: `card::${id}`, supplier: null, original: null, ids: [supplierId],
    };
    if (companyGroup) return {
      key: `merged:${owner}:${companyGroup.id}`,
      supplier: companyGroup,
      original: match.row,
      ids: companyGroup._supplierIds,
      merged: true,
    };
    const rows = [...byGroup.get(match.key)].sort((a, b) => Number(a.id) - Number(b.id));
    const canonical = rows.find(row => Number(row.canonicalSupplierId || row.canonical_supplier_id) === Number(row.id)) || rows[0];
    const ids = [...new Set(rows.map(row => Number(row.id)))];
    return {
      key: ownerKey(match.row) ? match.key : `card:${owner}:${id}`,
      supplier: canonical,
      original: match.row,
      ids,
    };
  };
};
