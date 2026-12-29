// The procurement project owns the accounting; dispatch owns the physical destination.
// Linked main receipts remain read-only until the full posting and return chain is ready.
export function deliveryWarehouse(project, target) {
  const name = typeof project === 'string' ? project.trim() : '';
  const main = 'Основной склад';
  if (!name) return { label: 'Не определён', blocked: target != null };
  const effective = target ?? (name === main ? 'main' : 'object');
  if (!['main', 'object'].includes(effective) || (name === main && effective !== 'main')) {
    return { label: 'Требует сверки', blocked: true };
  }
  return {
    label: effective === 'main' ? main : name,
    blocked: effective === 'main' && name !== main,
  };
}
