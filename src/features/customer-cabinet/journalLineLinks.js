import { positiveId } from './projectSelection';

// Keep stable row IDs scoped to the estimate. Never choose by work name.
export function createJournalLineLinks() {
  const aliases = new Map();
  const positions = new Map();
  const aliasKey = (estimateId, value) => JSON.stringify([String(estimateId), String(value)]);
  return {
    add(estimateId, sectionIndex, itemIndex, item) {
      const position = `${estimateId}:${sectionIndex}:${itemIndex}`;
      positions.set(position, String(estimateId));
      const parents = String(item.statementParents || '').split(',').filter(id => /^[1-9][0-9]*$/.test(id));
      for (const owner of [estimateId, ...parents]) {
        for (const value of [
          `${owner}:${sectionIndex}:${itemIndex}`, item.id, item.workKey,
          item.estimateItemKey, item.estimate_item_key,
          item.contractItemId, item.contract_item_id,
        ]) {
          if (value === null || value === undefined || String(value) === '') continue;
          const key = aliasKey(owner, value);
          aliases.set(key, aliases.has(key) && aliases.get(key) !== position ? null : position);
        }
      }
      return position;
    },
    resolve(entry) {
      const id = entry.estimateId ?? entry.estimate_id;
      const values = [
        entry.estimateItemKey ?? entry.estimate_item_key,
        entry.contractItemId ?? entry.contract_item_id,
        entry.itemId ?? entry.item_id,
      ].filter(value => value !== null && value !== undefined && String(value) !== '');
      const scoped = id !== undefined && id !== null && id !== '';
      if (scoped) {
        const matches = values.map(value => aliases.get(aliasKey(id, value))).filter(Boolean);
        return matches.length === 1 ? matches[0] : matches.length > 1 && new Set(matches).size === 1 ? matches[0] : null;
      }
      // Historical positional keys already contain their estimate scope.
      for (const value of values) {
        const estimateId = positions.get(String(value));
        const match = estimateId ? aliases.get(aliasKey(estimateId, value)) : null;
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
