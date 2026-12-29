// Completed projects remain in the accounting portfolio until archived.
export function accountingProjectScope(projects, selectedCompanyId) {
  const portfolio = (projects || []).filter(project => !project.archived && (
    !Number(selectedCompanyId) || Number(project.companyId ?? project.company_id) === Number(selectedCompanyId)
  ));
  const activeProjectsCount = portfolio.filter(project => project.status === 'В работе').length;
  return {portfolio, activeLabel: activeProjectsCount + ' из ' + portfolio.length};
}
