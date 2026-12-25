const firedStatuses = new Set(['Уволен', 'Уволена']);

export const staffIsFired = (row = {}) => {
  if (firedStatuses.has(String(row.status || '').trim())) return true;
  return Boolean(String(row.firedDate || row.fired_date || '').trim());
};

export const lifecycleCompanyLabel = (preview, companyContext, fallbackId) => {
  const named = String(preview?.companyName || '').trim();
  if (named) return named;
  const selected = companyContext?.selectedCompany;
  const selectedName = String(selected?.companyName || selected?.shortName || '').trim();
  if (selectedName) return selectedName;
  const id = Number(preview?.companyId || fallbackId || companyContext?.selectedCompanyId);
  return Number.isSafeInteger(id) && id > 0 ? 'Компания №' + id : 'Компания не выбрана';
};

export const lifecycleProjectLabel = (preview, row = {}) => {
  const names = Array.isArray(preview?.assignedProjects) && preview.assignedProjects.length
    ? preview.assignedProjects
    : (Array.isArray(row.accessAssignedProjects) && row.accessAssignedProjects.length
      ? row.accessAssignedProjects
      : (Array.isArray(row.assignedProjects) && row.assignedProjects.length
        ? row.assignedProjects
        : [row.project || row.projectName || preview?.project].filter(Boolean)));
  return names.length ? names.join(' · ') : 'Нет активных объектов';
};

export const lifecycleRoleLabel = (preview, row = {}, roleLabels = {}) => {
  const role = String(preview?.accessRole || row.accessRole || row.lastAccessRole || row.role || '').trim();
  if (!role) return 'Вход не выдан';
  return roleLabels[role] || role;
};

export const lifecycleWarningLines = (preview) => {
  const lines = [];
  const tools = Array.isArray(preview?.outstandingTools) ? preview.outstandingTools : [];
  if (tools.length) {
    const names = tools.map(item => item.inventoryNumber || item.name).filter(Boolean).slice(0, 4);
    lines.push('Незакрытые выдачи инструмента: ' + tools.length + (names.length ? ' (' + names.join(', ') + ')' : ''));
  }
  if (preview?.hasOpenSettlements) {
    lines.push('Есть незакрытые взаиморасчёты. Долг и история выплат сохранятся.');
  }
  return lines;
};

export async function loadStaffLifecycle(API, staffId, readApiResult) {
  const response = await fetch(API + '/staff/' + staffId + '/lifecycle');
  if (typeof readApiResult === 'function') return readApiResult(response);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || 'Не удалось загрузить сведения о сотруднике');
  return data;
}
