import { estimatePackage } from './estimateUtils';

const ROLE_COLORS = {
  директор: '#f97316',
  зам_директора: '#ea580c',
  главный_инженер: '#8b5cf6',
  прораб: '#3b82f6',
  кладовщик: '#10b981',
  снабженец: '#14b8a6',
  бухгалтер: '#6b7280',
  стройконтроль: '#06b6d4',
  менеджер_crm: '#8b5cf6',
  мастер: '#ec4899',
  субподрядчик: '#f59e0b',
  бригадир: '#ec4899',
  сметчик: '#3b82f6',
  заказчик: '#06b6d4',
  поставщик: '#f59e0b',
};

export const roleColorForRole = (role) => ROLE_COLORS[role] || '#6b7280';

// Match the API price roles for both stock tables and their Excel exports.
export const canReadWarehousePrices = role => [
  'директор', 'зам_директора', 'снабженец', 'бухгалтер',
].includes(role);

// Mirrors company_warehouses.service.READERS. Project stock has separate permissions.
export const canReadWarehouseDirectory = role => [
  'директор', 'зам_директора', 'главный_инженер', 'кладовщик', 'снабженец', 'бухгалтер',
].includes(role);

export const OWN_EXPENSE_ROLES = [
  'директор', 'зам_директора', 'бухгалтер', 'прораб', 'главный_инженер', 'сметчик',
  'мастер', 'субподрядчик', 'бригадир', 'кладовщик', 'снабженец',
];

export const canUseOwnExpenses = (role) => OWN_EXPENSE_ROLES.includes(role || '');

export const PERSONAL_ACCOUNTABLE_ROLES = [
  'прораб', 'мастер', 'снабженец', 'кладовщик', 'бригадир',
  'главный_инженер', 'сметчик', 'субподрядчик',
];

export const canReportAccountableReceipts = (role) => PERSONAL_ACCOUNTABLE_ROLES.includes(role || '');

export const canAccessRole = (user, page, roles = {}) => Boolean(user) && (roles[user.role] || []).includes(page);

export const isLeadershipUser = (user) => ['директор', 'зам_директора'].includes(user?.role || '');

export const isFinanceUser = (user) => ['директор', 'зам_директора', 'бухгалтер'].includes(user?.role || '');

// A combined read view can contain memberships with different roles.
export function canReadProjectFinance(project, context) {
  const companyId = Number(project?.companyId ?? project?.company_id);
  if (!Number.isSafeInteger(companyId) || companyId <= 0 || !context || context.loading || context.error) return false;
  const matches = member => Number(member?.companyId) === companyId;
  let member;
  if (context.mode === 'company' && Number(context.selectedCompanyId) === companyId) {
    member = context.selectedCompany;
  } else if (context.mode === 'all_companies' && Array.isArray(context.companies)) {
    const memberships = context.companies.filter(matches);
    if (memberships.length === 1) member = memberships[0];
  }
  return matches(member) && member.active !== false && member.companyActive !== false && isFinanceUser(member);
}

export const isProrabUser = (user) => ['директор', 'зам_директора', 'прораб', 'главный_инженер'].includes(user?.role || '');

export const canEditMaterialNormsForUser = (user) => ['директор', 'зам_директора', 'прораб', 'главный_инженер', 'сметчик'].includes(user?.role || '');

export const canCreateSupplyRequestFromNormForUser = (user) => ['директор', 'зам_директора', 'прораб', 'снабженец', 'кладовщик', 'мастер', 'субподрядчик', 'бригадир'].includes(user?.role || '');

export const canCreateSupplyRequestFromControlForUser = (user) => ['директор', 'зам_директора', 'снабженец', 'кладовщик', 'прораб', 'мастер', 'субподрядчик', 'бригадир', 'бухгалтер'].includes(user?.role || '');

export const canCreateInvoiceControlReviewTaskForUser = (user) => ['директор', 'зам_директора', 'бухгалтер', 'прораб', 'главный_инженер', 'сметчик', 'снабженец', 'кладовщик'].includes(user?.role || '');

export const generateTempPassword = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
  const bytes = new Uint32Array(14);
  if (window.crypto?.getRandomValues) window.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * chars.length);
  return Array.from(bytes, n => chars[n % chars.length]).join('');
};

