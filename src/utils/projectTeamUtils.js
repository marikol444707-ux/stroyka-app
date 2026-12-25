const INACTIVE_STAFF_STATUSES = new Set(['Уволен', 'Уволена', 'Архив', 'Отключен', 'Отключён']);

const positiveId = (value) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : 0;
};

const uniqueNames = (values) => {
  const seen = new Set();
  const result = [];
  (values || []).forEach((value) => {
    const name = String(value || '').trim();
    if (!name || seen.has(name)) return;
    seen.add(name);
    result.push(name);
  });
  return result;
};

const listField = (row, ...keys) => {
  for (const key of keys) {
    if (Array.isArray(row?.[key])) return row[key];
  }
  return [];
};

export const STAFF_VIEW_ROLES = ['директор', 'зам_директора', 'бухгалтер', 'прораб', 'главный_инженер'];
export const STAFF_MANAGE_ROLES = ['директор', 'зам_директора'];

export const canViewProjectTeam = (role) => STAFF_VIEW_ROLES.includes(role);

export const canManageProjectTeam = (role) => STAFF_MANAGE_ROLES.includes(role);

export const staffCompanyId = (row) => positiveId(row?.companyId ?? row?.company_id);

export const projectCompanyId = (project) => positiveId(project?.companyId ?? project?.company_id);

export const staffHasActiveCompanyBinding = (row) => {
  if (!positiveId(row?.accessUserId ?? row?.access_user_id)) return false;
  if (row?.accessActive === false || row?.access_active === false) return false;
  return true;
};

export const staffCurrentProjectNames = (row = {}) => uniqueNames([
  row.project,
  ...listField(row, 'accessAssignedProjects', 'access_assigned_projects'),
]);

export const staffAssignmentPayload = (row = {}, projectName, {assign = true} = {}) => {
  const linked = staffHasActiveCompanyBinding(row);
  const current = linked
    ? uniqueNames(listField(row, 'accessAssignedProjects', 'access_assigned_projects').length
      ? listField(row, 'accessAssignedProjects', 'access_assigned_projects')
      : [row.project])
    : uniqueNames([row.project]);
  const name = String(projectName || '').trim();
  // Cards without login keep a single primary object; adding them here transfers that object.
  const assignedProjects = !linked
    ? (assign ? uniqueNames([name]) : current.filter(item => item !== name))
    : (assign ? uniqueNames([...current, name]) : current.filter(item => item !== name));
  return {
    assignedProjects,
    assignedPackages: staffHasActiveCompanyBinding(row)
      ? uniqueNames(listField(row, 'accessAssignedPackages', 'access_assigned_packages'))
      : [],
    systemRole: staffHasActiveCompanyBinding(row)
      ? String(row.accessRole || row.access_role || '').trim()
      : undefined,
  };
};

export const staffHistoricalProjectNames = (row = {}) => uniqueNames([
  ...listField(row, 'assignedProjectHistory', 'assigned_project_history'),
  ...listField(row, 'lastAssignedProjects', 'last_assigned_projects'),
]);

export const staffAssignedProjectNames = (row = {}) => uniqueNames([
  ...staffCurrentProjectNames(row),
  ...staffHistoricalProjectNames(row),
]);

export const staffAssignedToProject = (row, project) => {
  const projectName = String(project?.name || '').trim();
  if (!projectName) return false;
  return staffAssignedProjectNames(row).includes(projectName);
};

export const staffCurrentlyAssignedToProject = (row, project) => {
  const projectName = String(project?.name || '').trim();
  if (!projectName) return false;
  return staffCurrentProjectNames(row).includes(projectName);
};

export const staffIsArchivedMember = (row = {}) => {
  const status = String(row.status || '').trim();
  if (INACTIVE_STAFF_STATUSES.has(status)) return true;
  if (row.accessActive === false || row.access_active === false) return true;
  return Boolean(String(row.firedDate || row.fired_date || '').trim());
};

export const staffIsArchivedOnProject = (row, project) => {
  if (!staffAssignedToProject(row, project)) return false;
  if (staffIsArchivedMember(row)) return true;
  return !staffCurrentlyAssignedToProject(row, project);
};

export const staffDisplayName = (row = {}) => {
  const composed = [row.lastName, row.firstName, row.middleName].filter(Boolean).join(' ').trim();
  return String(row.name || composed || '').trim();
};

export const staffResponsibilityPackages = (row = {}) => uniqueNames([
  ...listField(row, 'accessAssignedPackages', 'access_assigned_packages'),
  ...listField(row, 'lastAssignedPackages', 'last_assigned_packages'),
  row.specialization,
  row.brigade,
]);

const toTeamMember = (row) => ({
  id: row.id,
  name: staffDisplayName(row),
  position: String(row.role || row.specialization || '').trim(),
  systemRole: staffHasActiveCompanyBinding(row)
    ? String(row.accessRole || row.access_role || '').trim()
    : '',
  lastSystemRole: staffHasActiveCompanyBinding(row)
    ? ''
    : String(row.lastAccessRole || row.last_access_role || '').trim(),
  packages: staffResponsibilityPackages(row),
  brigade: String(row.brigade || '').trim(),
  status: String(row.status || '').trim(),
  accessActive: staffHasActiveCompanyBinding(row),
});

export const projectTeamFromStaff = ({ staff = [], project, companyId } = {}) => {
  const scopeCompany = positiveId(companyId) || projectCompanyId(project);
  const active = [];
  const archive = [];
  (staff || []).forEach((row) => {
    if (!row) return;
    const rowCompany = staffCompanyId(row);
    if (scopeCompany && rowCompany && rowCompany !== scopeCompany) return;
    if (!staffAssignedToProject(row, project)) return;
    const member = toTeamMember(row);
    if (!member.name && !member.id) return;
    if (staffIsArchivedOnProject(row, project)) archive.push(member);
    else active.push(member);
  });
  const byName = (left, right) => String(left.name || '').localeCompare(String(right.name || ''), 'ru');
  active.sort(byName);
  archive.sort(byName);
  return { active, archive };
};
