export function canOpenManagerHome(user, context, canAccess) {
  if (user?.role !== 'менеджер_crm' || context?.mode !== 'company'
      || context.loading || context.error) return false;
  const id = Number(context.selectedCompanyId);
  const member = context.selectedCompany;
  return Number.isSafeInteger(id) && id > 0 && Number(member?.companyId) === id
    && member.role === user.role && member.active !== false && member.companyActive !== false
    && typeof canAccess === 'function' && canAccess('crm');
}
