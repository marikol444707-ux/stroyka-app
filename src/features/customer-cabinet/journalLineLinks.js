import { positiveId } from './projectSelection';

// Keep stable row IDs scoped to the estimate. Never choose by work name.
export function createJournalLineLinks() {
  const aliases = new Map();
  const positions = new Map();
  const aliasKey = (estimateId, kind, value) => JSON.stringify([String(estimateId), kind, String(value)]);
  const addAlias = (estimateId, kind, value, position) => {
    if (value === null || value === undefined || String(value) === '') return;
    const key = aliasKey(estimateId, kind, value);
    aliases.set(key, aliases.has(key) && aliases.get(key) !== position ? null : position);
  };
  return {
    add(estimateId, sectionIndex, itemIndex, item) {
      const position = `${estimateId}:${sectionIndex}:${itemIndex}`;
      positions.set(position, String(estimateId));
      const parents = String(item.statementParents || '').split(',').filter(id => /^[1-9][0-9]*$/.test(id));
      for (const owner of [estimateId, ...parents]) {
        // Estimate-row identifiers and contract-item identifiers are separate
        // namespaces. A numeric contract ID must never match another row's id.
        for (const value of [
          `${owner}:${sectionIndex}:${itemIndex}`, item.id, item.workKey,
          item.estimateItemKey, item.estimate_item_key, item.key,
        ]) addAlias(owner, 'estimate', value, position);
        addAlias(owner, 'contract', item.contractItemId, position);
        addAlias(owner, 'contract', item.contract_item_id, position);
      }
      return position;
    },
    resolve(entry) {
      const id = entry.estimateId ?? entry.estimate_id;
      const estimateValues = [
        entry.estimateItemKey ?? entry.estimate_item_key,
        entry.itemId ?? entry.item_id,
      ].filter(value => value !== null && value !== undefined && String(value) !== '');
      const contractValues = [
        entry.contractItemId ?? entry.contract_item_id,
      ].filter(value => value !== null && value !== undefined && String(value) !== '');
      const scoped = id !== undefined && id !== null && id !== '';
      if (scoped) {
        const matches = [
          ...estimateValues.map(value => aliases.get(aliasKey(id, 'estimate', value))),
          ...contractValues.map(value => aliases.get(aliasKey(id, 'contract', value))),
        ].filter(Boolean);
        const unique = [...new Set(matches)];
        return unique.length === 1 ? unique[0] : null;
      }
      // Historical positional keys already contain their estimate scope.
      for (const value of estimateValues) {
        const estimateId = positions.get(String(value));
        const match = estimateId ? aliases.get(aliasKey(estimateId, 'estimate', value)) : null;
        if (match) return match;
      }
      return null;
    },
  };
}

// Call after filtering by project and status. Older local records may lack ids.
export function createJournalIdCheck() {
  const seen = new Set();
  return entry => {
    if (entry.id == null) return true;
    const id = positiveId(entry.id);
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  };
}
