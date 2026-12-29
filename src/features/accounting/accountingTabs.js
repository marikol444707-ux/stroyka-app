export const ACCOUNTING_SECTIONS = [
  ['Сводка', ['summary']],
  ['Документы', ['incoming', 'supplierDocs', 'contracts', 'acts', 'saby']],
  ['Деньги', ['payments', 'cash', 'exchange']],
  ['Расчёты с людьми', ['performerClosing', 'salary', 'expenses']],
  ['По объектам', ['documents']],
  ['Контроль', ['reconciliation', 'audit']],
];

const KNOWN_TABS = new Set(ACCOUNTING_SECTIONS.flatMap(([, tabs]) => tabs));

export function isAccountingTabVisible(tab, role, isLeadership) {
  if (!KNOWN_TABS.has(tab)) return false;
  if (['cash', 'exchange', 'saby'].includes(tab)) return ['директор', 'бухгалтер'].includes(role);
  if (['salary', 'performerClosing', 'acts'].includes(tab)) return role !== 'зам_директора';
  return tab !== 'audit' || isLeadership;
}
