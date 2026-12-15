// Tasks follow the latest server-authorized request rows, not browser history.
export function supplyTaskNotifications(requests, user, companyContext) {
  const companyId = Number(companyContext?.selectedCompanyId);
  if (!(companyId > 0) || companyContext?.loading || companyContext?.mode !== 'company' || !user?.id) return [];
  const company = companyContext.selectedCompany;
  if (Number(company?.companyId) !== companyId || company?.readOnly || company?.active === false || company?.companyActive === false) return [];
  const role = company.role;
  const leadership = ['директор', 'зам_директора'].includes(role);
  if (!leadership && role !== 'снабженец') return [];
  const allowedProjects = new Set([...(company.assignedProjects || []), company.projectName].filter(Boolean));
  const status = leadership ? 'Подтверждена прорабом' : 'Утверждена';
  const outside = row => role === 'директор' && row.status === 'Новая' && row.outsideEstimate;
  return (requests || []).filter(row => Number(row.companyId) === companyId
    && Number(row.id) > 0 && (outside(row) || (row.status === status && (leadership || allowedProjects.has(row.project))
    && row.prorabConfirmedAt && (leadership ? !row.directorApprovedAt : Boolean(row.directorApprovedAt)
      && (!Array.isArray(row.selectedSuppliers) || !row.selectedSuppliers.length)))))
    .map(row => ({
      id: 'supply-task:' + companyId + ':' + row.id + ':' + role,
      type: 'supply',
      recipientUserId: user.id,
      supplyRequestId: Number(row.id),
      supplyTaskTab: leadership ? 'inbox' : 'approved',
      text: outside(row) ? 'Заявка вне сметы ждёт решения · №' + row.id + ' · ' + row.project
        : 'Заявка №' + row.id + ' · ' + row.materialName + ' · ' + row.project
        + (leadership ? ' — утвердить' : ' — запросить КП'),
      time: '',
      read: false,
    }));
}
