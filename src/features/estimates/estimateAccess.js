const ESTIMATE_LEADERSHIP_ROLES = new Set(['директор', 'зам_директора']);
const ESTIMATE_ACTIVATE_ROLES = new Set(['директор', 'зам_директора', 'сметчик']);

// Matches backend LIMITED_ROLES plus worker execution roles: no contractual or internal money.
export const ESTIMATE_CONTRACT_MONEY_HIDDEN_ROLES = new Set([
  'менеджер_crm', 'прораб', 'снабженец', 'кладовщик', 'технадзор', 'стройконтроль',
  'мастер', 'субподрядчик', 'бригадир',
]);

// Internal executor rates, cost and margin stay with estimate authors and leadership.
export const ESTIMATE_INTERNAL_MONEY_ROLES = new Set(['директор', 'зам_директора', 'сметчик']);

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

export function canSeeEstimateContractMoney(role) {
  return !ESTIMATE_CONTRACT_MONEY_HIDDEN_ROLES.has(role || '');
}

export function canSeeEstimateInternalMoney(role) {
  return ESTIMATE_INTERNAL_MONEY_ROLES.has(role || '');
}

export function canSeeEstimateContractMoneyForContext(user, companyContext) {
  return canSeeEstimateContractMoney(estimateRoleForContext(user, companyContext));
}

export function canSeeEstimateInternalMoneyForContext(user, companyContext) {
  return canSeeEstimateInternalMoney(estimateRoleForContext(user, companyContext));
}
