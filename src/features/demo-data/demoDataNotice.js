export function demoDataNotice(companyContext) {
  const selected = companyContext?.selectedCompany || companyContext?.company;
  if (selected && (selected.isDemo || selected.is_demo)) return 'Демо-данные';
  return '';
}
