import { qualityJournalOwnerId } from './projectObjectLinksUtils';

// The passport is a current informational report, not a frozen primary document.
// A cached profile from another tenant must never supply its organization name.
export const passportCompanyIdentity = (project, context, requisites) => {
  const empty = {companyRequisites:{}, companyName:''};
  const owner = qualityJournalOwnerId(project,'companyId','company_id');
  const membership = context?.selectedCompany;
  if (!owner || context?.mode !== 'company' || context.loading || context.error
      || owner !== Number(context.selectedCompanyId)
      || qualityJournalOwnerId(membership,'companyId','company_id') !== owner
      || membership.active === false || membership.companyActive === false) return empty;
  const name = String(requisites?.fullName || requisites?.shortName || '').trim();
  if (qualityJournalOwnerId(requisites,'companyId','company_id') === owner && name)
    return {companyRequisites:{fullName:name}, companyName:''};
  const label = String(membership.companyName || membership.shortName || '').trim();
  return {companyRequisites:{}, companyName:label
    ? label + ' (название из кабинета; реквизиты не загружены)' : ''};
};
