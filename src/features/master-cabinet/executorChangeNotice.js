import { workflowNotifications } from '../notifications/workflowNotifications';

// Resolve against the current cabinet data on every render. A stored receipt
// is not sufficient to show a change after its status or scope has changed.
export function executorChangeNotice({ notice, user, context, projects, changes, format }) {
  if (notice.type !== 'unexpected' || !user?.id || notice.recipientUserId !== user.id) return null;
  const company = Number(context?.selectedCompanyId);
  const membership = context?.selectedCompany;
  if (context?.mode !== 'company' || context.loading || context.error || !company
      || Number(membership?.companyId) !== company || membership.active === false || membership.companyActive === false
      || !['мастер', 'бригадир', 'субподрядчик'].includes(membership.role)
      || (notice.companyId != null && Number(notice.companyId) !== company)) return null;

  // Match the actor used by useAppCoreRuntime to build this company's feed.
  const actor = { ...user, companyId: company, role: membership.role };
  const project = projects.find(row => Number(row.id) === Number(notice.projectId)
    && Number(row.companyId) === company && !row.archived && row.status !== 'Завершён');
  if (!project) return null;
  const item = changes?.find(row => Number(row.projectId) === Number(project.id)
    && row.projectName === project.name && row.status !== 'Аннулировано'
    && workflowNotifications(actor, [], [row]).some(event => event.id === notice.id));
  if (!item) return null;

  return {
    title: 'Изменение к смете',
    heading: item.description,
    status: item.status,
    caption: [project.name, item.changeType || 'Работа вне сметы', format(item.deltaQuantity || item.quantity, item.unit)].join(' · '),
  };
}
