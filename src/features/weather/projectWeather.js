// A weather observation is attached to one project, not its display name.
// Company records are already scoped by the server. Never assign an unidentified
// historical observation to a project based on a matching name.
const positiveId = value => {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};
const exactId = (camel, snake) => {
  const values = [camel,snake].filter(value=>value!=null);
  const id = positiveId(values[0]);
  return id && values.every(value=>positiveId(value)===id) ? id : null;
};

export const weatherRowsForProject = (rows, project) => {
  const projectId = positiveId(project?.id);
  const companyId = exactId(project?.companyId,project?.company_id);
  if (!projectId || ((project.companyId!=null || project.company_id!=null) && !companyId)) return [];
  return (Array.isArray(rows) ? rows : []).filter(row => {
    if (!row || exactId(row.projectId,row.project_id)!==projectId) return false;
    const hasCompany = row.companyId!=null || row.company_id!=null;
    return !hasCompany || (companyId!=null && exactId(row.companyId,row.company_id)===companyId);
  });
};

export const weatherForDate = (rows, project, date) =>
  weatherRowsForProject(rows,project).find(row=>row.date===date);

export const canWriteProjectWeather = (project, context, user) => {
  const role = context?.selectedCompany?.role || user?.role;
  const companyId = positiveId(context?.selectedCompanyId);
  return ['прораб','главный_инженер'].includes(role) && !!companyId && !!positiveId(user?.id)
    && Number(context.selectedCompany?.companyId)===companyId && context.selectedCompany?.active!==false && context.selectedCompany?.companyActive!==false
    && context?.mode==='company' && !context.loading && !context.error && !context.readOnly
    && !context.selectedCompany?.readOnly && !user?.supportDataSession
    && exactId(project?.companyId,project?.company_id)===companyId
    && !!positiveId(project?.id);
};
