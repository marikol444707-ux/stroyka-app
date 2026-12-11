export function formatPaymentLockDate(value) {
  const match = String(value || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  return `${match[3]}.${match[2]}.${match[1]}`;
}

export function paymentReadOnlyBannerText(access) {
  if (!access || access.status !== 'read_only') return '';
  const date = formatPaymentLockDate(access.suspendOn);
  if (!date) return 'Подписка не оплачена: доступен только просмотр.';
  return `Подписка не оплачена: доступен только просмотр. Доступ будет отключён ${date}`;
}

export function paymentReadOnlyNotice(companyContext) {
  const ctx = companyContext || {};
  const companies = Array.isArray(ctx.companies) ? ctx.companies : [];
  if (ctx.selectedCompany) return paymentReadOnlyBannerText(ctx.selectedCompany.paymentAccess);
  const candidate = companies.find((company) => company?.paymentAccess?.status === 'read_only');
  return paymentReadOnlyBannerText(candidate?.paymentAccess);
}
