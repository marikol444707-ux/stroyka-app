const positiveId = value => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
};

const companyIdOf = record => positiveId(record?.companyId ?? record?.company_id);

// A report with an object id stays on that object after a rename.
// A report without an id may use the name only when the company has one object with it.
export function journalRowMatchesProject(row, project, projects) {
  const projectId = positiveId(project?.id);
  const rowProjectId = positiveId(row?.projectId ?? row?.project_id);
  const companyId = companyIdOf(project);
  const rowCompanyId = companyIdOf(row);
  if (companyId && rowCompanyId && companyId !== rowCompanyId) return false;
  if (projectId && rowProjectId) return projectId === rowProjectId;
  if (rowProjectId) return false;
  const name = String(project?.name || '').trim();
  const rowName = String(row?.project || '').trim();
  if (!name || rowName !== name) return false;
  if (!Array.isArray(projects)) return true;
  const siblings = projects.filter(item => {
    const itemCompanyId = companyIdOf(item);
    if (companyId && itemCompanyId && itemCompanyId !== companyId) return false;
    return String(item?.name || '').trim() === name;
  });
  return siblings.length === 1 && positiveId(siblings[0]?.id) === projectId;
}
