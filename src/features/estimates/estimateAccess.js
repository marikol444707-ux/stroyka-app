const ESTIMATE_LEADERSHIP_ROLES = new Set(['директор', 'зам_директора']);
const ESTIMATE_ACTIVATE_ROLES = new Set(['директор', 'зам_директора', 'сметчик']);

export function estimateRoleForContext(user, companyContext) {
  if (companyContext?.mode === 'company') {
    return companyContext?.selectedCompany?.role || user?.role || '';
  }
  return user?.role || '';
}

export function canManageEstimateForContext(user, companyContext) {
  if (companyContext?.mode === 'all_companies') return false;
  return ESTIMATE_LEADERSHIP_ROLES.has(estimateRoleForContext(user, companyContext));
}

export function canActivateEstimateForContext(user, companyContext) {
  if (companyContext?.mode === 'all_companies') return false;
  return ESTIMATE_ACTIVATE_ROLES.has(estimateRoleForContext(user, companyContext));
}
