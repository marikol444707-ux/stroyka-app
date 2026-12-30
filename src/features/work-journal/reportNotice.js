import { visibleProjectsForUser } from '../../utils/accessUtils';
import { projectIsClosed } from '../estimates/estimateProjectScope';
import { journalRowMatchesProject } from './journalProjectMatch';

// Resolve only from the current user's computed bell and company-scoped rows.
// Never use a project, report body or permission supplied by a stored notification.
export function reportForNotice(id, { user, companyContext, notifications, rows, projects }) {
  const companyId = Number(companyContext?.selectedCompanyId);
  if (!user?.id || !Number.isSafeInteger(companyId) || companyId <= 0
    || companyContext.mode !== 'company' || companyContext.loading || companyContext.error
    || !notifications.some(item => item.id === id && item.recipientUserId === user.id)) return null;
  const report = rows.find(row => 'master-report:' + row.id === id);
  if (!report || report.status !== 'На проверке' || Number(report.companyId ?? report.company_id) !== companyId) return null;
  const project = visibleProjectsForUser(projects, user).find(item => Number(item.companyId ?? item.company_id) === companyId
    && !projectIsClosed(item) && journalRowMatchesProject(report, item, projects));
  return project ? { project, report } : null;
}

export function openReportNotice(notification, resolve, user, state, setRecordFocus) {
  if (notification?.type !== 'work' || !user?.id || notification.recipientUserId !== user.id
    || typeof setRecordFocus !== 'function') return false;
  const target = resolve(notification.id);
  if (!target) return false;
  const { project } = target;
  state.setExpandedProject(project.id);
  state.setActiveTabGroup('work');
  state.setActiveProjectTab('Производство работ');
  state.setListSearch('');
  setRecordFocus({
    recordType: 'master_report', id: notification.id, projectId: project.id,
    companyId: Number(project.companyId ?? project.company_id), userId: user.id,
  });
  return true;
}
