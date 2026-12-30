import {positiveStoredId} from '../estimates/projectEstimateOwnership';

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

export function actSearchTarget(hit, user, context) {
  const member = context?.selectedCompany;
  const companyId = positiveStoredId(context?.selectedCompanyId);
  const id = positiveStoredId(hit?.id);
  if (hit?.recordType !== 'interim_act' || !id || !companyId || positiveStoredId(hit.companyId) !== companyId
    || context.mode !== 'company' || context.loading || context.error
    || positiveStoredId(member?.companyId) !== companyId || member.active === false || member.companyActive === false
    || !positiveStoredId(user?.id) || user.supportDataSession || member.role !== user.role
    || !['директор', 'бухгалтер'].includes(user.role)) return null;
  return {recordType:'interim_act', id, companyId, userId:user.id, role:user.role};
}
