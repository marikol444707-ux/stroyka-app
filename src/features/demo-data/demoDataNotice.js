const isDemo = company => Boolean(company?.isDemo || company?.is_demo);

export function demoDataNotice(companyContext) {
  if (companyContext?.mode === 'all_companies') {
    const companies = companyContext.companies || [];
    if (!companies.some(isDemo)) return '';
    return companies.every(isDemo)
      ? 'Нет рабочих компаний для общего обзора. Выберите демокомпанию отдельно.'
      : 'Демокомпании исключены из общего обзора. Учебные данные можно посмотреть отдельно.';
  }
  return isDemo(companyContext?.selectedCompany || companyContext?.company) ? 'Демо-данные' : '';
}