export const roleFlagsForUser = (user) => {
  const role = user?.role || '';
  const isLeadershipRole = isLeadershipUser(user);
  const isFinanceRole = isFinanceUser(user);
  const isWarehouseRole = ['директор', 'зам_директора', 'кладовщик', 'снабженец', 'прораб', 'главный_инженер'].includes(role);
  const isSupplyRole = ['директор', 'зам_директора', 'снабженец', 'кладовщик', 'прораб', 'мастер', 'субподрядчик', 'бригадир', 'поставщик', 'бухгалтер'].includes(role);
  const canViewSupply = isSupplyRole || role === 'главный_инженер';
  const canSeeSupplierInvoices = ['директор', 'зам_директора', 'бухгалтер', 'снабженец', 'кладовщик', 'прораб', 'поставщик'].includes(role);
  const isProjectRole = [
    'директор',
    'зам_директора',
    'бухгалтер',
    'прораб',
    'главный_инженер',
    'сметчик',
    'мастер',
    'субподрядчик',
    'бригадир',
    'кладовщик',
    'снабженец',
    'технадзор',
    'заказчик',
    'стройконтроль',
  ].includes(role);
  const isInternalRole = ['директор', 'зам_директора', 'бухгалтер', 'прораб', 'главный_инженер', 'сметчик', 'мастер', 'субподрядчик', 'бригадир', 'кладовщик', 'снабженец', 'менеджер_crm', 'стройконтроль'].includes(role);
  const canSeeProjectDocs = isProjectRole;
  return { role, isLeadershipRole, isFinanceRole, isWarehouseRole, isSupplyRole, canViewSupply, canSeeSupplierInvoices, isProjectRole, isInternalRole, canSeeProjectDocs };
};

export const assignedProjectsForUser = (user) => {
  if (!user) return [];
  const assigned = user.assignedProjects || user.assigned_projects;
  if (Array.isArray(assigned) && assigned.length > 0) return assigned;
  const single = user.project_name || user.projectName;
  return single ? [single] : [];
};

export const projectMatchesAssignment = (project, assigned) => {
  const values = (assigned || []).map(value => String(value ?? '').trim()).filter(Boolean);
  if (!values.length) return false;
  return values.includes(String(project?.name || '').trim())
    || values.includes(String(project?.id ?? project?.projectId ?? '').trim());
};

export const QUALITY_JOURNAL_READ_ROLES = [
  'директор', 'зам_директора', 'бухгалтер', 'прораб', 'главный_инженер', 'сметчик',
  'мастер', 'субподрядчик', 'бригадир', 'кладовщик', 'снабженец', 'технадзор', 'заказчик', 'стройконтроль',
];

export const canReadQualityJournals = (role) => QUALITY_JOURNAL_READ_ROLES.includes(role || '');

export const canReadMaterials = (role) => ![
  'поставщик', 'менеджер_crm', 'заказчик', 'технадзор',
].includes(role || '');

export const assignedPackagesForUser = (user) => {
  if (!user) return [];
  const assigned = user.assignedPackages || user.assigned_packages;
  return Array.isArray(assigned) ? assigned.filter(Boolean) : [];
};

export const visibleProjectsForUser = (list, user) => {
  const rows = list || [];
  if (!user) return rows;
  if (['директор', 'зам_директора', 'бухгалтер', 'сметчик', 'главный_инженер'].includes(user.role)) return rows;
  if (['мастер', 'субподрядчик', 'бригадир'].includes(user.role)) {
    return rows;
  }
  if (['прораб', 'технадзор', 'стройконтроль'].includes(user.role)) {
    const mine = assignedProjectsForUser(user);
    if (mine.length > 0) return rows.filter(project => projectMatchesAssignment(project, mine));
    if (['технадзор', 'стройконтроль'].includes(user.role)) return [];
  }
  return rows;
};

export const visibleEstimatesForUser = (list, user) => {
  const rows = list || [];
  if (!user) return rows;
  if (['директор', 'зам_директора', 'бухгалтер', 'сметчик', 'главный_инженер'].includes(user.role)) return rows;
  if (['мастер', 'субподрядчик', 'бригадир'].includes(user.role)) return rows;
  const projectNames = assignedProjectsForUser(user);
  const packageNames = assignedPackagesForUser(user);
  const restrictPackages = ['мастер', 'субподрядчик', 'бригадир'].includes(user.role);
  return rows.filter(estimate => {
    const projectOk = projectNames.length === 0
      || projectNames.includes(estimate.projectName || estimate.project_name || estimate.project || '')
      || projectNames.map(String).includes(String(estimate.projectId ?? estimate.project_id ?? ''));
    const packageOk = !restrictPackages || packageNames.length === 0 || packageNames.includes(estimatePackage(estimate));
    return projectOk && packageOk;
  });
};

export const activeProjectsOnly = (list) => (list || []).filter(project => !project.archived && project.status !== 'Завершён');

export const selectableActiveProjectsForUser = (list, user) => visibleProjectsForUser(list || [], user)
  .filter(project => !project.archived && project.status !== 'Завершён');
