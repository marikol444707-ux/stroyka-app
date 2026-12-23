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
        for (const value of [`${owner}:${sectionIndex}:${itemIndex}`, item.id, item.workKey, item.estimateItemKey, item.estimate_item_key]) {
          if (value === null || value === undefined || String(value) === '') continue;
          const key = aliasKey(owner, value);
          aliases.set(key, aliases.has(key) && aliases.get(key) !== position ? null : position);
        }
      }
      return position;
    },
    resolve(entry) {
      const value = String(entry.estimateItemKey || '');
      const id = entry.estimateId;
      const scoped = id !== undefined && id !== null && id !== '';
      if (scoped) return aliases.get(aliasKey(id, value)) || null;
      // Historical positional keys already contain their estimate scope.
      const estimateId = positions.get(value);
      return estimateId ? aliases.get(aliasKey(estimateId, value)) || null : null;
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
