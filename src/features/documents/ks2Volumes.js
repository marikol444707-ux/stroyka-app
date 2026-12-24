const owner = row => Number(row?.companyId ?? row?.company_id);
const parent = row => Number(row?.projectId ?? row?.project_id);

export const sameProjectRecord = (row, project) => {
  if (owner(row) !== Number(project.companyId ?? project.company_id)) return false;
  if (parent(row)) return parent(row) === Number(project.id);
  const name = String(project.name || project.projectName || '').trim();
  return Boolean(name) && String(row.project || row.projectName || '').trim() === name;
};

export function occupiedKs2Quantities(documents = [], project, exceptId = null) {
  const occupied = new Map();
  for (const doc of documents) {
    if (!sameProjectRecord(doc, project) || doc.side !== 'customer' || doc.docType !== 'Акт КС-2') continue;
    if (doc.signStatus === 'Аннулирован' || Number(doc.id) === Number(exceptId)) continue;
    for (const row of doc.ks2Volumes || []) {
      const id = Number(row.journalId);
      const qty = Number(row.quantity);
      if (!Number.isSafeInteger(id) || id <= 0 || !(qty > 0)) continue;
      occupied.set(id, (occupied.get(id) || 0) + qty);
    }
  }
  return occupied;
}

export function remainingJournalRows(journal = [], documents = [], project, exceptId = null) {
  const occupied = occupiedKs2Quantities(documents, project, exceptId);
  return (journal || []).flatMap(row => {
    if (!sameProjectRecord(row, project) || row.status !== 'Подтверждено') return [];
    const accepted = Number(row.quantity || 0);
    const used = occupied.get(Number(row.id)) || 0;
    const remaining = Number((accepted - used).toFixed(6));
    if (!(remaining > 0)) return [];
    const ratio = accepted > 0 ? remaining / accepted : 0;
    return [{
      ...row,
      acceptedQuantity: accepted,
      occupiedQuantity: used,
      remainingQuantity: remaining,
      quantity: remaining,
      customerTotal: Number(row.customerTotal || 0) * ratio,
    }];
  });
}

export function confirmedCustomerKs2(documents = [], project) {
  return (documents || []).filter(doc =>
    sameProjectRecord(doc, project) && doc.side === 'customer' && doc.docType === 'Акт КС-2'
    && doc.signStatus === 'Подписан' && doc.partySnapshot?.bothSignaturesVerified === true
    && doc.partySnapshot?.frozenBy?.role === 'директор' && doc.partySnapshotHash);
}

export function contractBasisKey(doc) {
  const basis = doc?.partySnapshot?.contractBasis || {};
  const documentId = Number(doc?.basisContractDocumentId || basis.documentId || 0);
  const version = Number(basis.version || doc?.contractVersion || 0);
  return documentId > 0 ? documentId + ':' + version : '';
}

export function unusedConfirmedKs2(documents = [], project, contract = '') {
  const used = new Set((documents || []).flatMap(doc =>
    sameProjectRecord(doc, project) && doc.docType === 'Акт КС-3'
      ? (doc.partySnapshot?.includedKs2 || []).map(item => Number(item.documentId))
      : []));
  const needle = String(contract || '').trim();
  return confirmedCustomerKs2(documents, project).filter(doc => {
    if (used.has(Number(doc.id))) return false;
    if (!needle) return true;
    const basis = doc.partySnapshot?.contractBasis || {};
    return String(basis.number || '') === needle
      || String(doc.basisContractDocumentId || basis.documentId || '') === needle;
  });
}

export function groupUnusedKs2ByContract(documents = [], project, contract = '') {
  const groups = new Map();
  for (const doc of unusedConfirmedKs2(documents, project, contract)) {
    const key = contractBasisKey(doc);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(doc);
  }
  return [...groups.values()];
}

export function occupiedJournalSlice(row, occupiedQuantity) {
  const accepted = Number(row?.quantity || 0);
  const used = Math.min(accepted, Math.max(0, Number(occupiedQuantity) || 0));
  const remaining = Number((accepted - used).toFixed(6));
  return {
    previous: used > 0 ? {...row, quantity: used} : null,
    current: remaining > 0 ? {...row, quantity: remaining} : null,
  };
}
