import { workflowNotifications } from '../notifications/workflowNotifications';

// Resolve against the current cabinet data on every render. A stored receipt
// is not sufficient to show a change after its status or scope has changed.
export function executorChangeNotice({ notice, user, context, projects, changes, format }) {
  if (notice.type !== 'unexpected' || notice.recipientUserId !== user?.id
      || !['мастер', 'бригадир', 'субподрядчик'].includes(user?.role)) return null;
  const company = Number(context?.selectedCompanyId);
  const membership = context?.selectedCompany;
  if (membership?.active === false || (membership?.role && membership.role !== user.role)
      || (membership?.companyId != null && Number(membership.companyId) !== company)) return null;
  if (context?.mode !== 'company' || !company || company !== Number(user.companyId)
      || (notice.companyId != null && Number(notice.companyId) !== company)) return null;

  const project = projects.find(row => Number(row.id) === Number(notice.projectId)
    && Number(row.companyId) === company && !row.archived && row.status !== 'Завершён');
  if (!project) return null;
  const item = changes?.find(row => Number(row.projectId) === Number(project.id)
    && row.projectName === project.name && row.status !== 'Аннулировано'
    && workflowNotifications(user, [], [row]).some(event => event.id === notice.id));
  if (!item) return null;

  return {
    title: 'Изменение к смете',
    heading: item.description,
    status: item.status,
    caption: [project.name, item.changeType || 'Работа вне сметы', format(item.deltaQuantity || item.quantity, item.unit)].join(' · '),
  };
}
